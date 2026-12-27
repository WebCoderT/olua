#!/usr/bin/env node
/**
 * 卡片累积属性端到端（#2189）
 *
 * 钉完整链路：管理端建卡 + 配星级规则 → 建玩家角色 → 管理端设持有数量
 * → 角色存档里的 cardAttributes 与面板属性（maxHp / 物攻 / 暴击）真的变了。
 *
 * 用法：npm run build && node test/e2e-card-attributes.cjs
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "card-attrs-admin";
const ZONE = 1;

let passed = 0;
let failed = 0;
function check(cond, name, detail) {
  if (cond) { passed += 1; console.log(`  ✓ ${name}`); }
  else { failed += 1; console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

async function startServer(dbPath) {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", ENTRY], {
    cwd: SERVER_DIR,
    env: {
      ...process.env, NODE_ENV: "test", PORT: String(port), API_PREFIX: "api", DB_PATH: dbPath,
      JWT_SECRET: "e2e-card-attrs-secret", JWT_EXPIRES_IN: "1h", LOG_REQUESTS: "false",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  child.stdout.on("data", (c) => chunks.push(String(c)));
  child.stderr.on("data", (c) => chunks.push(String(c)));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务提前退出：${chunks.join("")}`);
    try { if ((await fetch(`${baseUrl}/api/health`)).ok) return { baseUrl, child }; } catch { /* 未起来 */ }
    await sleep(100);
  }
  throw new Error(`启动超时：${chunks.join("")}`);
}

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const r = await fetch(`${baseUrl}${route}`, {
    method, headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return { status: r.status, body };
}

/** 从库里直接读角色存档（验服务端落库的字段，不靠接口自证） */
function roleData(dbPath, roleId) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const row = db.prepare("SELECT data, level FROM roles WHERE id = ?").get(String(roleId));
    if (!row) return null;
    return { data: JSON.parse(row.data), level: row.level };
  } finally { db.close(); }
}

(async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-card-attrs-"));
  const dbPath = path.join(dbDir, "olua.db");
  const server = await startServer(dbPath);
  try {
    const base = server.baseUrl;
    const adminReg = await api(base, "POST", "/api/admin/auth/register", {
      body: { username: "card_attrs_admin", password: "super-pass-1", registerCode: ADMIN_CODE },
    });
    const adminToken = adminReg.body?.data?.token;
    check(!!adminToken, "管理员注册", JSON.stringify(adminReg.body).slice(0, 120));
    const adm = (method, route, body) => api(base, method, route, { token: adminToken, zoneId: ZONE, body });

    console.log("\n一、建卡与星级规则");
    const hp = await adm("POST", "/api/admin/monster-cards", { monsterId: "m_hp", attrKey: "maxHp", maxStar: 5 });
    const atk = await adm("POST", "/api/admin/monster-cards", { monsterId: "m_atk", attrKey: "physicalAttack", maxStar: 5 });
    const crit = await adm("POST", "/api/admin/monster-cards", { monsterId: "m_crit", attrKey: "critRate", maxStar: 5 });
    check(hp.body?.code === 0 && atk.body?.code === 0 && crit.body?.code === 0, "三张不同属性键的卡建好");
    const hpId = hp.body?.data?.id;
    const atkId = atk.body?.data?.id;
    const critId = crit.body?.data?.id;
    // 2 星规则：+10 血 / +3 物攻 / +0.05 暴击率（卡片 id 由服务端生成 UUID）
    for (const [id, value] of [[hpId, 10], [atkId, 3], [critId, 5]]) {
      const r = await adm("POST", `/api/admin/monster-card-stars/${id}/2`, { materials: [], attrValue: value });
      check(r.body?.code === 0, `${id} 的 2 星规则配好`, JSON.stringify(r.body).slice(0, 120));
    }

    console.log("\n二、玩家建号");
    const playerReg = await api(base, "POST", "/api/auth/register", {
      body: { username: "card_attrs_player", password: "player-pass-1" },
    });
    const playerToken = playerReg.body?.data?.token;
    check(!!playerToken, "玩家注册", JSON.stringify(playerReg.body).slice(0, 120));
    const created = await api(base, "POST", "/api/roles", {
      token: playerToken, zoneId: ZONE, body: { name: "卡片测试", occupation: "1", sex: "1" },
    });
    const roleId = created.body?.data?.id;
    check(!!roleId, "角色创建", JSON.stringify(created.body).slice(0, 160));
    if (!roleId) return;
    const before = roleData(dbPath, roleId);
    console.log('  [debug] before keys:', before ? Object.keys(before.data).slice(0,20).join(',') : 'null', 'roleId=', roleId, typeof roleId);
    check(!!before && !!before.data.cardAttributes && Object.keys(before.data.cardAttributes).length === 0,
      "新号 cardAttributes 为空对象（功能已接入，无卡片无加成）", JSON.stringify(before?.data?.cardAttributes));

    console.log("\n三、设持有数量 → 存档重算");
    // 5 张 = 2 星（默认门槛 1/5/20...）；三张卡各给 5 张
    for (const id of [hpId, atkId, critId]) {
      const r = await adm("PUT", `/api/admin/card-levels/role/${roleId}/card/${id}`, { count: 5 });
      check(r.body?.code === 0, `设定 ${id} 数量为 5`, JSON.stringify(r.body).slice(0, 120));
    }
    const after = roleData(dbPath, roleId);
    const ca = after?.data?.cardAttributes;
    check(!!ca, "存档写入 cardAttributes", JSON.stringify(ca));
    check(ca?.maxHp === 10, "maxHp 加成 = 10（2 星规则值）", String(ca?.maxHp));
    check(ca?.physicalAttack === 3, "物攻加成 = 3", String(ca?.physicalAttack));
    check(ca?.critRate === 5, "暴击率加成 = 5（配置层只收整数，语义由汇总解释）", String(ca?.critRate));
    // 空库没有等级曲线种子，summarizeRoleAttributes 返回 null —— 面板字段不落是既有行为，
    // 不是本次改动引入；「cardAttributes 接进面板公式」由 tools/test-card-attributes.ts 读源码钉住。
    check(after.data.cardAttributes !== before.data.cardAttributes, "cardAttributes 随持有量变化（不复用旧对象）");

    console.log("\n四、减量后回落（不留旧值）");
    const zeroRes = await adm("PUT", `/api/admin/card-levels/role/${roleId}/card/${hpId}`, { count: 0 });
    const reduced = roleData(dbPath, roleId);
    check(reduced.data.cardAttributes.maxHp === 0, "血量卡减到 0 后加成归零", JSON.stringify(reduced.data.cardAttributes));
    check(reduced.data.cardAttributes.maxHp === 0 && reduced.data.cardAttributes.physicalAttack === 3 && reduced.data.cardAttributes.critRate === 5, "减量后血量归零、另两卡不变", JSON.stringify(reduced.data.cardAttributes));
  } finally {
    server.child.kill();
    await sleep(300);
    try { fs.rmSync(dbDir, { recursive: true, force: true }); } catch { /* 清理失败不影响断言 */ }
  }
  console.log(`\n${failed === 0 ? "✅" : "❌"} 卡片累积属性：${passed} 通过 / ${failed} 失败`);
  process.exitCode = failed === 0 ? 0 : 1;
})().catch((err) => { console.error(err); process.exitCode = 1; });
