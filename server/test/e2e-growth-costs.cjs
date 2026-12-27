#!/usr/bin/env node
/**
 * 服务端 e2e：称号 / 战魂配置「升级所需物品道具 + 绑定元宝」与升级扣减（#2379）
 *
 * 与军衔（#2377）/ 转生同口径：
 * - `titles.costs` / `souls.costs`：升到该档额外消耗的物品道具清单（JSON `[{kind:"item", id, count}]`），
 *   只认后台「物品配置」(`items` 表) 里的物品；`bindGold` 仍是独立字段。
 * - 管理端新建 / 编辑校验（只收 item / 物品必须存在 / 不可重复 / 不可空 id），
 *   传了整份替换、不传保留。
 * - 玩家侧快照 `titles` / `souls` 段带 costs。
 * - 升级（`POST /roles/:id/growth-upgrade`，kind=title / soul）：绑定元宝 20009、道具 20049；
 *   先全部预检、任一不足整单拒绝 —— 元宝、道具、阶位都不动；都够才原子扣元宝 + 背包扣道具。
 *
 * 走 `dist/`，前置 `npm run build`。用法：npm run test:e2e:growth-costs
 */
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const { seedGrowthFixture, seedTitles, seedSouls, ensureSchema, withDb } = require("./lib/config-fixtures.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "growth-costs-admin";
const ADMIN_ZONE = 1;
/** 称号行 id（UUID，服务端分配口径）；物品也现造，不手填 */
const TITLE_1 = randomUUID();
const TITLE_2 = randomUUID();
const ITEM_TITLE = randomUUID();
const ITEM_SOUL = randomUUID();
const GHOST_ITEM = randomUUID();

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
      JWT_SECRET: "e2e-growth-costs-secret",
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
  const dbPath = path.join(os.tmpdir(), `olua-e2e-growth-costs-${Date.now()}.db`);
  // 启动一行配置都不写：先起一次建表，停掉后夹具写曲线 / 称号 / 战魂 / 物品，再起
  let server = await startServer(dbPath);
  await stopServer(server);
  seedGrowthFixture(dbPath, { maxLevel: 60 });
  ensureSchema(dbPath);
  seedTitles(dbPath, [
    { id: TITLE_1, label: "初出茅庐", animation: "title/13001", acquireChannel: "upgrade", upgradeOrder: 1, bindGold: 100 },
    { id: TITLE_2, label: "小有名气", animation: "title/13002", acquireChannel: "upgrade", upgradeOrder: 2, bindGold: 150 },
  ]);
  seedSouls(dbPath, [
    { level: 1, label: "一阶战魂", animation: "soul/13001", bindGold: 50 },
    { level: 2, label: "二阶战魂", animation: "soul/13001", bindGold: 80 },
  ]);
  withDb(dbPath, (db) => {
    const itemStmt = db.prepare(
      `INSERT INTO items (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, updated_at)
       VALUES (?, ?, ?, '', '', 1, 0, 99, 0, ?)`,
    );
    itemStmt.run(ITEM_TITLE, "material", "称号令", Date.now());
    itemStmt.run(ITEM_SOUL, "material", "战魂令", Date.now());
  });
  server = await startServer(dbPath);
  const baseUrl = server.baseUrl;
  try {
    group("准备：管理员、玩家角色（在线）");
    const adminReg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "growth_cost_admin", password: "super-pass-1", registerCode: ADMIN_CODE },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    checkEqual(adminReg.data && adminReg.data.admin.role, "super_admin", "超级管理员已注册");

    const reg = await api(baseUrl, "POST", "auth/register", { body: { username: "growth_cost_player", password: "pass1234" } });
    const token = reg.data && reg.data.token;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "成长消耗测试", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(!!(token && roleId), "账号与角色已建好", String(roleId));
    const selected = await api(baseUrl, "POST", `roles/${roleId}/select`, { token });
    checkEqual(selected.code, CODE.ok, "角色已选中（在线）");

    const readRole = async () => (await api(baseUrl, "GET", `roles/${roleId}`, { token })).data;
    const patchRole = async (body, label) => {
      const result = await api(baseUrl, "PATCH", `admin/roles/${roleId}`, { token: adminToken, zoneId: ADMIN_ZONE, body });
      check(result.code === CODE.ok, `准备：${label}`, result.message);
    };
    const patchTitle = (id, body) => api(baseUrl, "PATCH", `admin/titles/${id}`, { token: adminToken, zoneId: ADMIN_ZONE, body });
    const patchSoul = (level, body) => api(baseUrl, "PATCH", `admin/souls/${level}`, { token: adminToken, zoneId: ADMIN_ZONE, body });
    const upgrade = async (kind, targetLevel) => {
      const role = await readRole();
      return api(baseUrl, "POST", `roles/${roleId}/growth-upgrade`, {
        token,
        body: { kind, targetLevel, revision: role.revision },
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
    const fieldOf = (role, field) => Number(role && role.data && role.data[field]) || 0;

    //#region 一、管理端配置校验与快照
    group("一、称号 / 战魂 costs 配置：只收 item + 后台物品、不可重复 / 空 id、整份替换、快照带 costs");
    for (const [label, patch, id] of [
      ["称号", patchTitle, TITLE_1],
      ["战魂", patchSoul, 1],
    ]) {
      const badKind = await patch(id, { costs: [{ kind: "bindGold", id: "", count: 1 }] });
      check(badKind.code !== CODE.ok, `${label}：绑定元宝类别塞进 costs → 配置被拒`, badKind.message);
      const badMoneyKind = await patch(id, { costs: [{ kind: "money", id: ITEM_TITLE, count: 1 }] });
      check(badMoneyKind.code !== CODE.ok, `${label}：货币道具类别塞进 costs → 配置被拒`, badMoneyKind.message);
      const badUnknown = await patch(id, { costs: [{ kind: "item", id: GHOST_ITEM, count: 1 }] });
      checkEqual(badUnknown.code, CODE.paramInvalid, `${label}：客户端字典有但后台物品配置没有 → 40000`, badUnknown.message);
      const badBlank = await patch(id, { costs: [{ kind: "item", id: "", count: 1 }] });
      checkEqual(badBlank.code, CODE.paramInvalid, `${label}：没选物品 → 40000`, badBlank.message);
      const badRepeat = await patch(id, {
        costs: [
          { kind: "item", id: ITEM_TITLE, count: 1 },
          { kind: "item", id: ITEM_TITLE, count: 2 },
        ],
      });
      checkEqual(badRepeat.code, CODE.paramInvalid, `${label}：同一物品重复配置 → 40000`, badRepeat.message);
    }

    const TITLE_COSTS = [{ kind: "item", id: ITEM_TITLE, count: 2 }];
    const titleSaved = await patchTitle(TITLE_1, { bindGold: 100, costs: TITLE_COSTS });
    checkEqual(titleSaved.code, CODE.ok, "称号：升级元宝 100 + 所需道具 2 件 → 保存成功", titleSaved.message);
    checkEqual(JSON.stringify(titleSaved.data && titleSaved.data.costs), JSON.stringify(TITLE_COSTS), "称号回执保存完整 costs");
    const titleLabelOnly = await patchTitle(TITLE_1, { label: "初出茅庐改" });
    checkEqual(JSON.stringify(titleLabelOnly.data && titleLabelOnly.data.costs), JSON.stringify(TITLE_COSTS), "称号：不传 costs 保留原清单");
    checkEqual(titleLabelOnly.data && titleLabelOnly.data.bindGold, 100, "称号：不传 bindGold 保留原价");

    const SOUL_COSTS = [{ kind: "item", id: ITEM_SOUL, count: 3 }];
    const soulSaved = await patchSoul(1, { bindGold: 50, costs: SOUL_COSTS });
    checkEqual(soulSaved.code, CODE.ok, "战魂：升级元宝 50 + 所需道具 3 件 → 保存成功", soulSaved.message);
    checkEqual(JSON.stringify(soulSaved.data && soulSaved.data.costs), JSON.stringify(SOUL_COSTS), "战魂回执保存完整 costs");
    const soulLabelOnly = await patchSoul(1, { label: "一阶战魂改" });
    checkEqual(JSON.stringify(soulLabelOnly.data && soulLabelOnly.data.costs), JSON.stringify(SOUL_COSTS), "战魂：不传 costs 保留原清单");
    checkEqual(soulLabelOnly.data && soulLabelOnly.data.bindGold, 50, "战魂：不传 bindGold 保留原价");

    const snapshot = await api(baseUrl, "GET", "game-config", { token });
    const snapTitle = snapshot.data && snapshot.data.titles && snapshot.data.titles.find((row) => row.id === TITLE_1);
    const snapSoul = snapshot.data && snapshot.data.souls && snapshot.data.souls.find((row) => row.level === 1);
    checkEqual(JSON.stringify(snapTitle && snapTitle.costs), JSON.stringify(TITLE_COSTS), "玩家侧快照 titles 带 costs");
    checkEqual(JSON.stringify(snapSoul && snapSoul.costs), JSON.stringify(SOUL_COSTS), "玩家侧快照 souls 带 costs");
    //#endregion

    //#region 二、称号升级扣减
    group("二、称号升级：元宝不足 20009、道具不足 20049，任一不足整单拒绝；都够才原子扣");
    await patchRole({ level: 1, title: "", bindGold: 99, bag: [{ row: 0, col: 1, id: ITEM_TITLE, count: 2 }] }, "称号：元宝差 1、道具齐");
    const titleGoldShort = await upgrade("title", TITLE_1);
    checkEqual(titleGoldShort.code, CODE.growthBindGoldNotEnough, "称号：绑定元宝差 1 → 20009", titleGoldShort.message);
    const afterTitleGoldShort = await readRole();
    checkEqual(bindGoldOf(afterTitleGoldShort), 99, "称号：元宝不足时绑定元宝没扣");
    checkEqual(bagCount(afterTitleGoldShort, ITEM_TITLE), 2, "称号：元宝不足时道具没扣");
    checkEqual(fieldOf(afterTitleGoldShort, "title"), 0, "称号：元宝不足时档位没动");

    await patchRole({ level: 1, title: "", bindGold: 100, bag: [{ row: 0, col: 1, id: ITEM_TITLE, count: 1 }] }, "称号：元宝够、道具差 1");
    const titleItemShort = await upgrade("title", TITLE_1);
    checkEqual(titleItemShort.code, CODE.growthCostNotEnough, "称号：所需道具差 1 → 20049", titleItemShort.message);
    const titleMissing = titleItemShort.details && titleItemShort.details.missing;
    check(
      Array.isArray(titleMissing) &&
        titleMissing.length === 1 &&
        titleMissing[0].kind === "item" &&
        titleMissing[0].id === ITEM_TITLE &&
        titleMissing[0].need === 2 &&
        titleMissing[0].have === 1,
      "称号 details.missing 报出道具 需 2 / 有 1",
      JSON.stringify(titleMissing),
    );
    const afterTitleItemShort = await readRole();
    checkEqual(bindGoldOf(afterTitleItemShort), 100, "称号：道具不足时先预检，绑定元宝一分没扣");
    checkEqual(bagCount(afterTitleItemShort, ITEM_TITLE), 1, "称号：道具不足时道具没扣");
    checkEqual(fieldOf(afterTitleItemShort, "title"), 0, "称号：道具不足时档位没动");

    await patchRole({ level: 1, title: "", bindGold: 100, bag: [{ row: 0, col: 1, id: ITEM_TITLE, count: 2 }] }, "称号：元宝与道具齐备");
    const titleOk = await upgrade("title", TITLE_1);
    checkEqual(titleOk.code, CODE.ok, "称号：元宝与道具齐备 → 升级成功", titleOk.message);
    checkEqual(titleOk.data && titleOk.data.gainedLevel, TITLE_1, "称号回执 gainedLevel=链首行 id（UUID）");
    check((titleOk.data && titleOk.data.data && titleOk.data.data.title) === TITLE_1, "称号升到链首档", String(titleOk.data && titleOk.data.data && titleOk.data.data.title));
    checkEqual(bindGoldOf(titleOk.data), 0, "称号：绑定元宝扣掉 100（100 → 0）");
    checkEqual(bagCount(titleOk.data, ITEM_TITLE), 0, "称号：道具扣掉 2 件（2 → 0）");

    // 第 2 档配成 0 元宝 + 1 个道具：只扣道具也能升
    const title2 = await patchTitle(TITLE_2, { bindGold: 0, costs: [{ kind: "item", id: ITEM_TITLE, count: 1 }] });
    checkEqual(title2.code, CODE.ok, "称号第 2 档：0 元宝 + 1 个道具", title2.message);
    await patchRole({ bindGold: 0, bag: [{ row: 0, col: 1, id: ITEM_TITLE, count: 1 }] }, "称号：0 元宝 + 1 道具");
    const title2Ok = await upgrade("title", TITLE_2);
    checkEqual(title2Ok.code, CODE.ok, "称号：0 元宝 + 1 道具 → 升到第 2 档成功", title2Ok.message);
    check((title2Ok.data && title2Ok.data.data && title2Ok.data.data.title) === TITLE_2, "称号升到第 2 档", String(title2Ok.data && title2Ok.data.data && title2Ok.data.data.title));
    checkEqual(bagCount(title2Ok.data, ITEM_TITLE), 0, "称号第 2 档扣掉 1 个道具");
    //#endregion

    //#region 三、战魂升级扣减
    group("三、战魂升级：元宝不足 20009、道具不足 20049，任一不足整单拒绝；都够才原子扣");
    await patchRole({ level: 1, soulOfWar: 0, bindGold: 49, bag: [{ row: 0, col: 1, id: ITEM_SOUL, count: 3 }] }, "战魂：元宝差 1、道具齐");
    const soulGoldShort = await upgrade("soul", 1);
    checkEqual(soulGoldShort.code, CODE.growthBindGoldNotEnough, "战魂：绑定元宝差 1 → 20009", soulGoldShort.message);
    const afterSoulGoldShort = await readRole();
    checkEqual(bindGoldOf(afterSoulGoldShort), 49, "战魂：元宝不足时绑定元宝没扣");
    checkEqual(bagCount(afterSoulGoldShort, ITEM_SOUL), 3, "战魂：元宝不足时道具没扣");
    checkEqual(fieldOf(afterSoulGoldShort, "soulOfWar"), 0, "战魂：元宝不足时阶位没动");

    await patchRole({ level: 1, soulOfWar: 0, bindGold: 50, bag: [{ row: 0, col: 1, id: ITEM_SOUL, count: 2 }] }, "战魂：元宝够、道具差 1");
    const soulItemShort = await upgrade("soul", 1);
    checkEqual(soulItemShort.code, CODE.growthCostNotEnough, "战魂：所需道具差 1 → 20049", soulItemShort.message);
    const soulMissing = soulItemShort.details && soulItemShort.details.missing;
    check(
      Array.isArray(soulMissing) &&
        soulMissing.length === 1 &&
        soulMissing[0].kind === "item" &&
        soulMissing[0].id === ITEM_SOUL &&
        soulMissing[0].need === 3 &&
        soulMissing[0].have === 2,
      "战魂 details.missing 报出道具 需 3 / 有 2",
      JSON.stringify(soulMissing),
    );
    const afterSoulItemShort = await readRole();
    checkEqual(bindGoldOf(afterSoulItemShort), 50, "战魂：道具不足时先预检，绑定元宝一分没扣");
    checkEqual(bagCount(afterSoulItemShort, ITEM_SOUL), 2, "战魂：道具不足时道具没扣");
    checkEqual(fieldOf(afterSoulItemShort, "soulOfWar"), 0, "战魂：道具不足时阶位没动");

    await patchRole({ level: 1, soulOfWar: 0, bindGold: 50, bag: [{ row: 0, col: 1, id: ITEM_SOUL, count: 3 }] }, "战魂：元宝与道具齐备");
    const soulOk = await upgrade("soul", 1);
    checkEqual(soulOk.code, CODE.ok, "战魂：元宝与道具齐备 → 升级成功", soulOk.message);
    checkEqual(soulOk.data && soulOk.data.gainedLevel, "1", "战魂回执 gainedLevel=\"1\"");
    checkEqual(fieldOf(soulOk.data, "soulOfWar"), 1, "战魂升到 1 阶");
    checkEqual(bindGoldOf(soulOk.data), 0, "战魂：绑定元宝扣掉 50（50 → 0）");
    checkEqual(bagCount(soulOk.data, ITEM_SOUL), 0, "战魂：道具扣掉 3 件（3 → 0）");
    //#endregion

    //#region 四、清空 costs 后只扣元宝
    group("四、清空 costs 后只按绑定元宝升级");
    const titleCleared = await patchTitle(TITLE_1, { costs: [] });
    checkEqual(JSON.stringify(titleCleared.data && titleCleared.data.costs), "[]", "称号清空 costs 回执为空数组");
    const soulCleared = await patchSoul(1, { costs: [] });
    checkEqual(JSON.stringify(soulCleared.data && soulCleared.data.costs), "[]", "战魂清空 costs 回执为空数组");
    const title2Free = await patchTitle(TITLE_2, { bindGold: 0, costs: [] });
    checkEqual(title2Free.code, CODE.ok, "称号第 2 档改成 0 元宝 + 无道具", title2Free.message);
    // 当前 title 已到 2（链尾）：再升报目标不合法
    const titleBeyond = await upgrade("title", TITLE_2);
    checkEqual(titleBeyond.code, CODE.growthTargetInvalid, "称号链尾没有下一档 → 20008", titleBeyond.message);

    const soul2Free = await patchSoul(2, { bindGold: 30, costs: [] });
    checkEqual(soul2Free.code, CODE.ok, "战魂第 2 阶改成 30 元宝 + 无道具", soul2Free.message);
    await patchRole({ bindGold: 30, bag: [] }, "战魂第 2 阶：30 元宝、无道具");
    const soul2Ok = await upgrade("soul", 2);
    checkEqual(soul2Ok.code, CODE.ok, "战魂：第 1 → 2 阶（只扣元宝）成功", soul2Ok.message);
    checkEqual(fieldOf(soul2Ok.data, "soulOfWar"), 2, "战魂升到 2 阶");
    checkEqual(bindGoldOf(soul2Ok.data), 0, "战魂：只扣 30 元宝");
    //#endregion
  } finally {
    await stopServer(server);
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(`${dbPath}-wal`, { force: true });
    fs.rmSync(`${dbPath}-shm`, { force: true });
  }

  console.log(`\n${failures.length === 0 ? "✅" : "FAIL："} 称号/战魂升级消耗（#2379）：${passed} 条通过 / ${failures.length} 条失败`);
  if (failures.length > 0) {
    console.log("失败项：");
    for (const item of failures) console.log(`- ${item}`);
    process.exit(1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
