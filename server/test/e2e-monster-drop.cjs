#!/usr/bin/env node
/**
 * 每怪掉落读写 e2e（server/test/e2e-monster-drop.cjs，issue #1551）
 *
 * ## 这一套在测什么
 *
 * #1551 的现象是「给怪物配掉落时，选不到已经建好的具名表」。根因不在下拉本身，而在
 * `monster_drops` 的**缺行语义**被实现成了错误：
 *
 * - `monster_drops` 的设计是「没有行 = 走兜底掉落」，新建怪物**不**建行（仓储类注释原话）；
 * - 但 `getMonsterDrop` 缺行时抛 404，管理端弹窗用 `Promise.all` 把「这只怪的配置」与
 *   「全部具名表」绑在一起 —— 一个 404 把表清单也丢掉，下拉就只剩一行「选一张表…」；
 * - 写入端 `UPDATE` 同样存不进去（缺行时 `changes = 0`，再被读接口判 404）。
 *
 * 所以这一套钉的是四件事：
 *
 * 1. **缺行是合法状态**：新建的怪 `GET` 得到 `source = none`（`updatedAt = 0` = 从未配置），不是 404；
 * 2. **第一次保存 = 插入**：`PATCH` 引用具名表后库里**有且仅有一行**（0 行 → 1 行这条路径）；
 * 3. **后续保存 = 改写同一行**：换内联 / 清空走兜底，行数始终是 1（`upsert` 的 conflict 分支）；
 * 4. **404 只留给真错误**：怪物不存在 → 50019，表不存在 → 50023，表与条目同传 → 400。
 *
 * ## 为什么要先塞一个物品
 *
 * 建具名表时服务端校验 `entries[].goodId` 在物品总表里（`itemExists`，读运行时缓存）。
 * 空库没有物品，所以：
 * 1. 起服务（迁移自动建表）→ 用第二个连接直接插一行 `items`；
 * 2. 调一次 `PATCH /admin/items/:id` —— 它的末尾会 `refreshAll()`，把缓存重装一遍
 *    （缓存是内存态，直插库不会自己生效；#544 的口径就是「写操作后全量重装」）。
 *
 * 素材目录用临时 fixture（`MONSTER_RESOURCES_DIR`），因为建怪要求 `resourceDir` 命中扫盘清单，
 * 而 `client/assets/resources/` 是 gitignore 的、CI 上只有占位（#1542）。
 *
 * 用法：npm run test:e2e:monster-drop（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "monster-drop-code";
/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活 */
const ADMIN_ZONE = 1;

//#region 断言小工具

let passed = 0;
let failed = 0;
const failures = [];

function group(title) {
  console.log(`\n▶ ${title}`);
}

function check(condition, label) {
  if (condition) {
    passed += 1;
    return true;
  }
  failed += 1;
  failures.push(label);
  console.log(`  ✗ ${label}`);
  return false;
}

function checkEqual(actual, expected, label) {
  return check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`,
  );
}

//#endregion

/** 取一个空闲端口 */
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

/** 起一台服务并等它就绪，返回 { baseUrl, kill } */
async function startServer(env) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ENTRY], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      NODE_ENV: "test",
      PORT: String(port),
      API_PREFIX: "api",
      JWT_SECRET: "e2e-monster-drop-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      MONSTER_RESOURCES_DIR: env.MONSTER_RESOURCES_DIR,
      DB_PATH: env.DB_PATH,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const serverErrors = [];
  child.stderr.on("data", (chunk) => serverErrors.push(String(chunk)));

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务进程提前退出（code=${child.exitCode}）\n${serverErrors.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { baseUrl, kill: () => child.kill("SIGTERM") };
    } catch {
      /* 还没起来 */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待服务启动超时\n${serverErrors.join("")}`);
}

/** 发一次请求，返回 { status, body }（body 是唯一包裹体） */
async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

/**
 * 造一份最小素材目录
 *
 * 只需要「一个目录 + stand.plist + 同名 png」—— 这一套不关心几何（#1542 的几何由另一套测）。
 */
function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "olua-drop-res-"));
  const monster = path.join(root, "monster");
  fs.mkdirSync(path.join(monster, "out", "drop_dummy", "stand"), { recursive: true });
  fs.writeFileSync(path.join(monster, "out", "drop_dummy", "stand", "stand.plist"), "");
  fs.mkdirSync(path.join(monster, "icon"), { recursive: true });
  fs.writeFileSync(path.join(monster, "icon", "drop_dummy.png"), "");
  return { root, monster };
}

/**
 * 直接往库里塞一行物品（`items` 表）
 *
 * 建具名表要求 `entries[].goodId` 在物品总表里，空库没有物品 —— 所以先造一个。
 * `busy_timeout` 兜服务进程同时持锁（WAL 下一个写者等另一个）。
 */
function seedItem(dbPath, id) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(
      `INSERT OR REPLACE INTO items (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, updated_at)
       VALUES (?, 'material', ?, '', '', 1, 0, 1, 0, ?)`,
    ).run(id, "测试材料", Date.now());
  } finally {
    db.close();
  }
}

/** 数一只怪的掉落行数（「真的落了行」不能用接口返回值自证 —— 默认态和真行同形） */
function countDropRows(dbPath, monsterKey) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    return db.prepare("SELECT COUNT(*) AS n FROM monster_drops WHERE monster_key = ?").get(monsterKey).n;
  } finally {
    db.close();
  }
}

/** 六项攻防全 0（0 ≤ 0 合法；这一套不关心数值） */
const ZERO_ATTRIBUTES = {
  physicalAttack: { min: 0, max: 0 },
  magicAttack: { min: 0, max: 0 },
  taoistAttack: { min: 0, max: 0 },
  physicalDefense: { min: 0, max: 0 },
  magicDefense: { min: 0, max: 0 },
  taoistDefense: { min: 0, max: 0 },
};

(async () => {
  const fixture = makeFixture();
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-drop-db-"));
  const dbPath = path.join(dbDir, "olua.db");
  const server = await startServer({ MONSTER_RESOURCES_DIR: fixture.root, DB_PATH: dbPath });
  const call = (method, route, options) => api(server.baseUrl, method, route, options);
  try {
    const reg = await call("POST", "/api/admin/auth/register", {
      body: { username: "monster_drop", password: "monster-pass-2", registerCode: ADMIN_CODE },
    });
    const token = reg.body?.data?.token;
    check(Boolean(token), "超管注册成功（拿令牌）");

    //#region 〇、前置：造一只怪 + 一张具名表（空库没有物品，得先塞一个）

    group("〇、前置：建怪（不建掉落行）+ 建一张具名表");
    const created = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "测试怪", maxHp: 100, attributes: ZERO_ATTRIBUTES, resourceDir: "drop_dummy" },
    });
    checkEqual(created.status, 201, "新建怪物 201");
    const key = created.body?.data?.id;
    check(Boolean(key), "拿到怪物 key");
    checkEqual(countDropRows(dbPath, key), 0, "新建怪物**不**建掉落行（缺行 = 走兜底，这是前提）");

    // 物品：直插库 + 靠一次 updateItem 触发 refreshAll（缓存是内存态，直插不会自己生效）
    seedItem(dbPath, "material_hide");
    const touch = await call("PATCH", "/api/admin/items/material_hide", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "兽皮" },
    });
    checkEqual(touch.status, 200, "写一次物品以装载运行时缓存（refreshAll）");

    const newTable = await call("POST", "/api/admin/drop-tables", {
      token,
      zoneId: ADMIN_ZONE,
      body: { note: "普通怪物掉落表", picks: [1, 1], entries: [{ goodId: "material_hide", weight: 1 }] },
    });
    checkEqual(newTable.status, 201, "建一张具名表（服务端分配 UUID）");
    const commonId = newTable.body?.data?.id;
    check(typeof commonId === "string" && /^[0-9a-f-]{36}$/.test(commonId), "具名表 id 是 UUID", String(commonId));
    const newTable2 = await call("POST", "/api/admin/drop-tables", {
      token,
      zoneId: ADMIN_ZONE,
      body: { note: "精英怪物掉落表", picks: [2, 3], entries: [{ goodId: "material_hide", weight: 3 }] },
    });
    checkEqual(newTable2.status, 201, "建第二张具名表（用于验证怪物层只切引用）");
    const eliteId = newTable2.body?.data?.id;

    // 「已经创建好的表」必须能被列出来 —— 下拉的数据源就是它（用户报的那半截）
    const tableList = await call("GET", "/api/admin/drop-tables", { token, zoneId: ADMIN_ZONE });
    check(
      (tableList.body?.data?.list ?? []).some((table) => table.id === commonId),
      "表清单里能看到刚建好的 common（下拉有数据源）",
    );

    //#endregion

    //#region 一、缺行 = 走兜底，不是 404

    group("一、没有掉落行的怪：读接口返回 source=none（不再 404）");
    const first = await call("GET", `/api/admin/monster-drops/${encodeURIComponent(key)}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(first.status, 200, "读取成功（200，不是 404）");
    const zero = first.body?.data ?? {};
    checkEqual(zero.source, "none", "source = none（走兜底）");
    checkEqual(zero.tableId, null, "tableId 为 null");
    checkEqual(zero.picks, undefined, "怪物层不再暴露 picks");
    checkEqual(zero.entries, undefined, "怪物层不再暴露 entries");
    checkEqual(zero.updatedAt, 0, "updatedAt = 0（从未配置过，不是「刚改过」）");

    //#endregion

    //#region 二、第一次保存 = 插入（0 行 → 1 行）

    group("二、第一次保存：引用具名表 → 从 0 行插入 1 行");
    const bindTable = await call("PATCH", `/api/admin/monster-drops/${encodeURIComponent(key)}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { tableId: commonId },
    });
    checkEqual(bindTable.status, 200, "PATCH 引用具名表 200");
    checkEqual(bindTable.body?.data?.source, "table", "返回 source = table");
    checkEqual(bindTable.body?.data?.tableId, commonId, "返回 tableId = 刚建那张表");
    check(bindTable.body?.data?.updatedAt > 0, "updatedAt 变成真时间戳（不是默认行的 0）");
    checkEqual(countDropRows(dbPath, key), 1, "库里**有且仅有 1 行**（插入路径走通，不是 0 行）");

    const readBack = await call("GET", `/api/admin/monster-drops/${encodeURIComponent(key)}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(readBack.body?.data?.source, "table", "再读回填一致（source = table）");
    checkEqual(readBack.body?.data?.tableId, commonId, "再读回填一致（tableId 不变）");
    checkEqual(readBack.body?.data?.picks, undefined, "怪物层不再暴露覆盖件数（只读表自己的）");

    //#endregion

    //#region 三、后续保存 = 改写同一行（upsert 的 conflict 分支）

    group("三、再保存：换引用表 → 仍是一行（conflict 分支）");
    const switchTable = await call("PATCH", `/api/admin/monster-drops/${encodeURIComponent(key)}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { tableId: eliteId },
    });
    checkEqual(switchTable.status, 200, "PATCH 换引用表 200");
    checkEqual(switchTable.body?.data?.source, "table", "返回 source = table");
    checkEqual(switchTable.body?.data?.tableId, eliteId, "tableId 换成另一张表");
    checkEqual(switchTable.body?.data?.picks, undefined, "怪物层不返回覆盖件数");
    checkEqual(countDropRows(dbPath, key), 1, "行数仍是 1（改写而非新增）");

    //#endregion

    //#region 四、清空 = 回到兜底，但行还在

    group("四、清空：走兜底（行保留，不是删行）");
    const cleared = await call("PATCH", `/api/admin/monster-drops/${encodeURIComponent(key)}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { tableId: null },
    });
    checkEqual(cleared.status, 200, "PATCH 清空 200");
    checkEqual(cleared.body?.data?.source, "none", "返回 source = none");
    checkEqual(countDropRows(dbPath, key), 1, "行还在（清空是配置态，不是删行）");

    //#endregion

    //#region 五、404 / 400 只留给真错误

    group("五、非法入参：真错误才 404 / 400");
    const ghostMonster = await call("GET", "/api/admin/monster-drops/no_such_monster", { token, zoneId: ADMIN_ZONE });
    checkEqual(ghostMonster.status, 404, "怪物不存在 → 404");
    checkEqual(ghostMonster.body?.code, 50019, "错误码 50019（MONSTER_NOT_FOUND）");

    const ghostPatch = await call("PATCH", "/api/admin/monster-drops/no_such_monster", {
      token,
      zoneId: ADMIN_ZONE,
      body: { tableId: null },
    });
    checkEqual(ghostPatch.status, 404, "给不存在的怪物 PATCH → 404");
    checkEqual(ghostPatch.body?.code, 50019, "错误码 50019");

    const ghostTable = await call("PATCH", `/api/admin/monster-drops/${encodeURIComponent(key)}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { tableId: "no_such_table" },
    });
    checkEqual(ghostTable.status, 404, "引用不存在的表 → 404");
    checkEqual(ghostTable.body?.code, 50023, "错误码 50023（DROP_TABLE_NOT_FOUND）");

    //#endregion

    //#region 六、删怪物连带清掉落行

    group("六、删怪物：掉落行跟着清（不留孤儿行）");
    const removed = await call("DELETE", `/api/admin/monsters/${encodeURIComponent(key)}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removed.status, 200, "删除怪物 200");
    checkEqual(countDropRows(dbPath, key), 0, "掉落行被连带清掉");

    //#endregion

    console.log(`\n${failed === 0 ? "✅" : "❌"} 每怪掉落读写：${passed} 条通过 / ${failed} 条失败`);
    if (failed > 0) {
      console.log("\n失败项：");
      failures.forEach((item) => console.log(`  - ${item}`));
      process.exitCode = 1;
    }
  } finally {
    server.kill();
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.rmSync(fixture.root, { recursive: true, force: true });
    fs.rmSync(dbDir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
