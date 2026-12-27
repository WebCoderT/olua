#!/usr/bin/env node
/**
 * 战魂 / 称号「新建 + 删除 + 动画清单」专项 e2e（server/test/e2e-growth-config.cjs）
 *
 * ## 这一套在测什么
 *
 * 两张表都是完整 CRUD：运营可以新建、可以删，动画资源是「扫盘下拉」（与地图 / 怪物同一范式）。
 * **称号的行 id 由服务端分配**（#1727 起等级号下线），战魂仍是手填阶数。
 *
 * 钉住六件事：
 *
 * 1. **动画清单**：`GET /admin/{titles,souls}/animations` 现扫 `resources/{title,soul}`，
 *    `<名>.plist` + 同名 `.png` 才算一套（只有一半的不进清单），**子目录保留在 key 里**
 *    （`title/boss/20001` —— 递归扫时把目录压平就会得到一条指向不存在路径的 key）；
 * 2. **新建称号不带编号**：回执的 `id` = 当前 `max(id)+1`；传 `level` 是未知字段、不生效
 *    （回执里没有这个键）；战魂仍是阶数手填，撞已有阶 → 409（`50058`），不静默覆盖；
 * 3. **称号进链**：只在 `acquireChannel = upgrade` 时追加链尾，顺序号取 `max + 1`，
 *    **与 id 大小无关**；新称号可拖成长列表，`upgrade-list` 按新顺序返回；
 * 4. **战魂没有成长列表**（与军衔同口径）：列表按阶升序，`upgrade-list` /
 *    `upgrade-order` 两个旧接口不可再用；
 * 5. **删除**：只少一行，再删 → 404（`50010` / `50011`）；称号删完成长列表少一档，
 *    拿旧集合去重排 → 400（服务端要求「恰好等于当前链上的 id 集合」）；
 * 6. **入参校验**：缺 `animation` / 属性下限大于上限 → 400。
 *
 * ## 为什么 fixture 里放一个嵌套目录和一对「半套」图集
 *
 * `title/half.plist` 没有同名 `.png`、`soul/only_icon.png` 没有同名 `.plist` —— 两者都
 * **不能**进清单（客户端 `loadLoopFrames` 拿不到帧，选了等于选一个不播的值）。
 * `title/boss/20001` 在子目录里，期望 key 是 `title/boss/20001`：实现若拿
 * `Dirent.name` 拼 key，就会得到 `title/20001`，断言立刻红。这是刻意的反证设计。
 *
 * ## 资源根用临时目录
 *
 * `EQUIPMENT_APPEARANCE_RES_DIR` 指向临时 fixture，不依赖客户端真实资源
 * （`client/assets/resources/` 是 gitignore 的，CI 上只有占位）。
 *
 * 用法：npm run test:e2e:growth-config（前置 npm run build）
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const { ensureSchema, seedSouls, seedTitles } = require("./lib/config-fixtures.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "growth-cfg-code";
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
      JWT_SECRET: "e2e-growth-cfg-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      // 关键：资源根指向 fixture（否则会去扫客户端的真实资源目录，CI 上是空的）
      EQUIPMENT_APPEARANCE_RES_DIR: env.EQUIPMENT_APPEARANCE_RES_DIR,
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
 * 造一份临时资源目录
 *
 * - `title/13001` / `title/13002`：成套，正常可选
 * - `title/half`：只有 plist，**不进清单**
 * - `title/boss/20001`：子目录里的成套图集，key 必须保留 `boss/`
 * - `soul/13001`：成套
 * - `soul/only_icon.png`：只有 png，**不进清单**
 */
function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "olua-growth-res-"));
  const write = (relative) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "");
  };
  for (const name of ["13001", "13002"]) {
    write(`title/${name}.plist`);
    write(`title/${name}.png`);
  }
  write("title/half.plist");
  write("title/boss/20001.plist");
  write("title/boss/20001.png");
  write("soul/13001.plist");
  write("soul/13001.png");
  write("soul/only_icon.png");
  return { root };
}

/** 六项区间全 0（新建时的缺省属性形状：八项都在，值全是 0） */
const ZERO_ATTRIBUTES = {
  maxHp: 0,
  hpRecover: 0,
  physicalAttack: { min: 0, max: 0 },
  magicAttack: { min: 0, max: 0 },
  taoistAttack: { min: 0, max: 0 },
  physicalDefense: { min: 0, max: 0 },
  magicDefense: { min: 0, max: 0 },
  taoistDefense: { min: 0, max: 0 },
};

/** 夹具里的三行称号：前两条在链上，第三条是「放出来了但没上链」（id 是 UUID） */
const TITLE_1 = "11111111-1111-4111-8111-111111111111";
const TITLE_2 = "22222222-2222-4222-8222-222222222222";
const TITLE_3 = "33333333-3333-4333-8333-333333333333";
const TITLE_SEEDS = [
  { id: TITLE_1, label: "初出茅庐", animation: "title/13001", acquireChannel: "upgrade", upgradeOrder: 1, bindGold: 100 },
  { id: TITLE_2, label: "小有名气", animation: "title/13002", acquireChannel: "upgrade", upgradeOrder: 2, bindGold: 200 },
  { id: TITLE_3, label: "江湖人士", animation: "title/13001", acquireChannel: "unavailable", upgradeOrder: null },
];

/** 夹具里的两行战魂：都在链上（战魂没有渠道进出） */
const SOUL_SEEDS = [
  { level: 1, label: "一阶战魂", animation: "soul/13001", bindGold: 50 },
  { level: 2, label: "二阶战魂", animation: "soul/13001", bindGold: 100 },
];

(async () => {
  const fixture = makeFixture();
  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-growth-db-"));
  const dbPath = path.join(dbDir, "olua.db");
  // 服务端启动一行都不写 → 先建表、塞夹具，再起服（`:memory:` 库没法提前塞，所以走文件库）
  ensureSchema(dbPath);
  seedTitles(dbPath, TITLE_SEEDS);
  seedSouls(dbPath, SOUL_SEEDS);
  const server = await startServer({ EQUIPMENT_APPEARANCE_RES_DIR: fixture.root, DB_PATH: dbPath });
  const call = (method, route, options) => api(server.baseUrl, method, route, options);
  try {
    const reg = await call("POST", "/api/admin/auth/register", {
      body: { username: "growth_cfg", password: "growth-pass-1", registerCode: ADMIN_CODE },
    });
    const token = reg.body?.data?.token;
    check(Boolean(token), "超管注册成功（拿令牌）");

    //#region 一、动画清单：现扫资源目录

    group("一、动画清单：现扫 title / soul 目录，半套图集不进清单，子目录保留在 key 里");
    const titleAnimations = await call("GET", "/api/admin/titles/animations", { token, zoneId: ADMIN_ZONE });
    checkEqual(titleAnimations.status, 200, "称号动画清单 200");
    checkEqual(
      titleAnimations.body?.data?.dir,
      path.join(fixture.root, "title"),
      "dir 指向临时资源根的 title/（不是客户端真实资源）",
    );
    checkEqual(
      titleAnimations.body?.data?.keys,
      ["title/13001", "title/13002", "title/boss/20001"],
      "成套的两条 + 子目录那条；只有 plist 的 half 不进清单；子目录没被压平",
    );
    const soulAnimations = await call("GET", "/api/admin/souls/animations", { token, zoneId: ADMIN_ZONE });
    checkEqual(soulAnimations.status, 200, "战魂动画清单 200");
    checkEqual(soulAnimations.body?.data?.dir, path.join(fixture.root, "soul"), "dir 指向 soul/");
    checkEqual(soulAnimations.body?.data?.keys, ["soul/13001"], "只有 png 的 only_icon 不进清单");

    //#endregion

    //#region 二、新建称号：不带编号，id 由服务端分配，选 upgrade 才进链

    group("二、新建称号：不带编号 / id = max+1 / 选 upgrade 追加链尾");
    const noAnimation = await call("POST", "/api/admin/titles", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "没资源" },
    });
    checkEqual(noAnimation.status, 400, "缺 animation → 400");
    check(String(noAnimation.body?.message ?? "").includes("动画资源"), "400 消息点名动画资源");

    const createdUpgrade = await call("POST", "/api/admin/titles", {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "后来居上", animation: "title/boss/20001", acquireChannel: "upgrade", bindGold: 700 },
    });
    checkEqual(createdUpgrade.status, 201, "新建 upgrade 渠道的称号 201");
    const created = createdUpgrade.body?.data ?? {};
    check(typeof created.id === "string" && /^[0-9a-f-]{36}$/.test(created.id), "id 由服务端分配为 UUID");
    checkEqual(created.animation, "title/boss/20001", "动画存的是清单里的子目录 key");
    checkEqual(created.acquireChannel, "upgrade", "渠道按入参落库");
    checkEqual(created.upgradeOrder, 3, "顺序号 = 链上 max(2) + 1（与 id 无关）");
    checkEqual(created.bindGold, 700, "价格按入参落库");
    checkEqual(created.attributes, ZERO_ATTRIBUTES, "属性缺省全 0（不继承上一档）");

    // 老客户端会顺手带 `level`：DTO 里已经没有这个字段，回执里也不许冒出来
    const createdIdle = await call("POST", "/api/admin/titles", {
      token,
      zoneId: ADMIN_ZONE,
      body: { level: 99, label: "待放出", animation: "title/13001" },
    });
    checkEqual(createdIdle.status, 201, "不传渠道也能建（201）");
    check(
      typeof createdIdle.body?.data?.id === "string" && /^[0-9a-f-]{36}$/.test(createdIdle.body?.data?.id) && createdIdle.body?.data?.id !== created.id,
      "传了 level 也不认：id 仍是服务端分配的 UUID（且不复用）",
    );
    checkEqual("level" in (createdIdle.body?.data ?? {}), false, "回执里没有 level 键");
    checkEqual(createdIdle.body?.data?.acquireChannel, "unavailable", "渠道缺省 unavailable（先建出来再决定放不放）");
    checkEqual(createdIdle.body?.data?.upgradeOrder, null, "不在链上的行没有顺序号");

    const titleChain = await call("GET", "/api/admin/titles/upgrade-list", { token, zoneId: ADMIN_ZONE });
    checkEqual(
      (titleChain.body?.data ?? []).map((row) => row.id),
      [TITLE_1, TITLE_2, created.id],
      "成长列表按顺序号排：新建的那一行排在 2 后面（顺序与 id 大小无关）",
    );
    const titlePage = await call("GET", "/api/admin/titles", { token, zoneId: ADMIN_ZONE });
    checkEqual(titlePage.body?.data?.total, 5, "主列表 5 行（3 行夹具 + 2 行新建）");

    //#endregion

    //#region 三、新建战魂：阶数手填，一律追加链尾

    group("三、新建战魂：阶数手填 / 撞车 409 / 无成长列表按阶升序（与军衔同口径）");
    const soulDuplicate = await call("POST", "/api/admin/souls", {
      token,
      zoneId: ADMIN_ZONE,
      body: { level: 2, label: "撞阶", animation: "soul/13001" },
    });
    checkEqual(soulDuplicate.status, 409, "撞已有阶数 2 → 409");
    checkEqual(soulDuplicate.body?.code, 50058, "冲突码是 SOUL_LEVEL_EXISTS(50058)");

    const soulCreated = await call("POST", "/api/admin/souls", {
      token,
      zoneId: ADMIN_ZONE,
      body: { level: 9, label: "九阶战魂", animation: "soul/13001", attributes: { ...ZERO_ATTRIBUTES, maxHp: 999 } },
    });
    checkEqual(soulCreated.status, 201, "新建战魂 201");
    checkEqual(soulCreated.body?.data?.level, 9, "阶数就是手填的 9");
    checkEqual(soulCreated.body?.data?.upgradeOrder, undefined, "回执不再有 upgradeOrder（成长列表已下线）");
    checkEqual(soulCreated.body?.data?.attributes?.maxHp, 999, "属性按入参落库");

    const soulList = await call("GET", "/api/admin/souls?size=100", { token, zoneId: ADMIN_ZONE });
    checkEqual(
      (soulList.body?.data?.list ?? []).map((row) => row.level),
      [1, 2, 9],
      "战魂列表按阶升序（与军衔同口径，不靠拖序）",
    );
    const removedUpgradeList = await call("GET", "/api/admin/souls/upgrade-list", { token, zoneId: ADMIN_ZONE });
    checkEqual(removedUpgradeList.status, 404, "战魂成长列表接口已下线 → 404");
    const removedUpgradeOrder = await call("PATCH", "/api/admin/souls/upgrade-order", {
      token,
      zoneId: ADMIN_ZONE,
      body: { levels: [1, 2, 9] },
    });
    checkEqual(removedUpgradeOrder.status, 400, "战魂成长列表重排接口已下线（落到 :level 参数校验）→ 400");

    //#endregion

    //#region 四、编辑仍然只改内容不改顺序

    group("四、编辑：渠道不变时顺序号原样保留（顺序只有拖拽能改）");
    const patched = await call("PATCH", `/api/admin/titles/${TITLE_1}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { label: "初出茅庐（改名）", bindGold: 123 },
    });
    checkEqual(patched.status, 200, "编辑称号 200");
    checkEqual(patched.body?.data?.label, "初出茅庐（改名）", "名称改了");
    checkEqual(patched.body?.data?.upgradeOrder, 1, "渠道没变 → 顺序号原样保留");

    //#endregion

    //#region 五、删除：少一行、再删 404、链少一档

    group("五、删除：只删配置行，再删 404，链上少一档");
    const removed = await call("DELETE", `/api/admin/titles/${created.id}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removed.status, 200, "删称号 200");
    checkEqual(removed.body?.data?.id, created.id, "返回被删的那一行（删完就查不到了）");
    const removedAgain = await call("DELETE", `/api/admin/titles/${created.id}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(removedAgain.status, 404, "再删同一条 → 404");
    checkEqual(removedAgain.body?.code, 50010, "404 码是 TITLE_NOT_FOUND(50010)");
    const titleChainAfter = await call("GET", "/api/admin/titles/upgrade-list", { token, zoneId: ADMIN_ZONE });
    checkEqual(
      (titleChainAfter.body?.data ?? []).map((row) => row.id),
      [TITLE_1, TITLE_2],
      "链上少一档（新建那行删掉了）",
    );
    const titlePageAfter = await call("GET", "/api/admin/titles", { token, zoneId: ADMIN_ZONE });
    checkEqual(titlePageAfter.body?.data?.total, 4, "主列表少一行（3 夹具 + 1 新建）");

    const staleReorder = await call("PATCH", "/api/admin/titles/upgrade-order", {
      token,
      zoneId: ADMIN_ZONE,
      body: { ids: [TITLE_1, TITLE_2, created.id] },
    });
    checkEqual(staleReorder.status, 400, "拿含已删 id 的旧集合重排 → 400");
    checkEqual(staleReorder.body?.code, 40000, "400 码是 PARAM_INVALID(40000)");
    const reorder = await call("PATCH", "/api/admin/titles/upgrade-order", {
      token,
      zoneId: ADMIN_ZONE,
      body: { ids: [TITLE_2, TITLE_1] },
    });
    checkEqual(reorder.status, 200, "按当前集合重排 200");
    checkEqual(
      (reorder.body?.data ?? []).map((row) => row.id),
      [TITLE_2, TITLE_1],
      "成长列表按提交顺序返回（id 大小不参与排序）",
    );

    const soulRemoved = await call("DELETE", "/api/admin/souls/9", { token, zoneId: ADMIN_ZONE });
    checkEqual(soulRemoved.status, 200, "删战魂 200");
    const soulRemovedAgain = await call("DELETE", "/api/admin/souls/9", { token, zoneId: ADMIN_ZONE });
    checkEqual(soulRemovedAgain.status, 404, "再删同一阶 → 404");
    checkEqual(soulRemovedAgain.body?.code, 50011, "404 码是 SOUL_NOT_FOUND(50011)");
    const soulListAfter = await call("GET", "/api/admin/souls?size=100", { token, zoneId: ADMIN_ZONE });
    checkEqual(
      (soulListAfter.body?.data?.list ?? []).map((row) => row.level),
      [1, 2],
      "删除 9 阶后战魂列表仍按阶升序",
    );

    //#endregion

    //#region 六、属性区间校验

    group("六、属性区间：下限大于上限 → 400（跨字段校验在服务端）");
    const badRange = await call("POST", "/api/admin/souls", {
      token,
      zoneId: ADMIN_ZONE,
      body: {
        level: 12,
        label: "坏区间",
        animation: "soul/13001",
        attributes: { ...ZERO_ATTRIBUTES, physicalAttack: { min: 10, max: 5 } },
      },
    });
    checkEqual(badRange.status, 400, "physicalAttack 10..5 → 400");
    check(String(badRange.body?.message ?? "").includes("下限不能大于上限"), "400 消息说明下限不能大于上限");

    //#endregion

    console.log(`\n${failed === 0 ? "✅" : "❌"} 战魂 / 称号配置：${passed} 条通过 / ${failed} 条失败`);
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
