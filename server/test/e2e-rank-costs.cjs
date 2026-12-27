#!/usr/bin/env node
/**
 * 服务端 e2e：军衔配置「晋升所需物品道具 + 绑定元宝」与晋升扣减（#2377）
 *
 * 军衔与转生配置同口径：
 * - `ranks.costs`：晋升到该阶额外消耗的物品道具清单（JSON `[{kind:"item", id, count}]`），
 *   只认后台「物品配置」(`items` 表) 里的物品；`bindGold` 仍是独立字段。
 * - 管理端 `PATCH /admin/ranks/:level` 校验（只收 item / 物品必须存在 / 不可重复 / 不可空 id），
 *   传了整份替换、不传保留。
 * - 玩家侧快照 `ranks` 段带 costs。
 * - 晋升（`POST /roles/:id/growth-upgrade`）：绑定元宝 20009、道具 20049；
 *   先全部预检、任一不足整单拒绝 —— 元宝、道具、阶位都不动；都够才原子扣元宝 + 背包扣道具。
 *
 * 走 `dist/`，前置 `npm run build`。用法：npm run test:e2e:rank-costs
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const { seedGrowthFixture, withDb } = require("./lib/config-fixtures.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "rank-cost-admin";
const ADMIN_ZONE = 1;

let passed = 0;
const failures = [];

function group(title) {
  console.log(`\n▶ ${title}`);
}

function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}${detail ? " —— " + detail : ""}`);
    return true;
  }
  failures.push(label);
  console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  return false;
}

const checkEqual = (actual, expected, label) =>
  check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      JWT_SECRET: "e2e-rank-costs-secret",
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
      if (response.ok) return { baseUrl, child, logs: () => chunks.join("") };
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
  paramInvalid: 40000,
  growthTargetInvalid: 20008,
  growthBindGoldNotEnough: 20009,
  growthCostNotEnough: 20049,
};

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-rank-costs-${Date.now()}.db`);
  // 启动一行配置都不写：先起一次建表，停掉后夹具写曲线 / 军衔 / 物品，再起
  let server = await startServer(dbPath);
  await stopServer(server);
  seedGrowthFixture(dbPath, { maxLevel: 60 });
  withDb(dbPath, (db) => {
    const rankStmt = db.prepare(
      `INSERT INTO ranks (level, label, tier, description, bind_gold, costs, updated_at) VALUES (?, ?, ?, '', ?, '[]', ?)`,
    );
    rankStmt.run(1, "新兵", "兵卒", 0, Date.now());
    rankStmt.run(2, "卒伍", "兵卒", 100, Date.now());
    rankStmt.run(3, "伍长", "兵卒", 0, Date.now());
    db.prepare(
      `INSERT INTO items (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, updated_at)
       VALUES (?, ?, ?, '', '', 1, 0, 99, 0, ?)`,
    ).run("mat_rank_token", "material", "军衔令", Date.now());
  });
  server = await startServer(dbPath);
  const baseUrl = server.baseUrl;
  try {
    group("准备：管理员、玩家角色（在线）");
    const adminReg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "rank_cost_admin", password: "super-pass-1", registerCode: ADMIN_CODE },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    checkEqual(adminReg.data && adminReg.data.admin.role, "super_admin", "超级管理员已注册");

    const reg = await api(baseUrl, "POST", "auth/register", { body: { username: "rank_cost_player", password: "pass1234" } });
    const token = reg.data && reg.data.token;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "军衔测试", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(!!(token && roleId), "账号与角色已建好", String(roleId));
    const selected = await api(baseUrl, "POST", `roles/${roleId}/select`, { token });
    checkEqual(selected.code, CODE.ok, "角色已选中（在线）");

    const readRole = async () => (await api(baseUrl, "GET", `roles/${roleId}`, { token })).data;
    const patchRole = async (body, label) => {
      const result = await api(baseUrl, "PATCH", `admin/roles/${roleId}`, {
        token: adminToken,
        zoneId: ADMIN_ZONE,
        body,
      });
      check(result.code === CODE.ok, `准备：${label}`, result.message);
    };
    const patchRank1 = (body) =>
      api(baseUrl, "PATCH", "admin/ranks/1", { token: adminToken, zoneId: ADMIN_ZONE, body });
    const upgrade = async (targetLevel = 1) => {
      const role = await readRole();
      return api(baseUrl, "POST", `roles/${roleId}/growth-upgrade`, {
        token,
        body: { kind: "rank", targetLevel, revision: role.revision },
      });
    };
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
    const rankOf = (role) => Number(role && role.data && role.data.rank) || 0;

    //#region 一、管理端配置校验与快照
    group("一、军衔 costs 配置：只收 item + 后台物品、不可重复 / 空 id、整份替换、快照带 costs");
    const badKind = await patchRank1({ costs: [{ kind: "bindGold", id: "", count: 1 }] });
    check(badKind.code !== CODE.ok, "绑定元宝类别塞进 costs → 配置被拒", badKind.message);
    const badMoneyKind = await patchRank1({ costs: [{ kind: "money", id: "mat_rank_token", count: 1 }] });
    check(badMoneyKind.code !== CODE.ok, "货币道具类别塞进 costs → 配置被拒", badMoneyKind.message);
    const badUnknown = await patchRank1({ costs: [{ kind: "item", id: "cloth_1", count: 1 }] });
    checkEqual(badUnknown.code, CODE.paramInvalid, "客户端字典有但后台物品配置没有 → 40000", badUnknown.message);
    const badBlank = await patchRank1({ costs: [{ kind: "item", id: "", count: 1 }] });
    checkEqual(badBlank.code, CODE.paramInvalid, "没选物品 → 40000", badBlank.message);
    const badRepeat = await patchRank1({
      costs: [
        { kind: "item", id: "mat_rank_token", count: 1 },
        { kind: "item", id: "mat_rank_token", count: 2 },
      ],
    });
    checkEqual(badRepeat.code, CODE.paramInvalid, "同一物品重复配置 → 40000", badRepeat.message);

    const COSTS = [{ kind: "item", id: "mat_rank_token", count: 2 }];
    const configured = await patchRank1({ bindGold: 100, costs: COSTS });
    checkEqual(configured.code, CODE.ok, "晋升元宝 100 + 所需道具 2 件 → 保存成功", configured.message);
    checkEqual(configured.data && configured.data.bindGold, 100, "回执保存 bindGold=100");
    checkEqual(JSON.stringify(configured.data && configured.data.costs), JSON.stringify(COSTS), "回执保存完整 costs");

    const labelOnly = await patchRank1({ label: "卒伍改" });
    checkEqual(labelOnly.code, CODE.ok, "只改名称也成功", labelOnly.message);
    checkEqual(JSON.stringify(labelOnly.data && labelOnly.data.costs), JSON.stringify(COSTS), "不传 costs 保留原清单");
    checkEqual(labelOnly.data && labelOnly.data.bindGold, 100, "不传 bindGold 保留原价");

    const snapshot = await api(baseUrl, "GET", "game-config", { token });
    const rank1 = snapshot.data && snapshot.data.ranks && snapshot.data.ranks.find((row) => row.level === 1);
    checkEqual(rank1 && rank1.bindGold, 100, "玩家侧快照 ranks 带 bindGold");
    checkEqual(JSON.stringify(rank1 && rank1.costs), JSON.stringify(COSTS), "玩家侧快照 ranks 带 costs");
    //#endregion

    //#region 二、晋升扣减：元宝不足 / 道具不足整单拒绝、都够才原子扣
    group("二、晋升扣减：元宝不足 20009、道具不足 20049，任一不足整单拒绝；都够原子扣");
    await patchRole({ level: 1, bindGold: 99, bag: [{ row: 0, col: 1, id: "mat_rank_token", count: 2 }] }, "元宝差 1、道具齐");
    const goldShort = await upgrade(1);
    checkEqual(goldShort.code, CODE.growthBindGoldNotEnough, "绑定元宝差 1 → 20009", goldShort.message);
    const afterGoldShort = await readRole();
    checkEqual(bindGoldOf(afterGoldShort), 99, "元宝不足时绑定元宝没扣");
    checkEqual(bagCount(afterGoldShort, "mat_rank_token"), 2, "元宝不足时道具没扣");
    checkEqual(rankOf(afterGoldShort), 0, "元宝不足时阶位没动");

    await patchRole({ level: 1, bindGold: 100, bag: [{ row: 0, col: 1, id: "mat_rank_token", count: 1 }] }, "元宝够、道具差 1");
    const itemShort = await upgrade(1);
    checkEqual(itemShort.code, CODE.growthCostNotEnough, "所需道具差 1 → 20049", itemShort.message);
    const missing = itemShort.details && itemShort.details.missing;
    check(
      Array.isArray(missing) &&
        missing.length === 1 &&
        missing[0].kind === "item" &&
        missing[0].id === "mat_rank_token" &&
        missing[0].need === 2 &&
        missing[0].have === 1,
      "details.missing 报出道具 需 2 / 有 1",
      JSON.stringify(missing),
    );
    const afterItemShort = await readRole();
    checkEqual(bindGoldOf(afterItemShort), 100, "道具不足时先预检，绑定元宝一分没扣");
    checkEqual(bagCount(afterItemShort, "mat_rank_token"), 1, "道具不足时道具没扣");
    checkEqual(rankOf(afterItemShort), 0, "道具不足时阶位没动");

    await patchRole({ level: 1, bindGold: 100, bag: [{ row: 0, col: 1, id: "mat_rank_token", count: 2 }] }, "元宝与道具齐备");
    const okUp = await upgrade(1);
    checkEqual(okUp.code, CODE.ok, "元宝与道具齐备 → 晋升成功", okUp.message);
    checkEqual(okUp.data && okUp.data.gainedLevel, "1", "回执 gainedLevel=\"1\"（等级键字符串化）");
    checkEqual(rankOf(okUp.data), 1, "阶位升到 1 阶");
    checkEqual(bindGoldOf(okUp.data), 0, "绑定元宝扣掉 100（100 → 0）");
    checkEqual(bagCount(okUp.data, "mat_rank_token"), 0, "道具扣掉 2 件（2 → 0）");
    //#endregion

    //#region 三、清空 costs 后只扣元宝
    group("三、清空 costs 后只按绑定元宝晋升");
    const cleared = await patchRank1({ costs: [], bindGold: 0 });
    checkEqual(cleared.code, CODE.ok, "清空所需道具清单并把该阶元宝改 0", cleared.message);
    checkEqual(JSON.stringify(cleared.data && cleared.data.costs), "[]", "回执 costs 为空数组");
    const snapshotCleared = await api(baseUrl, "GET", "game-config", { token });
    const rank1After = snapshotCleared.data && snapshotCleared.data.ranks && snapshotCleared.data.ranks.find((row) => row.level === 1);
    checkEqual(JSON.stringify(rank1After && rank1After.costs), "[]", "快照同步清空");

    // 角色已到 1 阶；第 2 阶夹具本来是 bindGold 100 —— 先整份替换成 0 元宝 + 无道具再升
    const rank2Free = await api(baseUrl, "PATCH", "admin/ranks/2", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { bindGold: 0, costs: [] },
    });
    checkEqual(rank2Free.code, CODE.ok, "第 2 阶改成 0 元宝 + 无道具", rank2Free.message);
    const nextOk = await upgrade(2);
    checkEqual(nextOk.code, CODE.ok, "清空后第 1 → 2 阶（无元宝 / 无道具）成功", nextOk.message);
    checkEqual(rankOf(nextOk.data), 2, "阶位升到 2");
    checkEqual(bindGoldOf(nextOk.data), 0, "无元宝消耗，余额仍 0");

    const beyond = await upgrade(4);
    checkEqual(beyond.code, CODE.growthTargetInvalid, "没有第 4 阶 → 20008", beyond.message);
    //#endregion
  } finally {
    await stopServer(server);
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
  }

  console.log(`\n${failures.length === 0 ? "✅" : "FAIL："} 军衔晋升消耗（#2377）：${passed} 条通过 / ${failures.length} 条失败`);
  if (failures.length > 0) {
    console.log("失败项：");
    for (const item of failures) console.log(`- ${item}`);
    process.exit(1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
