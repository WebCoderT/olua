#!/usr/bin/env node
/**
 * 服务端 e2e：转生（#1781）
 *
 * 一句话规则：**第 N 转要求「当前等级」≥ 门槛**，转完 `等级 -= 门槛`（下限 1）、
 * 经验清零、次数 +1、等级曲线那一份属性乘 `attr_rate`；而**累计等级**
 * （当前等级 + 历次扣掉的）不变，进图 / 穿戴 / 经验差 / 榜单读它。
 *
 * 这一套钉的是「两个等级别搞混」这件事的每条边：
 *
 * 一、**空表 = 转不了**：`rebirths` 一行都没有时拒绝（50156），而不是偷偷按某个出厂门槛放行
 * 二、**配置 CRUD**：新建永远 `max+1`（不接受指定次数）、门槛必须严格递增、
 *     只能从最后一转删、有玩家停在这一转时拒删（50158）
 * 三、**转生成功**：等级掉到 `旧 − 门槛`、经验清零、次数 +1、累计等级不变
 * 四、**倍率只乘等级那一份**：同等级的两个角色，转过一次的那个 `derived` 正好是另一个的
 *     `attr_rate` 倍；把 `attr_rate` 改成 4 之后**立刻**变成 4 倍（读的是当前配置不是历史）
 * 五、**门槛不够**：50157，且 `data` 带 need / level；**一点都没动**（等级 / 经验 / 次数）
 * 六、**乐观锁**：重复提交同一个 revision → 20006，不会转两次
 * 七、**重启后索引列不缩水**：`reborn` / `reborn_offset` 是「转生那一刻写下的」，重启迁移
 *     只回填一次，不许按当前配置重算（运营改过门槛之后就对不上了）
 *
 * 数值不锁：等级属性一律用「同等级未转生的那个角色」当基线做比例断言，
 * 门槛 / 倍率走管理端接口现场配 —— 不写死 1000 / 2 这类数。
 *
 * 走 `dist/`，前置 `npm run build`。用法：npm run test:e2e:rebirth
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const { seedGrowthFixture, seedLevelScrolls } = require("./lib/config-fixtures.cjs");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "rebirth-admin";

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
};

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-rebirth-${Date.now()}.db`);
  // #1604：服务端启动一行配置都不写 —— 先起一次把表建出来，停服后由夹具写等级曲线，再起一次
  let server = await startServer(dbPath);
  await stopServer(server);
  // 等级曲线必须有（属性汇总没有曲线就返回 null，倍率断言会变成「比 null」）
  seedGrowthFixture(dbPath, { maxLevel: 5000 });
  // 升级卷轴（#2047）：两卷围出「当前等级在里面、累计等级不在里面」的分叉 —— 一卷必须被拒、
  // 另一卷必须能用，服务端口径（区间按累计等级判）就钉在这两条上
  seedLevelScrolls(dbPath, [
    { id: "level_scroll_low", label: "低位卷", minLevel: 1, maxLevel: 2999 },
    { id: "level_scroll_mid", label: "高位卷", minLevel: 3000, maxLevel: 3999 },
  ]);
  server = await startServer(dbPath);
  let baseUrl = server.baseUrl;
  try {
    //#region 准备
    group("准备：管理员、两个玩家角色（一个用来转生、一个当「同等级没转生」的基线）");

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
     * 用它当尺子的原因：转生倍率在 `summarizeRoleAttributes` 里乘进去，存档里的
     * `data.maxHp` 要等下一次重算才变 —— 拿存档比会测成「改配置不生效」。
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
    await patchRole(roleId, { level: 1010 }, "把主角色等级改成 1010");
    const emptyTry = await rebirth();
    checkEqual(emptyTry.code, CODE.rebirthNotAvailable, "没有配置时转生被拒（50156）");

    const derivedBefore = await readDerived(roleId);
    const baselineAt1010 = await readDerived(baselineId);
    await patchRole(baselineId, { level: 1010 }, "基线角色也改成 1010");
    const base1010 = await readDerived(baselineId);
    checkEqual(
      derivedBefore && derivedBefore.maxHp,
      base1010 && base1010.maxHp,
      "没转生时两个 1010 级角色的血量上限一致（倍率此刻是 1）",
      `${derivedBefore && derivedBefore.maxHp} vs 基线 ${baselineAt1010 && baselineAt1010.maxHp}`,
    );
    //#endregion

    //#region 二、配置 CRUD
    group("二、转生配置：新建接在最后一转后面、门槛严格递增、只能删最后一转");

    const first = await createRebirth({ levelNeed: 1000, attrRate: 2 });
    checkEqual(first.code, CODE.ok, "新建第 1 转", first.message);
    checkEqual(first.data && first.data.times, 1, "`times` 由服务端按 max+1 分配（不是入参）");
    checkEqual(first.data && first.data.label, "第 1 转", "名称缺省 = 「第 N 转」");
    checkEqual(first.data && first.data.attrRate, 2, "倍率按入参");

    const tooLow = await createRebirth({ levelNeed: 1000 });
    check(tooLow.code !== CODE.ok, "门槛没高于上一转 → 拒绝", tooLow.message);

    const second = await createRebirth({ levelNeed: 2000 });
    checkEqual(second.code, CODE.ok, "新建第 2 转", second.message);
    checkEqual(second.data && second.data.attrRate, 3, "倍率缺省 = 上一转 +1（1 转 ×2 → 2 转 ×3）");

    const patchDown = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 2500 },
    });
    check(patchDown.code !== CODE.ok, "把第 1 转门槛改到高于第 2 转 → 拒绝（前后两侧都要单调）", patchDown.message);

    const patchUp = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 1200 },
    });
    checkEqual(patchUp.code, CODE.ok, "把第 1 转门槛改到 1200 → 允许", patchUp.message);
    checkEqual(patchUp.data && patchUp.data.levelNeed, 1200, "改完就是新门槛");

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
    // 这一段的期望值跟**管理端列表**比，不写死：上一段刚把第 1 转门槛改成 1200，
    // 写死 1000 会变成「改配置之后快照跟不上」的假红（快照永远全量现拼，#1461）
    const configured = await listRebirths();
    checkEqual(snapshotRebirths && snapshotRebirths.length, configured.length, "快照行数 == 管理端列表行数");
    checkEqual(snapshotRebirths && snapshotRebirths[0] && snapshotRebirths[0].times, 1, "按 times 升序，第 1 转在最前");
    checkEqual(
      snapshotRebirths && snapshotRebirths[0] && snapshotRebirths[0].levelNeed,
      configured[0] && configured[0].levelNeed,
      "门槛字段名叫 levelNeed 且等于库里的现值（与管理端同形）",
    );
    checkEqual(
      snapshotRebirths && snapshotRebirths[1] && snapshotRebirths[1].attrRate,
      configured[1] && configured[1].attrRate,
      "第 2 转倍率原样下发",
    );

    // #1803：贵族档位也走同一份快照（客户端画「当前档 / 下一档 / 充值进度」用）
    const snapshotNobles = (snapshot.data && snapshot.data.nobles) || null;
    check(Array.isArray(snapshotNobles), "快照里有 nobles 段（数组）", JSON.stringify(snapshotNobles));
    const noblePage = await api(baseUrl, "GET", "admin/nobles", { token: adminToken, zoneId: ADMIN_ZONE });
    const nobleList = (noblePage.data && noblePage.data.list) || [];
    const nobleTotal = (noblePage.data && noblePage.data.total) ?? nobleList.length;
    checkEqual(snapshotNobles && snapshotNobles.length, nobleTotal, "快照 nobles 行数 == 管理端贵族档位总数");
    if (snapshotNobles && snapshotNobles.length > 0) {
      const first = snapshotNobles[0];
      check(typeof first.label === "string" && typeof first.threshold === "number" && Array.isArray(first.statusIds),
        "档位字段与管理端同形（label / threshold / statusIds）");
    }
    //#endregion

    //#region 三、门槛不够：一点都没动
    group("三、门槛不够：50157，且等级 / 经验 / 次数一样都不许动");

    await patchRole(roleId, { exp: 12345 }, "塞一点经验（验证被拒与转生成功后的处理）");
    const beforeTurn = await readRole();
    checkEqual(beforeTurn.level, 1010, "准备：转生前 1010 级");
    checkEqual(beforeTurn.reborn, 0, "准备：转生前 0 次");

    // 门槛此刻是 1200（上一段改的），角色只有 1010 级
    const notEnough = await rebirth();
    checkEqual(notEnough.code, CODE.rebirthLevelNotEnough, "1010 级 < 1200 门槛 → 50157");
    // 失败回的 `data` 恒 null，附加信息在 `details`（信封约定）
    checkEqual(notEnough.details && notEnough.details.need, 1200, "被拒时 details.need 是这一转的门槛");
    checkEqual(notEnough.details && notEnough.details.level, 1010, "被拒时 details.level 是当前等级");
    checkEqual(notEnough.data, null, "失败回执的 data 恒为 null");
    const untouched = await readRole();
    checkEqual(untouched.level, 1010, "被拒之后等级一点没动");
    checkEqual(untouched.reborn, 0, "被拒之后次数一点没动");
    check(Number(untouched.data && untouched.data.exp) === 12345, "被拒之后经验一点没动", `exp=${untouched.data && untouched.data.exp}`);
    //#endregion

    //#region 三·五、转生成功
    group("四、转生成功：等级扣门槛、经验清零、次数 +1、累计等级不变");

    const restore = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { levelNeed: 1000 },
    });
    checkEqual(restore.code, CODE.ok, "把第 1 转门槛调回 1000", restore.message);

    const turned = await rebirth();
    checkEqual(turned.code, CODE.ok, "第 1 转转生成功", turned.message);
    const after = turned.data || {};
    checkEqual(after.level, 10, "等级 = 1010 − 1000 = 10");
    checkEqual(after.levelBefore, 1010, "回执带「转之前多少级」");
    checkEqual(after.levelSpent, 1000, "回执带「扣掉了多少级」");
    checkEqual(after.reborn, 1, "转生次数 +1");
    checkEqual(after.totalLevel, 1010, "累计等级不变（10 + 1000）");
    checkEqual(after.rebirthRate, 2, "倍率换成第 1 转那一档（×2）");
    checkEqual(Number(after.data && after.data.exp), 0, "经验清零（不清会一次连升几百级）");
    checkEqual(Number(after.data && after.data.level), 10, "存档里的 level 与列一起写（B11）");
    check(!!after.nextRebirth && after.nextRebirth.times === 2, "回执带下一转（第 2 转）", JSON.stringify(after.nextRebirth));
    //#endregion

    //#region 四、倍率只乘等级那一份
    group("四、倍率：同等级两个角色相差 attr_rate 倍；改配置立刻生效");

    await patchRole(baselineId, { level: 10 }, "基线角色降到 10 级（与转生后的主角色同等级）");
    const baseAt10 = await readDerived(baselineId);
    const rebornAt10 = await readDerived(roleId);
    checkEqual(
      rebornAt10 && rebornAt10.maxHp,
      baseAt10 && baseAt10.maxHp * 2,
      "转过 1 次（×2）的角色血量上限正好是没转过的 2 倍",
      `${rebornAt10 && rebornAt10.maxHp} vs 基线 ×2 = ${baseAt10 && baseAt10.maxHp * 2}`,
    );
    checkEqual(
      rebornAt10 && rebornAt10.physicalAttack && rebornAt10.physicalAttack[0],
      baseAt10 && baseAt10.physicalAttack && baseAt10.physicalAttack[0] * 2,
      "攻击也按同一倍率放大（乘的是整份等级曲线，不是只有血量）",
    );

    const rateUp = await api(baseUrl, "PATCH", "admin/rebirths/1", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { attrRate: 4 },
    });
    checkEqual(rateUp.code, CODE.ok, "把第 1 转倍率改成 4", rateUp.message);
    const rebornAt10b = await readDerived(roleId);
    checkEqual(
      rebornAt10b && rebornAt10b.maxHp,
      baseAt10 && baseAt10.maxHp * 4,
      "改完倍率后同等级的血量上限变成 4 倍（读的是当前配置，不是历史）",
    );
    const baseStill = await readDerived(baselineId);
    checkEqual(baseStill && baseStill.maxHp, baseAt10 && baseAt10.maxHp, "没转过的角色不受倍率影响");

    // 收回 2，后面的段落按 ×2 继续
    await api(baseUrl, "PATCH", "admin/rebirths/1", { token: adminToken, zoneId: ADMIN_ZONE, body: { attrRate: 2 } });
    //#endregion

    //#region 五、乐观锁
    group("五、乐观锁：同一个 revision 不会转两次");

    const stale = await readRole();
    const twice = await api(baseUrl, "POST", `roles/${roleId}/rebirth`, {
      token,
      body: { revision: stale.revision - 1 },
    });
    checkEqual(twice.code, CODE.revisionConflict, "拿旧 revision 再转 → 20006");
    const afterTwice = await readRole();
    checkEqual(afterTwice.reborn, 1, "仍是 1 次（重复提交没生效）");
    //#endregion

    //#region 六、删配置的两道闸
    group("六、删配置：有玩家停在这一转就拒删");

    const inUse = await api(baseUrl, "DELETE", "admin/rebirths/2", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(inUse.code, CODE.ok, "第 2 转还没人转到 → 可以删", inUse.message);

    // 删完之后「下一转」就没了：`nextRebirthOf` 不跳号，所以 now 是「已经到头」
    const noNext = await rebirth();
    checkEqual(noNext.code, CODE.rebirthNotAvailable, "没有第 2 转时再转 → 50156（不跳号）");

    await createRebirth({ levelNeed: 2000, attrRate: 3 });
    const backAgain = await readRole();
    check(
      !!backAgain.nextRebirth && backAgain.nextRebirth.times === 2,
      "把第 2 转重新配回来，下一转又有了",
      JSON.stringify(backAgain.nextRebirth),
    );
    //#endregion

    //#region 七、第二转：门槛判当前等级
    group("七、第二转：门槛判的是**当前等级**，不是累计等级");

    const secondNotEnough = await rebirth();
    checkEqual(secondNotEnough.code, CODE.rebirthLevelNotEnough, "当前 10 级 < 2000 级 → 50157");
    checkEqual(secondNotEnough.details && secondNotEnough.details.level, 10, "被拒时 details.level 是当前等级");

    await patchRole(roleId, { level: 2100 }, "把主角色改到 2100 级");
    const secondTurn = await rebirth();
    checkEqual(secondTurn.code, CODE.ok, "第 2 转转生成功", secondTurn.message);
    const afterSecond = secondTurn.data || {};
    checkEqual(afterSecond.level, 100, "等级 = 2100 − 2000 = 100");
    checkEqual(afterSecond.reborn, 2, "次数 = 2");
    checkEqual(afterSecond.totalLevel, 3100, "累计等级 = 100 + 1000 + 2000（历史求和，不按当前配置重算）");
    checkEqual(afterSecond.rebirthRate, 3, "倍率换成第 2 转那一档（×3）");
    //#endregion

    //#region 八、重启后索引列不缩水
    group("八、重启：索引列是「转生那一刻写下的」，迁移只回填一次");

    await stopServer(server);
    server = await startServer(dbPath);
    baseUrl = server.baseUrl;
    // 重启后 token 仍然有效（JWT 密钥一致），角色还在线（online_role_id 是库里的）
    const afterRestart = await readRole();
    checkEqual(afterRestart.reborn, 2, "重启后次数仍是 2");
    checkEqual(afterRestart.totalLevel, 3100, "重启后累计等级仍是 3100（回填没按当前配置重算）");
    checkEqual(afterRestart.level, 100, "重启后等级仍是 100");
    //#endregion

    //#region 九、升级卷轴按累计等级判
    group("九、升级卷轴：区间按**累计等级**判（当前 100 级死在低位卷、高位卷能升一级）");

    // 两卷区间像这样围住两把尺子：低位段含「当前等级 100」但不含「累计 3100」；
    // 高位段反过来 —— 谁在判、判的是哪个数，两条断言就分得清（改包绕不过，区间在服务端库）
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
    checkEqual(lowFail.code, CODE.levelScrollOutOfRange, "低位卷（1~2999）按累计 3100 判 → 20025", lowFail.message);
    check(/累计 3100/.test(lowFail.message || ""), "被拒文案报的是累计等级", lowFail.message);
    check(/当前 100/.test(lowFail.message || ""), "被拒文案同时报当前等级（面板上就是「100 级」）", lowFail.message);
    const afterLowFail = await readRole();
    checkEqual(afterLowFail.level, 100, "被拒之后等级没动");
    checkEqual(Number(afterLowFail.data && afterLowFail.data.level), 100, "被拒之后存档里的等级也没动");

    const midOk = await useScrollAt(1);
    checkEqual(midOk.code, CODE.ok, "高位卷（3000~3999）含累计 3100 → 可用", midOk.message);
    checkEqual(midOk.data && midOk.data.level, 101, "用掉一卷：当前等级 100 → 101");
    checkEqual(midOk.data && midOk.data.totalLevel, 3101, "累计等级跟着 +1（转生门槛和不变）");
    //#endregion


    //#region 十、终局：有玩家停在最后一转 → 拒删
    group("十、终局：最后一转有人停着 → 拒删并说明原因");

    const lastInUse = await api(baseUrl, "DELETE", "admin/rebirths/2", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(lastInUse.code, CODE.rebirthInUse, "有玩家停在第 2 转 → 50158", lastInUse.message);
    const stillThere = await listRebirths();
    checkEqual(stillThere.length, 2, "被拒之后配置还在（没有被删半截）");

    const lastNotFound = await api(baseUrl, "DELETE", "admin/rebirths/9", { token: adminToken, zoneId: ADMIN_ZONE });
    checkEqual(lastNotFound.code, CODE.rebirthNotFound, "删不存在的转数 → 50159");
    //#endregion
  } finally {
    await stopServer(server);
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
  }

  console.log(`\n${failed === 0 ? "✅" : "FAIL："} 转生（#1781）：${passed} 条通过 / ${failed} 条失败`);
  if (failed > 0) {
    console.log("失败项：");
    for (const item of failures) console.log(`- ${item}`);
    console.log("\n服务端日志（尾部）：");
    console.log(server.logs().split("\n").slice(-30).join("\n"));
    process.exit(1);
  }
})();
