/**
 * 背包网格 e2e（#1837：尺寸收归服务端，7 行 × 11 列 = 77 格）
 *
 * 与仓库（#1830）同一份收权纪律：形状服务端说了算，客户端上报的形状一律不理。
 * 背包与仓库的唯一区别是「客户端界面按配置排格子」，所以老档迁移必须有据可依 ——
 * 界内物品留原位、小档补齐空行、越界（老档第 8 行）搬进空格、实在放不下才丢（丢要留痕）。
 *
 * 〇、准备：建号即 7×11 = 77 格（服务端铺，不等客户端上报）
 * 一、老档迁移：6×11 = 66 格补齐空行；8×11 格旧存档 → 读档归一到 7×11，界内留原位、越界搬进空格
 * 二、满载丢弃：88 格全满 → 7×11 收不下，丢 11 格并在日志里留痕（不静默吞）
 * 三、越界提交被拒：tidy 报 row 7（第 8 行）→ 20003（列 11 在 DTO 就 40000），存档不动
 * 四、守恒照收：tidy 只验守恒，排布听客户端的；形状仍是 7 行 × 11 列
 * 五、DTO 护栏：row 999 → 40000 且消息是中文
 *
 * 走的是 `dist/`，所以前置是 `npm run build`。
 * 用法：npm run test:e2e:bag-grid
 */
const { spawn } = require("node:child_process");
// 写角色接口的基线帮手（#820 / B62：revision 必填）
const { revOfWith } = require("./lib/role-save.cjs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

/** 管理员注册码（造状态要走管理端 PATCH，见 #836） */
const ADMIN_CODE = "e2e-bag-grid-admin";

/** 背包尺寸（与 `role-data.util.BAG_ROWS / BAG_COLS` 同值） */
const BAG_ROWS = 7;
const BAG_COLS = 11;
/** 用于造「比服务端更大」老档的行数（越界格搬运 / 满载丢弃场景） */
const OVERSIZE_BAG_ROWS = 8;

let passed = 0;
let failed = 0;
const failures = [];

function group(title) {
  console.log(`\n▶ ${title}`);
}

function check(condition, label, detail = "") {
  if (condition) {
    passed += 1;
    return true;
  }
  failed += 1;
  failures.push(label);
  console.log(`  ✗ ${label}${detail ? ` —— ${detail}` : ""}`);
  return false;
}

function checkEqual(actual, expected, label) {
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
}

/** 取一个空闲端口（避免与开发中的服务撞端口） */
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 起一台服务（临时文件库） */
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
      JWT_SECRET: "e2e-bag-grid-secret",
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

/** 管理端请求所在的区（#960） */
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
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return body;
}

const revOf = (baseUrl, roleId, token) =>
  revOfWith((method, route, options) => api(baseUrl, method, route, options), roleId, token);

async function registerAdmin(baseUrl, username, password) {
  await api(baseUrl, "POST", "admin/auth/register", { body: { username, password, registerCode: ADMIN_CODE } });
  const login = await api(baseUrl, "POST", "admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  return login.data && login.data.token;
}

/** 网格形状（每行列数） */
function shapeOf(grid) {
  return (grid || []).map((line) => (line || []).length);
}

/** 网格某格（越界返回 undefined） */
function cellAt(grid, row, col) {
  return (grid || [])[row] ? grid[row][col] : undefined;
}

/** 网格里某物品的总数 */
function countInGrid(grid, goodId) {
  let total = 0;
  for (const line of grid || []) {
    for (const cell of line || []) {
      if (cell && cell.id === goodId) total += Math.max(0, Math.floor(cell.count) || 0);
    }
  }
  return total;
}

/** 直接改库替换整个背包网格（造老档形状 / 满包用） */
function setBagGrid(dbPath, roleId, grid) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    const record = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const data = JSON.parse(record.data);
    data.bag = grid;
    db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(data), roleId);
  } finally {
    db.close();
  }
}

/** 指定行数 × BAG_COLS 的空网格 */
function gridOf(rows) {
  return Array.from({ length: rows }, () => Array.from({ length: BAG_COLS }, () => null));
}

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-bag-grid-${Date.now()}.db`);
  const server = await startServer(dbPath);
  try {
    const { baseUrl, logs } = server;

    //#region 〇、准备

    group("准备：玩家、角色与管理端");
    const registered = await api(baseUrl, "POST", "auth/register", { body: { username: "bag_player", password: "pass1234" } });
    const token = registered.data && registered.data.token;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "背包管理员", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && created.data.online === true, "准备：角色已创建并自动在线", created.message);
    const adminToken = await registerAdmin(baseUrl, "bag_admin", "Admin#123456");
    check(!!adminToken, "准备：管理员已登录");

    // 形状归服务端（#1837）：建号即 7×11 = 77 格，不需要客户端先喂形状
    const initial = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual(shapeOf(initial.data.data.bag).length, BAG_ROWS, "准备：建号即 7 行背包（服务端铺，不等客户端）");
    checkEqual(shapeOf(initial.data.data.bag).every((cols) => cols === BAG_COLS), true, "准备：每行 11 列（合计 77 格）");

    //#endregion

    //#region 一、老档迁移：小档补齐 / 大档搬运

    group("一、老档迁移（6×11 补齐第 7 行；8×11 收成 7×11，物品不丢）");
    // 小档：6 行 × 11，物品留在原位，读档自动补一行空格
    const small = gridOf(BAG_ROWS - 1);
    small[0][0] = { id: "drug_hp_1", count: 3 };
    small[5][10] = { id: "material_iron", count: 1 };
    setBagGrid(dbPath, roleId, small);
    const smallMigrated = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual(shapeOf(smallMigrated.data.data.bag).length, BAG_ROWS, "6 行老档读档补齐成 7 行");
    checkEqual(countInGrid(smallMigrated.data.data.bag, "drug_hp_1"), 3, "小档物品没丢");
    checkEqual(countInGrid(smallMigrated.data.data.bag, "material_iron"), 1, "小档最后一格物品留原位");

    // 大档：界内 (0,0) 一件、(6,10) 一件（贴着新网格最后一格）、越界 (7,0) / (7,5) 各一件
    const legacy = gridOf(OVERSIZE_BAG_ROWS);
    legacy[0][0] = { id: "drug_hp_1", count: 3 };
    legacy[6][10] = { id: "material_iron", count: 1 };
    legacy[7][0] = { id: "material_iron", count: 2 };
    legacy[7][5] = { id: "drug_mp_1", count: 4 };
    setBagGrid(dbPath, roleId, legacy);

    const migrated = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const bag = migrated.data.data.bag;
    checkEqual(shapeOf(bag).length, BAG_ROWS, "读档后是 7 行（老档第 8 行被收掉）");
    checkEqual(shapeOf(bag).every((cols) => cols === BAG_COLS), true, "每行 11 列");
    checkEqual((cellAt(bag, 0, 0) || {}).count, 3, "界内物品留原位（(0,0) 的药 3 件）");
    checkEqual((cellAt(bag, 6, 10) || {}).id, "material_iron", "界内最后一格也留原位（(6,10) 的铁）");
    checkEqual(countInGrid(bag, "material_iron"), 3, "第 8 行的铁搬进空格（1 + 2 件都在）");
    checkEqual(countInGrid(bag, "drug_mp_1"), 4, "第 8 行的蓝药搬进空格（4 件都在）");
    checkEqual(countInGrid(bag, "drug_hp_1"), 3, "药总数不变（迁移不掉东西）");

    //#endregion

    //#region 二、满载丢弃：88 格全满 → 77 格收不下

    group("二、满载丢弃（收货 77 格，越界的 11 格丢掉并留痕）");
    const full = gridOf(OVERSIZE_BAG_ROWS);
    let seq = 0;
    for (let row = 0; row < OVERSIZE_BAG_ROWS; row += 1) {
      for (let col = 0; col < BAG_COLS; col += 1) {
        seq += 1;
        full[row][col] = { id: "material_iron", count: seq };
      }
    }
    setBagGrid(dbPath, roleId, full);
    const overflow = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const overflowBag = overflow.data.data.bag;
    checkEqual(overflowBag.flat().filter(Boolean).length, BAG_ROWS * BAG_COLS, "收成恰好 77 格满包");
    checkEqual(shapeOf(overflowBag).length, BAG_ROWS, "形状 7 行");
    // 老档按行列顺序每格放 count = 1..88，留下前 77 件 = 1+..+77 = 3003（丢的是第 78..88 件）
    const keptSum = overflowBag.flat().filter(Boolean).reduce((sum, cell) => sum + cell.count, 0);
    checkEqual(keptSum, 3003, "留下的是前 77 件（行列顺序遍历），不是乱序留下的");
    // 丢弃必须留痕：日志里有 warn，且写明丢了几格
    const warnLine = logs().split("\n").find((line) => line.includes("老档形状超出") && line.includes("丢弃 11 格"));
    check(!!warnLine, "丢弃 11 格在日志里留痕（不静默吞）", warnLine || "日志里没有 warn");

    // 恢复到「干净 77 格 + 两件东西」再验后面的接口
    const clean = Array.from({ length: BAG_ROWS }, () => Array.from({ length: BAG_COLS }, () => null));
    clean[0][0] = { id: "drug_hp_1", count: 2 };
    clean[1][3] = { id: "material_iron", count: 1 };
    setBagGrid(dbPath, roleId, clean);

    //#endregion

    //#region 三、越界提交被拒

    group("三、越界提交（tidy 报第 8 行 → 20003，存档不动）");
    const outOfRange = await api(baseUrl, "POST", `roles/${roleId}/bag-op`, {
      token,
      body: {
        action: "tidy",
        cells: [
          { row: 0, col: 0, id: "drug_hp_1", count: 2 },
          { row: BAG_ROWS, col: 0, id: "material_iron", count: 1 },
        ],
        revision: await revOf(baseUrl, roleId, token),
      },
    });
    checkEqual(outOfRange.code, 20003, "row = 7（第 8 行）被拒（ROLE_DATA_INVALID）");
    check(
      /需为 0 ~ 6/.test(String(outOfRange.message)) && !/must /.test(String(outOfRange.message)),
      "拒绝消息是中文并点名背包行号范围（0 ~ 6）",
      String(outOfRange.message),
    );
    const afterReject = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual(shapeOf(afterReject.data.data.bag).length, BAG_ROWS, "被拒后背包仍是 7 行（没有被扩成 8 行）");
    checkEqual(countInGrid(afterReject.data.data.bag, "material_iron"), 1, "被拒后物品没动");

    // 列越界同样拒
    const colOutOfRange = await api(baseUrl, "POST", `roles/${roleId}/bag-op`, {
      token,
      body: {
        action: "tidy",
        cells: [{ row: 0, col: BAG_COLS, id: "drug_hp_1", count: 2 }],
        revision: await revOf(baseUrl, roleId, token),
      },
    });
    // 列上限两张网格相同（都是 11），所以在 DTO 就拦下（40000）—— 行才落到 normalizeBagCells（20003）
    checkEqual(colOutOfRange.code, 40000, "col = 11（第 12 列）在 DTO 就被拒（40000）");
    check(
      /不能大于 10/.test(String(colOutOfRange.message)) && !/must /.test(String(colOutOfRange.message)),
      "拒绝消息点名列号上限（不能大于 10）且是中文",
      String(colOutOfRange.message),
    );

    //#endregion

    //#region 四、守恒照收

    group("四、整理（只验守恒，排布听客户端的）");
    const tidied = await api(baseUrl, "POST", `roles/${roleId}/bag-op`, {
      token,
      body: {
        action: "tidy",
        cells: [
          { row: 0, col: 10, id: "drug_hp_1", count: 2 },
          { row: 6, col: 10, id: "material_iron", count: 1 },
        ],
        revision: await revOf(baseUrl, roleId, token),
      },
    });
    checkEqual(tidied.code, 0, "守恒的排布照收（两件都搬到右边，含新增第 7 行）", tidied.message);
    checkEqual((cellAt(tidied.data.data.bag, 0, 10) || {}).id, "drug_hp_1", "药落在客户端指定的 (0,10)");
    checkEqual((cellAt(tidied.data.data.bag, 6, 10) || {}).id, "material_iron", "铁落在客户端指定的 (6,10)");
    checkEqual(shapeOf(tidied.data.data.bag).length, BAG_ROWS, "tidy 不改形状（仍是 7 行）");

    const cheat = await api(baseUrl, "POST", `roles/${roleId}/bag-op`, {
      token,
      body: {
        action: "tidy",
        cells: [{ row: 0, col: 10, id: "drug_hp_1", count: 3 }],
        revision: await revOf(baseUrl, roleId, token),
      },
    });
    check(cheat.code !== 0, "多报一件被拒（守恒判据）", JSON.stringify(cheat && { code: cheat.code, message: cheat.message }));

    //#endregion

    //#region 五、DTO 护栏

    group("五、DTO 护栏（row 999 → 40000 中文）");
    const dtoBad = await api(baseUrl, "POST", `roles/${roleId}/bag-op`, {
      token,
      body: { action: "equip", row: 999, col: 0, revision: await revOf(baseUrl, roleId, token) },
    });
    check(
      dtoBad.code === 40000 && /不能大于 27/.test(String(dtoBad.message)) && !/must /.test(String(dtoBad.message)),
      "DTO 结构护栏取背包与仓库的并集（行上限 27），消息是中文",
      JSON.stringify(dtoBad && { code: dtoBad.code, message: dtoBad.message }),
    );

    //#endregion
  } finally {
    if (server.child.exitCode === null) server.child.kill("SIGTERM");
    await sleep(200);
    try {
      require("node:fs").rmSync(dbPath, { force: true });
    } catch {
      /* 忽略 */
    }
  }

  console.log("");
  if (failed === 0) {
    console.log(`✔ 背包网格 e2e 全部通过（${passed} 项）`);
    process.exit(0);
  }
  console.log(`✗ 背包网格 e2e 失败 ${failed} 项 / 通过 ${passed} 项：`);
  for (const label of failures) console.log(`  - ${label}`);
  process.exit(1);
})();
