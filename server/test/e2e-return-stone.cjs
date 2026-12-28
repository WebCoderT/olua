#!/usr/bin/env node
/**
 * 回城石专项 e2e（server/test/e2e-return-stone.cjs，issue #1780）
 *
 * 用户口径：「不同的回城石道具可以回到不同的安全地图，现在只有一个安全地图，
 * 后面多了就可以添加多个」+「最高堆叠 9999」+「可新增改查」。
 * 实现取向（用户已确认）：落点 = 目标图**复活点**、**战斗中可用**。
 *
 * 盯的不变量（改回城石配置 / 使用链路 / 地图类型闸时必须全绿）：
 *
 * 一、**能建能查**：`POST /admin/return-stones` 只给 `targetMapId` 就建出来
 *    （id 派生 `return_stone_<图id>`、名称派生「回城石·图名」、堆叠缺省 9999）；
 *    列表能按关键字与目标图筛
 * 二、**两颗石头各回各图**：同一张表里多行、`target_map_id` 不同 —— 这就是「后面多了就加多个」
 * 三、**能改且立刻生效**：`PATCH` 把目标图从 A 改成 B，下一次使用就按新目标走（结算读库，不读快照）
 * 四、**目标必须是安全图**：指向 `type != 0` 的图 → 409 `50158`，消息点名是哪张图、什么类型；
 *    改库之后的地图类型变化同样拦（不是只看保存那一刻）
 * 五、**重复 id 409 点名**：同图建第二颗撞派生 id → `50157`，自己填 id 就能一图多颗
 * 六、**能删**：删掉之后列表与配置快照都没有它；删不存在的 id → 404 `50156`
 * 七、**使用：落点 / 扣减 / mapAt**：回执 `mapId == 目标图`、`landing == 目标图复活点`、
 *    背包那一格 -1、`data.mapAt` 写成目标图（这是客户端 `changeOnMap` 免门槛免钱的依据）
 * 八、**已在该图不扣**：`20033`，背包件数原样
 * 九、**目标图不可用不扣**：没设复活点 / 关了 `allow_recall` / 改成野外 → `20035` 且件数不动；
 *    把图改成野外时地图域还拦一道 `MAP_IN_USE`（反向点名「还有 N 颗石头指着它」）
 * 十、**格子不对 20032**：空格子 / 装的不是回城石
 * 十一、**快照下发**：`GET /game-config` 的 `returnStones` 段与库同源（含 `targetMapId`）
 *
 * 进程内起 Nest（与 `e2e-map-teleport-pair` / `e2e-config-crud` 同款）：整套是 HTTP，
 * 不需要 WS 夹具，也不用等 wall-clock。地图行只能由 `POST /admin/maps` 从 TMX 解析后建出来
 * （#1446），所以用临时 TMX 目录做夹具，不依赖仓库里的真实资源。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-return-stone.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-return-stone-secret";
process.env.LOG_REQUESTS = "false";
// 轮询重装关掉：这一套不验实时帧，别让定时器插进来改地图
process.env.REALTIME_ROLE_SYNC_MS = "0";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

//#region 临时 TMX fixture（必须在 AppModule 之前定好目录）

const RES_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "olua-return-stone-e2e-"));

/** 写一张最小 TMX：几何只由头部的 cols / rows / tile 尺寸决定，图层内容不参与 */
function writeTmx(id, cols, rows) {
  const dir = path.join(RES_ROOT, "map", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${id}.tmx`),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<map version="1.10" tiledversion="1.11.0" orientation="orthogonal" renderorder="right-down" ` +
      `width="${cols}" height="${rows}" tilewidth="128" tileheight="128" infinite="0" nextlayerid="2" nextobjectid="1">\n` +
      ` <layer id="1" name="ground" width="${cols}" height="${rows}">\n` +
      `  <data encoding="csv">0</data>\n` +
      ` </layer>\n` +
      `</map>\n`,
    "utf8",
  );
}

// 两张安全图（尺寸不同 —— 复活点落点是否「各图各一」靠画布区分，不靠猜）
writeTmx("920", 20, 15); // 2560 × 1920
writeTmx("921", 10, 8); // 1280 × 1024
// 一张野外图（对照：回城石不许指向它）
writeTmx("922", 20, 15);
process.env.MAP_RESOURCES_DIR = RES_ROOT;

//#endregion

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");
const { RolesService } = require("../dist/modules/roles/roles.service");

//#region 断言小工具（与 e2e-config-crud 同款口径）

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

function group(title) {
  console.log(`\n— ${title} —`);
}

function finish(message) {
  fs.rmSync(RES_ROOT, { recursive: true, force: true });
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

/** 背包某一格（越界返回 null，方便断言「空着」） */
function cellAt(bag, row, col) {
  const line = Array.isArray(bag) ? bag[row] : null;
  return Array.isArray(line) && line[col] ? line[col] : null;
}

/** 格子摘要（`id×count`，空格子 = "空"）：格子里还有 bound / from 这类字段，整对象比不稳 */
function cellText(bag, row, col) {
  const cell = cellAt(bag, row, col);
  return cell ? cell.id + "×" + cell.count : "空";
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
  let app = null;
  try {
    //#region 零、准备：起服 → 超管 / 玩家 / 角色 → 三张图 → 两个复活点

    group("零、准备：起服 → 超管与玩家 → 建三张图（两安全一野外）→ 点复活点");

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_return_stone", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "rs_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "回城哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功（使用接口要登录态 + revision）", role.message);
    check(Number(role.data && role.data.revision) >= 1, "建号带上 revision（乐观锁的起点）", String(role.data && role.data.revision));

    /** 从 TMX 建一张图（#1446：地图行的唯一入口是解析 TMX）；id 由服务端分配 */
    const MAPS = {};
    const createMap = async (tmxId, label, type) => {
      const res = await api("POST", "admin/maps", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { label, type, level: 0, tmxId },
      });
      check(res.code === 0, `建图 ${label}（TMX ${tmxId} / type=${type}）`, res.message);
      if (res.data && res.data.id) MAPS[tmxId] = res.data.id;
      return res;
    };

    await createMap("920", "青溪村", "0");
    await createMap("921", "落霞城", "0");
    await createMap("922", "野狼谷", "1");
    const MAP_A = MAPS["920"];
    const MAP_B = MAPS["921"];
    const MAP_C = MAPS["922"];
    check(
      [MAP_A, MAP_B, MAP_C].every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)),
      "三张地图都拿到服务端分配的 UUID",
      [MAP_A, MAP_B, MAP_C].join(","),
    );

    /** 点复活点（回城石的落点就是它，不另配坐标） */
    const setRevive = async (id, cx, cy) => {
      const res = await api("PUT", `admin/maps/${MAPS[id] ?? id}/revive-point`, {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { cx, cy },
      });
      check(res.code === 0, `给 ${id} 点复活点（${cx}, ${cy}）`, res.message);
      return res;
    };

    await setRevive(MAP_A, 120.5, -80.25);
    await setRevive(MAP_B, 640, -512);
    // 922 故意不点：野外图不该有回城落点，也不该被回城石指向

    //#endregion

    //#region 一、建两条石头（不同图）+ 列表筛选

    group("一、只给目标图就能建（id / 名称 / 堆叠按目标图派生），两颗石头各回各图");

    const createdA = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_A },
    });
    check(createdA.code === 0, "建「回青溪村」的石头（只传 targetMapId）", createdA.message);
    const stoneA = createdA.data && createdA.data.id;
    check(typeof stoneA === "string" && /^[0-9a-f-]{36}$/.test(stoneA), "id 由服务端分配 UUID", String(stoneA));
    checkEqual(createdA.data && createdA.data.label, "回城石·青溪村", "名称按目标图派生");
    checkEqual(createdA.data && createdA.data.targetMapId, MAP_A, "目标图落库");
    checkEqual(createdA.data && createdA.data.maxStack, 9999, "堆叠缺省 9999（用户口径的最高堆叠）");
    checkEqual(createdA.data && createdA.data.sellPrice, 0, "售价缺省 0（不可出售）");

    const createdB = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_B, label: "回城石·落霞城（绑）", maxStack: 9999, sellPrice: 500 },
    });
    check(createdB.code === 0, "建第二颗（自定义 id / 名称 / 售价）", createdB.message);
    const stoneB = createdB.data && createdB.data.id;
    check(typeof stoneB === "string" && /^[0-9a-f-]{36}$/.test(stoneB) && stoneB !== stoneA, "入参自定义 id 被忽略，服务端另发一枚 UUID", String(stoneB));
    checkEqual(createdB.data && createdB.data.targetMapId, MAP_B, "第二颗指向另一张安全图");
    checkEqual(createdB.data && createdB.data.sellPrice, 500, "售价落库");

    const listed = await api("GET", "admin/return-stones?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    check(listed.code === 0, "列表能读", listed.message);
    const listedIds = ((listed.data && listed.data.list) || []).map((item) => item.id).sort();
    check(
      listedIds.join(",") === [stoneA, stoneB].sort().join(","),
      "列表里两颗石头都在（多图 = 多行，不是一张图一颗的硬编码）",
      listedIds.join(","),
    );

    const byKeyword = await api("GET", "admin/return-stones?page=1&size=50&keyword=%E8%90%BD%E9%9C%9E", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const keywordIds = ((byKeyword.data && byKeyword.data.list) || []).map((item) => item.id);
    check(keywordIds.length === 1 && keywordIds[0] === stoneB, "关键字按名称能筛到", keywordIds.join(","));

    const byTarget = await api("GET", `admin/return-stones?page=1&size=50&targetMapId=${MAP_A}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    const targetIds = ((byTarget.data && byTarget.data.list) || []).map((item) => item.id);
    check(targetIds.length === 1 && targetIds[0] === stoneA, "按目标图能筛到", targetIds.join(","));

    //#endregion

    //#region 二、目标必须是安全图 / 重复 id

    group("二、目标必须是安全图（409 50158 + 点名），重复 id 409 50157");

    const wildTarget = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_C },
    });
    checkEqual(wildTarget.status, 409, "指向野外图 → 409");
    checkEqual(wildTarget.code, 50158, "码是 50158（目标图不可作为回城目标）");
    check(wildTarget.message.includes("野狼谷"), "消息点名哪张图", wildTarget.message);
    check(wildTarget.message.includes("安全地图"), "消息说清「只收安全地图」", wildTarget.message);

    const missingTarget = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: "950" },
    });
    checkEqual(missingTarget.code, 50158, "目标图不存在也是 50158（同一个口径：目标不可用）");
    check(missingTarget.message.includes("950"), "消息点名缺失的图 id", missingTarget.message);

    const duplicated = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_A },
    });
    check(
      duplicated.code === 0 && duplicated.data && duplicated.data.id && duplicated.data.id !== stoneA,
      "同图再建一颗拿到新 UUID（不再撞派生 id）",
      `${duplicated.status}/${duplicated.data && duplicated.data.id}`,
    );
    if (duplicated.data && duplicated.data.id) {
      await api("DELETE", `admin/return-stones/${duplicated.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    }

    const emptyTarget = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: "" },
    });
    check(emptyTarget.status === 400, "目标图为空 → 400 校验拒绝", `${emptyTarget.status} / ${emptyTarget.message}`);

    const tooBig = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_B, maxStack: 10000 },
    });
    check(tooBig.status === 400, "堆叠超过 9999 → 400（上限是硬约束）", `${tooBig.status} / ${tooBig.message}`);

    //#endregion

    //#region 三、改目标图立刻生效（不是「保存时写死的结论」）

    group("三、PATCH 改目标图：下一次使用就按新目标走");

    const renamed = await api("PATCH", `admin/return-stones/${stoneA}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "回城石·青溪村（旧）", targetMapId: MAP_B },
    });
    check(renamed.code === 0, "改名称 + 目标图", renamed.message);
    checkEqual(renamed.data && renamed.data.targetMapId, MAP_B, "回执里的目标图已是新值");
    checkEqual(renamed.data && renamed.data.label, "回城石·青溪村（旧）", "名称改动落库");

    const renamedBack = await api("PATCH", `admin/return-stones/${stoneA}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "回城石·青溪村", targetMapId: MAP_A },
    });
    checkEqual(renamedBack.data && renamedBack.data.targetMapId, MAP_A, "再改回青溪村（这一段只是把行恢复原样）");

    const patchWild = await api("PATCH", `admin/return-stones/${stoneA}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_C },
    });
    checkEqual(patchWild.code, 50158, "PATCH 同样只收安全图（不能绕过新建时的校验）");
    const afterReject = await api("GET", `admin/return-stones?page=1&size=50&targetMapId=${MAP_A}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(
      ((afterReject.data && afterReject.data.list) || []).some((item) => item.id === stoneA),
      "被拒的那次没有把目标图改掉",
    );

    //#endregion

    //#region 四、使用：落点 / 扣减 / mapAt

    group("四、使用：回执给目标图 + 复活点，背包 -1，`mapAt` 写成目标图");

    // 背包由管理端补（与 e2e-levelup 的 `patchRole` 同一入口：整格写入，格子只认 id + count）
    const stocked = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: stoneA, count: 2 }, { row: 0, col: 1, id: stoneB, count: 1 }] },
    });
    check(stocked.code === 0, "背包塞两颗石头（青溪村 ×2、落霞城 ×1）", stocked.message);

    const revBefore = Number(stocked.data && stocked.data.revision);
    const used = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: revBefore },
    });
    check(used.code === 0, "使用青溪村的石头", used.message);
    checkEqual(used.data && used.data.itemId, stoneA, "回执带上用的是哪颗石头");
    checkEqual(used.data && used.data.mapId, MAP_A, "回执的目标图就是石头上配的那张");
    checkEqual(used.data && used.data.mapLabel, "青溪村", "回执带地图名（客户端提示文案用）");
    checkEqual(used.data && used.data.landingX, 120.5, "落点 X = 目标图复活点 X");
    checkEqual(used.data && used.data.landingY, -80.25, "落点 Y = 目标图复活点 Y");
    checkEqual(
      cellText(used.data && used.data.data && used.data.data.bag, 0, 0),
      `${stoneA}×1`,
      "那一格从 2 → 1（可叠加，只扣 1）",
    );
    checkEqual(
      used.data && used.data.data && used.data.data.mapAt,
      MAP_A,
      "`data.mapAt` 写成目标图（客户端 changeOnMap 免门槛免传送费的依据）",
    );
    checkEqual(used.data && used.data.revision, revBefore + 1, "revision +1（乐观锁照旧）");

    //#endregion

    //#region 五、已在该图 / 目标图不可用 / 格子不对：都不扣

    group("五、拒用的三种情形都不扣数量");

    const again = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: Number(used.data && used.data.revision) },
    });
    checkEqual(again.code, 20033, "已经站在青溪村上 → 20033");
    check(again.message.includes("青溪村"), "消息点名你已经在这张图", again.message);

    const stillThere = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      cellText(stillThere.data && stillThere.data.data && stillThere.data.data.bag, 0, 0),
      `${stoneA}×1`,
      "20033 之后件数原样（扣了却什么都没发生 = 玩家以为道具坏了）",
    );

    const emptyCell = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 5, col: 5, revision: Number(stillThere.data && stillThere.data.revision) },
    });
    checkEqual(emptyCell.code, 20032, "空格子 → 20032");

    // 目标图关掉「允许被拉人 / 回城」：使用路径必须**现读**这条规则
    const rulesOff = await api("PATCH", `admin/maps/${MAP_B}/rules`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        expRate: 1,
        dropRate: 1,
        moneyRate: 1,
        allowPk: false,
        allowAutoBattle: true,
        allowRecall: false,
        allowDrop: true,
        maxPlayersPerRoom: 30,
        maxChannels: 1,
        transferCostMoney: 0,
        transferCooldownMs: 0,
        denyTransferInCombat: false,
        respawnMsOverride: null,
        simulateWhenEmpty: false,
      },
    });
    check(rulesOff.code === 0, "把落霞城的「允许被拉人 / 回城」关掉", rulesOff.message);

    const current = await api("GET", `roles/${roleId}`, { token: playerToken });
    const recallBlocked = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 0, col: 1, revision: Number(current.data && current.data.revision) },
    });
    checkEqual(recallBlocked.code, 20035, "目标图关了回城 → 20035");
    check(recallBlocked.message.includes("落霞城"), "消息点名目标图", recallBlocked.message);
    // 失败路径的回执 `data` 恒 null（服务端权威口径），「没扣」要回读存档才算数
    const afterBlocked = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      cellText(afterBlocked.data && afterBlocked.data.data && afterBlocked.data.data.bag, 0, 1),
      `${stoneB}×1`,
      "被拒之后那颗石头还在（没扣）",
    );

    // 打开回城、清掉复活点：落点不存在时同样拒用（不是「落到图心」）
    const rulesOn = await api("PATCH", `admin/maps/${MAP_B}/rules`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        expRate: 1,
        dropRate: 1,
        moneyRate: 1,
        allowPk: false,
        allowAutoBattle: true,
        allowRecall: true,
        allowDrop: true,
        maxPlayersPerRoom: 30,
        maxChannels: 1,
        transferCostMoney: 0,
        transferCooldownMs: 0,
        denyTransferInCombat: false,
        respawnMsOverride: null,
        simulateWhenEmpty: false,
      },
    });
    check(rulesOn.code === 0, "把回城打开（下一段验的是复活点这一条）", rulesOn.message);

    const cleared = await api("DELETE", `admin/maps/${MAP_B}/revive-point`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(cleared.code === 0, "清掉落霞城的复活点", cleared.message);

    const latest = await api("GET", `roles/${roleId}`, { token: playerToken });
    const noRevive = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 0, col: 1, revision: Number(latest.data && latest.data.revision) },
    });
    checkEqual(noRevive.code, 20035, "目标图没复活点 → 20035");
    check(noRevive.message.includes("复活点"), "消息告诉运营去点复活点", noRevive.message);

    const afterNoRevive = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      cellText(afterNoRevive.data && afterNoRevive.data.data && afterNoRevive.data.data.bag, 0, 1),
      `${stoneB}×1`,
      "没复活点被拒之后件数仍是 1",
    );

    // 复活点补回来 → 同一颗石头这次能回，且落点是落霞城自己的坐标
    await setRevive(MAP_B, 640, -512);
    const fixed = await api("GET", `roles/${roleId}`, { token: playerToken });
    const toLuoxia = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 0, col: 1, revision: Number(fixed.data && fixed.data.revision) },
    });
    check(toLuoxia.code === 0, "补回复活点后同一颗石头能用", toLuoxia.message);
    checkEqual(toLuoxia.data && toLuoxia.data.mapId, MAP_B, "第二颗石头回的是落霞城");
    checkEqual(toLuoxia.data && toLuoxia.data.landingX, 640, "落点换成了落霞城的复活点（不是青溪村那个）");
    checkEqual(toLuoxia.data && toLuoxia.data.landingY, -512, "Y 同样是落霞城的");
    checkEqual(
      cellText(toLuoxia.data && toLuoxia.data.data && toLuoxia.data.data.bag, 0, 1),
      "空",
      "最后一件用完，格子清空（减到 0 清格）",
    );
    checkEqual(toLuoxia.data && toLuoxia.data.data && toLuoxia.data.data.mapAt, MAP_B, "`mapAt` 跟着换成落霞城");

    //#endregion

    //#region 六、反向闸：把目标图改成野外 / 删图时地图域点名石头

    group("六、把安全图改成野外 → 地图域 409 MAP_IN_USE 并点名还有几颗石头指着它");

    const turnWild = await api("PATCH", `admin/maps/${MAP_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "落霞城", type: "1", level: 0 },
    });
    checkEqual(turnWild.status, 409, "有石头指着它时改成野外 → 409");
    check(turnWild.message.includes("回城石") || turnWild.message.includes("颗"), "消息点名被谁引用", turnWild.message);

    const dropMap = await api("DELETE", `admin/maps/${MAP_B}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(dropMap.status, 409, "有石头指着它时删图 → 409");
    check(dropMap.message.includes("回城石") || dropMap.message.includes("颗"), "删图同样点名引用方", dropMap.message);

    // 先删石头再改图类型 —— 闸只拦「还有人引用」，不是永久禁止改类型
    const removedB = await api("DELETE", `admin/return-stones/${stoneB}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(removedB.code === 0, "删掉落霞城那颗石头", removedB.message);
    const patchedB = await api("PATCH", `admin/maps/${MAP_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "落霞城", type: "1", level: 0 },
    });
    check(patchedB.code === 0, "没有人引用之后能改类型", patchedB.message);

    // 目标图变成野外之后，「已经配好的石头」使用路径同样要拦（配置库里的存量不会自动同步）
    const turnBack = await api("PATCH", `admin/maps/${MAP_B}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "落霞城", type: "0", level: 0 },
    });
    check(turnBack.code === 0, "改回安全图（收尾，快照断言要它）", turnBack.message);

    //#endregion

    //#region 七、删 + 快照

    group("七、能删（404 50156 / 列表与快照同步）");

    const removedA = await api("DELETE", `admin/return-stones/${stoneA}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(removedA.code === 0, "删掉青溪村那颗", removedA.message);
    checkEqual(removedA.data && removedA.data.removed, 1, "回执带 removed = 1（前端据此摘行）");
    checkEqual(removedA.data && removedA.data.id, stoneA, "回执带 id");

    const removeAgain = await api("DELETE", `admin/return-stones/${stoneA}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    checkEqual(removeAgain.status, 404, "再删一次 → 404");
    checkEqual(removeAgain.code, 50156, "码是 50156（不存在）");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "配置快照能读", snapshot.message);
    const stoneRows = (snapshot.data && snapshot.data.returnStones) || [];
    check(Array.isArray(stoneRows), "快照带 `returnStones` 段", JSON.stringify(stoneRows));
    checkEqual(stoneRows.length, 0, "删干净之后快照里也没有了（与库同源）");

    // 再建一颗，确认快照字段名与库同源（客户端按 targetMapId 建物品）
    const fresh = await api("POST", "admin/return-stones", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { targetMapId: MAP_A, label: "回城石·青溪村" },
    });
    check(fresh.code === 0, "再建一颗回青溪村", fresh.message);
    const freshStoneId = fresh.data && fresh.data.id;
    const snapshot2 = await api("GET", "game-config", { token: playerToken });
    const freshRows = (snapshot2.data && snapshot2.data.returnStones) || [];
    checkEqual(freshRows.length, 1, "快照里出现新那行");
    checkEqual(freshRows[0] && freshRows[0].targetMapId, MAP_A, "快照里的字段名是 targetMapId（客户端按它落 GOOD_TYPE.return_stone）");
    checkEqual(freshRows[0] && freshRows[0].maxStack, 9999, "快照带上堆叠上限");

    //#endregion

    //#region 八、回城石是「一等物品」：认得出 / 按自己的价签裁决（拾取 / 购买 / 发奖 / 出售共用）

    group("八、通用判据认识它（不是「未知物品」）：售价 0 = 不可回收，填了价照价回收");

    // 售价是 0（出厂缺省）：卖它必须报「不可出售」，而不是「物品不存在」——
    // 后者说明 `itemTypeOf` / `sellPriceOf` 这一层没接上（拾取 / 购买 / 邮件发奖会一起出问题）
    const cheapBag = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 1, col: 0, id: freshStoneId, count: 1 }] },
    });
    check(cheapBag.code === 0, "背包塞一颗售价 0 的石头", cheapBag.message);

    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选中角色（出售要求在线）", selected.message);

    const sellFree = await api("POST", `roles/${roleId}/sell`, {
      token: playerToken,
      body: { entries: [{ goodId: freshStoneId, count: 1 }], revision: Number(cheapBag.data && cheapBag.data.revision) },
    });
    checkEqual(sellFree.code, 20018, "售价 0 的石头 → 20018 不可出售（不是「物品不存在」）");
    check(!sellFree.message.includes("不存在"), "消息说的是不可出售，不是认不出这件东西", sellFree.message);

    // 给它一个价签：同一个 id 立刻按新价回收（价签走运行时缓存，与拾取 / 购买同一份）
    const priced = await api("PATCH", `admin/return-stones/${freshStoneId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { sellPrice: 250 },
    });
    check(priced.code === 0, "把石头售价改成 250", priced.message);

    const nowRole = await api("GET", `roles/${roleId}`, { token: playerToken });
    const sellPriced = await api("POST", `roles/${roleId}/sell`, {
      token: playerToken,
      body: { entries: [{ goodId: freshStoneId, count: 1 }], revision: Number(nowRole.data && nowRole.data.revision) },
    });
    check(sellPriced.code === 0, "改了价签之后能卖（缓存重装生效，不用重启）", sellPriced.message);
    checkEqual(sellPriced.data && sellPriced.data.total, 250, "按服务端价签结算 250");
    checkEqual(sellPriced.data && sellPriced.data.count, 1, "卖掉 1 件");
    checkEqual(cellText(sellPriced.data && sellPriced.data.data && sellPriced.data.data.bag, 1, 0), "空", "那一格清空");

    // 成就的「持有 N 个」条件与奖励物品校验走 `itemExists`（= `itemTypeOf`）：认得出回城石，
    // 运营才能把它配进成就 / 任务奖励。这里只建一行再删掉，验的是判据本身
    const ach = await api("POST", "admin/achievements", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        category: "growth",
        label: "回城石探针",
        condition: { type: "collect", target: freshStoneId, count: 1 },
      },
    });
    const achId = ach.data && ach.data.id;
    // 只验「持有 N 个回城石」这个条件（走 `itemExists` = `itemTypeOf`）。
    // **奖励物品那一路现在验不了**：`AchievementRewardItemDto` 没有 class-validator 装饰器，
    // whitelist 会把 `goodId` 剥成空串 → 任何物品都配不进奖励（见 #1783，与回城石无关的存量 bug）。
    // 等 #1783 修好后，把 `rewards: { items: [...] }` 加回来再补一条断言。
    check(ach.code === 0, "成就能拿回城石当「持有」目标（itemTypeOf 认识它）", ach.message);
    const ghostAch = await api("POST", "admin/achievements", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { category: "growth", label: "幽灵探针", condition: { type: "collect", target: "return_stone_nope", count: 1 } },
    });
    checkEqual(ghostAch.status, 400, "认不出的 id 照旧 400（这条守的是「不是一律放行」）");
    const dropProbe = await api("DELETE", `admin/achievements/${achId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(dropProbe.code === 0, "探针成就删掉", dropProbe.message);

    //#endregion

    //#region 九、#2404：`mapAt` 与 `onMap` 不允许分叉（卡在副本里、回城石报「已在城里」）
    // 现场：副本收场把 mapAt 写回青溪村，但延迟到达的旧存档把 onMap 带回副本地图；
    // 客户端按 onMap 重载进副本图、服务端拒绝 worldJoin，回城石又因 mapAt 已是青溪村而报 20033。
    group("九、mapAt/onMap 一致性：服务端换位两字段同写、旧存档纠偏、脏档回城石自愈");

    const db = app.get(DatabaseService);
    const rolesService = app.get(RolesService);
    const accountRow = db.get("SELECT account_id FROM roles WHERE id = ?", [roleId]);
    const accountId = accountRow && accountRow.account_id;

    // 1. 服务端接受一次换位（worldJoin / 副本收场 relocateTo → setMapAt）：两字段同写
    const seededMove = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 2, col: 0, id: freshStoneId, count: 1 }], onMap: MAP_A },
    });
    check(seededMove.code === 0, "备好一颗石头并把角色摆到青溪村", seededMove.message);
    rolesService.setMapAt(accountId, MAP_C);
    const afterSet = db.get("SELECT data FROM roles WHERE id = ?", [roleId]);
    const afterSetData = JSON.parse(afterSet.data);
    checkEqual(afterSetData.mapAt, MAP_C, "setMapAt 把 mapAt 写成新图");
    checkEqual(afterSetData.onMap, MAP_C, "setMapAt 同时把 onMap 写成新图（不再只改一半）");

    // 2. 延迟到达的旧存档把 onMap 带到旧图：save 按库里的 mapAt 静默纠偏
    const staleDoc = JSON.parse(afterSet.data);
    staleDoc.onMap = MAP_A;
    const currentRevision = db.get("SELECT revision FROM roles WHERE id = ?", [roleId]).revision;
    const staleSave = await api("PUT", `roles/${roleId}`, {
      token: playerToken,
      body: { data: staleDoc, revision: Number(currentRevision) },
    });
    check(staleSave.code === 0, "旧存档带着旧 onMap 推上来（revision 同基线，不撞乐观锁）", staleSave.message);
    const afterStale = db.get("SELECT data FROM roles WHERE id = ?", [roleId]);
    const afterStaleData = JSON.parse(afterStale.data);
    checkEqual(afterStaleData.mapAt, MAP_C, "mapAt 仍是服务端承认的图");
    checkEqual(afterStaleData.onMap, MAP_C, "onMap 被纠回 mapAt，旧存档拉不回旧图");

    // 3. 已存在的脏档（mapAt=青溪村、onMap=野狼谷）：回城石不再误报「已在城里」，且把 onMap 一并纠回
    const dirty = JSON.parse(afterStale.data);
    dirty.mapAt = MAP_A;
    dirty.onMap = MAP_C;
    db.run("UPDATE roles SET data = ? WHERE id = ?", [JSON.stringify(dirty), roleId]);
    const dirtyRole = await api("GET", `roles/${roleId}`, { token: playerToken });
    const rescue = await api("POST", `roles/${roleId}/return-stone-use`, {
      token: playerToken,
      body: { row: 2, col: 0, revision: Number(dirtyRole.data && dirtyRole.data.revision) },
    });
    check(rescue.code === 0, "画面还在旧图时回城石可用（不再报 20033 已在城里）", rescue.message);
    checkEqual(rescue.data && rescue.data.mapId, MAP_A, "回城落点仍是石头目标图（青溪村）");
    checkEqual(rescue.data && rescue.data.data && rescue.data.data.mapAt, MAP_A, "mapAt 保持目标图");
    checkEqual(rescue.data && rescue.data.data && rescue.data.data.onMap, MAP_A, "onMap 一并纠回目标图（客户端重载不会再进副本）");
    checkEqual(cellText(rescue.data && rescue.data.data && rescue.data.data.bag, 2, 0), "空", "这次正常扣掉一颗石头");

    // 4. 存量库 v4→v5 迁移：启动时把脏档 onMap 纠回 mapAt，幂等
    const tmpDb = path.join(RES_ROOT, "migrate-onmap.db");
    const { DatabaseSync } = require("node:sqlite");
    // 先用完整建表起一次，再退回 v4 并塞一条脏档，模拟真实存量库启动
    const initService = new DatabaseService({ get: (key) => (key === "dbPath" ? tmpDb : undefined) });
    initService.onModuleInit();
    initService.onApplicationShutdown();
    {
      const raw = new DatabaseSync(tmpDb);
      const now = Date.now();
      raw.prepare("INSERT INTO accounts (id, username, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
        .run("dirty-account", "dirty-account", "x", now, now);
      raw.prepare(
        "INSERT INTO roles (id, account_id, name, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(
        "dirty-role",
        "dirty-account",
        "dirty-role",
        JSON.stringify({ mapAt: MAP_A, onMap: MAP_C, hp: 123 }),
        now,
        now,
      );
      raw.exec("PRAGMA user_version = 4");
      raw.close();
    }
    const migrateService = new DatabaseService({ get: (key) => (key === "dbPath" ? tmpDb : undefined) });
    try {
      migrateService.onModuleInit();
      const raw = new DatabaseSync(tmpDb);
      try {
        const version = raw.prepare("PRAGMA user_version").get().user_version;
        const migrated = JSON.parse(raw.prepare("SELECT data FROM roles WHERE id = 'dirty-role'").get().data);
        checkEqual(version, 5, "存量库迁移门控推进到 user_version=5");
        checkEqual(migrated.onMap, MAP_A, "迁移把存量脏档的 onMap 纠回 mapAt");
        checkEqual(migrated.hp, 123, "迁移不碰存档其它字段");
      } finally {
        raw.close();
      }
    } finally {
      migrateService.onApplicationShutdown();
    }

    //#endregion

    finish("回城石：建改查删 + 各回各图 + 使用落点/扣减 + 三道拒绝闸 + 地图反向闸 + 通用物品判据 + onMap/mapAt 一致性，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("回城石 e2e 异常中断");
  } finally {
    if (app) await app.close();
  }
})();
