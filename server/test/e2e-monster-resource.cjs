#!/usr/bin/env node
/**
 * 怪物素材目录专项 e2e（server/test/e2e-monster-resource.cjs，issue #1542 / #1556）
 *
 * ## 这一套在测什么
 *
 * #1542 之前，怪物的外观素材目录由 key 推导（`monster/out/<key>`），运营没法把一只怪指到
 * 已有目录上（素材是美术给的名字，key 是服务端续的号）。现在改成「从扫盘清单里单独选」，
 * 与地图 #1446 同一范式。
 *
 * #1556 又把几何接进了同一条路：提交素材目录时服务端解析 `stand` 图集的基准帧
 * （`contentSize` = `spriteSourceSize` 原始画布不裁剪、`offset` = `-spriteOffset`），不再需要单独跑生成器。
 * 这一套钉住七件事：
 *
 * 1. **清单**：`GET /admin/monsters/resources` 现扫 `monster/out/` 与 `monster/icon/`，
 *    `actions` / `standReady` / `usedBy` / **`geometry`** 都要如实反映磁盘与库；
 * 2. **新建绑非 key 目录**：key 自动续号是 `1`、素材目录是 `orc_warrior` —— 两者不同才是重点；
 *    并且**几何在新建时就算好**（不再是 0 占位）；
 * 3. **换目录 → 几何重量**：旧几何对新素材是错的，服务端按新素材重量四列；
 * 4. **素材返工**（目录不变、plist 变了）→ 再提交一次就拿到新尺寸；
 * 5. **只换图标不动几何**：图标是后台识别图，与图集几何无关；
 * 6. **量不出来不阻塞**：缺 `stand.plist` 时照常建成，几何写 0 且 `geometryNote` 说明原因；
 * 7. **非法入参**：目录不存在 / 图标不存在 / 带路径分隔符全 400，消息中文点名可选值。
 *
 * ## fixture 为什么把 d0_00 放在 d4_00 前面
 *
 * 基准帧固定是 `d4_00.png`（正面第一帧），但图集里先出现的是 `d0_00.png`。两帧给不同尺寸，
 * 一旦实现改成「读第一个帧」就会读到 `d0_00` 的值 —— 断言立刻红。这是刻意的反证设计。
 *
 * ## 素材根用临时目录
 *
 * `MONSTER_RESOURCES_DIR` 指向临时 fixture，不依赖客户端真实资源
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
 * 造一份 stand 图集 plist（结构与 Cocos 导出的真图集一致）
 *
 * `d0_00.png` 在基准帧之前，两帧尺寸**刻意不同** —— 实现若改成「读第一个帧」会立刻被断言抓住。
 */
function standPlist(size, other = { width: 99, height: 99, offsetX: 9, offsetY: 9 }) {
  const block = (name, s) =>
    [
      `\t\t<key>${name}</key>`,
      "\t\t<dict>",
      "\t\t\t<key>aliases</key>",
      "\t\t\t<array/>",
      "\t\t\t<key>spriteOffset</key>",
      `\t\t\t<string>{${s.offsetX},${s.offsetY}}</string>`,
      // 裁剪区（trim 后）比原始画布小——几何必须取 spriteSourceSize，不裁剪空白
      "\t\t\t<key>spriteSize</key>",
      `\t\t\t<string>{${s.width - 4},${s.height - 4}}</string>`,
      "\t\t\t<key>spriteSourceSize</key>",
      `\t\t\t<string>{${s.width},${s.height}}</string>`,
      "\t\t\t<key>textureRect</key>",
      `\t\t\t<string>{{0,0},{${s.width},${s.height}}}</string>`,
      "\t\t\t<key>textureRotated</key>",
      "\t\t\t<false/>",
      "\t\t</dict>",
    ].join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "\t<key>frames</key>",
    "\t<dict>",
    block("d0_00.png", other),
    block("d4_00.png", size),
    "\t</dict>",
    "\t<key>metadata</key>",
    "\t<dict>",
    "\t\t<key>format</key>",
    "\t\t<integer>3</integer>",
    "\t</dict>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** 两套素材的基准帧尺寸（期望的几何就是它们的换算：offset 取反） */
const ORC_SIZE = { width: 40, height: 60, offsetX: 2, offsetY: -3 };
const ORC_GEOMETRY = { width: 40, height: 60, offsetX: -2, offsetY: 3 };
const BOSS_SIZE = { width: 80, height: 120, offsetX: -5, offsetY: 10 };
const BOSS_GEOMETRY = { width: 80, height: 120, offsetX: 5, offsetY: -10 };

/**
 * 造一份临时素材目录
 *
 * 三个目录的形态刻意不同：
 * - `orc_warrior`：正常素材（三个动作 + 真 stand.plist）—— 新建时选它，**目录名 ≠ key**
 * - `boss_x`：另一套正常素材（尺寸不同）—— 换目录时选它
 * - `broken`：缺 `stand.plist` —— 清单里 `standReady` false、`geometry` null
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
  const writeStand = (dir, size) =>
    fs.writeFileSync(path.join(monster, "out", dir, "stand", "stand.plist"), standPlist(size));
  writeStand("orc_warrior", ORC_SIZE);
  writeStand("boss_x", BOSS_SIZE);
  fs.mkdirSync(path.join(monster, "icon"), { recursive: true });
  for (const name of ["orc_warrior", "boss_x", "legacy"]) {
    fs.writeFileSync(path.join(monster, "icon", `${name}.png`), "");
  }
  return { root, monster, writeStand };
}

/**
 * 直接改库把几何塞成「与素材不符」的值
 *
 * 用来证明「只换图标时服务端真的没碰几何列」—— 如果实现偷偷写了量到的值，
 * 这里塞的值就会被改掉，断言立刻红。`busy_timeout` 兜服务进程同时持锁（WAL 下写者排队）。
 */
function seedGeometry(dbPath, id, size) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(
      `UPDATE monster_presentation
         SET out_offset_x = ?, out_offset_y = ?, content_width = ?, content_height = ?
       WHERE id = ?`,
    ).run(size.offsetX, size.offsetY, size.width, size.height, id);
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

    group("一、素材清单：out 目录 / 图标 / actions / standReady / geometry / usedBy");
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
    const bossDir = (data.outDirs ?? []).find((item) => item.dir === "boss_x") ?? {};
    const broken = (data.outDirs ?? []).find((item) => item.dir === "broken") ?? {};
    checkEqual(orc.actions, ["attack", "stand", "walk"], "动作子目录按名字升序");
    checkEqual(orc.standReady, true, "orc_warrior 有 stand/stand.plist → standReady true");
    checkEqual(broken.standReady, false, "broken 缺 stand.plist → standReady false");
    checkEqual(orc.geometry, ORC_GEOMETRY, "清单里带量到的几何（spriteSourceSize 原始画布不裁剪，读的是 d4_00 不是 d0_00）");
    checkEqual(bossDir.geometry, BOSS_GEOMETRY, "另一套素材量到自己的尺寸（每目录各量各的）");
    checkEqual(broken.geometry, null, "缺 stand.plist → geometry null");
    check(String(broken.geometryNote ?? "").includes("stand.plist"), "geometryNote 说明缺 stand.plist");
    checkEqual(orc.geometryNote, "", "能量出来时 geometryNote 是空串");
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
    const heroId = hero.id;
    check(typeof heroId === "string" && /^[0-9a-f-]{36}$/.test(heroId), `怪物 id 由服务端分配 UUID（实际 ${String(heroId)}）`);
    checkEqual(hero.presentation?.out, "monster/out/orc_warrior", "out = 选中的目录（不是 monster/out/1）");
    checkEqual(hero.presentation?.icon, "monster/icon/orc_warrior", "icon 缺省跟随目录同名");
    checkEqual(
      hero.presentation?.contentSize,
      { width: 40, height: 60 },
      "身体尺寸在新建时就算好（40×60，不是 0 占位）",
    );
    checkEqual(hero.presentation?.outOffset, { x: -2, y: 3 }, "摆放偏移 = -spriteOffset");

    //#endregion

    //#region 三、清单 usedBy 反映库里的引用

    group("三、清单 usedBy 反映库里的引用（换皮怪共用目录是允许的）");
    const afterCreate = await call("GET", "/api/admin/monsters/resources", { token, zoneId: ADMIN_ZONE });
    const orcAfter = (afterCreate.body?.data?.outDirs ?? []).find((item) => item.dir === "orc_warrior") ?? {};
    checkEqual(orcAfter.usedBy, [heroId], 'orc_warrior.usedBy = [新怪 id]');
    const iconAfter = (afterCreate.body?.data?.icons ?? []).find((item) => item.name === "orc_warrior") ?? {};
    checkEqual(iconAfter.usedBy, [heroId], 'icon orc_warrior.usedBy = [新怪 id]');

    //#endregion

    //#region 四、换目录 → 几何按新素材重量

    group("四、换目录 → 几何按新素材重量（不是清零等生成器）");
    const moved = await call("PATCH", `/api/admin/monsters/${heroId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { resourceDir: "boss_x", moveSpeed: 90 } },
    });
    checkEqual(moved.status, 200, "换目录 200");
    checkEqual(moved.body?.data?.presentation?.out, "monster/out/boss_x", "out 指到新目录");
    checkEqual(moved.body?.data?.presentation?.icon, "monster/icon/boss_x", "icon 跟随新目录同名");
    checkEqual(
      moved.body?.data?.presentation?.contentSize,
      { width: 80, height: 120 },
      "换目录 → 身体尺寸换成新素材的 80×120（不是 0）",
    );
    checkEqual(
      moved.body?.data?.presentation?.outOffset,
      { x: 5, y: -10 },
      "换目录 → 摆放偏移也换成新素材的（-spriteOffset 取反）",
    );
    checkEqual(moved.body?.data?.presentation?.moveSpeed, 90, "同一次请求里的行为参数照常生效");

    //#endregion

    //#region 五、素材返工：目录不变、图集换了，再提交一次就重量

    group("五、素材返工（目录不变、plist 变了）：清单现扫 + 再提交就重量");
    // 模拟美术重导图集：尺寸与偏移都变了，目录名不变
    fixture.writeStand("orc_warrior", { width: 50, height: 70, offsetX: 1, offsetY: 2 });
    const afterRedraw = await call("GET", "/api/admin/monsters/resources", { token, zoneId: ADMIN_ZONE });
    const orcRedrawn = (afterRedraw.body?.data?.outDirs ?? []).find((item) => item.dir === "orc_warrior") ?? {};
    checkEqual(
      orcRedrawn.geometry,
      { width: 50, height: 70, offsetX: -1, offsetY: -2 },
      "清单现扫现读：图集改了，下拉里的尺寸立刻是新的",
    );

    const recalc = await call("PATCH", `/api/admin/monsters/${heroId}`, {
      token,
      zoneId: ADMIN_ZONE,
      // 目录与库里一样（boss_x → orc_warrior 是换；这里先换回来，再验证「同一目录再提交」）
      body: { presentation: { resourceDir: "orc_warrior" } },
    });
    checkEqual(recalc.status, 200, "换成返工后的 orc_warrior 200");
    checkEqual(
      recalc.body?.data?.presentation?.contentSize,
      { width: 50, height: 70 },
      "换成返工后的目录 → 拿到新尺寸（50×70）",
    );

    const again = await call("PATCH", `/api/admin/monsters/${heroId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { resourceDir: "orc_warrior", detectRange: 222 } },
    });
    checkEqual(again.status, 200, "同一目录再提交 200（用户点「重算几何」走的就是这条）");
    checkEqual(
      again.body?.data?.presentation?.contentSize,
      { width: 50, height: 70 },
      "目录没变也照常量一遍（幂等：同一份图集算出同一个值）",
    );
    checkEqual(again.body?.data?.presentation?.detectRange, 222, "同一次请求里的行为参数照常生效");

    //#endregion

    //#region 六、只换图标不动目录也不动几何

    group("六、只换图标：不动目录也不动几何");
    // 塞一个与素材不符的值：若实现「顺手重量」，这里会被改成 50×70
    seedGeometry(dbPath, heroId, { width: 70, height: 100, offsetX: -5, offsetY: 9 });
    const iconOnly = await call("PATCH", `/api/admin/monsters/${heroId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { icon: "legacy" } },
    });
    checkEqual(iconOnly.status, 200, "只换图标 200");
    checkEqual(iconOnly.body?.data?.presentation?.icon, "monster/icon/legacy", "icon 换成 legacy");
    checkEqual(iconOnly.body?.data?.presentation?.out, "monster/out/orc_warrior", "目录不变");
    checkEqual(
      iconOnly.body?.data?.presentation?.contentSize,
      { width: 70, height: 100 },
      "几何原样保留（图标与图集几何无关，服务端没碰这四列）",
    );

    //#endregion

    //#region 七、量不出来不阻塞：缺 stand.plist 照常建成，几何写 0

    group("七、素材缺 stand.plist：能建成，几何 0 + 原因可查");
    const brokenCreate = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "坏素材", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "broken" },
    });
    checkEqual(brokenCreate.status, 201, "缺 stand.plist 也能建成（素材可以先缺后补）");
    const brokenId = brokenCreate.body?.data?.id;
    check(typeof brokenId === "string" && /^[0-9a-f-]{36}$/.test(brokenId) && brokenId !== heroId, "第二只怪也拿到自己的 UUID");
    checkEqual(
      brokenCreate.body?.data?.presentation?.contentSize,
      { width: 0, height: 0 },
      "量不出来 → 身体尺寸写 0（不保留别人的旧值）",
    );
    const brokenAfter = await call("GET", "/api/admin/monsters/resources", { token, zoneId: ADMIN_ZONE });
    const brokenDir = (brokenAfter.body?.data?.outDirs ?? []).find((item) => item.dir === "broken") ?? {};
    checkEqual(brokenDir.usedBy, [brokenId], 'broken.usedBy = [第二只怪 id]（量不出几何的目录也能被引用）');

    //#endregion

    //#region 八、非法入参

    group("八、路径分隔符 / 不存在的图标 → 400");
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

    //#region 九、对齐属性按模型目录共享（#2400）

    group("九、对齐跟随模型目录：同目录一起生效、新建 / 换目录继承");
    /** 按 id 从管理端列表取一只怪的表现行（没有 GET /admin/monsters/:id 单查路由） */
    const monsterPresentationOf = async (id) => {
      const page = await call("GET", "/api/admin/monsters?page=1&size=100", { token, zoneId: ADMIN_ZONE });
      return page.body?.data?.list?.find((row) => row.id === id)?.presentation ?? null;
    };

    // 此时 heroId 仍停在 monster/out/orc_warrior（第六组只换图标）
    const twin = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "同模型换皮", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "orc_warrior" },
    });
    checkEqual(twin.status, 201, "共用同一模型目录建第二只怪 → 201");
    const twinId = twin.body?.data?.id;

    const positions = Array.from({ length: 8 }, (_, i) => ({ x: i * 1.5, y: -i }));
    const aligned = await call("PATCH", `/api/admin/monsters/${heroId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { positions, scaleX: 1.35, scaleY: 1.35 } },
    });
    checkEqual(aligned.status, 200, "改第一只怪的对齐 → 200");
    const twinAfter = await monsterPresentationOf(twinId);
    checkEqual(twinAfter?.positions, positions, "同目录第二只怪的 8 向偏移同步生效");
    checkEqual(twinAfter?.scaleX, 1.35, "同目录第二只怪的缩放同步生效");

    // 第三只新建同目录 → 继承已调好的对齐，而不是回退默认
    const third = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "同模型第三只", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "orc_warrior" },
    });
    checkEqual(third.body?.data?.presentation?.positions, positions, "新建共用同目录的怪继承已调好的偏移");
    checkEqual(third.body?.data?.presentation?.scaleX, 1.35, "新建共用同目录的怪继承缩放");

    // 直接查库：同 out 的三行对齐列完全一致
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const alignedRows = db
      .prepare("SELECT scale_x, scale_y, positions FROM monster_presentation WHERE out = 'monster/out/orc_warrior'")
      .all();
    check(alignedRows.length === 3, "库里 orc_warrior 目录下正好三只怪");
    check(
      new Set(alignedRows.map((row) => JSON.stringify([row.scale_x, row.scale_y, row.positions]))).size === 1,
      "同目录所有行的对齐列完全一致",
    );

    // 目标目录已有自己调好的对齐 → 换目录时继承目标目录，不把旧目录的对齐带过去
    const bossTwin = await call("POST", "/api/admin/monsters", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "boss 目录另一只", maxHp: 10, attributes: ZERO_ATTRIBUTES, resourceDir: "boss_x" },
    });
    const bossPositions = Array.from({ length: 8 }, () => ({ x: 0.5, y: 0.5 }));
    const bossAligned = await call("PATCH", `/api/admin/monsters/${bossTwin.body?.data?.id}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { positions: bossPositions, scaleX: 0.8, scaleY: 0.8 } },
    });
    checkEqual(bossAligned.status, 200, "给 boss_x 目录设自己的对齐 → 200");
    const movedToBoss = await call("PATCH", `/api/admin/monsters/${twinId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { presentation: { resourceDir: "boss_x" } },
    });
    checkEqual(movedToBoss.body?.data?.presentation?.out, "monster/out/boss_x", "换到 boss_x 目录");
    checkEqual(movedToBoss.body?.data?.presentation?.positions, bossPositions, "换目录继承目标目录的对齐（不沿用旧目录）");
    checkEqual(movedToBoss.body?.data?.presentation?.scaleX, 0.8, "换目录继承目标目录的缩放");

    // 换目录后：boss_x 目录两行对齐列也完全一致
    const bossRows = db
      .prepare("SELECT scale_x, scale_y, positions FROM monster_presentation WHERE out = 'monster/out/boss_x'")
      .all();
    check(bossRows.length === 2, "库里 boss_x 目录下正好两只怪");
    check(
      new Set(bossRows.map((row) => JSON.stringify([row.scale_x, row.scale_y, row.positions]))).size === 1,
      "换目录后同目录所有行的对齐列完全一致",
    );
    db.close();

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
