/**
 * 仓库 e2e（#1410 建、#1830 服务端固定 308 格）
 *
 * 仓库是「更大的背包格子」：与 bag 同一份收权纪律、同一套守恒算子。所以每一段
 * 仍然成对 —— 一个「正常操作成功」，紧跟一个「改包 / 越界被拒且存档不动」。
 *
 * 〇、准备：角色 + 管理端注入背包物品；建号即 308 格（服务端铺，不等客户端上报形状）
 * 〇点五、校验消息全中文（#1172：warehouse-op 的裸装饰器走兜底翻译层）
 * 一、存入：背包格 → 仓库第一个空格（落点服务端找）；绑定与溯源原样跟着走
 * 二、取出：仓库格 → 背包第一个空格；绑定 / 溯源取出来还在；空仓格 → 20041
 * 三、整理：只验守恒 —— 多一件、少一件、超叠都 → 20041，守恒排布照收（元数据服务端认领）
 * 四、仓库满 / 背包满：308 格真实填满 → 20040；背包塞满后取出 → 20012
 * 五、权威边界：PUT 存档塞 warehouse 假货 → 按库里回填；形状恒服务端 28×11（#1830）
 * 六、乐观锁与归属：错 revision → 20006；别人的角色 → 40300
 *
 * 走的是 `dist/`，所以前置是 `npm run build`。
 * 用法：npm run test:e2e:warehouse
 */
const { spawn } = require("node:child_process");
// 写角色接口的基线帮手（#820 / B62：revision 必填）
const { revOfWith } = require("./lib/role-save.cjs");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");

/** 管理员注册码（造状态要走管理端 PATCH，见 #836） */
const ADMIN_CODE = "e2e-warehouse-admin";

//#region 断言小工具（与 e2e-bag 同款口径）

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

//#endregion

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
      JWT_SECRET: "e2e-warehouse-secret",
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

/** 发一次请求，返回唯一包裹体（code / message / data） */
/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活，管理端请求统一带它 */
const ADMIN_ZONE = 1;

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  // 管理端单区上下文（#960）：控制台前端在请求拦截器里统一带 X-Zone-Id，测试里对等模拟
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

/**
 * 取角色当前修订号（#820 / B62：写接口必须带基线，缺了就是 400 / 40000）
 */
const revOf = (baseUrl, roleId, token) =>
  revOfWith((method, route, options) => api(baseUrl, method, route, options), roleId, token);

/** 注册并登录一个管理员（造状态只有这条路） */
async function registerAdmin(baseUrl, username, password) {
  await api(baseUrl, "POST", "admin/auth/register", { body: { username, password, registerCode: ADMIN_CODE } });
  const login = await api(baseUrl, "POST", "admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  return login.data && login.data.token;
}

/** 网格里某物品的总数（按 id 数格子） */
function countInGrid(grid, goodId) {
  let total = 0;
  for (const line of grid || []) {
    for (const cell of line || []) {
      if (cell && cell.id === goodId) total += Math.max(0, Math.floor(cell.count) || 0);
    }
  }
  return total;
}

/** 网格某格（越界返回 undefined，便于断言「确实是空的」） */
function cellAt(grid, row, col) {
  return (grid || [])[row] ? grid[row][col] : undefined;
}

/** 网格的行数与每行列数（断言「形状」用） */
function shapeOf(grid) {
  return (grid || []).map((line) => (line || []).length);
}

/**
 * 直接改库给背包某一格塞一个**带元数据**的物品（e2e-levelup 同款手法）
 *
 * 绑定与溯源只有「掉落拾取」一条产出路径（#789），要再造得把整个战斗链路搬进来 ——
 * 不值得。存档列本身就是权威数据，直接改库 = 模拟「捡过一件绑定掉落」之后的状态；
 * 后续断言验的是仓库操作**不动摇这份元数据**，这正是 #1410 要守的东西。
 * json_set 拼 `$.bag[0][1]` 这类下标太绕，整份读改写更直白。
 */
function setBagCell(dbPath, roleId, row, col, cell) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    const record = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const data = JSON.parse(record.data);
    if (!Array.isArray(data.bag)) data.bag = [];
    while (data.bag.length <= row) data.bag.push([]);
    const line = data.bag[row];
    while (line.length <= col) line.push(null);
    line[col] = cell;
    db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(data), roleId);
  } finally {
    db.close();
  }
}

/** 全 null 的空网格（造「客户端上报形状」用） */
function emptyGrid(rows, cols) {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => null));
}

/**
 * 直接改库替换整个仓库网格（造「308 格满仓」用，手法同 `setBagCell`）
 *
 * 服务端仓库是固定容器（#1830），没有「小仓库」可以造满了 —— 真实填满 308 格才验得到
 * 20040，靠 308 次 deposit 既慢又要反复补背包。改库 = 模拟「仓库里本来就堆满了」。
 */
function setWarehouseGrid(dbPath, roleId, grid) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    const record = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    const data = JSON.parse(record.data);
    data.warehouse = grid;
    db.prepare("UPDATE roles SET data = ? WHERE id = ?").run(JSON.stringify(data), roleId);
  } finally {
    db.close();
  }
}

/**
 * 直接改库替换整个背包网格（造「66 格满包」用，手法同 `setBagCell`）
 *
 * 背包自 #1837 起尺寸归服务端（6×11 = 66 格），已经没有「1×2 的小背包」可以造满 ——
 * 要验 20012（背包满）就得真实填满 66 格。
 */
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

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-warehouse-${Date.now()}.db`);
  const server = await startServer(dbPath);
  let serverChild = null;
  try {
    const { baseUrl } = server;
    serverChild = server.child;

    //#region 〇、准备

    group("准备：玩家、角色与管理端");
    const registered = await api(baseUrl, "POST", "auth/register", { body: { username: "wh_player", password: "pass1234" } });
    const token = registered.data && registered.data.token;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "仓库管理员", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && created.data.online === true, "准备：角色已创建并自动在线", created.message);
    const adminToken = await registerAdmin(baseUrl, "wh_admin", "Admin#123456");
    check(!!adminToken, "准备：管理员已登录（造状态只有这条路）");
    // 背包三格：两样整理 / 搬运的守恒对象 + 一个空格（稀疏格子把网格撑到 1×3）
    const seeded = await api(baseUrl, "PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: "drug_hp_1", count: 2 }, { row: 0, col: 2, id: "material_iron", count: 1 }] },
    });
    check(seeded.code === 0, "准备：管理端把两样物品注入背包", seeded.message);

    // 仓库形状归服务端（#1830）：建号即 28×11 = 308 格，不再需要客户端先 PUT 一次喂形状
    const initial = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual(shapeOf(initial.data.data.warehouse).length, 28, "准备：建号即 28 行仓库（服务端铺，不等客户端）");
    checkEqual(shapeOf(initial.data.data.warehouse).every((cols) => cols === 11), true, "准备：每行 11 列（合计 308 格）");
    checkEqual(countInGrid(initial.data.data.warehouse, "drug_hp_1"), 0, "准备：仓库是空的");

    const other = await api(baseUrl, "POST", "auth/register", { body: { username: "wh_other", password: "pass1234" } });
    const otherToken = other.data && other.data.token;

    //#endregion

    //#region 〇点五、校验消息全中文（#1172 兜底层）

    group("〇点五、校验消息全中文（#1172：warehouse-op 的裸装饰器走兜底翻译层）");

    // WarehouseOpDto 的 @Max(WAREHOUSE_ROWS - 1) 是裸装饰器（没有 message）：
    // 全局管道把英文默认模板翻译成「路径：不能大于 N」，不允许漏出 must not be greater than
    const badRow = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "deposit", row: 999, col: 0, revision: 1 } });
    check(
      badRow.code === 40000 && /不能大于 27/.test(String(badRow.message)) && !/must /.test(String(badRow.message)),
      "A：行号越界的消息是中文，且上限是仓库 28 行（「row：不能大于 27」）",
      JSON.stringify(badRow && { code: badRow.code, message: badRow.message }),
    );

    //#endregion

    //#region 一、存入：背包格 → 仓库第一个空格

    group("一、存入（落点服务端找）");
    const deposited = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "deposit", row: 0, col: 0, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(deposited.code, 0, "存入背包 (0,0) 的药", deposited.message);
    checkEqual(deposited.data.action, "deposit", "响应带回本次动作（客户端据此刷新两边网格）");
    checkEqual((cellAt(deposited.data.data.warehouse, 0, 0) || {}).id, "drug_hp_1", "落点是仓库第一个空格（0,0）");
    checkEqual((cellAt(deposited.data.data.warehouse, 0, 0) || {}).count, 2, "整格搬运，件数原样");
    checkEqual(cellAt(deposited.data.data.bag, 0, 0), null, "背包那一格空了");
    checkEqual(
      deposited.data.revision,
      (await revOf(baseUrl, roleId, token)),
      "修订号随操作前进（乐观锁基线）",
    );

    // 绑定与溯源：改库造一件「掉落即绑定」的药（只有拾取一条产出路径，不值得搬整个战斗链路）
    setBagCell(dbPath, roleId, 0, 1, { id: "drug_hp_1", count: 1, bound: true, from: { monster: "暗之牛魔王", at: 1700000000000 } });
    const boundGet = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual((cellAt(boundGet.data.data.bag, 0, 1) || {}).bound, true, "准备：改库注入的绑定药已在背包 (0,1)");
    const depositedBound = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "deposit", row: 0, col: 1, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(depositedBound.code, 0, "绑定药存入仓库", depositedBound.message);
    const boundCell = cellAt(depositedBound.data.data.warehouse, 0, 1) || {};
    checkEqual(boundCell.bound, true, "绑定跟着格子走（入仓不洗白绑定）");
    checkEqual((boundCell.from || {}).monster, "暗之牛魔王", "掉落溯源跟着格子走（入仓不丢来源）");

    const depositedIron = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "deposit", row: 0, col: 2, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(depositedIron.code, 0, "铁也存入仓库", depositedIron.message);

    // 失败路径
    const depositEmpty = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "deposit", row: 0, col: 9, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(depositEmpty.code, 20041, "背包空格 / 越界格 → 20041（目标不合法）");
    const depositNoCell = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "deposit", revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(depositNoCell.code, 20041, "缺 row / col（找不到格子）→ 20041");

    //#endregion

    //#region 二、取出：仓库格 → 背包第一个空格

    group("二、取出（落点服务端找）");
    // 仓库 (0,1) 是绑定药；背包 (0,0) / (0,1) 都空着 → 落点是 (0,0)
    const withdrawnBound = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "withdraw", row: 0, col: 1, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(withdrawnBound.code, 0, "从仓库取出绑定药", withdrawnBound.message);
    checkEqual(withdrawnBound.data.action, "withdraw", "响应带回本次动作");
    const backCell = cellAt(withdrawnBound.data.data.bag, 0, 0) || {};
    checkEqual(backCell.id, "drug_hp_1", "落点是背包第一个空格（0,0）");
    checkEqual(backCell.bound, true, "取出后绑定还在（出仓不洗白绑定）");
    checkEqual((backCell.from || {}).monster, "暗之牛魔王", "取出后溯源还在（出仓不丢来源）");
    checkEqual(cellAt(withdrawnBound.data.data.warehouse, 0, 1), null, "仓库那一格空了");

    const withdrawnDrug = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "withdraw", row: 0, col: 0, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(withdrawnDrug.code, 0, "取出第二件（落点是背包下一个空格）", withdrawnDrug.message);
    checkEqual((cellAt(withdrawnDrug.data.data.bag, 0, 1) || {}).count, 2, "件数原样回到背包");

    const withdrawEmpty = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token, body: { action: "withdraw", row: 0, col: 1, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(withdrawEmpty.code, 20041, "仓库空格 → 20041");
    const afterFails = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual(countInGrid(afterFails.data.data.warehouse, "drug_hp_1"), 0, "被拒的取出没有动仓库（药已全在背包）");

    //#endregion

    //#region 三、整理：只验守恒

    group("三、整理（与 bag-op 同一纪律：排布听客户端的，服务端只验守恒）");
    // 此时仓库 28×11，内容只剩铁（(0,2) 那格 —— 第三次存入落在第一个空格）
    const whNow = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual(shapeOf(whNow.data.data.warehouse).length, 28, "仓库仍是 28 行（服务端尺寸，tidy 不改形状）");
    checkEqual(shapeOf(whNow.data.data.warehouse)[0], 11, "每行仍是 11 列");

    // 多一件：把铁从 1 改成 2 报上去
    const cheatMore = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, {
      token,
      body: {
        action: "tidy",
        cells: [
          { row: 0, col: 2, id: "material_iron", count: 1 },
          { row: 0, col: 0, id: "material_iron", count: 1 },
        ],
        revision: await revOf(baseUrl, roleId, token),
      },
    });
    checkEqual(cheatMore.code, 20041, "凭空多一件 → 20041（内容对不上）");

    // 少一件：整个删掉
    const cheatLess = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, {
      token,
      body: { action: "tidy", cells: [], revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(cheatLess.code, 20041, "少一件 → 20041");

    // 守恒排布照收：铁搬到另一个角落，位置真的变了
    const tidyMoved = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, {
      token,
      body: { action: "tidy", cells: [{ row: 1, col: 0, id: "material_iron", count: 1 }], revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(tidyMoved.code, 0, "守恒排布照收（整理只看件数守恒）", tidyMoved.message);
    checkEqual(tidyMoved.data.action, "tidy", "响应带回本次动作");
    checkEqual((cellAt(tidyMoved.data.data.warehouse, 1, 0) || {}).id, "material_iron", "位置真的按客户端那份排布改了");

    //#endregion

    //#region 四、仓库满 / 背包满（308 格真实填满，第二个账号）

    group("四、仓库满 / 背包满（308 格真实填满）");
    const otherReg = await api(baseUrl, "POST", "auth/register", { body: { username: "wh_hoarder", password: "pass1234" } });
    const otherPlayerToken = otherReg.data && otherReg.data.token;
    const role2Created = await api(baseUrl, "POST", "roles", { token: otherPlayerToken, body: { name: "囤货党", occupation: "1", sex: "1" } });
    const role2Id = role2Created.data && role2Created.data.id;
    checkEqual(role2Created.code, 0, "准备：第二个玩家与角色已就绪", role2Created.message);
    const role2Seed = await api(baseUrl, "PATCH", `admin/roles/${role2Id}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: "drug_hp_1", count: 1 }, { row: 0, col: 1, id: "material_iron", count: 1 }] },
    });
    checkEqual(role2Seed.code, 0, "准备：背包注入两件", role2Seed.message);

    // 仓库固定 308 格（#1830）：没有「1×1 小仓库」可造了，直接改库真实填满再验 20040
    const fullWarehouse = Array.from({ length: 28 }, () => Array.from({ length: 11 }, () => ({ id: "drug_hp_1", count: 1 })));
    setWarehouseGrid(dbPath, role2Id, fullWarehouse);
    const fullGet = await api(baseUrl, "GET", `roles/${role2Id}`, { token: otherPlayerToken });
    checkEqual(shapeOf(fullGet.data.data.warehouse).length, 28, "准备：仓库 28 行");
    checkEqual(countInGrid(fullGet.data.data.warehouse, "drug_hp_1"), 308, "准备：308 格全满");

    const depositFull = await api(baseUrl, "POST", `roles/${role2Id}/warehouse-op`, { token: otherPlayerToken, body: { action: "deposit", row: 0, col: 0, revision: await revOf(baseUrl, role2Id, otherPlayerToken) } });
    checkEqual(depositFull.code, 20040, "仓库满 → 20040（没有空格可落）");
    const afterFull = await api(baseUrl, "GET", `roles/${role2Id}`, { token: otherPlayerToken });
    checkEqual(countInGrid(afterFull.data.data.bag, "drug_hp_1"), 1, "被拒的存入没有动背包（药还在包里）");

    // 背包 66 格真实填满 → 取出撞 20012（与卸下装备同一提示口径）
    // #1837：背包尺寸归服务端（6×11），「造一个小背包」这条老路没有了
    const fullBag = Array.from({ length: 6 }, () => Array.from({ length: 11 }, () => ({ id: "drug_mp_1", count: 1 })));
    setBagGrid(dbPath, role2Id, fullBag);
    const bagFullGet = await api(baseUrl, "GET", `roles/${role2Id}`, { token: otherPlayerToken });
    checkEqual(shapeOf(bagFullGet.data.data.bag).length, 6, "准备：背包 6 行（服务端尺寸）");
    checkEqual(bagFullGet.data.data.bag.flat().filter(Boolean).length, 66, "准备：66 格全满");
    const withdrawBagFull = await api(baseUrl, "POST", `roles/${role2Id}/warehouse-op`, { token: otherPlayerToken, body: { action: "withdraw", row: 0, col: 0, revision: await revOf(baseUrl, role2Id, otherPlayerToken) } });
    checkEqual(withdrawBagFull.code, 20012, "背包满 → 20012");
    const afterBagFull = await api(baseUrl, "GET", `roles/${role2Id}`, { token: otherPlayerToken });
    checkEqual(countInGrid(afterBagFull.data.data.warehouse, "drug_hp_1"), 308, "被拒的取出没有动仓库（308 格原样）");

    // 腾出背包左格（PATCH 一件落在 (0,1)）→ 满仓里取出成功，且只动那一格
    const freed = await api(baseUrl, "PATCH", `admin/roles/${role2Id}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 1, id: "material_iron", count: 1 }] },
    });
    checkEqual(freed.code, 0, "准备：背包腾出 (0,0) 一格", freed.message);
    const withdrawFromFull = await api(baseUrl, "POST", `roles/${role2Id}/warehouse-op`, { token: otherPlayerToken, body: { action: "withdraw", row: 0, col: 0, revision: await revOf(baseUrl, role2Id, otherPlayerToken) } });
    checkEqual(withdrawFromFull.code, 0, "满仓里取出一格（背包有空位就给取）", withdrawFromFull.message);
    checkEqual(cellAt(withdrawFromFull.data.data.warehouse, 0, 0), null, "仓库 (0,0) 空了");
    checkEqual(countInGrid(withdrawFromFull.data.data.warehouse, "drug_hp_1"), 307, "其余 307 格原样（没有连带清仓）");

    //#endregion

    //#region 四点五、老档（warehouse: []）首次存入：服务端自己铺满 308 格

    group("四点五、老档空仓库（#1830：不再等客户端喂形状）");
    const legacyCreated = await api(baseUrl, "POST", "roles", { token: otherToken, body: { name: "老档号", occupation: "1", sex: "1" } });
    const legacyId = legacyCreated.data && legacyCreated.data.id;
    checkEqual(legacyCreated.code, 0, "准备：老档号已创建", legacyCreated.message);
    const legacySeed = await api(baseUrl, "PATCH", `admin/roles/${legacyId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bag: [{ row: 0, col: 0, id: "drug_hp_1", count: 1 }] },
    });
    checkEqual(legacySeed.code, 0, "准备：背包一件药", legacySeed.message);
    // 模拟 #1830 之前的存量档：仓库字段是空数组（没有形状）
    setWarehouseGrid(dbPath, legacyId, []);
    const legacyIn = await api(baseUrl, "POST", `roles/${legacyId}/warehouse-op`, { token: otherToken, body: { action: "deposit", row: 0, col: 0, revision: await revOf(baseUrl, legacyId, otherToken) } });
    checkEqual(legacyIn.code, 0, "空数组成交（不再误报「仓库已满」）", legacyIn.message);
    checkEqual(shapeOf(legacyIn.data.data.warehouse).length, 28, "首次写入即铺成 28 行");
    checkEqual(shapeOf(legacyIn.data.data.warehouse)[0], 11, "每行 11 列（合计 308 格）");
    checkEqual((cellAt(legacyIn.data.data.warehouse, 0, 0) || {}).id, "drug_hp_1", "落点是第一个空格 (0,0)");

    //#endregion

    //#region 五、权威边界：PUT 改不动仓库内容，形状恒服务端 28×11

    group("五、权威边界（内容取库里、尺寸恒服务端）");
    const fresh = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const tampered = JSON.parse(JSON.stringify(fresh.data.data));
    // ① 往仓库塞一件库里没有的东西（(0,2) 是空格）
    tampered.warehouse[0][2] = { id: "cloth_17", count: 1 };
    const saved = await api(baseUrl, "PUT", `roles/${roleId}`, { token, body: { data: tampered, revision: fresh.data.revision } });
    check(saved.code === 0, "存档照常受理（回填而不是拒收）", saved.message);
    checkEqual(cellAt(saved.data.data.warehouse, 0, 2), null, "塞进仓库的顶级衣服被回填掉（库里没有就是没有）");
    checkEqual(countInGrid(saved.data.data.warehouse, "material_iron"), 1, "仓库里真有的东西一件没丢");
    checkEqual(shapeOf(saved.data.data.warehouse).length, 28, "仓库仍是 28 行（尺寸归服务端）");

    // ② 多报 3 行 + 每行多 2 列 → 服务端仍按 28×11 归一（#1830：不再跟着客户端长个）
    const beforeGrow = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const grown = JSON.parse(JSON.stringify(beforeGrow.data.data));
    grown.warehouse = [...grown.warehouse, ...emptyGrid(3, 13)];
    const grownSaved = await api(baseUrl, "PUT", `roles/${roleId}`, { token, body: { data: grown, revision: beforeGrow.data.revision } });
    checkEqual(shapeOf(grownSaved.data.data.warehouse).length, 28, "多报的行被丢掉（尺寸归服务端，客户端说了不算）");
    checkEqual(shapeOf(grownSaved.data.data.warehouse)[0], 11, "每行列数也按服务端配置");
    checkEqual(countInGrid(grownSaved.data.data.warehouse, "material_iron"), 1, "归一过程中一件东西都没丢");

    // ③ 只报 1 行（比库里少 27 行）→ 服务端按库里的内容补回 28 行，铁还在原格
    const beforeShrink = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const shrunk = JSON.parse(JSON.stringify(beforeShrink.data.data));
    shrunk.warehouse = shrunk.warehouse.slice(0, 1);
    const shrunkSaved = await api(baseUrl, "PUT", `roles/${roleId}`, { token, body: { data: shrunk, revision: beforeShrink.data.revision } });
    checkEqual(shapeOf(shrunkSaved.data.data.warehouse).length, 28, "客户端只报 1 行也补回 28 行（内容取库里的）");
    checkEqual((cellAt(shrunkSaved.data.data.warehouse, 1, 0) || {}).id, "material_iron", "铁还在库里那一格（按客户端那份缩 = 什么都没发生）");

    //#endregion

    //#region 六、乐观锁与归属

    group("六、乐观锁与归属");
    const latest = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const stale = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, {
      token,
      body: { action: "deposit", row: 0, col: 0, revision: latest.data.revision - 1 },
    });
    checkEqual(stale.code, 20006, "revision 落后 → 20006");
    // 基线用**属主**的 token 取：这条验的是「越权 → 40300」，不能让它先在取基线那一步
    // 403 掉、把请求退化成「缺 revision 的 400」，那样越权判据就被掩盖了（#820）
    const foreign = await api(baseUrl, "POST", `roles/${roleId}/warehouse-op`, { token: otherToken, body: { action: "deposit", row: 0, col: 0, revision: await revOf(baseUrl, roleId, token) } });
    checkEqual(foreign.code, 40300, "别人的角色 → 40300（越权一律拒绝）");

    //#endregion

    if (failed > 0) {
      console.log(`\n❌ 仓库 e2e：${failed} 项断言不通过`);
      failures.forEach((label) => console.log(`  - ${label}`));
      console.log("\n服务端日志尾部：");
      console.log(server.logs().split("\n").slice(-30).join("\n"));
      process.exitCode = 1;
    } else {
      console.log(`\n✅ 仓库 e2e 全部通过（${passed} 项断言）`);
    }
  } finally {
    if (serverChild) serverChild.kill("SIGTERM");
    await sleep(300);
    try {
      fs.unlinkSync(dbPath);
    } catch {
      /* 临时库随缘清理 */
    }
  }
})();
