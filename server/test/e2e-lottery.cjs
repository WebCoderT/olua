#!/usr/bin/env node
/**
 * 抽奖专项 e2e（server/test/e2e-lottery.cjs，issue #1818）
 *
 * 用户口径：管理端可配**多个奖池**，奖池物品从已有物品里挑（只配权重不配概率）；
 * 玩家消耗绑定元宝抽奖（单抽 / 十连），结果由服务端权威随机并直接发放。
 *
 * 盯的不变量（改抽奖配置 / 抽奖结算链路时必须全绿）：
 *
 * 一、**池子能建能改**：id 由服务端 max+1 分配（入参没有这个字段）；缺省启用、排序排最后；
 *    物品清单校验（goodId 查不到 / 重复 → 409 50166）；PUT items **整份替换**（删行 = 拿走奖品）；
 *    列表 keyword；404 50165
 * 二、**概率是服务端算的**：chancePct = weight / Σweight，管理端与玩家侧同一口径
 * 三、**info 只下发能抽的池**：停用池不见、空池不见、drawnToday 随调用涨
 * 四、**单抽**：扣绑定元宝（每抽消耗）、奖品入包（必在清单内）、revision +1
 * 五、**十连**：逐次独立 roll 可重复，同 id 合并（Σcount ≥ 10），一次扣费 = 消耗 × 10
 * 六、**余额不足 20011 不扣不发**
 * 七、**限抽 20047**：daily_limit 配了限抽且抽满 → 拒；不扣钱；改配置立刻生效（现读库）
 * 八、**背包满 20012 整单拒绝**：一格都放不下 → 不扣钱、revision 不动（存档一个字节不动）
 * 九、**停用 / 删池 → 20046**：玩家侧立刻不可见、不可抽
 * 〇·五、**启用上限 5 个**（#2161）：建满 5 个启用池 → 第 6 个启用 409（50174）；停用池不占名额、
 *     停用改启用满额也 409；满额改已启用池的其它字段不受影响；测完清回空库，不干扰后续组
 * 十、**装备基础件抽变体**（#1286 同口径）：配基础件，roll 出的必是合法变体 id（含 p0s0 光板）
 * 十一、**行为流水**：每次成功抽奖在 event_logs 里留下 source=lottery 的 GAIN 记录
 *
 * 进程内起 Nest（与 e2e-red-packet 同款）：整套是 HTTP，不需要 WS 夹具，也不用等 wall-clock。
 * 奖品用红包（本套自建、id 确定）；装备基础件用运行时缓存直接播种合成行（空库没有出厂装备）。
 *
 * 用法：先 `npm run build`，再 `node test/e2e-lottery.cjs`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-lottery-secret";
process.env.LOG_REQUESTS = "false";
// 轮询重装关掉：这一套不验实时帧，别让定时器插进来
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { DatabaseService } = require("../dist/database/database.service");
const { applyEquipmentBases, applyEquipmentVariants } = require("../dist/common/runtime-config-cache");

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

/** 合成一件装备基础件 + 全部 15 档变体（空库没有出厂装备，直接喂运行时缓存） */
function seedSyntheticEquipment(baseId) {
  const zeroAttrs = {
    max_hp: 0,
    hp_recover: 0,
    physical_attack_min: 0,
    physical_attack_max: 0,
    magic_attack_min: 0,
    magic_attack_max: 0,
    taoist_attack_min: 0,
    taoist_attack_max: 0,
    physical_defense_min: 0,
    physical_defense_max: 0,
    magic_defense_min: 0,
    magic_defense_max: 0,
    taoist_defense_min: 0,
    taoist_defense_max: 0,
  };
  const variants = [];
  for (let prefix = 0; prefix <= 4; prefix++) {
    for (let suffix = 0; suffix <= 4; suffix++) {
      // p0s0 的 id 就是基础件本身（roll-equipment-variant 的口径），其余 14 档拼后缀
      const id = prefix === 0 && suffix === 0 ? baseId : `${baseId}_p${prefix}s${suffix}`;
      variants.push({ ...zeroAttrs, id, base_id: baseId, prefix, suffix, label: baseId, level: 1, sell_price: 1 });
    }
  }
  applyEquipmentVariants(variants);
  applyEquipmentBases([{ id: baseId, slot: "cloth", level: 1, label: baseId, occupation: "", sex: "", bind_on_drop: 0 }]);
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
    //#region 零、准备：起服 → 超管 / 玩家 / 角色

    group("零、准备：起服 → 超管与玩家 → 建号");

    app = await startApp();
    check(true, "进程内起服（realtime 入口）成功");

    const superAdmin = await api("POST", "admin/auth/register", {
      body: { username: "gm_lottery", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = superAdmin.data && superAdmin.data.token;
    check(superAdmin.code === 0 && !!adminToken, "注册超管拿到令牌", superAdmin.message);

    const player = await api("POST", "auth/register", { body: { username: "lot_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家拿到令牌", player.message);

    const role = await api("POST", "roles", {
      token: playerToken,
      body: { name: "抽奖哥", occupation: "1", sex: "1" },
    });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号成功", role.message);

    //#endregion

    //#region 准备物品与资金：红包行要在建池**之前**存在（奖池物品校验读物品总表）

    group("准备：红包行 + 兑换比例（奖池物品校验要认得出它们）");

    const packets = {};
    for (const amount of [6, 10, 100]) {
      const packet = await api("POST", "admin/red-packets", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { amountYuan: amount, label: `${amount} 元红包` },
      });
      check(packet.code === 0, `建 ${amount} 元红包`, packet.message);
      packets[amount] = packet.data && packet.data.id;
      check(typeof packets[amount] === "string" && /^[0-9a-f-]{36}$/.test(packets[amount]), `${amount} 元红包 id 由服务端分配 UUID`, String(packets[amount]));
    }
    const RP6 = packets[6];
    const RP10 = packets[10];
    const RP100 = packets[100];

    const rate = await api("PUT", "admin/exchange-rate", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGoldPerYuan: 100 },
    });
    check(rate.code === 0, "兑换比例 1 元 = 100 绑定元宝", rate.message);

    const funding = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      // PATCH 是整份替换：补一个 row3col5 的格子把网格撑成 4×6 ——
      // 不扩格的话抽奖入包一格都找不到，全变成 20012
      body: {
        bag: [
          { row: 0, col: 0, id: RP100, count: 1 },
          { row: 3, col: 5, id: RP6, count: 1 },
        ],
      },
    });
    check(funding.code === 0, "背包塞 100 元红包并把网格撑成 4×6", funding.message);

    const usedFunding = await api("POST", `roles/${roleId}/red-packet-use`, {
      token: playerToken,
      body: { row: 0, col: 0, revision: Number(funding.data && funding.data.revision) },
    });
    check(usedFunding.code === 0, "使用红包入账", usedFunding.message);
    checkEqual(usedFunding.data && usedFunding.data.balance, 10000, "余额 = 100 元 × 100 = 10000");

    const bagAfterFunding = await api("GET", `roles/${roleId}`, { token: playerToken });
    const bagBase = bagAfterFunding.data && bagAfterFunding.data.data && bagAfterFunding.data.data.bag;
    checkEqual(cellText(bagBase, 0, 0), "空", "红包已用掉（那一格空了，给抽奖留出空格）");

    //#endregion

    //#region 〇·五、启用上限 5 个（#2161）：空库起步，测完清回空库

    group("〇·五、启用上限：满 5 个后第 6 个 409（50174）；停用池不占名额、改其它字段不受限");

    // 连建 5 个启用池（默认是启用，空 items 即可 —— 名额只数 enabled，不数奖品）
    const capPools = [];
    for (let i = 1; i <= 5; i++) {
      const built = await api("POST", "admin/lottery/pools", {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body: { name: `上限池 ${i}`, costBindGold: 1 },
      });
      check(built.code === 0, `建第 ${i} 个启用池`, built.message);
      capPools.push(built.data && built.data.id);
    }
    checkEqual(new Set(capPools).size, 5, "5 个池 id 各不相同");

    // 第 6 个：默认启用 → 409 50174，且不落库（列表 total 仍是 5）
    const overCap = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "第 6 个池", costBindGold: 1 },
    });
    checkEqual(overCap.status, 409, "满 5 个后再建启用池 → 409");
    checkEqual(overCap.code, 50174, "码是 50174（启用奖池已达上限）");
    checkEqual(overCap.data, null, "失败回执 data 恒 null");
    const capList1 = await api("GET", "admin/lottery/pools?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(capList1.data && capList1.data.total, 5, "被拒的请求没落库（仍是 5 个池）");
    checkEqual(capList1.data && capList1.data.enabledCount, 5, "列表回执 enabledCount = 5（全库口径，非本页）");

    // 停用池不占名额：显式 enabled:false 能建第 6 个
    const sixth = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "备胎池", costBindGold: 1, enabled: false },
    });
    check(sixth.code === 0, "满额后建停用池（enabled:false）成功 —— 停用不占名额", sixth.message);
    const sixthId = sixth.data && sixth.data.id;
    checkEqual(sixth.data && sixth.data.enabled, false, "建出来是停用态");

    // 停用 → 启用：满额也要拒
    const turnOn = await api("PATCH", `admin/lottery/pools/${sixthId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { enabled: true },
    });
    checkEqual(turnOn.status, 409, "满额时把停用池改成启用 → 409");
    checkEqual(turnOn.code, 50174, "码是 50174");
    const sixthAfter = await api("GET", `admin/lottery/pools/${sixthId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(sixthAfter.data && sixthAfter.data.enabled, false, "被拒的改启用没落库（仍是停用）");

    // 满额时改已启用池的其它字段：不受限
    const renameAtCap = await api("PATCH", `admin/lottery/pools/${capPools[0]}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "上限池 1（改过名）", costBindGold: 2 },
    });
    check(renameAtCap.code === 0, "满额时改已启用池的名称 / 消耗不受限", renameAtCap.message);
    checkEqual(renameAtCap.data && renameAtCap.data.enabled, true, "改名不影响启用态");

    // 腾一个名额：停用其中一个，再把备胎改启用 —— 成功
    const freeOne = await api("PATCH", `admin/lottery/pools/${capPools[4]}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { enabled: false },
    });
    check(freeOne.code === 0, "停用第 5 个池腾出名额", freeOne.message);
    const turnOnAfterFree = await api("PATCH", `admin/lottery/pools/${sixthId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { enabled: true },
    });
    check(turnOnAfterFree.code === 0, "腾出名额后备胎改启用成功", turnOnAfterFree.message);
    const capList2 = await api("GET", "admin/lottery/pools?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(capList2.data && capList2.data.enabledCount, 5, "腾挪后启用数回到 5");

    // 清理：删掉这 6 个池，回到空库（后续组用干净库；id 不复用不影响断言）
    for (const poolId of [...capPools, sixthId]) {
      const removed = await api("DELETE", `admin/lottery/pools/${poolId}`, { token: adminToken, zoneId: ADMIN_ZONE });
      check(removed.code === 0, `清理上限测试池 ${poolId}`, removed.message);
    }
    const capList3 = await api("GET", "admin/lottery/pools?page=1&size=50", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(capList3.data && capList3.data.total, 0, "清回空库，后续组不受影响");
    checkEqual(capList3.data && capList3.data.enabledCount, 0, "空库启用数 = 0");

    //#endregion

    //#region 一、池子能建能改：id 服务端分配、清单校验、PUT 整份替换、列表与 404

    group("一、建池：id 自动、缺省启用、清单校验（409 50166）、PUT 整份替换");

    const createdA = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        name: "福利池",
        costBindGold: 100,
        items: [
          { goodId: RP6, weight: 3, count: 1 },
          { goodId: RP10, weight: 1, count: 1 },
        ],
      },
    });
    check(createdA.code === 0, "建福利池（cost 100，两件奖品）", createdA.message);
    const poolA = createdA.data && createdA.data.id;
    check(typeof poolA === "string" && /^[0-9a-f-]{36}$/.test(poolA), "池 id 由服务端分配 UUID", String(poolA));
    checkEqual(createdA.data && createdA.data.enabled, true, "缺省启用");
    checkEqual(createdA.data && createdA.data.dailyLimit, 0, "缺省不限抽");
    checkEqual(createdA.data && createdA.data.itemCount, 2, "物品数回 2");
    const chancesA = ((createdA.data && createdA.data.items) || []).map((item) => item.chancePct);
    checkEqual(chancesA.join(","), "75,25", "概率 = weight / Σweight（3:1 → 75% / 25%）");

    const ghost = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "幽灵池", costBindGold: 1, items: [{ goodId: randomUUID(), weight: 1, count: 1 }] },
    });
    checkEqual(ghost.status, 409, "物品 id 查不到 → 409（配了抽不出来，必须当场拦）");
    checkEqual(ghost.code, 50166, "码是 50166（奖池物品不合法）");

    const duplicated = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        name: "重复池",
        costBindGold: 1,
        items: [
          { goodId: RP6, weight: 1, count: 1 },
          { goodId: RP6, weight: 2, count: 1 },
        ],
      },
    });
    checkEqual(duplicated.status, 409, "同一池内 goodId 重复 → 409");
    checkEqual(duplicated.code, 50166, "码是 50166（重复也归物品不合法）");

    const poolB = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "限抽池", costBindGold: 10, dailyLimit: 2, items: [{ goodId: RP6, weight: 1, count: 1 }] },
    });
    check(poolB.code === 0, "建限抽池（cost 10，日限 2）", poolB.message);

    const emptyPool = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "空池", costBindGold: 1 },
    });
    check(emptyPool.code === 0, "建空池（还没配奖品，允许保存）", emptyPool.message);

    // PUT 整份替换：改权重 1:1、加 red_packet_100、拿走 red_packet_10
    const replaced = await api("PUT", `admin/lottery/pools/${poolA}/items`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        items: [
          { goodId: RP6, weight: 1, count: 1 },
          { goodId: RP100, weight: 1, count: 1 },
        ],
      },
    });
    check(replaced.code === 0, "PUT 物品清单整份替换（3:1 → 1:1，拿走 red_packet_10）", replaced.message);
    const idsReplaced = ((replaced.data && replaced.data.items) || []).map((item) => item.goodId).sort().join(",");
    checkEqual(idsReplaced, [RP6, RP100].sort().join(","), "替换后清单里只剩两件（10 元红包已被拿走）");
    const orderReplaced = ((replaced.data && replaced.data.items) || []).map((item) => item.goodId).join(",");
    checkEqual(orderReplaced, `${RP6},${RP100}`, "清单按提交顺序返回（#2051 起数组顺序 = 展示顺序）");
    const chancesReplaced = ((replaced.data && replaced.data.items) || []).map((item) => item.chancePct);
    checkEqual(chancesReplaced.join(","), "50,50", "1:1 → 概率各 50%（替换清单后概率当场重算）");

    const keywordList = await api("GET", "admin/lottery/pools?page=1&size=50&keyword=福利", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
    });
    checkEqual(keywordList.data && keywordList.data.total, 1, "关键字按名称筛（「福利」只中一个池）");

    const ghostGet = await api("GET", "admin/lottery/pools/9999", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(ghostGet.status, 404, "读不存在的池 → 404");
    checkEqual(ghostGet.code, 50165, "码是 50165（奖池不存在）");

    //#endregion

    //#region 二·五、顺序与大奖（#2051）：数组顺序 = 展示顺序，大奖可勾任意多条

    group("二·五、顺序与大奖：数组顺序落库、玩家侧同序，多枚大奖可同时勾选");

    // 权重故意与顺序错开（中间那件权重最高）：证明顺序不再被「权重降序」覆盖
    const orderPool = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        name: "顺序池",
        costBindGold: 1,
        items: [
          { goodId: RP100, weight: 1, count: 1 },
          { goodId: RP6, weight: 9, count: 1, isGrand: true },
          { goodId: RP10, weight: 1, count: 1 },
        ],
      },
    });
    check(orderPool.code === 0, "建顺序池（三件奖品，中间那件是大奖）", orderPool.message);
    const orderPoolId = orderPool.data && orderPool.data.id;
    const idsOf = (payload) => ((payload && payload.items) || []).map((item) => item.goodId).join(",");
    const grandOf = (payload) => ((payload && payload.items) || []).map((item) => (item.isGrand ? 1 : 0)).join(",");
    checkEqual(idsOf(orderPool.data), `${RP100},${RP6},${RP10}`, "新建回执按提交顺序（不再按权重降序）");
    checkEqual(grandOf(orderPool.data), "0,1,0", "只有中间那件是大奖");

    // 拖拽等价操作：把第 3 行拖到最前，同时把大奖换给它
    const reordered = await api("PUT", `admin/lottery/pools/${orderPoolId}/items`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        items: [
          { goodId: RP10, weight: 1, count: 1, isGrand: true },
          { goodId: RP100, weight: 1, count: 1 },
          { goodId: RP6, weight: 9, count: 1 },
        ],
      },
    });
    check(reordered.code === 0, "整份替换按新顺序保存", reordered.message);
    checkEqual(idsOf(reordered.data), `${RP10},${RP100},${RP6}`, "回执顺序 = 提交顺序");
    checkEqual(grandOf(reordered.data), "1,0,0", "大奖跟着搬到最后改的那一行");

    const orderDetail = await api("GET", `admin/lottery/pools/${orderPoolId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(idsOf(orderDetail.data), `${RP10},${RP100},${RP6}`, "重新读库仍是这个顺序（sort_order 真的落库）");

    // 玩家侧同序：客户端照数组顺序摆格子，服务端这张清单就是玩家看到的顺序
    const infoOrder = await api("GET", `roles/${roleId}/lottery`, { token: playerToken });
    const viewOrder = ((infoOrder.data && infoOrder.data.pools) || []).find((pool) => pool.id === orderPoolId);
    checkEqual(idsOf(viewOrder), `${RP10},${RP100},${RP6}`, "玩家侧下发顺序与管理端一致");

    // 多枚大奖：客户端展示框数量 = 勾了大奖的条目数，未勾的小奖仍按权重参与 roll
    const twoGrand = await api("PUT", `admin/lottery/pools/${orderPoolId}/items`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: {
        items: [
          { goodId: RP100, weight: 1, count: 1, isGrand: true },
          { goodId: RP6, weight: 1, count: 1, isGrand: true },
        ],
      },
    });
    checkEqual(twoGrand.code, 0, "两件都标大奖 → 成功（不再限制每池一条）");
    checkEqual(grandOf(twoGrand.data), "1,1", "回执里两枚都是大奖");
    const afterMultiGrand = await api("GET", `admin/lottery/pools/${orderPoolId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(grandOf(afterMultiGrand.data), "1,1", "重新读库仍是两枚大奖");
    const infoMultiGrand = await api("GET", `roles/${roleId}/lottery`, { token: playerToken });
    const viewMultiGrand = ((infoMultiGrand.data && infoMultiGrand.data.pools) || []).find((pool) => pool.id === orderPoolId);
    checkEqual(idsOf(viewMultiGrand), `${RP100},${RP6}`, "玩家侧 items 顺序与管理端一致");
    checkEqual(grandOf(viewMultiGrand), "1,1", "玩家侧 grandItems 只含勾为大奖的两条");
    checkEqual((viewMultiGrand && viewMultiGrand.grandItems || []).length, 2, "grandItems 长度 = 2（客户端亮两个展示框）");

    //#endregion

    //#region 三、玩家 info：只下发能抽的池，drawnToday 从 0 起

    group("三、玩家 info：空池也下发但不可抽、drawnToday = 0");

    const info = await api("GET", `roles/${roleId}/lottery`, { token: playerToken });
    check(info.code === 0, "拉奖池清单", info.message);
    const pools = (info.data && info.data.pools) || [];
    const poolIds = pools.map((pool) => pool.id);
    check(poolIds.includes(poolA) && poolIds.includes(poolB.data.id), "两个配了奖品的启用池都在", JSON.stringify(poolIds));
    check(poolIds.includes(emptyPool.data.id), "空池也下发（页签按后端数据动态生成）", JSON.stringify(poolIds));
    const viewEmpty = pools.find((pool) => pool.id === emptyPool.data.id);
    checkEqual(viewEmpty && viewEmpty.available, false, "空池 available=false（客户端置灰抽奖键）");
    const viewA = pools.find((pool) => pool.id === poolA);
    checkEqual(viewA && viewA.costBindGold, 100, "玩家侧看到每抽消耗");
    checkEqual(viewA && viewA.drawnToday, 0, "今天还没抽（drawnToday = 0）");
    const totalChance = ((viewA && viewA.items) || []).reduce((sum, item) => sum + item.chancePct, 0);
    checkEqual(totalChance, 100, "玩家侧概率合计 100%（同一口径）");

    //#endregion

    //#region 四、单抽：扣费 + 入包 + revision +1 + drawnToday 涨

    group("四、单抽：扣 100、奖品必在清单内、revision +1");

    const draw1 = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolA, count: 1 },
    });
    check(draw1.code === 0, "单抽一次", draw1.message);
    const prize1 = draw1.data && draw1.data.results && draw1.data.results[0];
    check(
      !!prize1 && [RP6, RP100].includes(prize1.goodId) && prize1.count >= 1,
      "奖品在清单内（weight 只定概率，结果随机）",
      JSON.stringify(draw1.data && draw1.data.results),
    );
    checkEqual(draw1.data && draw1.data.revision, Number(bagAfterFunding.data && bagAfterFunding.data.revision) + 1, "revision +1（服务端写档照旧）");

    const afterDraw1 = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      afterDraw1.data && afterDraw1.data.data && afterDraw1.data.data.bindGold,
      9900,
      "扣费 = 每抽消耗 100（10000 → 9900）",
    );
    const bagAfterDraw1 = afterDraw1.data && afterDraw1.data.data && afterDraw1.data.data.bag;
    const gainedCell = JSON.stringify(bagAfterDraw1).includes(prize1.goodId);
    check(gainedCell, "奖品已入包（背包里找得到它）", JSON.stringify(bagAfterDraw1).slice(0, 200));

    const infoAfter = await api("GET", `roles/${roleId}/lottery`, { token: playerToken });
    const viewAfter = ((infoAfter.data && infoAfter.data.pools) || []).find((pool) => pool.id === poolA);
    checkEqual(viewAfter && viewAfter.drawnToday, 1, "drawnToday 涨到 1");

    //#endregion

    //#region 五、余额不足 20011：不扣不发

    group("五、余额不足：cost 1000000 的池 → 20011");

    const expensive = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "天价池", costBindGold: 1000000, items: [{ goodId: RP6, weight: 1, count: 1 }] },
    });
    check(expensive.code === 0, "建天价池（每抽 100 万）", expensive.message);

    const tooPoor = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: expensive.data.id, count: 1 },
    });
    checkEqual(tooPoor.code, 20011, "绑定元宝不足 → 20011");
    checkEqual(tooPoor.data, null, "失败回执 data 恒 null");

    const afterPoor = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(afterPoor.data && afterPoor.data.data && afterPoor.data.data.bindGold, 9900, "被拒之后余额没动");

    //#endregion

    //#region 六、十连：Σcount ≥ 10、扣费 = 消耗 × 10、逐次独立可重复

    group("六、十连：合并同 id、一次扣 1000");

    const draw10 = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolA, count: 10 },
    });
    check(draw10.code === 0, "十连", draw10.message);
    const merged = (draw10.data && draw10.data.results) || [];
    const totalCount = merged.reduce((sum, item) => sum + item.count, 0);
    check(totalCount >= 10, "十连至少发 10 件（同 id 合并后可能更多？不会 —— 每件 count=1，合并后 Σ=10）", totalCount);
    checkEqual(totalCount, 10, "十连 Σcount = 10（逐次独立 roll，每份 count 1）");
    check(
      merged.every((item) => [RP6, RP100].includes(item.goodId)),
      "十连奖品全部在清单内",
      JSON.stringify(merged),
    );
    const afterDraw10 = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      afterDraw10.data && afterDraw10.data.data && afterDraw10.data.data.bindGold,
      9900 - 1000,
      "十连一次扣费 = 消耗 × 10 = 1000（8900）",
    );

    //#endregion

    //#region 七、限抽 20047：抽满拒绝、不扣钱、改配置立刻生效

    group("七、限抽：daily_limit 2 → 第 3 次 20047；调高配置立刻能再抽");

    const drawB1 = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolB.data.id, count: 1 },
    });
    check(drawB1.code === 0, "限抽池第 1 抽", drawB1.message);
    const drawB2 = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolB.data.id, count: 1 },
    });
    check(drawB2.code === 0, "限抽池第 2 抽", drawB2.message);

    const balanceBeforeFull = await api("GET", `roles/${roleId}`, { token: playerToken });
    const balanceFull = balanceBeforeFull.data && balanceBeforeFull.data.data && balanceBeforeFull.data.data.bindGold;
    const drawB3 = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolB.data.id, count: 1 },
    });
    checkEqual(drawB3.code, 20047, "第 3 抽 → 20047（今日次数已用完）");
    const afterFull = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(afterFull.data && afterFull.data.data && afterFull.data.data.bindGold, balanceFull, "被拒之后余额没动");

    const raiseLimit = await api("PATCH", `admin/lottery/pools/${poolB.data.id}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { dailyLimit: 5 },
    });
    check(raiseLimit.code === 0, "日限 2 → 5（部分更新）", raiseLimit.message);
    checkEqual(raiseLimit.data && raiseLimit.data.dailyLimit, 5, "回执带新限抽");
    const drawB4 = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolB.data.id, count: 1 },
    });
    check(drawB4.code === 0, "配置一改立刻能再抽（抽奖结算现读库）", drawB4.message);

    //#endregion

    //#region 八、背包满 20012：整单拒绝、不扣钱、revision 不动

    group("八、背包满：塞满 4×6 → 抽奖 20012，余额与 revision 都不动");

    // 把 4×6 全填成 red_packet_9（待会儿删掉配置行 = 背包里的「认不出的道具」）——
    // 奖品是 red_packet_6，既没有同 id 堆可并也没有空格，必 20012
    const ghostPacket = await api("POST", "admin/red-packets", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { amountYuan: 1, label: "占位红包" }, // 保留配置行：删了单格上限会回落 99，塞 9999 件会被管理端拒
    });
    check(ghostPacket.code === 0, "建占位红包", ghostPacket.message);
    const RP9 = ghostPacket.data && ghostPacket.data.id;
    const filledCells = [];
    for (let row = 0; row <= 3; row++) {
      for (let col = 0; col <= 5; col++) filledCells.push({ row, col, id: RP9, count: 9999 });
    }
    const fillBag = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: filledCells },
    });
    check(fillBag.code === 0, "背包 4×6 全填满（24 格）", fillBag.message);

    const revisionBeforeFullBag = Number(fillBag.data && fillBag.data.revision);
    const drawFull = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolB.data.id, count: 1 },
    });
    checkEqual(drawFull.code, 20012, "背包放不下 → 20012（整单拒绝）");
    const afterFullBag = await api("GET", `roles/${roleId}`, { token: playerToken });
    checkEqual(
      afterFullBag.data && afterFullBag.data.data && afterFullBag.data.data.bindGold,
      balanceFull - 10,
      "余额停在最后一次成功抽奖之后（20012 不扣钱）",
    );
    checkEqual(afterFullBag.data && afterFullBag.data.revision, revisionBeforeFullBag, "revision 没动（存档一个字节不动）");

    //#endregion

    //#region 九、停用 / 删池 → 20046：玩家侧立刻不可见、不可抽

    group("九、停用与删池：info 不下发、抽奖 20046");

    const disableA = await api("PATCH", `admin/lottery/pools/${poolA}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { enabled: false },
    });
    check(disableA.code === 0, "停用福利池", disableA.message);
    checkEqual(disableA.data && disableA.data.enabled, false, "回执带停用态");

    const infoDisabled = await api("GET", `roles/${roleId}/lottery`, { token: playerToken });
    const poolIdsDisabled = ((infoDisabled.data && infoDisabled.data.pools) || []).map((pool) => pool.id);
    check(!poolIdsDisabled.includes(poolA), "停用池玩家侧不可见", JSON.stringify(poolIdsDisabled));

    const drawDisabled = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolA, count: 1 },
    });
    checkEqual(drawDisabled.code, 20046, "抽停用池 → 20046（奖池不可用）");

    const removeB = await api("DELETE", `admin/lottery/pools/${poolB.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removeB.code === 0, "删限抽池", removeB.message);
    checkEqual(removeB.data && removeB.data.removed, 1, "回执带 removed = 1");
    checkEqual(removeB.data && removeB.data.removedItems, 1, "连带删掉 1 行物品");

    const drawRemoved = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: poolB.data.id, count: 1 },
    });
    checkEqual(drawRemoved.code, 20046, "抽已删的池 → 20046（玩家侧与「不存在」同一说法，不泄配置细节）");

    const removeAgain = await api("DELETE", `admin/lottery/pools/${poolB.data.id}`, { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(removeAgain.status, 404, "再删一次 → 404");
    checkEqual(removeAgain.code, 50165, "码是 50165（奖池不存在）");

    //#endregion

    //#region 十、装备基础件抽变体（#1286 同口径）

    group("十、装备基础件：roll 出的必是合法变体 id（空库播种合成装备）");

    seedSyntheticEquipment("cloth_1");
    const allowedVariants = new Set(["cloth_1"]);
    for (let prefix = 0; prefix <= 4; prefix++) {
      for (let suffix = 0; suffix <= 4; suffix++) {
        if (!(prefix === 0 && suffix === 0)) allowedVariants.add(`cloth_1_p${prefix}s${suffix}`);
      }
    }

    const equipPool = await api("POST", "admin/lottery/pools", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { name: "装备池", costBindGold: 1, items: [{ goodId: "cloth_1", weight: 1, count: 1 }] },
    });
    check(equipPool.code === 0, "建装备池（配基础件 cloth_1）", equipPool.message);

    // 先腾出一格：把背包第一行第一格清掉（PATCH 是整份替换，只回填 23 格）
    const sparseCells = filledCells.slice(1);
    const freeBag = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bag: sparseCells },
    });
    check(freeBag.code === 0, "腾出一个空格（装备每件占一格）", freeBag.message);

    const drawEquip = await api("POST", `roles/${roleId}/lottery-draw`, {
      token: playerToken,
      body: { poolId: equipPool.data.id, count: 1 },
    });
    check(drawEquip.code === 0, "抽装备基础件", drawEquip.message);
    const equipPrize = drawEquip.data && drawEquip.data.results && drawEquip.data.results[0];
    check(
      !!equipPrize && allowedVariants.has(equipPrize.goodId),
      `roll 出的 ${equipPrize && equipPrize.goodId} 是 cloth_1 的合法档位（p0s0 = 光板即基础件本身）`,
      JSON.stringify(drawEquip.data && drawEquip.data.results),
    );

    //#endregion

    //#region 十一、行为流水：event_logs 里留了 source=lottery 的 GAIN

    group("十一、行为流水：GAIN × N，detail.source = lottery");

    const db = app.get(DatabaseService);
    const rows = db.all("SELECT target, amount, detail FROM event_logs WHERE detail LIKE '%lottery%' ORDER BY id ASC");
    check(rows.length >= 4, "每次成功抽奖都留了流水（单抽 + 十连 + 限抽两抽 + 装备）", rows.length);
    const parsed = rows.map((row) => {
      let detail = {};
      try {
        detail = JSON.parse(row.detail);
      } catch {
        // 空着走下面的断言
      }
      return { target: row.target, amount: row.amount, source: detail.source };
    });
    check(parsed.every((row) => row.source === "lottery"), "流水来源都是 lottery", JSON.stringify(parsed));
    check(
      parsed.some((row) => row.target === equipPrize.goodId),
      "装备流水记的是展开后的变体 id（不是基础件）",
      JSON.stringify(parsed),
    );

    //#endregion

    finish("抽奖：配置校验 + 权威 roll + 扣费/限抽/背包满/停用删池全链路 + 变体抽档 + 流水，全部通过");
  } catch (error) {
    console.error("\n异常中断：", error);
    finish("抽奖 e2e 异常中断");
  } finally {
    if (app) await app.close();
  }
})();
