#!/usr/bin/env node
/**
 * 管理端「掉落配置」分页检索 e2e（#2181）
 *
 * 钉四件事（都是页面会安静出错的地方）：
 * 1. 分页结构 list/total/page/size 齐全，size 切片真的生效；
 * 2. 四个筛选条件（keyword / goodId / referenced / kind）各自收窄结果；
 * 3. 派生统计（refCount / totalWeight / cardEntryCount）随数据正确；
 * 4. 快照接口 listTables 仍全量（分页不能顶替它喂客户端）；
 * 5. 每张表必带注释（UUID 化之前的表名），可按注释筛、可改、空注释被 400 拦住。
 *
 * 用法：npm run build && node test/e2e-drop-table-page.cjs
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "drop-page-code";

let passed = 0;
let failed = 0;
function check(cond, name, detail) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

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
      JWT_SECRET: "e2e-drop-page-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      DB_PATH: env.DB_PATH,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const errors = [];
  child.stderr.on("data", (c) => errors.push(String(c)));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务提前退出 ${child.exitCode}\n${errors.join("")}`);
    try {
      const r = await fetch(`${baseUrl}/api/health`);
      if (r.ok) return { baseUrl, kill: async () => { child.kill("SIGTERM"); await new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once("exit", resolve); setTimeout(resolve, 3000); }); } };
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`启动超时\n${errors.join("")}`);
}

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const r = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let body = null;
  try { body = await r.json(); } catch { body = null; }
  return { status: r.status, body };
}

/** 直接插一张卡片（card 类型条目要求卡片存在） */
function seedCard(dbPath, id) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(
      `INSERT OR REPLACE INTO monster_cards (id, monster_id, label, icon, quality, max_star, attr_key, updated_at)
       VALUES (?, '', '测试卡片', '', 1, 10, 'maxHp', ?)`,
    ).run(id, Date.now());
  } finally { db.close(); }
}

/** 直接插物品并刷新缓存（建表要求 goodId 在物品总表） */
function seedItem(dbPath, id, label) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(
      `INSERT OR REPLACE INTO items (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, updated_at)
       VALUES (?, 'material', ?, '', '', 1, 0, 1, 0, ?)`,
    ).run(id, label, Date.now());
  } finally { db.close(); }
}

(async () => {
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-drop-page-db-"));
  const dbPath = path.join(dbDir, "olua.db");
  const server = await startServer({ DB_PATH: dbPath });
  try {
    const reg = await api(server.baseUrl, "POST", "/api/admin/auth/register", {
      body: { username: "drop_page", password: "drop-page-pass", registerCode: ADMIN_CODE },
    });
    const token = reg.body?.data?.token;
    check(!!token, "注册管理员拿到令牌", JSON.stringify(reg.body).slice(0, 120));
    if (!token) return;

    const coinId = randomUUID();
    const gemId = randomUUID();
    const cardId = randomUUID();
    seedItem(dbPath, coinId, "金币材料");
    seedItem(dbPath, gemId, "宝石材料");
    seedCard(dbPath, cardId);
    // 写操作会触发缓存全量重装；用 PATCH items 把直插的两行装进内存缓存
    await api(server.baseUrl, "PATCH", `/api/admin/items/${coinId}`, { token, body: { label: "金币材料" } });

    // 建三张表：一张 item 两张条目，一张 card 条目，一张同名前缀表（测筛选）；id 由服务端生成 UUID
    const specs = [
      { key: "common", note: "1转BOSS掉落表【装备】", picks: [1, 3], entries: [{ goodId: coinId, weight: 3 }, { goodId: gemId, weight: 1 }] },
      { key: "card", note: "2转卡片BOSS掉落表【普通品质】", picks: 2, entries: [{ kind: "card", goodId: cardId, weight: 5 }] },
      { key: "other", note: "日常掉落表", picks: 1, entries: [{ goodId: gemId, weight: 1 }] },
    ];
    const ids = {};
    for (const t of specs) {
      const r = await api(server.baseUrl, "POST", "/api/admin/drop-tables", {
        token,
        body: { note: t.note, picks: t.picks, entries: t.entries },
      });
      const id = r.body?.data?.id;
      ids[t.key] = id;
      check(r.body?.code === 0 && typeof id === "string" && id.length === 36, `建表 ${t.key}`, JSON.stringify(r.body).slice(0, 120));
      check(r.body?.data?.note === t.note, `建表 ${t.key} 回包带注释`, String(r.body?.data?.note));
    }
    const noNote = await api(server.baseUrl, "POST", "/api/admin/drop-tables", {
      token,
      body: { picks: 1, entries: [{ goodId: gemId, weight: 1 }] },
    });
    check(noNote.status === 400, "不填注释建表被 400 拦住", `status=${noNote.status}`);

    console.log("\n一、分页结构");
    const p1 = await api(server.baseUrl, "GET", "/api/admin/drop-tables/page?page=1&size=2", { token });
    const d1 = p1.body?.data;
    check(p1.status === 200 && d1 && Array.isArray(d1.list), "接口 200 且 list 是数组", JSON.stringify(p1.body).slice(0, 120));
    check(d1?.total === 3 && d1?.page === 1 && d1?.size === 2, "total/page/size 正确", JSON.stringify(d1 && { total: d1.total, page: d1.page, size: d1.size }));
    check(d1?.list?.length === 2, "size=2 只回两条", `实际 ${d1?.list?.length}`);
    const p2 = await api(server.baseUrl, "GET", "/api/admin/drop-tables/page?page=2&size=2", { token });
    check(p2.body?.data?.list?.length === 1, "第二页剩一条", `实际 ${p2.body?.data?.list?.length}`);

    console.log("\n二、派生统计");
    const common = d1?.list?.find((x) => x.id === ids.common);
    check(!!common && common.totalWeight === 4, "totalWeight = 3+1 = 4", JSON.stringify(common && common.totalWeight));
    check(!!common && common.refCount === 0, "未被引用的表 refCount=0（可删）", JSON.stringify(common && common.refCount));
    const card = (d1?.list || []).concat(p2.body?.data?.list || []).find((x) => x.id === ids.card);
    check(!!card && card.cardEntryCount === 1, "cardEntryCount 统计 card 条目", JSON.stringify(card && card.cardEntryCount));

    console.log("\n三、四个筛选条件");
    const kw = await api(server.baseUrl, "GET", `/api/admin/drop-tables/page?keyword=${ids.card}`, { token });
    check(kw.body?.data?.total === 1 && kw.body?.data?.list?.[0]?.id === ids.card, "keyword 按表 id 筛", JSON.stringify(kw.body?.data?.total));
    const kwNote = await api(server.baseUrl, "GET", `/api/admin/drop-tables/page?keyword=${encodeURIComponent("卡片BOSS")}`, { token });
    check(kwNote.body?.data?.total === 1 && kwNote.body?.data?.list?.[0]?.id === ids.card, "keyword 按注释筛", JSON.stringify(kwNote.body?.data?.total));
    const rename = await api(server.baseUrl, "PATCH", `/api/admin/drop-tables/${ids.other}`, {
      token,
      body: { note: "改过的注释" },
    });
    check(rename.body?.data?.note === "改过的注释", "PATCH 可单独改注释", String(rename.body?.data?.note));
    const good = await api(server.baseUrl, "GET", `/api/admin/drop-tables/page?goodId=${coinId}`, { token });
    check(good.body?.data?.total === 1 && good.body?.data?.list?.[0]?.id === ids.common, "goodId 精确筛条目物品", JSON.stringify(good.body?.data?.total));
    const all = await api(server.baseUrl, "GET", "/api/admin/drop-tables/page?referenced=unreferenced", { token });
    const refd = await api(server.baseUrl, "GET", "/api/admin/drop-tables/page?referenced=referenced", { token });
    check(all.body?.data?.total === 3 && refd.body?.data?.total === 0, "referenced 状态筛（当前 0 引用）", `unref=${all.body?.data?.total} ref=${refd.body?.data?.total}`);
    const kind = await api(server.baseUrl, "GET", "/api/admin/drop-tables/page?kind=card", { token });
    check(kind.body?.data?.total === 1 && kind.body?.data?.list?.[0]?.id === ids.card, "kind 筛 card 条目", JSON.stringify(kind.body?.data?.total));

    console.log("\n四、快照仍全量");
    const snap = await api(server.baseUrl, "GET", "/api/admin/drop-tables", { token });
    check(snap.body?.data?.list?.length === 3, "listTables 快照仍返回全部 3 张（未被分页影响）", `实际 ${snap.body?.data?.list?.length}`);
  } finally {
    await server.kill();
    // Windows 上服务进程还持着 .db 句柄时 rmSync 会 EBUSY；上面已等 exit，这里再兜一次
    try { fs.rmSync(dbDir, { recursive: true, force: true }); } catch { /* 临时目录清理失败不影响断言 */ }
  }
  console.log(`\n${failed === 0 ? "✅" : "❌"} 掉落表分页：${passed} 通过 / ${failed} 失败`);
  process.exitCode = failed === 0 ? 0 : 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
