#!/usr/bin/env node
/**
 * 怪物素材目录专项 e2e（server/test/e2e-monster-resource.cjs，issue #1542）
 *
 * ## 这一套在测什么
 *
 * #1542 之前，怪物的外观素材目录由 key 推导（`monster/out/<key>`），运营没法把一只怪指到
 * 已有目录上（素材是美术给的名字，key 是服务端续的号）。现在改成「从扫盘清单里单独选」，
 * 与地图 #1446 同一范式。这一套钉住四件事：
 *
 * 1. **清单**：`GET /admin/monsters/resources` 现扫 `monster/out/` 与 `monster/icon/`，
 *    `actions` / `standReady` / `usedBy` 都要如实反映磁盘与库；
 * 2. **新建绑非 key 目录**：key 自动续号是 `1`、素材目录是 `orc_warrior` —— 两者不同才是重点；
 * 3. **换目录 → 几何清零**：旧几何对新素材是错的（留着碰撞盒会错位）；重复保存同一目录
 *    **不该**清零（否则每存一次行为参数都得重跑一次生成器）；
 * 4. **非法入参**：目录不存在 / 图标不存在 / 带路径分隔符全 400，消息中文点名可选值。
 *
 * ## 为什么用文件库
 *
 * 第 3 条要模拟「已经量过几何」的中间态：几何只有生成器能写（设计如此），
 * 所以测试进程得直接改库；`:memory:` 在服务进程里，外部看不见。用临时文件库，
 * 服务端开着时第二个连接在 WAL 下也能写（`PRAGMA busy_timeout` 兜锁竞争）。
 *
 * 素材根用 `MONSTER_RESOURCES_DIR` 指向临时 fixture 目录 —— 不依赖客户端真实资源
 * （`client/assets/resources/` 是 gitignore 的，CI 上只有占位）。
 *
 * 用法：npm run test:e2e:monster-resource（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "monster-res-code";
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
      JWT_SECRET: "e2e-monster-res-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      // 关键：素材根指向 fixture（否则会去扫客户端的真实资源目录，CI 上是空的）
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
 * 造一份临时素材目录
 *
 * 三个目录的形态刻意不同：
 * - `orc_warrior`：正常素材（三个动作 + stand.plist）—— 新建时选它，**目录名 ≠ key**
 * - `boss_x`：另一套正常素材 —— 换目录时选它
 * - `broken`：缺 `stand.plist` —— 清单里 `standReady` 必须是 false
 */
function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "olua-monster-res-"));
  const monster = path.join(root, "monster");
  const mk = (dir, actions) => {
    for (const action of actions) fs.mkdirSync(path.join(monster, "out", dir, action), { recursive: true });
  };
  mk("orc_warrior", ["stand", "walk", "attack"]);
  mk("boss_x", ["stand", "die"]);
  mk("broken", ["walk"]);
  fs.writeFileSync(path.join(monster, "out", "orc_warrior", "stand", "stand.plist"), "");
  fs.writeFileSync(path.join(monster, "out", "boss_x", "stand", "stand.plist"), "");
  fs.mkdirSync(path.join(monster, "icon"), { recursive: true });
  for (const name of ["orc_warrior", "boss_x", "legacy"]) {
    fs.writeFileSync(path.join(monster, "icon", `${name}.png`), "");
  }
  return { root, monster };
}

/**
 * 直接改库把几何塞成「量过」的样子（模拟 `gen-monster-config.cjs` 跑完）
 *
 * 几何列只有生成器能写（#751），管理端没有任何写口 —— 所以这里绕过服务端直接改文件库。
 * `busy_timeout` 兜服务进程同时持锁的情况（WAL 下一个写者等另一个）。
 */
function seedGeometry(dbPath, id, size) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(
      `UPDATE monster_presentation
         SET out_offset_x = ?, out_offset_y = ?, content_width = ?, content_height = ?
       WHERE id = ?`,
    ).run(-size.offsetX, -size.offsetY, size.width, size.height, id);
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
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-monster-db-"));
  const dbPath = path.join(dbDir, "olua.db");
  const server = await startServer({ MONSTER_RESOURCES_DIR: fixture.root, DB_PATH: dbPath });
  const call = (method, route, options) => api(server.baseUrl, method, route, options);
  try {
    const reg = await call("POST", "/api/admin/auth/register", {
      body: { username: "monster_res", password: "monster-pass-1", registerCode: ADMIN_CODE },
    });
    const token = reg.body?.data?.token;
    check(Boolean(token), "超管注册成功（拿令牌）");

    //#region 一、素材清单

    group("一、素材清单：out 目录 / 图标 / actions / standReady / usedBy");
    const resources = await call("GET", "/api/admin/monsters/resources", { token, zoneId: ADMIN_ZONE });
    checkEqual(resources.status, 200, "清单接口 200");
    const data = resources.body?.data ?? {};
    checkEqual(data.root, fixture.monster, "root 指向临时素材根（不是客户端真实资源）");
    checkEqual(
      (data.outDirs ?? []).map((item) => item.dir),
      ["boss_x", "broken", "orc_warrior"],
      "out 目录按名字升序，只列一级目录",
    );
    const orc = (data.outDirs ?? []).find((item) => item.dir === "orc_warrior") ?? {};
    const broken = (data.outDirs ?? []).find((item) => item.dir === "broken") ?? {};
    checkEqual(orc.actions, ["attack", "stand", "walk"], "动作子目录按名字升序");
    checkEqual(orc.standReady, true, "orc_warrior 有 stand/stand.plist → standReady true");
    checkEqual(broken.standReady, false, "broken 缺 stand.plist → standReady false");
    checkEqual(
      (data.icons ?? []).map((item) => item.name),
      ["boss_x", "legacy", "orc_warrior"],
      "图标只列 png、去扩展名、按名字升序",
    );

    //#endregion

    //#region 二、新建怪物：key 续号，素材目录单独选

    group("二、新建怪物：key 续号，素材目录单独选（目录名 ≠ key）");
    const missing = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "缺目录", maxHp: 10, attributes: ZERO_ATTRIBUTES },
    });
    checkEqual(missing.status, 400, "缺 resourceDir → 400");
    check(String(missing.body?.message ?? "").includes("素材目录"), "400 消息点名素材目录");

    const notFound = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "坏目录", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "nope" },
    });
    checkEqual(notFound.status, 400, "目录不在清单里 → 400");
    check(String(notFound.body?.message ?? "").includes("orc_warrior"), "400 消息列出可选目录（中文点名）");

    const created = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "兽人战士", maxHp: 100, attributes: ZERO_ATTRIBUTES, resourceDir: "orc_warrior" },
    });
    checkEqual(created.status, 201, "新建成功 201");
    const hero = created.body?.data ?? {};
    checkEqual(hero.id, "1", "key 自动续号 = 1");
    checkEqual(hero.presentation?.out, "monster/out/orc_warrior", "out = 选中的目录（不是 monster/out/1）");
    checkEqual(hero.presentation?.icon, "monster/icon/orc_warrior", "icon 缺省跟随目录同名");
    checkEqual(hero.presentation?.contentSize, { width: 0, height: 0 }, "几何 0 占位（等生成器实测）");

    //#endregion

    //#region 三、清单 usedBy 反映库里的引用

    group("三、清单 usedBy 反映库里的引用（换皮怪共用目录是允许的）");
    const afterCreate = await call("GET", "/api/admin/monsters/resources", { token, zoneId: ADMIN_ZONE });
    const orcAfter = (afterCreate.body?.data?.outDirs ?? []).find((item) => item.dir === "orc_warrior") ?? {};
    checkEqual(orcAfter.usedBy, ["1"], 'orc_warrior.usedBy = ["1"]');
    const iconAfter = (afterCreate.body?.data?.icons ?? []).find((item) => item.name === "orc_warrior") ?? {};
    checkEqual(iconAfter.usedBy, ["1"], 'icon orc_warrior.usedBy = ["1"]');

    //#endregion

    //#region 四、换目录 → 几何清零；重复保存同一目录不清零

    group("四、换目录 → 几何清零；重复保存同一目录 → 几何保留");
    seedGeometry(dbPath, "1", { width: 64, height: 96, offsetX: -3, offsetY: 7 });
    const before = await call("GET", "/api/admin/monsters?keyword=1", { token, zoneId: ADMIN_ZONE });
    const rowBefore = (before.body?.data?.list ?? []).find((item) => item.id === "1");
    checkEqual(rowBefore?.presentation?.contentSize, { width: 64, height: 96 }, "（准备）库里的几何已是 64×96");

    const same = await call("PATCH", "/api/admin/monsters/1", {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { resourceDir: "orc_warrior", moveSpeed: 90 } },
    });
    checkEqual(same.status, 200, "重复保存同一目录 200");
    checkEqual(same.body?.data?.presentation?.contentSize, { width: 64, height: 96 }, "目录没变 → 几何保留（不清零）");
    checkEqual(same.body?.data?.presentation?.moveSpeed, 90, "同一次请求里的行为参数照常生效");

    const moved = await call("PATCH", "/api/admin/monsters/1", {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { resourceDir: "boss_x" } },
    });
    checkEqual(moved.status, 200, "换目录 200");
    checkEqual(moved.body?.data?.presentation?.out, "monster/out/boss_x", "out 指到新目录");
    checkEqual(moved.body?.data?.presentation?.icon, "monster/icon/boss_x", "icon 跟随新目录同名");
    checkEqual(moved.body?.data?.presentation?.contentSize, { width: 0, height: 0 }, "换目录 → 身体尺寸清零");
    checkEqual(moved.body?.data?.presentation?.outOffset, { x: 0, y: 0 }, "换目录 → 摆放偏移清零");

    //#endregion

    //#region 五、只换图标不动目录也不动几何

    group("五、只换图标：不动目录也不动几何");
    seedGeometry(dbPath, "1", { width: 70, height: 100, offsetX: -5, offsetY: 9 });
    const iconOnly = await call("PATCH", "/api/admin/monsters/1", {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { icon: "legacy" } },
    });
    checkEqual(iconOnly.status, 200, "只换图标 200");
    checkEqual(iconOnly.body?.data?.presentation?.icon, "monster/icon/legacy", "icon 换成 legacy");
    checkEqual(iconOnly.body?.data?.presentation?.out, "monster/out/boss_x", "目录不变");
    checkEqual(iconOnly.body?.data?.presentation?.contentSize, { width: 70, height: 100 }, "几何保留（图标与图集几何无关）");

    //#endregion

    //#region 六、非法入参

    group("六、路径分隔符 / 不存在的图标 → 400");
    const traversal = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "穿越", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "../etc" },
    });
    checkEqual(traversal.status, 400, "带 / 的目录名 → 400（DTO 层就挡）");
    check(String(traversal.body?.message ?? "").includes("路径分隔符"), "400 消息说明不要带路径分隔符");

    const badIcon = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "坏图标", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "orc_warrior", icon: "nope" },
    });
    checkEqual(badIcon.status, 400, "图标不在清单里 → 400");
    check(String(badIcon.body?.message ?? "").includes("legacy"), "400 消息列出可选图标（中文点名）");

    //#endregion

    console.log(`\n${failed === 0 ? "✅" : "❌"} 怪物素材目录：${passed} 条通过 / ${failed} 条失败`);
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
