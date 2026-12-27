#!/usr/bin/env node
/**
 * 服务端 e2e：怪物卡片配置（#2147）
 *
 * 钉的是「配置模型」这件事，不碰战斗结算（本期客户端未接入）：
 * 一、卡片 CRUD：缺省派生 id / 名称，id 唯一（50171），部分更新，列表筛选
 * 二、星级规则 CRUD：(cardId, targetStar) 定位，targetStar 只能 2~maxStar
 * 三、材料清单 / 属性包形状校验：空材料、越界星级、非数值属性 → 50173
 * 四、删卡级联删规则（返回值带 starsRemoved）
 * 五、删卡后再删规则 → 404（50170 先于 50172）
 *
 * 走 dist/，前置 npm run build。用法：npm run test:e2e:monster-cards
 */
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "monster-card-admin";
const ADMIN_ZONE = 1;

let passed = 0;
let failed = 0;
function check(ok, name, detail) {
  if (ok) { passed++; return; }
  failed++;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}
function group(title) { console.log(`\n— ${title} —`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const net = require("node:net");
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
      JWT_SECRET: "e2e-monster-card-secret", JWT_EXPIRES_IN: "1h", LOG_REQUESTS: "false",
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
  throw new Error("启动超时");
}
async function stopServer(server) {
  if (server && server.child.exitCode === null && !server.child.signalCode) {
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
    method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  try { return await response.json(); } catch { return null; }
}

(async () => {
  const dbPath = path.join(os.tmpdir(), `olua-e2e-monster-cards-${Date.now()}.db`);
  const server = await startServer(dbPath);
  const baseUrl = server.baseUrl;
  try {
    group("准备：注册管理员");
    const reg = await api(baseUrl, "POST", "admin/auth/register", {
      body: { username: "card_admin", password: "super-pass-1", registerCode: ADMIN_CODE },
    });
    const token = reg.data && reg.data.token;
    check(!!token, "管理员注册成功");
    const req = (method, route, body) => api(baseUrl, method, route, { token, zoneId: ADMIN_ZONE, body });

    group("一、卡片 CRUD");
    const created = await req("POST", "admin/monster-cards", { monsterId: "monster_1001", quality: 3, maxStar: 5 });
    const cardId = created.data && created.data.id;
    check(created.code === 0 && typeof cardId === "string" && /^[0-9a-f-]{36}$/.test(cardId), "id 由服务端分配 UUID", JSON.stringify(created));
    check(created.data.label === "卡片·monster_1001", "缺省名称派生");
    // #2195：缺省属性按品质自动选（quality=3 传说 → critRate），不再是写死 maxHp
    check(created.data.attrKey === "critRate", "缺省属性按品质选（传说→暴击率）", String(created.data.attrKey));
    const normalCard = await req("POST", "admin/monster-cards", { monsterId: "monster_1002", quality: 1, maxStar: 5 });
    check(normalCard.data.attrKey === "maxHp", "普通品质→生命", String(normalCard.data.attrKey));
    const customAttr = await req("POST", "admin/monster-cards", { monsterId: "monster_2002", attrKey: "physicalAttack", maxStar: 3 });
    check(customAttr.code === 0 && customAttr.data.attrKey === "physicalAttack", "属性可改成物攻", JSON.stringify(customAttr.data));
    const badAttrKey = await req("POST", "admin/monster-cards", { monsterId: "x_bad", attrKey: "notAnAttr" });
    check(badAttrKey.code === 40000, "属性键不在白名单被拒", String(badAttrKey.code));
    const dup = await req("POST", "admin/monster-cards", { monsterId: "x", id: cardId });
    check(dup.code === 0 && dup.data.id !== cardId, "入参 id 被忽略：再建一条拿到新 UUID", String(dup.code));
    if (dup.data && dup.data.id) await req("DELETE", `admin/monster-cards/${dup.data.id}`);
    const edited = await req("PATCH", `admin/monster-cards/${cardId}`, { label: "烈火卡", quality: 4 });
    check(edited.data.label === "烈火卡" && edited.data.quality === 4, "部分更新生效");
    const page = await req("GET", "admin/monster-cards?quality=4&keyword=烈火");
    check(page.data.total === 1 && page.data.list[0].id === cardId, "列表筛选");

    group("二、星级规则 CRUD");
    const mat = [{ star: 1, count: 5 }];
    const s2 = await req("POST", `admin/monster-card-stars/${cardId}/2`, { materials: mat });
    check(s2.code === 0 && s2.data.targetStar === 2, "建 2 星规则（缺省 attrValue=1）");
    check(s2.data.attrValue === 1, "星级缺省加成数是 1", String(s2.data.attrValue));
    check(JSON.stringify(s2.data.materials) === JSON.stringify(mat), "材料清单回读一致");
    const s3 = await req("POST", `admin/monster-card-stars/${cardId}/3`, {
      materials: [{ star: 2, count: 1 }, { star: 1, count: 20 }], attrValue: 5,
    });
    check(s3.code === 0 && s3.data.materials.length === 2 && s3.data.attrValue === 5, "通用材料清单 + 自定义加成值");
    const list = await req("GET", `admin/monster-card-stars?cardId=${cardId}`);
    check(list.data.total === 2 && list.data.list[0].targetStar === 2, "按卡片列规则、目标星升序");
    const badStar = await req("POST", `admin/monster-card-stars/${cardId}/6`, { materials: mat, attrValue: 1 });
    check(badStar.code === 50173, "目标星超过 max_star → 50173", String(badStar.code));
    const editedStar = await req("PATCH", `admin/monster-card-stars/${cardId}/2`, {
      materials: [{ star: 1, count: 6 }], attrValue: 9,
    });
    check(editedStar.data.materials[0].count === 6 && editedStar.data.attrValue === 9, "规则编辑生效（材料 + 加成值）");

    group("三、形状校验");
    // #2152 起 materials 只是旧配置留档、不参与升级判定，空数组合法（服务端存空数组）。
    // 这条请求会真的建出 star=4 规则，所以后面删卡级联数是 3（2、3、4）而不是 2。
    const emptyMat = await req("POST", `admin/monster-card-stars/${cardId}/4`, { materials: [], attrValue: 1 });
    check(emptyMat.code === 0 && Array.isArray(emptyMat.data.materials) && emptyMat.data.materials.length === 0,
      "空材料可接受（留档字段，不参与升级判定，#2152）", JSON.stringify(emptyMat).slice(0, 120));
    const badAttr = await req("POST", `admin/monster-card-stars/${cardId}/4`, {
      materials: mat, attrValue: "not-a-number",
    });
    check(badAttr.code === 40000 || badAttr.code === 50173, "非数值加成被拒", String(badAttr.code));

    group("四、删卡级联");
    const removed = await req("DELETE", `admin/monster-cards/${cardId}`);
    // 2、3 星规则 + 上面空材料建出的 4 星规则 = 3 条级联删除
    check(removed.code === 0 && removed.data.starsRemoved === 3, "删卡级联删 3 条规则（含空材料的 4 星）", JSON.stringify(removed.data));
    const afterList = await req("GET", `admin/monster-card-stars?cardId=${cardId}`);
    check(afterList.data.total === 0, "规则随卡清空");
    const orphan = await req("DELETE", `admin/monster-card-stars/${cardId}/2`);
    check(orphan.code === 50170, "卡不存在时删规则 → 50170", String(orphan.code));

    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    if (failed) process.exitCode = 1;
  } finally {
    await stopServer(server);
  }
})().catch((e) => { console.error("e2e 异常：", e); process.exitCode = 1; });
