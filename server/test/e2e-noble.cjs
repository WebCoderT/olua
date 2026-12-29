#!/usr/bin/env node
/**
 * 贵族专项 e2e（server/test/e2e-noble.cjs，issue #1957）
 *
 * 用户口径：贵族等级**真关联**称号与特效（title_id / effect_id → `titles` / `effects`），
 * 折扣是**数字倍率**（0.9 = 9 折）且**真实参与商城结算**；达到档位自动获得称号与特效，
 * 特效自动常驻播放（客户端侧，服务端只负责把授予现算进下发）。
 *
 * 盯的不变量（改贵族关联 / 折扣结算 / 特效库改名时必须全绿）：
 *
 * 一、**配置 CRUD 与校验（新契约）**：discount 数字落库回读（两位小数、夹在 [0,1]）；
 *    titleId / effectId 非 0 必须存在（409 / 400）；PATCH 部分更新不动没传的键；
 *    新档默认 discount 1（不打折）、关联为空；配置快照的 nobles 段展开 title / effect
 * 二、**读时现算注入**：额度够档 → 角色详情带 nobleTitles / nobleEffect / nobleDiscount
 *    （HTTP 与 WS 同一份 nobleGrantOf）；额度换档下一读就换；低于最低档 → 键不存在
 * 二·五、**达过的档全留（#1993）**：两档各配称号 → 升档后清单里两个都在（低档不回收）；
 *    低档称号仍可佩戴 / 激活（佩戴校验放行清单内任意一条）；清单外的档仍然 409 20042；
 *    改档后下一读就换（授予读时现算、不落库）
 * 三、**折扣真实结算**：payable = max(1, floor(价 × discount))；不打折按原价；
 *    0 折对低价商品也最低收 1（不出现 0 元扣款）
 * 四、**删除保护**：称号被贵族档引用 → 409 50167；特效被引用 → 409 50155 消息点名
 *    「贵族档」；解绑（关联归 0）之后能删
 *
 * 进程内起 Nest（与 e2e-red-packet 同款）；夹具走**文件库**（要提前塞 titles / effects /
 * money_items，:memory: 塞不进）——先 ensureSchema 建表 → SQL 塞行 → 再起服。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-noble.cjs`
 */
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-noble-secret";
process.env.LOG_REQUESTS = "false";
// 轮询重装关掉：这一套不验实时帧，别让定时器插进来
process.env.REALTIME_ROLE_SYNC_MS = "0";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { RoleStatusService } = require("../dist/modules/roles/role-status.service");
const { ensureSchema, withDb, seedTitles, seedStatuses } = require("./lib/config-fixtures.cjs");

//#region 断言小工具（与 e2e-red-packet 同款口径）

let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}

function checkEqual(actual, expected, label) {
  return check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}

/** 数组按内容比（顺序敏感）：授予清单这类多值字段用 */
function checkList(actual, expected, label) {
  return check(
    JSON.stringify(actual) === JSON.stringify(expected),
    label,
    `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`,
  );
}

function group(title) {
  console.log(`\n— ${title} —`);
}

function finish(message) {
  console.log("");
  if (failures.length === 0) {
    console.log(`${message}（共 ${passed} 条断言）`);
    process.exit(0);
  }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, index) => console.log(`  ${index + 1}. ${item}`));
  process.exit(1);
}

//#endregion

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;

let baseUrl = "";

async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    message: envelope && typeof envelope.message === "string" ? envelope.message : "",
    data: envelope ? envelope.data : null,
  };
}

/** 直接改档上的累计充值额度（读时现算的输入；服务端没有「充值」接口，红包路径太绕） */
function setRechargeTotal(dbPath, roleId, value) {
  withDb(dbPath, (db) => {
    db.prepare("UPDATE roles SET recharge_total = ?, data = json_set(data, '$.rechargeTotal', ?) WHERE id = ?").run(
      value,
      value,
      roleId,
    );
  });
}

async function startApp() {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  return app;
}

(async () => {
  const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "olua-e2e-noble-")), "noble.db");
  /** 称号 / 特效 id 一律 UUID（服务端口径），不手填数字 */
  const TITLE_A = randomUUID();
  const TITLE_B = randomUUID();
  const TITLE_C = randomUUID();
  const EFFECT_ID = randomUUID();
  const GHOST_ID = randomUUID();
  process.env.DB_PATH = dbPath;

  // 建表 → 塞夹具 → 再起服（启动读到的就是带行的库；启动零写入，不会动这些行）
  ensureSchema(dbPath);
  // title 1 预置 noble 渠道（#1974：贵族挂 titleId 要求称号是「贵族等级赠送」）；
  // title 2 / 3 是渠道一致性流程的夹具（unavailable 预备位 / upgrade 链上档）
  seedTitles(dbPath, [
    { id: TITLE_A, label: "青铜称号", acquireChannel: "noble" },
    { id: TITLE_B, label: "备用称号" },
    { id: TITLE_C, label: "普通称号", acquireChannel: "upgrade", upgradeOrder: 1 },
  ]);
  seedStatuses(dbPath, [{ id: "2100", label: "贵族特权·青铜", owner: "role" }, { id: "2101", label: "贵族特权·黄金", owner: "role" }]);
  // 商城目录只收装备与药品（requireCatalogEntry），结算夹具用药品
  withDb(dbPath, (db) => {
    db.prepare(
      `INSERT INTO drugs (id, label, description, icon, level, sell_price, max_stack, cooldown, updated_at)
       VALUES ('gold_nugget', '金元宝', '', '', 1, 0, 99, 0, ?)`,
    ).run(Date.now());
  });
  withDb(dbPath, (db) => {
    db.prepare(
      `INSERT INTO effects (id, action, duration, layer, name, note, offsets, play_mode, resource, scale, updated_at)
       VALUES (?, '', 0, 'over', '青铜流光', '', '[]', 'loop', 'effect/skill/blue', 1, ?)`,
    ).run(EFFECT_ID, Date.now());
  });

  let app = null;
  try {
    app = await startApp();
    const statuses = app.get(RoleStatusService);

    group("零、准备：超管 / 玩家 / 角色");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_noble", password: "pass1234", registerCode: "test-admin-code" },
    });
    checkEqual(superAdmin.code, 0, "超管注册成功", superAdmin.message);
    const adminToken = superAdmin.data && superAdmin.data.token;

    const registered = await api("POST", "auth/register", {
      body: { username: "noble_player", password: "pass1234" },
    });
    const playerToken = registered.data && registered.data.token;
    const created = await api("POST", "roles", { token: playerToken, body: { name: "贵族试客", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(!!playerToken && !!roleId, "玩家与角色已创建", created.message);

    //#region 一、配置 CRUD 与校验（新契约）

    group("一、配置 CRUD：discount 数字 / titleId / effectId 真关联");

    const bronze = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "青铜贵族", threshold: 10, statusIds: ["2100"], discount: 0.9, titleId: TITLE_A, effectId: EFFECT_ID },
    });
    checkEqual(bronze.code, 0, "建青铜档（threshold 10 / discount 0.9 / 称号 / 特效）", bronze.message);
    if (bronze.code !== 0) console.log("DEBUG bronze:", bronze.status, bronze.message);
    checkEqual(bronze.data && bronze.data.discount, 0.9, "折扣数字落库回读（0.9）");
    checkEqual(bronze.data && bronze.data.titleId, TITLE_A, "titleId 落库回读");
    checkEqual(bronze.data && bronze.data.effectId, EFFECT_ID, "effectId 落库回读");
    checkEqual(bronze.data && bronze.data.title && bronze.data.title.label, "青铜称号", "内嵌称号按 titleId 展开");
    checkEqual(bronze.data && bronze.data.effect && bronze.data.effect.name, "青铜流光", "内嵌特效按 effectId 展开");

    const badHigh = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "超一档", threshold: 1, statusIds: ["2100"], discount: 1.5 },
    });
    checkEqual(badHigh.status, 400, "discount > 1 → 400（折扣不能大于 1）");
    const badText = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "文案档", threshold: 1, statusIds: ["2100"], discount: "9 折" },
    });
    checkEqual(badText.status, 400, "discount 传文案字符串 → 400（必须是数字倍率）");
    const badPrecision = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "三位小数", threshold: 1, statusIds: ["2100"], discount: 0.999 },
    });
    checkEqual(badPrecision.status, 400, "discount 三位小数 → 400（最多两位）");
    const badTitle = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "幽灵称号", threshold: 1, statusIds: ["2100"], titleId: GHOST_ID },
    });
    checkEqual(badTitle.status, 409, "titleId 指向不存在的称号 → 409", `${badTitle.status} / ${badTitle.message}`);
    const badEffect = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "幽灵特效", threshold: 1, statusIds: ["2100"], effectId: GHOST_ID },
    });
    checkEqual(badEffect.status, 400, "effectId 指向不存在的特效 → 400", `${badEffect.status} / ${badEffect.message}`);

    const relabel = await api("PATCH", `admin/nobles/${bronze.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "青铜贵族·改" },
    });
    checkEqual(relabel.code, 0, "PATCH 只改名字", relabel.message);
    checkEqual(relabel.data && relabel.data.discount, 0.9, "部分更新不动没传的折扣");
    checkEqual(relabel.data && relabel.data.titleId, TITLE_A, "部分更新不动没传的称号关联");
    checkEqual(relabel.data && relabel.data.effectId, EFFECT_ID, "部分更新不动没传的特效关联");

    const golden = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "黄金贵族", threshold: 100, statusIds: ["2101"] },
    });
    checkEqual(golden.code, 0, "建黄金档（不配折扣 / 关联）", golden.message);
    checkEqual(golden.data && golden.data.discount, 0, "新档默认 discount 0（不打折）");
    checkEqual(golden.data && golden.data.title, null, "没配称号 → title 为 null");
    checkEqual(golden.data && golden.data.effect, null, "没配特效 → effect 为 null");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    checkEqual(snapshot.code, 0, "配置快照能读", snapshot.message);
    const nobleRows = (snapshot.data && snapshot.data.nobles) || [];
    const snapBronze = nobleRows.find((row) => row.id === bronze.data.id);
    checkEqual(snapBronze && snapBronze.discount, 0.9, "快照 nobles 段带数字折扣");
    checkEqual(snapBronze && snapBronze.title && snapBronze.title.label, "青铜称号", "快照展开关联称号");
    checkEqual(snapBronze && snapBronze.effect && snapBronze.effect.resource, "effect/skill/blue", "快照展开关联特效");

    //#endregion

    //#region 一·五、渠道一致性（#1974）：贵族赠送渠道与真关联双向对齐

    group("一·五、渠道一致性：noble 渠道与贵族真关联说的是同一句话");

    const badChannelUnavailable = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "渠道不符·无法获取", threshold: 1, statusIds: ["2100"], titleId: TITLE_B },
    });
    checkEqual(badChannelUnavailable.status, 409, "titleId 指向 unavailable 称号 → 409", `${badChannelUnavailable.status} / ${badChannelUnavailable.message}`);
    checkEqual(badChannelUnavailable.code, 50169, "错误码 NOBLE_TITLE_CHANNEL_INVALID（50169）");
    check(badChannelUnavailable.message.includes("无法获取"), "消息点名称号当前渠道", badChannelUnavailable.message);

    const badChannelUpgrade = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "渠道不符·升级链", threshold: 1, statusIds: ["2100"], titleId: TITLE_C },
    });
    checkEqual(badChannelUpgrade.code, 50169, "升级链称号同样不能被贵族挂（409 50169）", badChannelUpgrade.message);
    check(badChannelUpgrade.message.includes("称号升级"), "消息点名「称号升级」", badChannelUpgrade.message);

    const markNoble = await api("PATCH", `admin/titles/${TITLE_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { acquireChannel: "noble" },
    });
    checkEqual(markNoble.code, 0, "无引用称号标 noble → 200（预备位先标后挂）", markNoble.message);
    checkEqual(markNoble.data && markNoble.data.acquireChannel, "noble", "渠道回执 noble");

    const markGrant = await api("PATCH", `admin/titles/${TITLE_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { acquireChannel: "grant" },
    });
    checkEqual(markGrant.code, 0, "无引用称号从 noble 改走 → 200（自由改走，不卡死）", markGrant.message);

    const remarkNoble = await api("PATCH", `admin/titles/${TITLE_B}`, { token: adminToken, zoneId: ADMIN_ZONE, body: { acquireChannel: "noble" } });
    checkEqual(remarkNoble.code, 0, "重新标回 noble", remarkNoble.message);
    const linkTitle2 = await api("PATCH", `admin/nobles/${bronze.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { titleId: TITLE_B },
    });
    checkEqual(linkTitle2.code, 0, "贵族挂 noble 渠道称号 → 200", linkTitle2.message);
    checkEqual(linkTitle2.data && linkTitle2.data.titleId, TITLE_B, "关联已换成备用称号");

    const leaveWhileLinked = await api("PATCH", `admin/titles/${TITLE_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { acquireChannel: "upgrade" },
    });
    checkEqual(leaveWhileLinked.status, 409, "被引用的 noble 称号改走渠道 → 409", `${leaveWhileLinked.status} / ${leaveWhileLinked.message}`);
    checkEqual(leaveWhileLinked.code, 50167, "错误码 TITLE_IN_USE_BY_NOBLE（50167）");
    check(leaveWhileLinked.message.includes("贵族档"), "消息点名引用的贵族档", leaveWhileLinked.message);

    const relinkTitle1 = await api("PATCH", `admin/nobles/${bronze.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { titleId: TITLE_A },
    });
    checkEqual(relinkTitle1.code, 0, "贵族档换回称号 1（后续段按它验注入）", relinkTitle1.message);
    const resetTitle2 = await api("PATCH", `admin/titles/${TITLE_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { acquireChannel: "unavailable" },
    });
    checkEqual(resetTitle2.code, 0, "解绑后称号 2 自由改走 → 200（夹具复位）", resetTitle2.message);

    //#endregion

    //#region 二、读时现算注入

    group("二、读时现算：够档 → nobleTitles / nobleEffect / nobleDiscount；换档下一读就换");

    setRechargeTotal(dbPath, roleId, 16);
    const atBronze = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(atBronze.code, 0, "角色详情能读", atBronze.message);
    checkList(
      atBronze.data && atBronze.data.data && atBronze.data.data.nobleTitles,
      [TITLE_A],
      "额度 16 ≥ 10 → 注入青铜档的称号清单（存档文档内，与客户端读取同一落点）",
    );
    checkEqual(atBronze.data && atBronze.data.data && atBronze.data.data.nobleEffect && atBronze.data.data.nobleEffect.name, "青铜流光", "注入的特效是完整记录（客户端按它常驻播放）");
    checkEqual(atBronze.data && atBronze.data.data && atBronze.data.data.nobleDiscount, 0.9, "注入的折扣是数字倍率");
    const bronzeStatus = statuses.snapshotOf(roleId).find((entry) => entry.id === "2100");
    check(!!bronzeStatus, "额度 16 → 青铜档状态也在（永久条目与授予同一现算）", JSON.stringify(statuses.snapshotOf(roleId)));

    setRechargeTotal(dbPath, roleId, 200);
    const atGolden = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkList(
      atGolden.data && atGolden.data.data && atGolden.data.data.nobleTitles,
      [TITLE_A],
      "升到黄金档（这一档没配称号）→ 青铜称号**仍然保留**（#1993：升档不回收低档称号）",
    );
    checkEqual(atGolden.data && atGolden.data.data && atGolden.data.data.nobleEffect, undefined, "高档没配特效 → 不注入特效（特效只认最高档）");
    checkEqual(atGolden.data && atGolden.data.data && atGolden.data.data.nobleDiscount, undefined, "高档不打折 → 不注入折扣（折扣只认最高档）");
    check(statuses.snapshotOf(roleId).some((entry) => entry.id === "2101"), "黄金档状态接上（只激活最高档）");

    setRechargeTotal(dbPath, roleId, 5);
    const belowAll = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(belowAll.data && belowAll.data.data && belowAll.data.data.nobleTitles, undefined, "额度低于最低档 → 不注入任何授予");

    //#endregion

    //#region 二·五、达过的档全留（#1993）：两档各配称号 → 两个都拥有，低档称号仍可佩戴

    group("二·五、达过的档全留：两档各配称号 → 升档后两个都拥有，低档称号仍可佩戴 / 激活");

    const remarkTitle2 = await api("PATCH", `admin/titles/${TITLE_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { acquireChannel: "noble" },
    });
    checkEqual(remarkTitle2.code, 0, "称号 2 标回 noble 渠道（准备：挂到黄金档）", remarkTitle2.message);
    const linkGoldenTitle = await api("PATCH", `admin/nobles/${golden.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { titleId: TITLE_B },
    });
    checkEqual(linkGoldenTitle.code, 0, "黄金档挂称号 2（两个档位各配一个称号）", linkGoldenTitle.message);

    setRechargeTotal(dbPath, roleId, 200);
    let crossTier = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkList(
      crossTier.data && crossTier.data.data && crossTier.data.data.nobleTitles,
      [TITLE_A, TITLE_B],
      "额度过两档 → 称号清单 [1, 2]：青铜的没被黄金的顶掉（从低到高、去重）",
    );

    // 佩戴低档称号：旧实现只认最高档 → 409；#1993 起这是合法请求
    const wearLow = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "worn", level: TITLE_A, revision: crossTier.data && crossTier.data.revision },
    });
    checkEqual(wearLow.code, 0, "佩戴低档称号（贵族 1 级配的）→ 200（旧实现只认最高档会 409 20042）", wearLow.message);
    checkEqual(wearLow.data && wearLow.data.data && wearLow.data.data.titleWorn, TITLE_A, "佩戴槽落在低档称号");
    const effectiveHigh = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "effective", level: TITLE_B, revision: wearLow.data && wearLow.data.revision },
    });
    checkEqual(effectiveHigh.code, 0, "属性生效切到高档称号 → 200（两个槽位各指一档）", effectiveHigh.message);
    checkEqual(effectiveHigh.data && effectiveHigh.data.data && effectiveHigh.data.data.titleEffective, TITLE_B, "生效槽落在高档称号");

    // 反证：清单外、链上也没有的档仍然被拒（守点不是恒真）
    const wearUnreached = await api("POST", `roles/${roleId}/growth-wear`, {
      token: playerToken,
      body: { kind: "title", slot: "worn", level: GHOST_ID, revision: effectiveHigh.data && effectiveHigh.data.revision },
    });
    checkEqual(wearUnreached.status, 409, "不在授予清单也不在升级链上的档 → 409（佩戴校验没被放空）", `${wearUnreached.status} / ${wearUnreached.message}`);
    checkEqual(wearUnreached.code, 20042, "错误码 GROWTH_WEAR_INVALID（20042）");

    // 夹具复位：黄金档解绑、称号 2 改回 unavailable —— 授予是读时现算，下一读就只剩青铜那一条
    const unbindGolden = await api("PATCH", `admin/nobles/${golden.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { titleId: "" },
    });
    checkEqual(unbindGolden.code, 0, "黄金档解绑称号（夹具复位）", unbindGolden.message);
    const resetTitle2Again = await api("PATCH", `admin/titles/${TITLE_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { acquireChannel: "unavailable" },
    });
    checkEqual(resetTitle2Again.code, 0, "称号 2 改回 unavailable（夹具复位）", resetTitle2Again.message);
    crossTier = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkList(
      crossTier.data && crossTier.data.data && crossTier.data.data.nobleTitles,
      [TITLE_A],
      "改档后下一读就换：只剩青铜称号（授予读时现算、不落库）",
    );

    //#endregion

    //#region 三、折扣真实结算

    group("三、折扣真实结算：payable = max(1, floor(价 × discount))");

    const category = await api("POST", "admin/mall/categories", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "测试分类" },
    });
    checkEqual(category.code, 0, "建商城分类", category.message);
    const categoryId = category.data && category.data.id;
    const good = await api("POST", "admin/mall/goods", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { id: "gold_nugget", categoryId, price: 33 },
    });
    checkEqual(good.code, 0, "上架金元宝药品（售价 33）", good.message);

    // 新号 bag 是空数组（客户端保存时才铺满 77 格），空格放不下东西；先塞一格药品，
    // 管理端 PATCH 会把它落成 7×11 网格，后续购买堆叠到同一格
    const prepareBag = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: "gold_nugget", count: 1 }], bindGold: 1000 },
    });
    checkEqual(prepareBag.code, 0, "准备：背包塞一格金元宝 + 绑定元宝 1000", prepareBag.message);
    setRechargeTotal(dbPath, roleId, 16); // 回到青铜档（打折中）

    let detail = await api("GET", `roles/${roleId}`, { token: playerToken });
    let revision = detail.data && detail.data.revision;
    const bought = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken,
      body: { goodId: "gold_nugget", revision },
    });
    checkEqual(bought.code, 0, "9 折买 33 元宝商品", bought.message);
    // floor(33 × 0.9) = floor(29.7) = 29（floor 向玩家让利）
    checkEqual(bought.data && bought.data.consumed, 29, "回执 consumed = floor(33 × 0.9) = 29");
    detail = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(detail.data && detail.data.data && detail.data.data.bindGold, 971, "实扣 29（1000 - 29 = 971，展示价 = 实扣价）");
    checkEqual(detail.data && detail.data.revision, revision + 1, "购买推进 revision（乐观锁口径不变）");

    // 改价到 1：floor(1 × 0.9) = 0 → max(1, ·) = 1（不出现 0 元扣款）
    const reprice = await api("PATCH", "admin/mall/goods/gold_nugget", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { price: 1 },
    });
    checkEqual(reprice.code, 0, "改价 33 → 1（改完立刻生效）", reprice.message);
    revision = detail.data.revision;
    const floorCase = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken,
      body: { goodId: "gold_nugget", revision },
    });
    checkEqual(floorCase.code, 0, "9 折买 1 元宝商品", floorCase.message);
    checkEqual(floorCase.data && floorCase.data.consumed, 1, "floor(1 × 0.9) = 0 → 最低收 1（不出现 0 元扣款）");

    const noDiscountTier = await api("PATCH", `admin/nobles/${bronze.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { discount: 1 },
    });
    checkEqual(noDiscountTier.code, 0, "青铜档折扣改回 1（不打折）", noDiscountTier.message);
    revision = (await api("GET", `roles/${roleId}`, { token: playerToken })).data.revision;
    const fullPrice = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken,
      body: { goodId: "gold_nugget", revision },
    });
    checkEqual(fullPrice.code, 0, "不打折买第四件", fullPrice.message);
    checkEqual(fullPrice.data && fullPrice.data.consumed, 1, "不打折按原价扣（1）");

    //#endregion

    //#region 四、删除保护

    group("四、删除保护：被贵族档引用的称号 / 特效拒删并点名");

    const delTitle = await api("DELETE", `admin/titles/${TITLE_A}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delTitle.status, 409, "删被贵族档关联的称号 → 409", `${delTitle.status} / ${delTitle.message}`);
    checkEqual(delTitle.code, 50167, "码是 50167（称号被贵族档占用）");

    const delEffect = await api("DELETE", `admin/effects/${EFFECT_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delEffect.status, 409, "删被贵族档关联的特效 → 409", `${delEffect.status} / ${delEffect.message}`);
    checkEqual(delEffect.code, 50155, "码是 50155（特效仍被引用）");
    check(String(delEffect.message).includes("贵族档"), "409 消息点名「贵族档」", delEffect.message);

    const unbindTitle = await api("PATCH", `admin/nobles/${bronze.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { titleId: "" },
    });
    checkEqual(unbindTitle.code, 0, "解绑称号（titleId → 空串）", unbindTitle.message);
    checkEqual(unbindTitle.data && unbindTitle.data.title, null, "解绑后 title 为 null");
    const delTitleAgain = await api("DELETE", `admin/titles/${TITLE_A}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delTitleAgain.code, 0, "解绑之后称号能删", delTitleAgain.message);

    const unbindEffect = await api("PATCH", `admin/nobles/${bronze.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { effectId: "" },
    });
    checkEqual(unbindEffect.code, 0, "解绑特效（effectId → 空串）", unbindEffect.message);
    const delEffectAgain = await api("DELETE", `admin/effects/${EFFECT_ID}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(delEffectAgain.code, 0, "解绑之后特效能删", delEffectAgain.message);

    //#endregion

    finish("贵族专项 e2e 全绿（配置契约 / 渠道一致性 / 现算注入 / 折扣结算 / 删除保护）");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (app) await app.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
})();
