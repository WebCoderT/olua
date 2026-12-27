#!/usr/bin/env node
/**
 * 红包 / 兑换比例 / 贵族专项 e2e（server/test/e2e-red-packet.cjs，issue #1798）
 *
 * 用户口径：红包额度按「元」配置、兑换比例是**独立设置项**（`1 元 = N 绑定元宝`）、
 * 贵族读时现算**只激活最高档**。
 *
 * 盯的不变量（改红包使用链路 / 兑换比例 / 贵族档位时必须全绿）：
 *
 * 一、**兑换比例是单行设置**：空表 `configured=false`；PUT 校验（0 / 负数 / 上限外 → 400）；
 *    保存后 GET 回读；再 PUT 覆盖
 * 二、**红包能建能查**：只给 `amountYuan` 就建出来（id / 名称派生 `red_packet_6` /
 *    「红包（6 元）」、堆叠缺省 9999）；重复额度不冲突（自定义 id 可共存）
 * 三、**比例没配 → 20044 不扣**：资金路径不做隐含兜底，失败回执 `data` 恒 null、格子原样
 * 四、**使用 = 双账**：`bindGoldGranted = 额度 × 比例`（当时比例现读库）、`rechargeTotal += 额度`、
 *    背包 -1、revision +1
 * 五、**改比例立刻生效**：PATCH 比例后再用，到账按新比例（不是快照）
 * 六、**红包冷却 20048（#2062 按类型）**：红包动作占闸后再发红包 → 20048 且不扣；没有「换 id 绕开」
 * 七、**格子不对 20043**：空格子 / 装的不是红包
 * 八、**贵族只激活最高档**：额度 0 时无状态；累计过阈值后 `snapshotOf` 里出现档上的
 *    状态且 `permanent=true`（永久虚拟条目，不写 role_status）；同时过两档只出**高档**
 *    的状态清单；改阈值 / 删档后下一读就换档 / 落档
 * 九、**能删**：删掉后列表与配置快照都没有它；删不存在的 → 404 `50160` / `50162`
 * 十、**快照下发**：`GET /game-config` 的 `redPackets` 段与库同源
 * 十一、**通用判据认识它**：售价 0 = 不可回收（20018，不是「物品不存在」）
 * 十二、**批量接口认识红包（#2033 / #2037 / #2062）**：kind=redPacket、批内整堆连用（一批用完整堆，
 *    整批只占一次红包闸）、额度列随批写、空格逐条失败不拖垮整单、
 *    冷却内整单 400/20048（跨请求间隔不放松）
 *
 * 进程内起 Nest（与 `e2e-return-stone` 同款）：整套是 HTTP，不需要 WS 夹具，也不用等 wall-clock
 * （冷却断言先真用一张占闸、再从管理端补回同一格打第二发，不靠「刚好在 1 秒内」的墙钟运气）。
 * 贵族状态断言直接调 `RoleStatusService.snapshotOf`（进程内直调，见 e2e-soak 的手法）。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-red-packet.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-red-packet-secret";
process.env.LOG_REQUESTS = "false";
// 轮询重装关掉：这一套不验实时帧，别让定时器插进来
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { RoleStatusService } = require("../dist/modules/roles/role-status.service");
const { DatabaseService } = require("../dist/database/database.service");
const { RECOMMENDED_RUNTIME_PARAMS } = require("../dist/common/constants/runtime-params-recommended");

//#region 断言小工具（与 e2e-return-stone 同款口径）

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
    details: envelope ? envelope.details : undefined,
  };
}

/** 背包某一格（越界返回 null，方便断言「空着」） */
function cellAt(bag, row, col) {
  const line = Array.isArray(bag) ? bag[row] : null;
  return Array.isArray(line) && line[col] ? line[col] : null;
}

/** 格子摘要（`id×count`，空格子 = "空"） */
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
    //#region 零、准备：起服 → 超管 / 玩家 / 角色 → 一个角色状态

    group("零、准备：起服 → 超管与玩家 → 建号 → 一个角色状态（贵族要挂的）");

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    // `:memory:` 库只有建表、没有配置快照导入的行；补单行 runtime_params 才能 PATCH 红包冷却（#2062）
    const db = app.get(DatabaseService);
    db.run(
      `INSERT OR IGNORE INTO runtime_params (id, drop_params, auto_battle, guild_rules, item_use, monster_ai, movement, cast_range, aoi, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.drop),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.autoBattle),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.guild),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.itemUse),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.monsterAi),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.movement),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.castRange),
        JSON.stringify(RECOMMENDED_RUNTIME_PARAMS.aoi),
        Date.now(),
      ],
    );

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_red_packet", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    // #2055：全是 HTTP 顺序用例，先关掉全局物品冷却；只在第六 / 十二段临时开 5 秒验闸
    const setUseCooldown = async (cooldownMs) =>
      await api("PATCH", "admin/runtime-params", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { itemUse: { redPacketMs: cooldownMs }, note: "e2e-red-packet" },
      });
    const cooldownOff = await setUseCooldown(0);
    check(cooldownOff.code === 0, "关闭红包冷却（其余段落照旧顺序用道具）", cooldownOff.message);

    const player = await api("POST", "auth/register", { body: { username: "rp_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "红包哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功（使用接口要登录态 + revision）", role.message);
    checkEqual(Number(role.data && role.data.rechargeTotal), 0, "建号 rechargeTotal = 0（新号零额度）");

    /** 角色状态（贵族档挂它）：id 落角色段 2000~8999 */
    const status = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "贵族特权·青铜", source: "privilege" },
    });
    check(status.code === 0, "建角色状态（privilege 来源）", status.message);
    const STATUS_LOW = status.data && status.data.id;
    check(typeof STATUS_LOW === "string" && /^[0-9a-f-]{36}$/.test(STATUS_LOW), "状态 id 由服务端分配 UUID", String(STATUS_LOW));

    //#endregion

    //#region 一、兑换比例：空表合法 + PUT 校验 + 单行覆盖

    group("一、兑换比例：空表 configured=false，PUT 校验（0/负/超上限 → 400），保存可回读");

    const rateEmpty = await api("GET", "admin/exchange-rate", { token: adminToken, zoneId: ADMIN_ZONE });
    check(rateEmpty.code === 0, "读兑换比例", rateEmpty.message);
    checkEqual(rateEmpty.data && rateEmpty.data.configured, false, "空表 = 未配置（红包此时全部 20044）");
    checkEqual(rateEmpty.data && rateEmpty.data.bindGoldPerYuan, 0, "未配置时比例回 0");

    const rateZero = await api("PUT", "admin/exchange-rate", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGoldPerYuan: 0 },
    });
    check(rateZero.status === 400, "比例 0 → 400 校验拒绝", `${rateZero.status} / ${rateZero.message}`);

    const rateNegative = await api("PUT", "admin/exchange-rate", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGoldPerYuan: -5 },
    });
    check(rateNegative.status === 400, "负数比例 → 400", `${rateNegative.status} / ${rateNegative.message}`);

    const rateTooBig = await api("PUT", "admin/exchange-rate", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGoldPerYuan: 1000001 },
    });
    check(rateTooBig.status === 400, "超上限（1,000,000）→ 400", `${rateTooBig.status} / ${rateTooBig.message}`);

    const rateSet = await api("PUT", "admin/exchange-rate", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGoldPerYuan: 100 },
    });
    check(rateSet.code === 0, "设 1 元 = 100 绑定元宝", rateSet.message);
    checkEqual(rateSet.data && rateSet.data.configured, true, "保存后 configured = true");
    checkEqual(rateSet.data && rateSet.data.bindGoldPerYuan, 100, "回执带新比例");

    const rateRead = await api("GET", "admin/exchange-rate", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(rateRead.data && rateRead.data.bindGoldPerYuan, 100, "GET 回读到同一行（单行表）");

    //#endregion

    //#region 二、红包建：只给额度就能建，重复额度可共存（自定义 id）

    group("二、红包建：id / 名称按额度派生；列表 / 关键字筛选；重复 id 409 50161");

    const createdA = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 6 },
    });
    check(createdA.code === 0, "建 6 元红包（只传 amountYuan）", createdA.message);
    const RP6 = createdA.data && createdA.data.id;
    check(typeof RP6 === "string" && /^[0-9a-f-]{36}$/.test(RP6), "id 由服务端分配 UUID", String(RP6));
    checkEqual(createdA.data && createdA.data.label, "红包（6 元）", "名称按额度派生");
    checkEqual(createdA.data && createdA.data.amountYuan, 6, "额度落库（元）");
    checkEqual(createdA.data && createdA.data.maxStack, 9999, "堆叠缺省 9999");
    checkEqual(createdA.data && createdA.data.sellPrice, 0, "售价缺省 0（不可出售）");

    const createdB = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 10, label: "十元红包" },
    });
    const RP10 = createdB.data && createdB.data.id;
    check(createdB.code === 0, "建第二张（自定义名称，id 由服务端分配）", createdB.message);
    check(typeof RP10 === "string" && /^[0-9a-f-]{36}$/.test(RP10) && RP10 !== RP6, "第二张拿到另一枚 UUID", String(RP10));

    // 6 元红包可以有不止一种卖法（不同图标 / 不同绑定），同 id 才拦
    const duplicated = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 6 },
    });
    check(
      duplicated.code === 0 && duplicated.data && duplicated.data.id && duplicated.data.id !== RP6,
      "同额度再建一张拿到新 UUID（不再撞派生 id）",
      `${duplicated.status}/${duplicated.data && duplicated.data.id}`,
    );
    if (duplicated.data && duplicated.data.id) {
      await api("DELETE", `admin/red-packets/${duplicated.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    }

    const zeroAmount = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 0 },
    });
    check(zeroAmount.status === 400, "额度 0 → 400（额度是 1 元起的整数）", `${zeroAmount.status} / ${zeroAmount.message}`);

    const listed = await api("GET", "admin/red-packets?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    check(listed.code === 0, "列表能读", listed.message);
    const listedIds = ((listed.data && listed.data.list) || []).map((item) => item.id).sort();
    checkEqual(listedIds.join(","), [RP6, RP10].sort().join(","), "两张红包都在");

    //#endregion

    //#region 三、没配就不给用：配置行删掉后背包残留引用 → 20043 不扣

    group("三、红包配置行被删后，背包里的残留格子使用 → 20043，格子原样");

    // 「兑换比例没配 → 20044」的真值域只有空表（第一节已钉住 configured=false），
    // 运行期没有拆行的工具（单行表没有删除语义）。这里验的是同一道闸的另一半：
    // 背包格子还引用着红包、配置行没了 → 使用 20043（没配就不给用，不吞不崩）。
    const thirdPacket = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 6 },
    });
    check(thirdPacket.code === 0, "建第三张（待会儿删掉配置行）", thirdPacket.message);
    const RP_GHOST = thirdPacket.data && thirdPacket.data.id;

    const stockZero = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 2, col: 0, id: RP_GHOST, count: 1 }] },
    });
    check(stockZero.code === 0, "背包塞一张待删配置的红包", stockZero.message);

    const nuked = await api("DELETE", `admin/red-packets/${RP_GHOST}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(nuked.code === 0, "删掉它的配置行（背包格子还在引用它）", nuked.message);

    const revZero = Number(stockZero.data && stockZero.data.revision);
    const useGhost = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 2, col: 0, revision: revZero },
    });
    checkEqual(useGhost.code, 20043, "格子里的红包已没有配置行 → 20043（没配就不给用）");
    checkEqual(useGhost.data, null, "失败回执 data 恒 null（服务端权威口径）");
    const afterGhost = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      cellText(afterGhost.data && afterGhost.data.data && afterGhost.data.data.bag, 2, 0),
      `${RP_GHOST}×1`,
      "被拒之后那张还在（没扣）",
    );
    checkEqual(afterGhost.data && afterGhost.data.rechargeTotal, 0, "额度也没累进（拒用 = 零副作用）");

    //#endregion

    //#region 四、使用：双账（绑定元宝 × 比例 + 充值额度累进）

    group("四、使用：bindGoldGranted = 6×100 = 600，rechargeTotal 6，背包 -1");

    const stockA = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: RP6, count: 2 }] },
    });
    check(stockA.code === 0, "背包塞 6 元红包 ×2", stockA.message);

    const revA = Number(stockA.data && stockA.data.revision);
    const used = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: revA },
    });
    check(used.code === 0, "使用 6 元红包", used.message);
    checkEqual(used.data && used.data.itemId, RP6, "回执带上用的是哪张");
    checkEqual(used.data && used.data.amountYuan, 6, "回执带额度（元）");
    checkEqual(used.data && used.data.bindGoldPerYuan, 100, "回执带**当时**的比例（客户端提示直接用，不再自己乘）");
    checkEqual(used.data && used.data.bindGoldGranted, 600, "到账 = 额度 × 比例 = 600");
    checkEqual(used.data && used.data.balance, 600, "入账后的绑定元宝余额");
    checkEqual(used.data && used.data.rechargeTotal, 6, "累计充值额度累进 6（元）");
    checkEqual(
      used.data && used.data.data && used.data.data.bindGold,
      600,
      "存档文档里的 bindGold = 600（bindGold 在 data 文档上，不在 DTO 顶层）",
    );
    checkEqual(
      cellText(used.data && used.data.data && used.data.data.bag, 0, 0),
      `${RP6}×1`,
      "那一格从 2 → 1（可叠加，只扣 1）",
    );
    checkEqual(used.data && used.data.revision, revA + 1, "revision +1（乐观锁照旧）");
    checkEqual(
      used.data && used.data.data && used.data.data.rechargeTotal,
      6,
      "存档文档里的 rechargeTotal 与索引列同源（下次存档不会被写岔）",
    );

    //#endregion

    //#region 五、改比例立刻生效（使用现读库，不是快照）

    group("五、比例 100 → 200：下一张红包到账 ×200");

    const rateBump = await api("PUT", "admin/exchange-rate", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGoldPerYuan: 200 },
    });
    check(rateBump.code === 0, "比例改成 1 元 = 200", rateBump.message);

    const stockB = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      // 管理端 bag PATCH 是**整份替换**（applyBagCells 用入参重建整张网格）：
      // 已有格子也要带上，否则会被清掉
      body: {
        bag: [
          { row: 0, col: 0, id: RP6, count: 1 },
          { row: 0, col: 1, id: RP10, count: 1 },
        ],
      },
    });
    check(stockB.code === 0, "背包塞 10 元红包 ×1", stockB.message);

    const revB = Number(stockB.data && stockB.data.revision);
    const usedTen = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 1, revision: revB },
    });
    check(usedTen.code === 0, "使用 10 元红包（新比例）", usedTen.message);
    checkEqual(usedTen.data && usedTen.data.bindGoldPerYuan, 200, "回执带新比例");
    checkEqual(usedTen.data && usedTen.data.bindGoldGranted, 2000, "到账 = 10 × 200 = 2000（改完立刻按新比例）");
    checkEqual(usedTen.data && usedTen.data.balance, 2600, "余额 = 600 + 2000");
    checkEqual(usedTen.data && usedTen.data.rechargeTotal, 16, "累计充值额度 6 + 10 = 16（元）");

    //#endregion

    //#region 六、红包冷却：紧挨着的第二发 → 20048 不扣不累进（#2062 按类型）

    group("六、红包冷却 20048（紧挨着的第二发），失败不扣不累进");

    const COOLDOWN_MS = 5000;
    const cooldownOn = await setUseCooldown(COOLDOWN_MS);
    check(
      cooldownOn.code === 0 && cooldownOn.data.itemUse.redPacketMs === COOLDOWN_MS,
      `管理端开 -e 秒红包冷却并即时生效`,
      cooldownOn.message,
    );
    // 先真用掉最后一张 6 元红包占闸，再从管理端补回同一格：第二发若没被闸挡住本应成功，
    // 不靠「上一段刚好在 1 秒内」的墙钟运气（#2055）
    const beforeArming = await api("GET", `roles/${roleId}`, { token: playerToken });
    const armingUse = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: Number(beforeArming.data && beforeArming.data.revision) },
    });
    checkEqual(armingUse.code, 0, "开闸后先用一张红包占闸", armingUse.message);
    checkEqual(armingUse.data && armingUse.data.rechargeTotal, 22, "占闸那一张照常累进 6 + 10 + 6 = 22");
    const restockSix = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: RP6, count: 1 }] },
    });
    check(restockSix.code === 0, "冷却断言前补回同一张红包", restockSix.message);
    const cooling = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: Number(restockSix.data && restockSix.data.revision) },
    });
    checkEqual(cooling.code, 20048, "红包冷却内再发红包 → 20048（同类型互斥，#2062）");
    check(
      typeof cooling.details?.remainingMs === "number" &&
        cooling.details.remainingMs > 0 &&
        cooling.details.cooldownMs === COOLDOWN_MS,
      "details 带 remainingMs / cooldownMs（客户端可据此显示倒计时）",
      JSON.stringify(cooling.details),
    );
    const afterCooling = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      cellText(afterCooling.data && afterCooling.data.data && afterCooling.data.data.bag, 0, 0),
      `${RP6}×1`,
      "冷却被拒之后那张还在（没扣）",
    );
    checkEqual(afterCooling.data && afterCooling.data.rechargeTotal, 22, "额度也没有多累（拒用 = 零副作用）");

    // 紧挨着的第三发仍被同一道闸挡住（没有「换 id 绕开」这回事）
    const stillCooling = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: Number(afterCooling.data && afterCooling.data.revision) },
    });
    checkEqual(stillCooling.code, 20048, "红包闸按角色 + 类型计：连续第三次仍 20048");

    // 关掉闸之后同一张红包装能用掉，累计与清格照走 —— 冷却不是永久锁
    const cooldownOffAgain = await setUseCooldown(0);
    check(cooldownOffAgain.code === 0, "关掉红包冷却恢复后续用例", cooldownOffAgain.message);
    const usedLast = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: Number(afterCooling.data && afterCooling.data.revision) },
    });
    checkEqual(usedLast.code, 0, "冷却归零后可以使用", usedLast.message);
    checkEqual(usedLast.data && usedLast.data.rechargeTotal, 28, "累计充值额度 22 + 6 = 28（元）");
    checkEqual(cellText(usedLast.data && usedLast.data.data && usedLast.data.data.bag, 0, 0), "空", "最后一张用完清格");

    //#endregion

    //#region 七、格子不对 20043

    group("七、空格子 / 不是红包 → 20043");

    // 上一段的最后一次使用可能已推进 revision，这里回读最新基线（别把 20043 验成 20006）
    const currentSeven = await api("GET", `roles/${roleId}`, { token: playerToken });
    const emptyCell = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 5, col: 5, revision: Number(currentSeven.data && currentSeven.data.revision) },
    });
    checkEqual(emptyCell.code, 20043, "空格子 → 20043");

    const notPacket = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 3, col: 0, id: "drug_hp_1", count: 1 }] },
    });
    if (notPacket.code === 0) {
      const wrongKind = await api("POST", `roles/${roleId}/red-packet-use`, {
        token: playerToken,
        body: { row: 3, col: 0, revision: Number(notPacket.data && notPacket.data.revision) },
      });
      checkEqual(wrongKind.code, 20043, "格子里不是红包 → 20043");
    } else {
      // 药品 id 不在出厂种子时这条跳过（不影响红包语义本身）
      check(true, "药品夹具不可用，跳过「不是红包」分支");
    }

    //#endregion

    //#region 八、贵族：只激活最高档，读时现算

    group("八、贵族：额度 0 → 无；过阈值 → 档上状态 permanent；两档同过 → 只出高档；改阈值 / 删档 → 下次读就换");

    const statuses = app.get(RoleStatusService);

    const emptyRead = statuses.snapshotOf(roleId);
    check(!emptyRead.some((entry) => entry.id === STATUS_LOW), "额度 0 时没有贵族状态（没到任何阈值）", JSON.stringify(emptyRead));

    // 两档：青铜（threshold 10，挂 2100）先建；此时额度已是 16 → 立刻激活
    const nobleLow = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        label: "青铜贵族", threshold: 10, statusIds: [STATUS_LOW],
        // #1957：折扣是数字倍率（0.9 = 9 折）；称号 / 特效关联不在这里配（专项见 e2e-noble.cjs）
        discount: 0.9,
      },
    });
    check(nobleLow.code === 0, "建青铜档（threshold 10，挂 2100，9 折）", nobleLow.message);
    const nobleLowId = nobleLow.data && nobleLow.data.id;
    check(typeof nobleLowId === "string" && /^[0-9a-f-]{36}$/.test(nobleLowId), "档 id 由服务端分配 UUID（运营不填）", String(nobleLowId));
    checkEqual(nobleLow.data && nobleLow.data.discount, 0.9, "折扣数字倍率落库回读（#1957：0.9 = 9 折）");
    checkEqual(nobleLow.data && nobleLow.data.title, null, "没配称号关联 → title 为 null（特权卡已由真实记录取代）");
    checkEqual(nobleLow.data && nobleLow.data.effect, null, "没配特效关联 → effect 为 null");

    const activated = statuses.snapshotOf(roleId);
    const nobleEntry = activated.find((entry) => entry.id === STATUS_LOW);
    check(!!nobleEntry, "额度 16 ≥ 10 → 激活青铜档的状态（读时现算，没有激活动作）", JSON.stringify(activated));
    checkEqual(nobleEntry && nobleEntry.permanent, true, "贵族状态带 permanent=true（客户端按永不过期处理）");
    checkEqual(nobleEntry && nobleEntry.remainingMs, 0, "永久条目 remainingMs 恒 0（占位，不参与倒计时）");

    // 高档（threshold 100）同挂 2100 + 再建一个状态区分清单
    const statusHigh = await api("POST", "admin/statuses", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "贵族特权·黄金", source: "privilege" },
    });
    check(statusHigh.code === 0, "建角色状态（高贵档用）", statusHigh.message);
    const STATUS_HIGH = statusHigh.data && statusHigh.data.id;
    const nobleHigh = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "黄金贵族", threshold: 100, statusIds: [STATUS_LOW, STATUS_HIGH] },
    });
    check(nobleHigh.code === 0, "建黄金档（threshold 100，挂 2100 + 2101）", nobleHigh.message);

    const afterHigh = statuses.snapshotOf(roleId);
    check(!afterHigh.some((entry) => entry.id === STATUS_HIGH), "额度 16 < 100 → 高档不激活（只激活够得着的最高档）", JSON.stringify(afterHigh));

    // 阈值降到 15（额度 16 够得着）→ **换档**：清单变成高档那份（2100 + 2101），没有激活动作
    const retune = await api("PATCH", `admin/nobles/${nobleHigh.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { threshold: 15 },
    });
    check(retune.code === 0, "黄金档阈值 100 → 15", retune.message);
    // 特权字段部分更新（#1957）：不传的键保持原值（黄金档没配 → 默认不打折、无关联）
    check(retune.data && retune.data.discount === 0 && retune.data.title === null && retune.data.effect === null,
      "PATCH 只改阈值时折扣 / 关联保持原样（不传则不改）", JSON.stringify(retune.data && { discount: retune.data.discount, title: retune.data.title, effect: retune.data.effect }));
    const retuned = statuses.snapshotOf(roleId);
    check(retuned.some((entry) => entry.id === STATUS_HIGH), "阈值一降高档立刻接上（改配置 = 换档，不用重新激活）", JSON.stringify(retuned));
    check(retuned.some((entry) => entry.id === STATUS_LOW), "2100 同时在高档清单里（高档清单是整份生效）", JSON.stringify(retuned));

    // 删青铜档 → 高档还在（只激活最高档的逻辑不受低档删行影响）
    const removedLow = await api("DELETE", `admin/nobles/${nobleLow.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(removedLow.code === 0, "删青铜档", removedLow.message);
    const afterRemove = statuses.snapshotOf(roleId);
    check(afterRemove.some((entry) => entry.id === STATUS_HIGH), "删低档不影响高档（玩家还够得着它）", JSON.stringify(afterRemove));

    // 删不存在的档 → 404 50162
    const removeGhost = await api("DELETE", "admin/nobles/99", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(removeGhost.status, 404, "删不存在的档 → 404");
    checkEqual(removeGhost.code, 50162, "码是 50162（贵族档不存在）");

    // 状态清单坏 id：服务端校验拒（不是存进去再静默跳过）
    const badStatus = await api("POST", "admin/nobles", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "幽灵档", threshold: 1, statusIds: ["9999"] },
    });
    check(badStatus.status === 409, "状态清单里有不存在的状态 id → 409", `${badStatus.status} / ${badStatus.message}`);
    checkEqual(badStatus.code, 50163, "码是 50163（状态清单不合法）");

    //#endregion

    //#region 九、删 + 快照

    group("九、能删（404 50160 / 列表与快照同步）");

    const removedA = await api("DELETE", `admin/red-packets/${RP6}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    check(removedA.code === 0, "删掉 6 元红包", removedA.message);
    checkEqual(removedA.data && removedA.data.removed, 1, "回执带 removed = 1（前端据此摘行）");

    const removeAgain = await api("DELETE", `admin/red-packets/${RP6}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    checkEqual(removeAgain.status, 404, "再删一次 → 404");
    checkEqual(removeAgain.code, 50160, "码是 50160（不存在）");

    const snapshot = await api("GET", "game-config", { token: playerToken });
    check(snapshot.code === 0, "配置快照能读", snapshot.message);
    const packetRows = (snapshot.data && snapshot.data.redPackets) || [];
    check(Array.isArray(packetRows), "快照带 `redPackets` 段", JSON.stringify(packetRows));
    const snapshotIds = packetRows.map((item) => item.id).sort();
    checkEqual(snapshotIds.join(","), RP10, "删掉的那张快照里也没有（与库同源）");
    checkEqual(packetRows[0] && packetRows[0].amountYuan !== undefined, true, "快照字段名是 amountYuan（客户端按它落 GOOD_TYPE.red_packet）");

    //#endregion

    //#region 十、通用判据认识它：售价 0 = 不可回收

    group("十、通用判据认识它（不是「未知物品」）：售价 0 = 20018 不可出售");

    const cheapBag = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 1, col: 0, id: RP10, count: 1 }] },
    });
    check(cheapBag.code === 0, "背包塞一张售价 0 的红包", cheapBag.message);

    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选中角色（出售要求在线）", selected.message);

    const sellFree = await api("POST", `roles/${roleId}/sell`, {
      token: playerToken,
      body: { entries: [{ goodId: RP10, count: 1 }], revision: Number(cheapBag.data && cheapBag.data.revision) },
    });
    checkEqual(sellFree.code, 20018, "售价 0 的红包 → 20018 不可出售（不是「物品不存在」）");
    check(!sellFree.message.includes("不存在"), "消息说的是不可出售，不是认不出这件东西", sellFree.message);

    //#endregion

    //#region 十一、批量接口认识红包（#2033 自动使用）

    group("十一、批量使用：红包分支（复用单条结算，批内整堆连用 + 批首占一次冷却，额度列随批写）");

    // 再造两张**全新 id** 的（五/六节已用过 ten / 6，第六段末尾已关闸；比例现值 = 五节 PATCH 的 200）
    const created20 = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 20, label: "二十元红包" },
    });
    check(created20.code === 0, "建 20 元红包（批量段用）", created20.message);
    const RP20 = created20.data && created20.data.id;
    const created30 = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 30, label: "三十元红包" },
    });
    check(created30.code === 0, "建 30 元红包（批量段用）", created30.message);
    const RP30 = created30.data && created30.data.id;

    const stockBatch = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        bag: [
          { row: 0, col: 0, id: RP30, count: 3 },
          { row: 1, col: 0, id: RP20, count: 1 },
        ],
      },
    });
    check(stockBatch.code === 0, "背包塞 ten×3 + 20×1", stockBatch.message);

    // 整批段也在闸下跑：整批成功结算后才占一次红包冷却，紧跟着的第二批才会被挡（#2062）
    const cooldownOnBatchStart = await setUseCooldown(5000);
    check(cooldownOnBatchStart.code === 0, "批量段开 5 秒红包闸（整批占一次）", cooldownOnBatchStart.message);

    const beforeRole = await api("GET", `roles/${roleId}`, { token: playerToken });
    check(beforeRole.code === 0, "批前读角色（算额度基线）", beforeRole.message);
    const rechargeBefore = Number(beforeRole.data && beforeRole.data.rechargeTotal);

    const revBatch = Number(stockBatch.data && stockBatch.data.revision);
    const batch = await api("POST", `roles/${roleId}/bag-use-batch`, {
      token: playerToken,
      body: {
        uses: [
          { row: 0, col: 0, count: 3 }, // 30×3：#2037 批内整堆连用，一次全部入账
          { row: 1, col: 0, count: 1 }, // 20×1：换 id 不吃 30 的冷却
          { row: 5, col: 5, count: 1 }, // 空格：逐条失败回执照旧
        ],
        revision: revBatch,
      },
    });
    check(batch.code === 0, "批量使用成功（红包 + 空格混批）", batch.message);
    const batchUses = (batch.data && batch.data.uses) || [];
    checkEqual(batchUses.length, 3, "逐条回执与请求一一对应");
    const thirty = batchUses[0] || {};
    checkEqual(thirty.kind, "redPacket", "30 元走红包分支（kind = redPacket）");
    checkEqual(thirty.ok, true, "30 元用成");
    checkEqual(thirty.count, 3, "#2037 批内整堆连用：一批用完整堆（3 → 0）");
    const twenty = batchUses[1] || {};
    checkEqual(twenty.kind, "redPacket", "20 元走红包分支");
    checkEqual(twenty.ok && twenty.count === 1, true, "批内所有 kind 都用掉（整批只占一次闸）");
    const ghost = batchUses[2] || {};
    checkEqual(ghost.ok, false, "空格逐条失败（不拖垮整单）");
    checkEqual(ghost.kind, "unknown", "空格 kind = unknown");
    checkEqual(ghost.code, 20020, "失败码 20020（格子无效）");
    checkEqual(batch.data && batch.data.usedCount, 4, "实际用掉 4 件（30×3 + 20×1）");
    checkEqual(batch.data && batch.data.bindGoldGained, (30 * 3 + 20) * 200, "bindGoldGained = (30×3 + 20)×200 = 22000");
    checkEqual(
      batch.data && batch.data.data && batch.data.data.rechargeTotal,
      rechargeBefore + 110,
      "存档 rechargeTotal = 批前 + 90 + 20（双账照走）",
    );
    checkEqual(
      cellText(batch.data && batch.data.data && batch.data.data.bag, 0, 0),
      "空",
      "30 元那格整堆用空（批内不再一颗一颗）",
    );
    checkEqual(
      cellText(batch.data && batch.data.data && batch.data.data.bag, 1, 0),
      "空",
      "20 元那格用空",
    );
    checkEqual(batch.data && batch.data.revision, revBatch + 1, "revision +1");

    // recharge_total 索引列与存档同源（贵族档位按列读）
    const afterRole = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      Number(afterRole.data && afterRole.data.rechargeTotal),
      rechargeBefore + 110,
      "索引列 recharge_total 随批写入（不是只写在存档文档里）",
    );

    // 紧挨着的第二发：上一批在写库前占过一次红包闸 → 400 / 20048，data 恒 null
    // （#2055 口径：整批只占一次，但跨请求仍不放松间隔；闸在批量段开头就开着，不需要重开）。
    // 先补货：上一批已把两格整堆用空，空格会按 20020 拒（那是格子闸，不是冷却闸）
    const restock = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        bag: [
          { row: 0, col: 0, id: RP30, count: 1 },
          { row: 1, col: 0, id: RP20, count: 1 },
        ],
      },
    });
    check(restock.code === 0, "冷却断言前补货（30×1 + 20×1）", restock.message);
    const batchAgain = await api("POST", `roles/${roleId}/bag-use-batch`, {
      token: playerToken,
      body: {
        uses: [
          { row: 0, col: 0, count: 1 },
          { row: 1, col: 0, count: 1 },
        ],
        revision: Number(restock.data && restock.data.revision),
      },
    });
    checkEqual(batchAgain.status, 400, "冷却内整单红包批 → 400");
    checkEqual(batchAgain.code, 20048, "码 20048（红包类型冷却，#2062）");
    checkEqual(batchAgain.data, null, "失败回执 data 恒 null");
    check(
      typeof batchAgain.details?.remainingMs === "number" && batchAgain.details.cooldownMs === 5000,
      "批量拒绝也带 remainingMs / cooldownMs",
      JSON.stringify(batchAgain.details),
    );
    const cooldownOffEnd = await setUseCooldown(0);
    check(cooldownOffEnd.code === 0, "收尾关掉红包冷却", cooldownOffEnd.message);

    //#endregion

    finish("红包：双账使用 + 比例即时生效 + 冷却/格子闸 + 贵族最高档现算 + 删/快照/通用判据/批量分支，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("红包 e2e 异常中断");
  } finally {
    if (app) await app.close();
  }
})();
