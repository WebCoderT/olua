#!/usr/bin/env node
/**
 * 服务端 e2e：转生（#1781 / #2073）
 *
 * 一句话规则：**第 N 转要求「累计等级」≥ 门槛**（第 N 转 = 60 × N），转完后
 * **当前等级回到 1 级**、经验清零、次数 +1；属性按**累计等级**取等级曲线
 * （1 转 1 级 = 61 级属性），**没有转生倍率**。累计等级只涨不跌，
 * 进图 / 穿戴 / 经验差 / 榜单读它。
 *
 * 这一套钉的是「两个等级别搞混」这件事的每条边：
 *
 * 一、**空表 = 转不了**：`rebirths` 一行都没有时拒绝（50156），而不是偷偷按某个出厂门槛放行
 * 二、**配置 CRUD**：新建永远 `max+1`（不接受指定次数）、门槛必须严格递增、
 *     只能从最后一转删、有玩家停在这一转时拒删（50158）
 * 三、**转生成功**：等级回 1、经验清零、次数 +1、累计等级只涨不跌
 * 四、**属性按累计等级**：1 转 1 级的属性 = 同角色 61 级的属性；改门槛不影响已转生角色
 * 五、**门槛不够**：50157，且 `details` 带 need / level（累计）；一点都没动
 * 六、**乐观锁**：重复提交同一个 revision → 20006，不会转两次
 * 七、**第二转接得上**：1 转后 1 级 = 累计 61，练回 60 级 = 累计 120，正好够门槛 120
 * 八、**重启后索引列不缩水**：`reborn` / `reborn_offset` 是转生那一刻写下的
 *
 * 数值不锁：等级属性一律用「同曲线下另一等级的角色」当基线做**差值 / 大小**断言，
 * 门槛走管理端接口现场配 —— 不写死 60 / 120 以外的数。
 *
 * 走 `dist/`，前置 `npm run build`。用法：npm run test:e2e:rebirth
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const { seedGrowthFixture, seedLevelScrolls, seedMoneyItems, withDb } = require("./lib/config-fixtures.cjs");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "rebirth-admin";

/** 夹具曲线（线性）：生命上限 = base + per × (等级 − 1)，断言里用它算差值 */
const HP_BASE = 100;
const HP_PER_LEVEL = 10;

//#region 断言小工具

let passed = 0;
let failed = 0;
const failures = [];

function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
    return true;
  }
  failed += 1;
  failures.push(label);
  console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  return false;
}

const checkEqual = (actual, expected, label) =>
  check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);

function group(title) {
  console.log(`\n▶ ${title}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

//#endregion

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startServer(dbPath) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ENTRY], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      API_PREFIX: "api",
      DB_PATH: dbPath,
      JWT_SECRET: "e2e-rebirth-secret",
      JWT_EXPIRES_IN: "1h",
      LOG_REQUESTS: "false",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  child.stdout.on("data", (chunk) => chunks.push(String(chunk)));
  child.stderr.on("data", (chunk) => chunks.push(String(chunk)));

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务进程提前退出（code=${child.exitCode}）\n${chunks.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { baseUrl, port, child, logs: () => chunks.join("") };
    } catch {
      /* 还没起来 */
    }
    await sleep(100);
  }
  throw new Error("等待服务启动超时");
}

async function stopServer(server) {
  if (server.child.exitCode === null && !server.child.signalCode) {
    server.child.kill("SIGTERM");
    await sleep(300);
    if (server.child.exitCode === null && !server.child.signalCode) server.child.kill("SIGKILL");
  }
}

/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/api/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** 业务码（与 server/src/common/constants/biz-code.ts 对齐） */
const CODE = {
  ok: 0,
  revisionConflict: 20006,
  roleKicked: 20007,
  levelScrollOutOfRange: 20025,
  rebirthNotAvailable: 50156,
  rebirthLevelNotEnough: 50157,
  rebirthInUse: 50158,
  rebirthNotFound: 50159,
  rebirthCostNotEnough: 50181,
};

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-rebirth-${Date.now()}.db`);
  // #1604：服务端启动一行配置都不写 —— 先起一次把表建出来，停服后由夹具写等级曲线，再起一次
  let server = await startServer(dbPath);
  await stopServer(server);
  // 等级曲线必须有（属性汇总没有曲线就返回 null）；上限 60 与现货口径一致
  seedGrowthFixture(dbPath, { maxLevel: 60, hpBase: HP_BASE, hpPerLevel: HP_PER_LEVEL });
  // 升级卷轴（#2047）：两卷围出「当前等级在里面、累计等级不在里面」的分叉 —— 一卷必须被拒、
  // 另一卷必须能用，服务端口径（区间按累计等级判）就钉在这两条上
  seedLevelScrolls(dbPath, [
    { id: "level_scroll_low", label: "低位卷", minLevel: 1, maxLevel: 100 },
    { id: "level_scroll_mid", label: "高位卷", minLevel: 121, maxLevel: 300 },
  ]);
  // 转生消耗：一枚货币道具 + 一个物品道具（物品 id 清单固定，e2e 直接往配置表插行）
  seedMoneyItems(dbPath, [{ id: "money_bind_100", label: "百元宝券", amount: 100 }]);
  withDb(dbPath, (db) => {
    db.prepare(
      `INSERT INTO items (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, updated_at)
       VALUES (?, ?, ?, '', '', 1, 0, 99, 0, ?)`,
    ).run("mat_rebirth_token", "material", "转生印", Date.now());
  });
  server = await startServer(dbPath);
  let baseUrl = server.baseUrl;
  try {
    //#region 准备
    group("准备：管理员、两个玩家角色（一个用来转生、一个当「同累计等级」的基线）");

    const adminReg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "rebirth_admin", password: "super-pass-1", registerCode: ADMIN_CODE },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    checkEqual(adminReg.data && adminReg.data.admin.role, "super_admin", "超级管理员已注册");

    const reg = await api(baseUrl, "POST", "auth/register", { body: { username: "rebirth_player", password: "pass1234" } });
    const token = reg.data && reg.data.token;

    const createRole = async (name) => {
      const created = await api(baseUrl, "POST", "roles", { token, body: { name, occupation: "1", sex: "1" } });
      return created.data && created.data.id;
    };
    const roleId = await createRole("转生测试");
    const baselineId = await createRole("基线测试");
    check(!!(token && roleId && baselineId), "账号与两个角色已建好", `${roleId} / ${baselineId}`);

    // 两个角色都要在线（转生接口的前置是 `online_role_id`）；先让主角色在线，
    // 基线角色只用来读 derived，不需要在线
    const selected = await api(baseUrl, "POST", `roles/${roleId}/select`, { token });
    checkEqual(selected.code, CODE.ok, "准备：主角色已选中（在线）", selected.message);

    const readRole = async () => (await api(baseUrl, "GET", `roles/${roleId}`, { token })).data;
    /**
     * 管理端详情：`derived.attributes` 是**现算**的战斗属性（读当前配置，不看存档里那份缓存）
     *
     * 用它当尺子的原因：属性按累计等级现算，存档里的 `data.maxHp` 要等下一次重算才变 ——
     * 拿存档比会测成「配置不生效」。
     */
    const readDerived = async (id) => {
      const detail = await api(baseUrl, "GET", `admin/roles/${id}`, { token: adminToken, zoneId: ADMIN_ZONE });
      return (detail.data && detail.data.derived && detail.data.derived.attributes) || null;
    };
    const patchRole = async (id, body, label) => {
      const result = await api(baseUrl, "PATCH", `admin/roles/${id}`, { token: adminToken, zoneId: ADMIN_ZONE, body });
      check(result.code === CODE.ok, `准备：${label}`, result.message);
      return result;
    };
    const createRebirth = async (body) =>
      api(baseUrl, "POST", "admin/rebirths", { token: adminToken, zoneId: ADMIN_ZONE, body });
    const listRebirths = async () => {
      const page = await api(baseUrl, "GET", "admin/rebirths", { token: adminToken, zoneId: ADMIN_ZONE });
      return (page.data && page.data.list) || [];
    };
    /** 玩家发起转生：revision 取当前那一份（乐观锁基线） */
    const rebirth = async () => {
      const role = await readRole();
      return api(baseUrl, "POST", `roles/${roleId}/rebirth`, { token, body: { revision: role.revision } });
    };
    //#endregion

    //#region 一、空表 = 转不了
    group("一、空表就是没配：转生不可用（不回落出厂门槛）");

    checkEqual((await listRebirths()).length, 0, "初始没有转生配置");
    await patchRole(roleId, { level: 60 }, "把主角色等级改成 60（当前上限）");
    const emptyTry = await rebirth();
    checkEqual(emptyTry.code, CODE.rebirthNotAvailable, "没有配置时转生被拒（50156）");
    //#endregion

    //#region 二、配置 CRUD
    group("二、转生配置：新建接在最后一转后面、门槛严格递增、只能删最后一转");

    const first = await createRebirth({ levelNeed: 60 });
    checkEqual(first.code, CODE.ok, "新建第 1 转", first.message);
    checkEqual(first.data && first.data.times, 1, "`times` 由服务端按 max+1 分配（不是入参）");
    checkEqual(first.data && first.data.label, "第 1 转", "名称缺省 = 「第 N 转」");
    checkEqual(first.data && first.data.levelNeed, 60, "门槛按入参（累计等级）");
    check(first.data && !("attrRate" in first.data), "回执里没有 attrRate（倍率已下线）", JSON.stringify(first.data));

    const tooLow = await createRebirth({ levelNeed: 60 });
    check(tooLow.code !== CODE.ok, "门槛没高于上一转 → 拒绝", tooLow.message);

    const second = await createRebirth({ levelNeed: 120 });
    checkEqual(second.code, CODE.ok, "新建第 2 转（门槛 120）", second.message);

    const patchDown = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 250 },
    });
    check(patchDown.code !== CODE.ok, "把第 1 转门槛改到高于第 2 转 → 拒绝（前后两侧都要单调）", patchDown.message);

    const patchUp = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 80 },
    });
    checkEqual(patchUp.code, CODE.ok, "把第 1 转门槛改到 80 → 允许", patchUp.message);
    checkEqual(patchUp.data && patchUp.data.levelNeed, 80, "改完就是新门槛");

    const removeMiddle = await api(baseUrl, "DELETE", "admin/rebirths/1", { token: adminToken, zoneId: ADMIN_ZONE });
    check(removeMiddle.code !== CODE.ok, "删第 1 转（不是最后一转）→ 拒绝", removeMiddle.message);

    const missing = await api(baseUrl, "PATCH", "admin/rebirths/9", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 100 },
    });
    checkEqual(missing.code, CODE.rebirthNotFound, "改不存在的转数 → 50159");
    //#endregion

    //#region 二·五、快照段（#1787：客户端弹窗的左列表靠它）
    group("二·五、配置快照带 rebirths 段（玩家侧能拉到，不用 gameConfig 权限）");

    const snapshot = await api(baseUrl, "GET", "game-config", { token });
    const snapshotRebirths = (snapshot.data && snapshot.data.rebirths) || null;
    check(Array.isArray(snapshotRebirths), "快照里有 rebirths 段（数组）", JSON.stringify(snapshotRebirths));
    const configured = await listRebirths();
    checkEqual(snapshotRebirths && snapshotRebirths.length, configured.length, "快照行数 == 管理端列表行数");
    checkEqual(snapshotRebirths && snapshotRebirths[0] && snapshotRebirths[0].times, 1, "按 times 升序，第 1 转在最前");
    checkEqual(
      snapshotRebirths && snapshotRebirths[0] && snapshotRebirths[0].levelNeed,
      configured[0] && configured[0].levelNeed,
      "门槛字段名叫 levelNeed 且等于库里的现值（与管理端同形）",
    );
    check(
      snapshotRebirths && snapshotRebirths[0] && !("attrRate" in snapshotRebirths[0]),
      "快照里没有 attrRate（倍率已下线）",
      JSON.stringify(snapshotRebirths && snapshotRebirths[0]),
    );

    // #1803：贵族档位也走同一份快照（客户端画「当前档 / 下一档 / 充值进度」用）
    const snapshotNobles = (snapshot.data && snapshot.data.nobles) || null;
    check(Array.isArray(snapshotNobles), "快照里有 nobles 段（数组）", JSON.stringify(snapshotNobles));
    //#endregion

    //#region 三、门槛不够：一点都没动
    group("三、门槛不够：50157，且等级 / 经验 / 次数一样都不许动");

    await patchRole(roleId, { exp: 12345 }, "塞一点经验（验证被拒与转生成功后的处理）");
    const beforeTurn = await readRole();
    checkEqual(beforeTurn.level, 60, "准备：转生前 60 级（累计 60）");
    checkEqual(beforeTurn.reborn, 0, "准备：转生前 0 次");

    // 门槛此刻是 80（上一段改的），角色累计只有 60
    const notEnough = await rebirth();
    checkEqual(notEnough.code, CODE.rebirthLevelNotEnough, "累计 60 < 门槛 80 → 50157");
    checkEqual(notEnough.details && notEnough.details.need, 80, "被拒时 details.need 是这一转的门槛");
    checkEqual(notEnough.details && notEnough.details.level, 60, "被拒时 details.level 是**累计**等级");
    checkEqual(notEnough.data, null, "失败回执的 data 恒为 null");
    const untouched = await readRole();
    checkEqual(untouched.level, 60, "被拒之后等级一点没动");
    checkEqual(untouched.reborn, 0, "被拒之后次数一点没动");
    check(Number(untouched.data && untouched.data.exp) === 12345, "被拒之后经验一点没动", `exp=${untouched.data && untouched.data.exp}`);
    //#endregion

    //#region 四、转生成功
    group("四、转生成功：等级回 1、经验清零、次数 +1、累计等级 = 1 + 门槛");

    const restore = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 60 },
    });
    checkEqual(restore.code, CODE.ok, "把第 1 转门槛调回 60", restore.message);

    const turned = await rebirth();
    checkEqual(turned.code, CODE.ok, "第 1 转转生成功", turned.message);
    const after = turned.data || {};
    checkEqual(after.level, 1, "转生后当前等级回到 1 级");
    checkEqual(after.levelBefore, 60, "回执带「转之前多少级」");
    checkEqual(after.levelSpent, 60, "回执带这一转的累计门槛");
    checkEqual(after.reborn, 1, "转生次数 +1");
    checkEqual(after.totalLevel, 61, "累计等级 = 1 + 60（不是 1）");
    checkEqual(Number(after.data && after.data.exp), 0, "经验清零（不清会一次连升几十级）");
    checkEqual(Number(after.data && after.data.level), 1, "存档里的 level 与列一起写（B11）");
    check(!!after.nextRebirth && after.nextRebirth.times === 2, "回执带下一转（第 2 转）", JSON.stringify(after.nextRebirth));
    check(after.rebirthRate === undefined, "回执里没有 rebirthRate（倍率已下线）", JSON.stringify(after.rebirthRate));
    //#endregion

    //#region 五、属性按累计等级
    group("五、属性按**累计等级**取曲线：1 转 1 级 = 61 级属性；改门槛不动已转生的号");

    await patchRole(baselineId, { level: 60 }, "基线角色升到 60 级");
    const baseAt60 = await readDerived(baselineId);
    const rebornAt1 = await readDerived(roleId);
    check(
      rebornAt1 && baseAt60 && rebornAt1.maxHp === baseAt60.maxHp + HP_PER_LEVEL,
      "转生后 1 级（累计 61）的血量 = 60 级基线 + 一个等级步长",
      `${rebornAt1 && rebornAt1.maxHp} vs 基线 ${baseAt60 && baseAt60.maxHp}`,
    );
    check(
      rebornAt1 && baseAt60 && rebornAt1.maxHp > baseAt60.maxHp,
      "累计等级比当前等级高：转生号的属性**高于**同级未转生号",
    );

    // 改第 1 转门槛（已转过去的号读的是历史里记下的 60，不受影响）
    await api(baseUrl, "PATCH", "admin/rebirths/1", { token: adminToken, zoneId: ADMIN_ZONE, body: { levelNeed: 70 } });
    const rebornAfterPatch = await readDerived(roleId);
    checkEqual(
      rebornAfterPatch && rebornAfterPatch.maxHp,
      rebornAt1 && rebornAt1.maxHp,
      "已转生角色的属性不随门槛改动而变（历史只增不改）",
    );
    await api(baseUrl, "PATCH", "admin/rebirths/1", { token: adminToken, zoneId: ADMIN_ZONE, body: { levelNeed: 60 } });
    //#endregion

    //#region 六、乐观锁
    group("六、乐观锁：同一个 revision 不会转两次");

    const stale = await readRole();
    const twice = await api(baseUrl, "POST", `roles/${roleId}/rebirth`, {
      token,
      body: { revision: stale.revision - 1 },
    });
    checkEqual(twice.code, CODE.revisionConflict, "拿旧 revision 再转 → 20006");
    const afterTwice = await readRole();
    checkEqual(afterTwice.reborn, 1, "仍是 1 次（重复提交没生效）");
    //#endregion

    //#region 七、删配置的两道闸
    group("七、删配置：不能从中间删、没有下一转就转不了");

    const inUse = await api(baseUrl, "DELETE", "admin/rebirths/2", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(inUse.code, CODE.ok, "第 2 转还没人转到 → 可以删", inUse.message);

    const noNext = await rebirth();
    checkEqual(noNext.code, CODE.rebirthNotAvailable, "没有第 2 转时再转 → 50156（不跳号）");

    await createRebirth({ levelNeed: 120 });
    const backAgain = await readRole();
    check(
      !!backAgain.nextRebirth && backAgain.nextRebirth.times === 2,
      "把第 2 转重新配回来，下一转又有了",
      JSON.stringify(backAgain.nextRebirth),
    );
    //#endregion

    //#region 八、第二转：台阶接得上
    group("八、第二转：1 转后练回 60 级 = 累计 120，正好够门槛");

    const secondNotEnough = await rebirth();
    checkEqual(secondNotEnough.code, CODE.rebirthLevelNotEnough, "累计 61 < 120 → 50157");
    checkEqual(secondNotEnough.details && secondNotEnough.details.level, 61, "被拒时 details.level 是累计 61");

    await patchRole(roleId, { level: 60 }, "把主角色练回 60 级（累计 120）");
    const secondTurn = await rebirth();
    checkEqual(secondTurn.code, CODE.ok, "第 2 转转生成功", secondTurn.message);
    const afterSecond = secondTurn.data || {};
    checkEqual(afterSecond.level, 1, "转生后当前等级回到 1 级");
    checkEqual(afterSecond.reborn, 2, "次数 = 2");
    checkEqual(afterSecond.totalLevel, 121, "累计等级 = 1 + 120（门槛本身就是累计值）");
    //#endregion

    //#region 九、重启后索引列不缩水
    group("九、重启：索引列是「转生那一刻写下的」，迁移只回填一次");

    await stopServer(server);
    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    const afterRestart = await readRole();
    checkEqual(afterRestart.reborn, 2, "重启后次数仍是 2");
    checkEqual(afterRestart.totalLevel, 121, "重启后累计等级仍是 121（回填没按当前配置重算）");
    checkEqual(afterRestart.level, 1, "重启后等级仍是 1");
    //#endregion

    //#region 十、升级卷轴按累计等级判
    group("十、升级卷轴：区间按**累计等级**判（当前 1 级死在低位卷、高位卷能升一级）");

    await patchRole(
      roleId,
      {
        bag: [
          { row: 0, col: 0, id: "level_scroll_low", count: 1 },
          { row: 0, col: 1, id: "level_scroll_mid", count: 1 },
        ],
      },
      "背包塞两卷（低位段 / 高位段）",
    );
    const useScrollAt = async (col) => {
      const role = await readRole();
      return api(baseUrl, "POST", `roles/${roleId}/level-scroll-use`, {
        token,
        body: { row: 0, col, revision: role.revision },
      });
    };

    const lowFail = await useScrollAt(0);
    checkEqual(lowFail.code, CODE.levelScrollOutOfRange, "低位卷（1~100）按累计 121 判 → 20025", lowFail.message);
    check(/累计 121/.test(lowFail.message || ""), "被拒文案报的是累计等级", lowFail.message);
    check(/当前 1/.test(lowFail.message || ""), "被拒文案同时报当前等级（面板上就是「1 级」）", lowFail.message);
    const afterLowFail = await readRole();
    checkEqual(afterLowFail.level, 1, "被拒之后等级没动");
    checkEqual(Number(afterLowFail.data && afterLowFail.data.level), 1, "被拒之后存档里的等级也没动");

    const midOk = await useScrollAt(1);
    checkEqual(midOk.code, CODE.ok, "高位卷（121~300）含累计 121 → 可用", midOk.message);
    checkEqual(midOk.data && midOk.data.level, 2, "用掉一卷：当前等级 1 → 2");
    checkEqual(midOk.data && midOk.data.totalLevel, 122, "累计等级跟着 +1（转生门槛不变）");
    //#endregion

    //#region 十一、终局：有玩家停在最后一转 → 拒删
    group("十一、终局：最后一转有人停着 → 拒删并说明原因");

    const lastInUse = await api(baseUrl, "DELETE", "admin/rebirths/2", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(lastInUse.code, CODE.rebirthInUse, "有玩家停在第 2 转 → 50158", lastInUse.message);
    const stillThere = await listRebirths();
    checkEqual(stillThere.length, 2, "被拒之后配置还在（没有被删半截）");

    const lastNotFound = await api(baseUrl, "DELETE", "admin/rebirths/9", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(lastNotFound.code, CODE.rebirthNotFound, "删不存在的转数 → 50159");
    //#endregion

    //#region 十二、转生费用与所需道具
    group("十二、转生费用与物品道具：独立费用字段、只认后台物品配置、不足整单拒绝、成功原子扣减");

    const costRoleId = await createRole("道具消耗测试");
    checkEqual(
      (await api(baseUrl, "POST", `roles/${costRoleId}/select`, { token })).code,
      CODE.ok,
      "道具消耗角色已选中（在线）",
    );
    const readCostRole = async () => (await api(baseUrl, "GET", `roles/${costRoleId}`, { token })).data;
    const rebirthCostRole = async () => {
      const role = await readCostRole();
      return api(baseUrl, "POST", `roles/${costRoleId}/rebirth`, { token, body: { revision: role.revision } });
    };
    // 管理端入参是带 row/col 的平表，读出口径是 6×11 二维网格（RoleDto.from 归一）
    const bagCount = (role, id) => {
      const bag = (role && role.data && role.data.bag) || [];
      const cells = [];
      for (const entry of bag) {
        if (Array.isArray(entry)) cells.push(...entry.filter(Boolean));
        else if (entry) cells.push(entry);
      }
      return cells.reduce((sum, cell) => sum + (cell && cell.id === id ? Number(cell.count) || 0 : 0), 0);
    };
    const bindGoldOf = (role) => Number(role && role.data && role.data.bindGold) || 0;
    const patchRebirth1 = (body) =>
      api(baseUrl, "PATCH", "admin/rebirths/1", { token: adminToken, zoneId: ADMIN_ZONE, body });

    const badFee = await patchRebirth1({ bindGoldCost: -1 });
    check(badFee.code !== CODE.ok, "转生费用为负 → 配置被拒", badFee.message);
    const badBindGoldKind = await patchRebirth1({ costs: [{ kind: "bindGold", id: "", count: 1 }] });
    check(badBindGoldKind.code !== CODE.ok, "清单里配绑定元宝类别 → 配置被拒", badBindGoldKind.message);
    const badMoneyKind = await patchRebirth1({ costs: [{ kind: "money", id: "money_bind_100", count: 1 }] });
    check(badMoneyKind.code !== CODE.ok, "清单里配货币道具类别 → 配置被拒", badMoneyKind.message);
    const badMoneyItem = await patchRebirth1({ costs: [{ kind: "item", id: "money_bind_100", count: 1 }] });
    check(badMoneyItem.code !== CODE.ok, "货币道具按物品道具配 → 配置被拒", badMoneyItem.message);
    const badClientOnlyItem = await patchRebirth1({ costs: [{ kind: "item", id: "cloth_1", count: 1 }] });
    check(badClientOnlyItem.code !== CODE.ok, "客户端字典有但后台物品配置没有 → 配置被拒", badClientOnlyItem.message);
    const badBlank = await patchRebirth1({ costs: [{ kind: "item", id: "", count: 1 }] });
    check(badBlank.code !== CODE.ok, "道具消耗没选道具 → 配置被拒", badBlank.message);
    const badRepeat = await patchRebirth1({
      costs: [
        { kind: "item", id: "mat_rebirth_token", count: 1 },
        { kind: "item", id: "mat_rebirth_token", count: 2 },
      ],
    });
    check(badRepeat.code !== CODE.ok, "同一物品重复配置 → 配置被拒", badRepeat.message);

    const FEE = 50;
    const COSTS = [{ kind: "item", id: "mat_rebirth_token", count: 3 }];
    const costConfigured = await patchRebirth1({ bindGoldCost: FEE, costs: COSTS });
    checkEqual(costConfigured.code, CODE.ok, "独立费用 + 物品道具一起配到第 1 转 → 允许", costConfigured.message);
    checkEqual(costConfigured.data && costConfigured.data.bindGoldCost, FEE, "回执保存了转生费用");
    checkEqual(JSON.stringify(costConfigured.data && costConfigured.data.costs), JSON.stringify(COSTS), "回执保存了完整 costs");
    const costSnapshot = await api(baseUrl, "GET", "game-config", { token });
    checkEqual(
      costSnapshot.data && costSnapshot.data.rebirths && costSnapshot.data.rebirths[0].bindGoldCost,
      FEE,
      "玩家侧快照带转生费用",
    );
    checkEqual(
      JSON.stringify(costSnapshot.data && costSnapshot.data.rebirths && costSnapshot.data.rebirths[0].costs),
      JSON.stringify(COSTS),
      "玩家侧快照也带完整 costs",
    );

    await patchRole(costRoleId, { level: 60, bindGold: 49, bag: [
      { row: 0, col: 1, id: "mat_rebirth_token", count: 3 },
    ] }, "道具角色：60 级、49 绑定元宝、物品齐备");

    const goldShort = await rebirthCostRole();
    checkEqual(goldShort.code, CODE.rebirthCostNotEnough, "转生费用差 1 → 50181", goldShort.message);
    checkEqual(goldShort.data, null, "材料不足的失败回执 data 恒为 null");
    checkEqual(goldShort.details && goldShort.details.times, 1, "details.times 指第 1 转");
    check(
      goldShort.details && goldShort.details.missing && goldShort.details.missing.length === 1 &&
        goldShort.details.missing[0].kind === "bindGold" && goldShort.details.missing[0].need === 50 &&
        goldShort.details.missing[0].have === 49,
      "details.missing 报出转生费用 需 50 / 有 49",
      JSON.stringify(goldShort.details && goldShort.details.missing),
    );
    const afterGoldShort = await readCostRole();
    checkEqual(bindGoldOf(afterGoldShort), 49, "不足时绑定元宝一分没扣");
    checkEqual(bagCount(afterGoldShort, "mat_rebirth_token"), 3, "不足时物品一件没扣");
    checkEqual(afterGoldShort.reborn, 0, "不足时转生次数没动");

    await patchRole(costRoleId, { bindGold: 50, bag: [
      { row: 0, col: 1, id: "mat_rebirth_token", count: 2 },
    ] }, "道具角色：绑定元宝补足、物品少 1");
    const itemShort = await rebirthCostRole();
    checkEqual(itemShort.code, CODE.rebirthCostNotEnough, "物品道具差 1 → 50181", itemShort.message);
    check(
      itemShort.details && itemShort.details.missing && itemShort.details.missing.length === 1 &&
        itemShort.details.missing[0].id === "mat_rebirth_token" && itemShort.details.missing[0].need === 3 &&
        itemShort.details.missing[0].have === 2,
      "details.missing 报出物品道具 需 3 / 有 2",
      JSON.stringify(itemShort.details && itemShort.details.missing),
    );
    const afterItemShort = await readCostRole();
    checkEqual(bindGoldOf(afterItemShort), 50, "物品不足时先预检，绑定元宝也没被扣");
    checkEqual(bagCount(afterItemShort, "mat_rebirth_token"), 2, "物品不足时物品也没被扣");
    checkEqual(afterItemShort.reborn, 0, "物品不足时转生次数没动");

    await patchRole(costRoleId, { bindGold: 50, bag: [
      { row: 0, col: 1, id: "mat_rebirth_token", count: 3 },
    ] }, "道具角色：费用与物品全部备齐");
    const costOk = await rebirthCostRole();
    checkEqual(costOk.code, CODE.ok, "费用与物品齐备 → 转生成功", costOk.message);
    checkEqual(costOk.data && costOk.data.reborn, 1, "转生次数 +1");
    checkEqual(bindGoldOf(costOk.data), 0, "绑定元宝扣掉 50（50 → 0）");
    checkEqual(bagCount(costOk.data, "mat_rebirth_token"), 0, "物品道具扣掉 3 个（3 → 0）");
    checkEqual(costOk.data && costOk.data.level, 1, "转生成功同时等级回到 1 级");

    const cleared = await patchRebirth1({ bindGoldCost: 0, costs: [] });
    checkEqual(cleared.code, CODE.ok, "费用与清单可清空", cleared.message);
    checkEqual(cleared.data && cleared.data.bindGoldCost, 0, "费用归 0");
    checkEqual(JSON.stringify(cleared.data && cleared.data.costs), "[]", "清单清空");
    //#endregion
  } finally {
    await stopServer(server);
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
  }

  console.log(`\n${failed === 0 ? "✅" : "FAIL："} 转生（#1781 / #2073）：${passed} 条通过 / ${failed} 条失败`);
  if (failed > 0) {
    console.log("失败项：");
    for (const item of failures) console.log(`- ${item}`);
    console.log("\n服务端日志（尾部）：");
    console.log(server.logs().split("\n").slice(-30).join("\n"));
    process.exit(1);
  }
})();
