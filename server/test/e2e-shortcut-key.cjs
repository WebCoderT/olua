/**
 * 快捷键设键 e2e（#2019：服务端权威写入，消除切图 / 重进丢键）
 *
 * 现场：拖拽技能到快捷栏设键后，切图 / 重进游戏时快捷栏又空了（有时少一个）。
 * 根因：旧口径先改本地 role.shortcutKeys、靠 RoleSync 防抖（1.5s）写库，且设键不改 revision；
 * 重连时服务端推的 roleUpdate 基线帧还是旧数组、相等 revision 照常整份覆盖，本地镜像被冲回空。
 *
 * 新口径：整份槽位数组走 POST /roles/:id/shortcut-key，服务端读改写、revision+1 立即落库；
 * 客户端按应答 / 帧回填，不再本地预写。这份 e2e 盯的不变量：
 * 一、设键成功 → revision+1、data.shortcutKeys 落库、相同 revision 复核稳定（= 重连基线帧来源）
 * 二、错 revision → 409 / 20006 且库里数组不动
 * 三、PUT 存档塞假 shortcutKeys → 服务端权威边界按库回填（本地再也盖不掉服务端的键）
 * 四、空 keys = 清空所有键（合法语义，不是 400）
 * 五、结构校验（非法 key / 缺 revision）→ 40000 且不写库
 * 六、被管理员下线 → 20007，不写库
 *
 * 走的是 dist/，前置是 npm run build。用法：npm run test:e2e:shortcut-key
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { revOfWith } = require("./lib/role-save.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "e2e-shortcut-admin";
const ADMIN_ZONE = 1;

let passed = 0;
let failed = 0;
const failures = [];
function group(title) { console.log(`\n▶ ${title}`); }
function check(condition, label, detail = "") {
  if (condition) { passed += 1; return true; }
  failed += 1;
  failures.push(label);
  console.log(`  ✗ ${label}${detail ? ` —— ${detail}` : ""}`);
  return false;
}
function checkEqual(actual, expected, label) {
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
}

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
      JWT_SECRET: "e2e-shortcut-secret",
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
    } catch { /* 还没起来 */ }
    await sleep(100);
  }
  throw new Error("等待服务启动超时");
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
  try { return await response.json(); } catch { return null; }
}

const revOf = (baseUrl, roleId, token) =>
  revOfWith((method, route, options) => api(baseUrl, method, route, options), roleId, token);

async function registerAdmin(baseUrl, username, password) {
  await api(baseUrl, "POST", "admin/auth/register", { body: { username, password, registerCode: ADMIN_CODE } });
  const login = await api(baseUrl, "POST", "admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  return login.data && login.data.token;
}

/** 读库里存档的 shortcutKeys（权威真相，绕过任何客户端镜像） */
function storedKeys(dbPath, roleId) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    const record = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
    return JSON.parse(record.data).shortcutKeys;
  } finally {
    db.close();
  }
}

/** 一份对齐后的 10 格槽位（label / key 与客户端 initialShortcutKeys 同口径） */
function slots(overrides = {}) {
  const keys = [49, 50, 51, 52, 53, 54, 55, 56, 57, 48];
  return keys.map((key, i) => ({
    label: key === 48 ? "0" : String(i + 1),
    key,
    skillId: overrides[key] ?? null,
  }));
}

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-shortcut-${Date.now()}.db`);
  const server = await startServer(dbPath);
  try {
    const { baseUrl } = server;

    //#region 〇、准备
    group("准备：玩家与角色");
    const registered = await api(baseUrl, "POST", "auth/register", { body: { username: "sc_player", password: "pass1234" } });
    const token = registered.data && registered.data.token;
    const accountId = registered.data && registered.data.account && registered.data.account.id;
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "快捷键测试", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && created.data.online === true, "准备：角色已创建并自动在线", created.message);
    const adminToken = await registerAdmin(baseUrl, "sc_admin", "Admin#123456");
    check(!!adminToken, "准备：管理员已登录");
    //#endregion

    //#region 一、设键成功 → revision+1 且落库稳定
    group("一、设键成功（读改写落库、revision+1）");
    const baseRev = await revOf(baseUrl, roleId, token);
    const bound = slots({ 49: "1001", 50: "1002" });
    const set = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: bound, revision: baseRev },
    });
    checkEqual(set.code, 0, "设键成功", set.message);
    checkEqual(set.data.revision, baseRev + 1, "revision 原子 +1");
    checkEqual((set.data.data.shortcutKeys || []).length, 10, "应答带回完整 10 格槽位");
    checkEqual((set.data.data.shortcutKeys[0] || {}).skillId, "1001", "应答带回新绑定的技能（第 1 格）");
    checkEqual((set.data.data.shortcutKeys[1] || {}).skillId, "1002", "应答带回新绑定的技能（第 2 格）");
    // 库里真相 = 应答值（切图 / 重连的基线帧从库里现读，见 realtime.service.buildRoleUpdate）
    const dbKeys = storedKeys(dbPath, roleId);
    checkEqual((dbKeys[0] || {}).skillId, "1001", "库里第 1 格已落库（重连基线帧来源）");
    checkEqual((dbKeys[1] || {}).skillId, "1002", "库里第 2 格已落库");
    const afterRev = await revOf(baseUrl, roleId, token);
    checkEqual(afterRev, baseRev + 1, "GET 复核 revision 与应答一致（相同 revision 的帧带新值）");
    const detail = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    checkEqual((detail.data.data.shortcutKeys[0] || {}).skillId, "1001", "重进拉详情拿到新键（不再被基线帧冲回空）");
    //#endregion

    //#region 二、乐观锁冲突
    group("二、过期 revision → 20006 且库不动");
    const stale = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: slots({ 49: "9999" }), revision: baseRev },
    });
    checkEqual(stale.code, 20006, "用设键前的旧 revision → 20006");
    checkEqual(stale.data, null, "冲突时 data 恒 null（服务端权威纪律）");
    checkEqual((storedKeys(dbPath, roleId)[0] || {}).skillId, "1001", "冲突没写库：第 1 格仍是新键");
    //#endregion

    //#region 三、PUT 存档不能覆盖 shortcutKeys（服务端权威边界）
    group("三、PUT 存档塞假键 → 按库回填");
    const current = await api(baseUrl, "GET", `roles/${roleId}`, { token });
    const fakeData = { ...current.data.data, shortcutKeys: slots({ 49: "8888" }) };
    const saved = await api(baseUrl, "PUT", `roles/${roleId}`, {
      token, body: { data: fakeData, revision: current.data.revision },
    });
    checkEqual(saved.code, 0, "存档照常保存（不拒收，只回填字段）", saved.message);
    checkEqual((saved.data.data.shortcutKeys[0] || {}).skillId, "1001", "回执里 shortcutKeys 被回填成库里的新键");
    checkEqual((storedKeys(dbPath, roleId)[0] || {}).skillId, "1001", "库里没被假键盖掉（本地双写口已封）");
    //#endregion

    //#region 四、空 keys = 清空所有键（合法语义）
    group("四、空 keys = 清空所有键（合法）");
    const cleared = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: [], revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(cleared.code, 0, "空数组合法（清空所有快捷键）", cleared.message);
    checkEqual((cleared.data.data.shortcutKeys || []).length, 0, "应答带回空数组");
    checkEqual((storedKeys(dbPath, roleId) || []).length, 0, "库里已清空");
    // 设回去，供后续段用
    const reset = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: bound, revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(reset.code, 0, "重新设回两格", reset.message);
    //#endregion

    //#region 五、结构校验
    group("五、结构校验（40000，不写库）");
    const badKey = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: [{ label: "1", key: 999, skillId: "1001" }], revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(badKey.code, 40000, "非法 key（>255）→ 40000");
    const noRevision = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: slots() },
    });
    checkEqual(noRevision.code, 40000, "缺 revision → 40000");
    checkEqual((storedKeys(dbPath, roleId)[0] || {}).skillId, "1001", "两段校验都没写库");
    //#endregion

    //#region 五b、基础攻击照常可绑（#2125：服务端只验结构，不认技能清单）
    // 客户端曾自己拦着（#1743 的「左键专用」口径），服务端这条接口从 #2019 起就没看过技能表。
    // 这里把它钉成「结构合法就收」—— 客户端放开后若哪天有人想在这条路上加技能白名单，会先红这条。
    group("五b、基础攻击 id（1000）照常设键（服务端只验结构）");
    const basicSet = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: slots({ 49: "1000", 50: "1002" }), revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(basicSet.code, 0, "基础攻击 id 设键成功", basicSet.message);
    checkEqual((storedKeys(dbPath, roleId)[0] || {}).skillId, "1000", "库里第 1 格已落库（服务端不按技能类型拒）");
    // 设回普通技能，供后续段（被下线 → 不写库）继续用同一基线
    const restoreNormal = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: bound, revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(restoreNormal.code, 0, "设回两格普通技能", restoreNormal.message);
    //#endregion

    //#region 六、被管理员下线 → 20007
    group("六、被踢下线 → 20007");
    const kicked = await api(baseUrl, "POST", `admin/accounts/${accountId}/offline`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    checkEqual(kicked.code, 0, "准备：管理端把账号踢下线", kicked.message);
    const kickedSet = await api(baseUrl, "POST", `roles/${roleId}/shortcut-key`, {
      token, body: { keys: slots({ 49: "7777" }), revision: await revOf(baseUrl, roleId, token) },
    });
    checkEqual(kickedSet.code, 20007, "被下线后设键 → 20007");
    checkEqual((storedKeys(dbPath, roleId)[0] || {}).skillId, "1001", "被下线没写库");
    //#endregion

    if (failed === 0) console.log("\nPASS：快捷键服务端权威写入（设键落库 / 乐观锁 / 权威边界 / 下线 / 结构校验）全部通过。");
  } finally {
    if (server.child && server.child.exitCode === null) server.child.kill();
    try { fs.unlinkSync(dbPath); } catch { /* 临时库可能已删 */ }
  }
  if (failed > 0) {
    console.log(`\n失败 ${failed} 条：${failures.join("；")}`);
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
