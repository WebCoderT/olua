#!/usr/bin/env node
/**
 * 服务端 e2e：管理端「地图管理」—— 玩法配置可改，资源本体不可改（#571 / #573）
 *
 * 这一套测的**不是 CRUD，是边界**。地图分两半：
 * - **资源本体**（TMX / 底图 / 预览图）在客户端资源包里，服务端连一列都没有；
 * - **玩法配置**（名称 / 类型 / 进入等级 / 进入战斗力 / 进入战魂阶）归服务端 `maps` 表（#573 才搬过来）。
 *
 * 所以「管理端能改什么」这个问题，答案必须由测试钉住，而不是靠读代码时的自觉。
 *
 * ## 七条主线
 * 1. **列表按 id 数值升序**（`10` 不许排到 `2` 前面），各计数各归各位 ——
 *    `spawnAreaCount` / `collisionCount` / `npcPointCount` 全是**服务端库表的行数**
 *    （#676 起 TMX 里连对象组都没有了，不再有「资源侧计数」这种东西）。
 * 2. **只剩一套坐标**：刷怪区 / 碰撞盒 / NPC 点位都是世界坐标（原点左上角、y 向上、`cy` 为负）。
 *    #676 删掉了 `groups`（Tiled 原始口径），所以这一套里**不再有需要换算的第二份** ——
 *    任何接口里再冒出 `y` 向下的原始矩形，就是有人把 TMX 读回来了。
 * 3. **玩法配置保存即生效**：PATCH 之后列表 / 详情 / **玩家配置快照** 三处同步反映 ——
 *    第三处最关键，它决定「客户端下次进游戏能不能看到新门槛」。
 * 4. **资源本体写不动**：请求里塞 `src` 也会被丢掉（白名单剥离），返回仍是 `map/<id>/<id>`；
 *    PUT 一律 404。地图**行**自 #1401 起可增 / 删，但新增必须选一张已有地图作资源来源：
 *    新行复制几何、`src` 指向来源 TMX 目录（同一张客户端地图可做多份玩法配置）。
 * 5. **参数越界要拒**：类型不在 0..3、等级 > 200、名称为空 → 400（不是静默存进去）。
 * 6. **权限**：观察员能读、写 403（写入口存在，但他是只读角色）；无令牌 401。
 * 7. **文档契约**：list / detail / save + #1401 新增的 create / delete，`save` 要 `gameConfig:write`、
 *    有 `SaveMapConfigDto` 与 `CreateMapDto`，写模型里没有 src / 尺寸 / 图层（资源本体不归后台）。
 *
 * 用法：npm run test:e2e:map（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const configSnapshot = require("./lib/config-snapshot.cjs");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "map-code";

//#region 断言小工具（与其余几套同一骨架）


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
  return check(actual === expected, `${label}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`);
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

/** 起一台服务并等它就绪 */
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
      DB_PATH: ":memory:",
      JWT_SECRET: "e2e-map-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      ...env,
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
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("等待服务启动超时");
}

/** 发一次请求，返回 { status, body }（body 是唯一包裹体） */
/** 管理端请求所在的区（#960）：一个 e2e 进程只在一个区里干活，管理端请求统一带它 */
const ADMIN_ZONE = 1;

async function api(baseUrl, method, route, options = {}) {
  const headers = { "Content-Type": "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  // 管理端单区上下文（#960）：控制台前端在请求拦截器里统一带 X-Zone-Id，测试里对等模拟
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

/** 注册并登录一个管理员，返回 token（第一个注册者自动是超级管理员） */
async function registerAdmin(baseUrl, username, password) {
  const login = await api(baseUrl, "POST", "/api/admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  if (login.body?.data?.token) return login.body.data.token;
  await api(baseUrl, "POST", "/api/admin/auth/register", { body: { username, password, registerCode: ADMIN_CODE } });
  const retry = await api(baseUrl, "POST", "/api/admin/auth/login", { body: { zoneId: ADMIN_ZONE, username, password } });
  return retry.body?.data?.token;
}

/** 注册并登录一个玩家，返回 token（配置快照要玩家令牌） */
async function registerPlayer(baseUrl, username) {
  const login = await api(baseUrl, "POST", "/api/auth/login", { body: { username, password: "pass1234" } });
  if (login.body?.data?.token) return login.body.data.token;
  const registered = await api(baseUrl, "POST", "/api/auth/register", { body: { username, password: "pass1234" } });
  return registered.body?.data?.token;
}

//#region 主流程

/**
 * 给图 0 补两行「出厂区」（#1177 全清后快照里的刷怪区归零，而本套的区域形状 / 越界口径、
 * 全量在图内扫描都要以「图里已有区」为基线）。**必须在服务端就绪之后调用** ——
 * 空库首启会用 config-sync.sql 整份替换配置表，启动前写进来的行从来就没活过。
 */
const FIXTURE_AREAS = [
  { name: "出厂遗留区·壹", monsterKey: "1", min: 1, max: 2, cx: 600, cy: -400, w: 200, h: 200 },
  { name: "出厂遗留区·贰", monsterKey: "2", min: 0, max: 3, cx: 1200, cy: -900, w: 256, h: 256 },
];

function seedLegacyAreas(dbPath) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(dbPath);
  const insert = db.prepare(
    "INSERT INTO map_spawn_areas (map_id, name, monster_key, min, max, cx, cy, w, h, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const now = Date.now();
  for (const area of FIXTURE_AREAS) {
    insert.run("0", area.name, area.monsterKey, area.min, area.max, area.cx, area.cy, area.w, area.h, now);
  }
  db.close();
}

/**
 * map 资源 fixture（#1446）：两张最小 TMX + 各自的 preview.jpg，目录指给 MAP_RESOURCES_DIR
 *
 * 真实 map 目录在部署侧（本地是 gitignore 的 resources），e2e 不依赖它 —— 用临时目录
 * 放两张小图（尺寸 / 预览字节都不同，方便断言换 TMX 重算几何、换预览图复制覆盖）。
 */
function makeMapResourcesFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "olua-map-res-"));
  const writeMap = (id, cols, rows, tile, previewBytes) => {
    fs.mkdirSync(path.join(root, "map", id), { recursive: true });
    const tmx =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<map version="1.10" width="${cols}" height="${rows}" tilewidth="${tile}" tileheight="${tile}">\n` +
      `  <layer name="底图" width="${cols}" height="${rows}"><data>0</data></layer>\n` +
      `  <imagelayer name="img" offsetx="0" offsety="0"><image width="${cols * tile}" height="${rows * tile}" source="../img.png"/></imagelayer>\n` +
      `</map>\n`;
    fs.writeFileSync(path.join(root, "map", id, `${id}.tmx`), tmx);
    fs.writeFileSync(path.join(root, "map", id, "preview.jpg"), previewBytes);
  };
  writeMap("5098", 3, 4, 32, Buffer.from("preview-of-5098"));
  writeMap("5099", 5, 5, 16, Buffer.from("preview-of-5099"));
  return root;
}

async function main() {
  // 播种要直插库行：内存库插不了，改用临时文件库
  const dbPath = path.join(os.tmpdir(), `olua-e2e-map-${Date.now()}.db`);
  const mapResourcesRoot = makeMapResourcesFixture();
  const server = await startServer({ DB_PATH: dbPath, MAP_RESOURCES_DIR: mapResourcesRoot });
  seedLegacyAreas(dbPath);
  try {
    const base = server.baseUrl;
    const rootToken = await registerAdmin(base, "maproot", "MapAdmin#1");
    check(Boolean(rootToken), "超管注册并登录成功");

    //#region 一、列表

    group("一、列表：按 id 数值升序，各计数各归各位");

    const list = await api(base, "GET", "/api/admin/maps", { token: rootToken });
    checkEqual(list.status, 200, "管理端能读地图列表");
    check(Number(list.body?.data?.total) > 0, "管理端地图列表有行（行由资源清单 seed 出来）", String(list.body?.data?.total));

    const rows = list.body?.data?.list ?? [];
    checkEqual(rows.length, list.body?.data?.total, "list 长度与 total 一致（不分页）");
    const rowIds = rows.map((row) => Number(row.id));
    check(
      rowIds.every((value, index) => index === 0 || value > rowIds[index - 1]),
      "按 id 数值升序（字典序会把 10 排到 2 前面）",
      rows.map((row) => row.id).join(","),
    );

    const types = list.body?.data?.types ?? [];
    checkEqual(types.length, 3, "列表带全部类型选项（编辑下拉要能选到当下没人用的类型；#1177 收敛 + #1435 补 Boss：0/1/2）");
    checkEqual(types.map((item) => item.type).join(","), "0,1,2", "类型选项按声明顺序");
    checkEqual(types[0]?.label, "安全地图", "类型名由服务端给（客户端与后台都不再各抄一份）");

    const map0 = rows.find((row) => row.id === "0") ?? {};
    check(typeof map0.label === "string" && map0.label.length > 0, "0 号图名称来自出厂种子（库里的行，具体名字是运营数据）", String(map0.label));
    checkEqual(map0.type, "0", "类型码原样带出");
    checkEqual(map0.typeLabel, "安全地图", "类型名由服务端拼（映射只有一处来源）");
    check(typeof map0.level === "number", "进入等级来自库（是数字，不是字符串）", String(map0.level));
    checkEqual(map0.src, "map/0/0", "资源路径按目录约定拼出（不是存下来的字段）");
    // 格数 / 单格宽是 TMX 头里的资源事实，像素尺寸 = 两者相乘（这是代码里的换算，判关系不判绝对值）
    check(Number(map0.cols) > 0 && Number(map0.tileWidth) > 0, "横向格数与单格宽都读到了", `${map0.cols} × ${map0.tileWidth}`);
    checkEqual(Number(map0.width), Number(map0.cols) * Number(map0.tileWidth), "像素宽 = 格数 × 单格宽");
    check(Number(map0.height) > 0, "像素高是正数", String(map0.height));
    check(Number(map0.layerCount) >= 1, "图层数（至少 ground 这一层）", String(map0.layerCount));
    check(typeof map0.npcPointCount === "number", "带服务端 map_npcs 的点位数（#672 起这才是生效的那份）", String(map0.npcPointCount));
    checkEqual(map0.hasRevivePoint, true, "服务端有没有复活点（maps.revive_cx/cy 非空）");
    check(typeof map0.spawnAreaCount === "number", "带服务端 map_spawn_areas 的行数", String(map0.spawnAreaCount));
    check(typeof map0.collisionCount === "number" && map0.collisionCount > 0, "碰撞盒计数是正数（服务端 map_collisions 行数）");
    checkEqual(map0.worldMonsterCount, 0, "没跑过世界时场上怪物数是 0（不是 null）");

    // #676：TMX 里已经没有被服务端读的对象组了，三个「资源对照」计数一并下架 ——
    // 留着它们就等于留了一条「资源里还有数据」的暗示，而这正是这一轮要消掉的东西。
    check(
      map0.monsterAreaCount === undefined && map0.npcCount === undefined && map0.reviveCount === undefined,
      "TMX 口径的三个计数（monsterAreaCount / npcCount / reviveCount）已经不存在于响应里",
    );

    // 每张图有几个刷怪区是运营数据（换图/加区都会变），这里不钉具体数 ——
    // 真正要守的是「全部落在图内」那条（见本套件末尾的坏数据反证）

    const listNoToken = await api(base, "GET", "/api/admin/maps");
    checkEqual(listNoToken.status, 401, "没有令牌读不到列表");

    //#endregion

    //#region 二、详情：只剩一套坐标

    group("二、详情：碰撞盒 / 刷怪区 / NPC 点位都是世界坐标，TMX 的对象组不再出现");

    const detail = await api(base, "GET", "/api/admin/maps/0", { token: rootToken });
    checkEqual(detail.status, 200, "详情可读");
    const data = detail.body?.data ?? {};
    checkEqual(data.id, "0", "详情里带着列表字段（继承不是复制粘贴）");
    checkEqual(data.spawnAreaCount, map0.spawnAreaCount, "详情里的服务端刷怪区数与列表一致");

    const layers = data.layers ?? [];
    checkEqual(layers.length, map0.layerCount, "详情图层数与列表计数一致");
    checkEqual(layers[0]?.name, "ground", "图层名按 TMX 顺序");
    // #1150 换图：底图改成「分页大图」（imagelayer），尺寸是像素不是格数 ——
    // 首层（ground）必须铺满整张图，分页只是纹理上限的切法，不影响图幅
    checkEqual(layers[0]?.type, "image", "底图是图像图层（真彩地图一个大图分页）");
    check(Number(layers[0]?.width) > 0 && Number(layers[0]?.height) > 0, "图像图层尺寸是像素（> 0）", `${layers[0]?.width} × ${layers[0]?.height}`);
    checkEqual(Number(layers[0]?.offsetX), 0, "首层从图左上角开始（offsetX = 0）");
    checkEqual(Number(layers[0]?.offsetY), 0, "首层从图左上角开始（offsetY = 0）");

    // #676：`groups` 这一栏整个下架了 —— TMX 里已经没有对象组，接口再下发它就是「有数据可读」的假象。
    checkEqual(data.groups, undefined, "详情里没有 groups（TMX 对象组已整组删除，接口不再回显）");

    const collisions = data.collisions ?? [];
    checkEqual(collisions.length, data.collisionCount, "碰撞多边形条数与列表里的计数一致（同一张表）");
    check(collisions.length > 0, "0 号图有碰撞多边形（#1190 起多边形顶点在 map_collisions.points）");
    const box = collisions[0] ?? {};
    checkEqual(
      Object.keys(box).sort().join(","),
      "fullyOutside,id,points",
      "碰撞多边形字段：行 id + 顶点序列 + 是否整块在图外（没有 inBounds —— 围墙本来就在图外）",
    );
    check(box.points.length >= 3 && box.points.every((p) => Array.isArray(p) && p.length === 2), "碰撞多边形顶点是 [[x,y],...] 形状", JSON.stringify(box.points).slice(0, 80));
    check(box.points.every((p) => typeof p[0] === "number" && typeof p[1] === "number"), "顶点坐标是数字（不是字符串回显）");
    check(typeof box.fullyOutside === "boolean", "fullyOutside 是布尔（不是 0 / 1）");
    // 反面判据：四面围墙是**半截**在图外（`x = -64`、宽 8320），不算「整块在外」。
    // 判据方向写反（`top <= 0` 当成「在图上方」）会让 99 个里 97 个亮红灯 —— 这条就是钉这个的。
    checkEqual(
      collisions.filter((item) => item.fullyOutside).length,
      0,
      "0 号图没有整块在图外的盒子（围墙半截在外不算；判据写反会是 97）",
    );

    const areas = data.spawnAreas ?? [];
    checkEqual(areas.length, data.spawnAreaCount, "刷怪区条数与计数一致（map_spawn_areas 同一张表）");
    check(areas.length > 0, "0 号图有刷怪区（本套自铺的存量基线）", String(areas.length));
    const area = areas[0] ?? {};
    // 区域名 / 只数与本套种子逐字段比（#1177 全清后快照的刷怪区归零，本套自己铺的
    // FIXTURE_AREAS 就是基线）—— 既不断死数值，又钉住「SQL → 建表 → 落库 → 读出来」这条链
    const seedArea = FIXTURE_AREAS[0];
    checkEqual(area.name, seedArea.name, "区域名与种子一致（读接口原样回显）");
    checkEqual(area.monsterKey, seedArea.monsterKey, "怪物 key 是 configs/monster 的关联键");
    // 怪物名从快照的 monsters 表里查（monsters 定义仍在快照里；不写死某只怪的名字）
    const monsterLabel = configSnapshot.index("monsters")[String(seedArea.monsterKey)]?.label;
    checkEqual(area.monsterLabel, monsterLabel, "怪物名从快照查出来（查不到才回落成 key）");
    // #852 说的是**管理端保存**只落 max（页面只有一个数量输入）；种子的 min 是密度下限，
    // 读接口原样回显 —— 两者别混
    checkEqual(area.min, seedArea.min, "最少只数与种子一致（密度下限；管理端保存仍按 #852 只落 max）");
    // 具体坐标 / 只数 / 尺寸都是运营数据（换图、调密度都会变）；要守的是「数字形状 + 在图内」
    check(Number(area.max) > 0, "区域最多只数是正数（播种按它展开）", String(area.max));
    check(Number(area.w) > 0 && Number(area.h) > 0, "区域宽高都是正数", `${area.w} × ${area.h}`);
    check(typeof area.cx === "number" && typeof area.cy === "number", "区域中心是世界坐标数字（不是字符串回显）", `${area.cx},${area.cy}`);

    // 边界约定（#586）：区域矩形必须整体落在图内 —— x ∈ [0, W]、y ∈ [-H, 0]。
    // 判据在服务端（`spawn-area-bounds.util.ts`），因为它校验的是**库表**：库表只在空库时按快照
    // seed 一次，旧口径时期 seed 过的库会一直把怪刷在图外，而只查快照的静态审计看不见这件事。
    checkEqual(area.inBounds, true, "刷怪区在图内（inBounds 由服务端按地图尺寸判）");
    checkEqual(
      Object.keys(area.overflow ?? {}).sort().join(","),
      "bottom,left,right,top",
      "越界量按四边分别给（只给一个布尔就只能自己去翻数据）",
    );
    checkEqual(
      [area.overflow.left, area.overflow.right, area.overflow.top, area.overflow.bottom].join(","),
      "0,0,0,0",
      "在图内时四边越界量都是 0（不是 null / undefined）",
    );
    check(areas.every((item) => item.inBounds === true), "这张图的刷怪区全部在图内", `${areas.length} 个`);

    checkEqual((data.worldMonsters ?? []).length, 0, "没跑过世界的进程里 worldMonsters 是空数组（不是 500）");

    const sources = data.sources ?? [];
    checkEqual(sources.length, 10, "每一块数据都带来源说明（10 条）");
    checkEqual(
      sources.map((item) => item.section).join(","),
      "config,resource,size,layers,collisions,spawnAreas,npcPoints,teleports,revivePoint,worldMonsters",
      "来源覆盖页面上的每一栏（#676 换成 collisions，#1472 补 teleports）",
    );
    checkEqual(
      [...new Set(sources.map((item) => item.origin))].sort().join(","),
      "config,db",
      "来源分两类：客户端资源 / 服务端库表（#655 起不再有「生成快照」那一类）",
    );
    check(
      sources
        .filter((item) => item.origin === "db")
        .every((item) => /^maps|map_spawn_areas|map_npcs|map_collisions|map_teleports|world_monsters/.test(item.ref)),
      "归到「库表」的每一条都写的是真表名（不是含糊的「服务端」）",
    );
    check(
      sources.filter((item) => item.origin === "config").every((item) => item.ref.includes("client/assets/")),
      "归到「客户端资源」的那条指着客户端路径（这一页最容易犯的错就是把资源当服务端数据）",
    );
    checkEqual(
      sources.find((item) => item.section === "config")?.origin,
      "db",
      "玩法配置（名称 / 类型 / 进入条件）归服务端库表 —— #573 就是从客户端搬过来的这一块",
    );

    //#endregion

    //#region 二·补、越界判据本身（纯函数，从 dist 直接测）

    group("二·补、越界判据：越出去多少要说得出，贴边不算越界");

    // 接口没有任何「写刷怪区」的入口（刷怪区只能由导入工具写），所以**越界这个分支没法用请求造出来** ——
    // 只能直接测那个纯函数。它是唯一一处判据，e2e 又跑在 build 之后，直接 require dist 里那份。
    const bounds = require(path.join(SERVER_DIR, "dist", "common", "utils", "spawn-area-bounds.util.js"));
    const mapSize = { width: 8192, height: 8192 };

    // 中心 (100, -100)、400×100 → 左边在 -100（越过左边界 100），其余三边都在图内
    const spilled = { cx: 100, cy: -100, w: 400, h: 100 };
    checkEqual(bounds.spawnAreaInBounds(spilled, mapSize), false, "左边越出图外 → 判为越界");
    checkEqual(
      JSON.stringify(bounds.spawnAreaOverflow(spilled, mapSize)),
      JSON.stringify({ left: 99, right: 0, top: 0, bottom: 0 }),
      "越界量只写在越出去的那一边（99 = 100 减去 1px 容差）",
    );
    // 左边差 1px：导入工具按浮点算中心、列是整数，取整会造出 0.x 的假越界，容差 1 吸收掉它
    checkEqual(bounds.spawnAreaInBounds({ cx: 201, cy: -4000, w: 400, h: 100 }, mapSize), true, "贴边差 1px 仍算在图内（容差 1）");
    checkEqual(
      bounds.spawnAreaInBounds({ cx: 100, cy: 4000, w: 400, h: 100 }, mapSize),
      false,
      "y 正方向越界也要判出来（y 轴向上，图的顶边是 0 —— 这里最容易把符号写反）",
    );

    // 全部图的区域扫一遍：口径一错就是一大片越界，这个遍历是最省事的判据
    let totalAreas = 0;
    const outside = [];
    for (const row of rows) {
      const each = await api(base, "GET", `/api/admin/maps/${row.id}`, { token: rootToken });
      for (const item of each.body?.data?.spawnAreas ?? []) {
        totalAreas += 1;
        if (!item.inBounds) outside.push(`#${row.id} ${item.name}`);
      }
    }
    check(totalAreas > 0, `全量扫了一遍：${rows.length} 张图共 ${totalAreas} 个刷怪区`, String(totalAreas));
    checkEqual(outside.length, 0, `全部刷怪区都在图内（旧口径会在这一步大面积爆红）`, outside.slice(0, 5).join(" / "));

    //#endregion

    //#region 三、玩法配置可改

    group("三、玩法配置：保存即生效（列表 / 详情 / 玩家快照三处同步）");

    const playerToken = await registerPlayer(base, "map_snap_player");
    check(Boolean(playerToken), "玩家注册并登录成功（快照要玩家令牌）");

    const beforeSnap = await api(base, "GET", "/api/game-config", { token: playerToken });
    checkEqual(beforeSnap.status, 200, "玩家能拉配置快照");
    const snapMapsBefore = beforeSnap.body?.data?.maps ?? [];
    checkEqual(snapMapsBefore.length, rows.length, "快照里的地图行数 = 列表（客户端进游戏就靠它）");
    checkEqual(
      snapMapsBefore.find((row) => row.id === "0")?.label,
      map0.label,
      "改之前快照里 0 号图的名字与管理端列表一致（同一份库数据）",
    );

    const saved = await api(base, "PATCH", "/api/admin/maps/0", {
      token: rootToken,
      body: { label: "新手村·改", type: "1", level: 5 },
    });
    checkEqual(saved.status, 200, "保存玩法配置 → 200");
    checkEqual(saved.body?.data?.label, "新手村·改", "返回的是保存后那一行");
    checkEqual(saved.body?.data?.type, "1", "类型改掉了");
    checkEqual(saved.body?.data?.typeLabel, "野外地图", "类型名跟着变（不是缓存住的旧值）");
    checkEqual(saved.body?.data?.level, 5, "进入等级改掉了");
    checkEqual(saved.body?.data?.src, "map/0/0", "返回里仍带资源路径（只读回显，不是入参）");

    const reread = await api(base, "GET", "/api/admin/maps/0", { token: rootToken });
    checkEqual(reread.body?.data?.label, "新手村·改", "重新读详情就是新值（没有缓存层挡着）");
    checkEqual(reread.body?.data?.level, 5, "等级也持久化了");

    const listAfter = await api(base, "GET", "/api/admin/maps", { token: rootToken });
    const rowAfter = (listAfter.body?.data?.list ?? []).find((row) => row.id === "0") ?? {};
    checkEqual(rowAfter.label, "新手村·改", "列表也反映新名字");
    checkEqual(rowAfter.typeLabel, "野外地图", "列表里的类型名同样跟着变");

    const afterSnap = await api(base, "GET", "/api/game-config", { token: playerToken });
    const snapMap0 = (afterSnap.body?.data?.maps ?? []).find((row) => row.id === "0") ?? {};
    checkEqual(snapMap0.label, "新手村·改", "玩家快照里也是新名字（客户端下次进游戏就换成这个）");
    checkEqual(snapMap0.level, 5, "玩家快照里的进入等级同步了 —— 这是「保存即生效」对玩家的那一半");
    checkEqual(snapMap0.type, "1", "快照里的类型码同步");
    checkEqual(
      (afterSnap.body?.data?.mapTypes ?? []).length,
      3,
      "快照同时下发类型分组（顺序即传送弹窗分组；#1177 收敛 + #1435 补 Boss：0 安全 / 1 野外 / 2 Boss）",
    );
    checkEqual((afterSnap.body?.data?.mapTypes ?? [])[2]?.label, "Boss地图", "第三组是 Boss地图（文案唯一来源在服务端）");

    // #1435：Boss 地图（码 "2"）—— 第三种类型。图 1（八卦台）带出厂刷怪区（#1266），
    // 能整份保存成 Boss 就同时证明了「Boss 图允许配刷怪区」（反向守点只拦改成安全地图）。
    const bossSaved = await api(base, "PATCH", "/api/admin/maps/1", {
      token: rootToken,
      body: { label: "八卦台·Boss", type: "2", level: 10 },
    });
    checkEqual(bossSaved.status, 200, "带刷怪区的图保存成 Boss 类型 → 200（Boss 与野外同判据）");
    checkEqual(bossSaved.body?.data?.type, "2", "类型码是 Boss（2）");
    checkEqual(bossSaved.body?.data?.typeLabel, "Boss地图", "类型名跟着变（Boss地图）");
    const bossSnap = await api(base, "GET", "/api/game-config", { token: playerToken });
    checkEqual((bossSnap.body?.data?.maps ?? []).find((row) => row.id === "1")?.type, "2", "玩家快照里 Boss 类型同步");

    // 资源路径不可改：请求里塞 src 会被白名单剥掉，返回仍是目录约定算出来的那个
    // type 保持「1 野外」：#1266 起新库自举会保留出厂刷怪区（八卦台 3 个），
    // 把带刷怪区的图改成安全地图会被「安全地图不刷怪」守点正确拒绝 —— 那是另一条测试的事
    const withSrc = await api(base, "PATCH", "/api/admin/maps/1", {
      token: rootToken,
      body: { label: "八卦台·改", type: "1", level: 10, src: "map/evil/evil" },
    });
    checkEqual(withSrc.status, 200, "带多余字段的请求仍成功（白名单剥离，不是 400）");
    checkEqual(withSrc.body?.data?.src, "map/1/1", "塞进来的 src 被丢掉 —— 下发方永远改不到客户端加载哪张图");

    const audits = await api(base, "GET", "/api/admin/audit-logs?targetType=map&size=20", { token: rootToken });
    const auditRows = audits.body?.data?.list ?? [];
    check(
      auditRows.some((row) => row.action === "adminMap.save" && String(row.targetId) === "0"),
      "保存动作进了审计日志（targetType=map / action=adminMap.save）",
    );
    check(
      auditRows.every((row) => row.targetType === "map"),
      "审计按目标类型筛得出来（枚举只有一处来源，写与查共用）",
    );

    //#endregion

    //#region 四、参数校验

    group("四、参数校验：越界要拒，不是静默存进去");

    const badType = await api(base, "PATCH", "/api/admin/maps/0", {
      token: rootToken,
      body: { label: "x", type: "9", level: 1 },
    });
    checkEqual(badType.status, 400, "类型不在 0..3 → 400");

    const badLevel = await api(base, "PATCH", "/api/admin/maps/0", {
      token: rootToken,
      body: { label: "x", type: "0", level: 201 },
    });
    checkEqual(badLevel.status, 400, "进入等级超过上限 → 400（拦「把 999 拍进去」这类错误）");

    const negativeLevel = await api(base, "PATCH", "/api/admin/maps/0", {
      token: rootToken,
      body: { label: "x", type: "0", level: -1 },
    });
    checkEqual(negativeLevel.status, 400, "负等级 → 400（战斗力 / 战魂阶门槛已删，#1177）");

    const emptyLabel = await api(base, "PATCH", "/api/admin/maps/0", {
      token: rootToken,
      body: { label: "", type: "0", level: 1 },
    });
    checkEqual(emptyLabel.status, 400, "空名称 → 400（列表里会显示成空白按钮）");

    const partial = await api(base, "PATCH", "/api/admin/maps/0", { token: rootToken, body: { label: "只传一个字段" } });
    checkEqual(partial.status, 400, "缺字段 → 400（整份覆盖，不是部分更新）");

    const stillThere = await api(base, "GET", "/api/admin/maps/0", { token: rootToken });
    checkEqual(stillThere.body?.data?.label, "新手村·改", "四次失败请求一次都没写进去（校验在落库之前）");

    //#endregion

    //#region 五、能力边界

    group("五、新增 / 删除地图行（#1446 改 TMX 口径）：从 map 目录选 TMX 建图；PUT 与资源本体仍不可写");

    const put = await api(base, "PUT", "/api/admin/maps/0", {
      token: rootToken,
      body: { label: "改个名", type: "0", level: 1 },
    });
    checkEqual(put.status, 404, "PUT 整份替换 → 404（保存走 PATCH，语义是「改这三个字段」）");

    // 资源清单：fixture 两张小图（5098=3x4 格 32px，5099=5x5 格 16px），都有 preview.jpg
    const resources = await api(base, "GET", "/api/admin/maps/resources", { token: rootToken });
    checkEqual(resources.status, 200, "map 目录资源清单 → 200");
    const resIds = (resources.body?.data?.list ?? []).map((item) => item.id);
    check(resIds.includes("5098") && resIds.includes("5099"), `资源清单带 fixture 两张图（${resIds.join(",")}）`);
    const res5098 = (resources.body?.data?.list ?? []).find((item) => item.id === "5098");
    checkEqual(res5098?.width, 96, "清单 width 从 TMX 头即时解析（3 格 × 32px）");
    checkEqual(res5098?.height, 128, "清单 height 同上（4 格 × 32px）");
    checkEqual(res5098?.hasPreview, true, "fixture 带 preview.jpg → hasPreview=true");
    check(resources.body?.data?.root?.includes("map"), "回执带实际扫描的 map 目录（排查扫不到用）");

    // 从 TMX 建图：几何 / 图层从 5098.tmx 即时解析，src_map_id = TMX 目录 id
    const idA = "e2e-derived-a";
    const idB = "e2e-derived-b";
    for (const id of [idA, idB]) await api(base, "DELETE", `/api/admin/maps/${id}`, { token: rootToken }); // 上次跑残留的清理

    const createdA = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      body: { id: idA, label: "派生图A", type: "1", level: 7, tmxId: "5098" },
    });
    checkEqual(createdA.status, 201, "从 map 目录选 TMX → 新建成功（POST 默认 201）");
    checkEqual(createdA.body?.data?.src, "map/5098/5098", "新行 src 指向所选 TMX 目录（客户端按它加载）");
    checkEqual(createdA.body?.data?.cols, 3, "几何从 TMX 解析（运营不手填）");
    checkEqual(createdA.body?.data?.width, 96, "像素尺寸也是 TMX 解析的（3×32）");
    checkEqual(createdA.body?.data?.level, 7, "进入等级按入参（与 TMX 无关）");
    checkEqual(createdA.body?.data?.spawnAreaCount, 0, "新图不带刷怪区（从零配）");

    const duplicated = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      body: { id: idA, label: "重名", type: "1", level: 0, tmxId: "5098" },
    });
    checkEqual(duplicated.status, 409, "id 撞已有行 → 409");
    checkEqual(duplicated.body?.code, 50050, "用地图专属业务码 50050（不是 SQLite 主键英文错）");

    const badId = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      body: { id: "有空格 的id", label: "非法", type: "1", level: 0, tmxId: "5098" },
    });
    checkEqual(badId.status, 400, "id 含空格 → 400（形态校验在落库前）");

    const badTmx = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      body: { id: "e2e-derived-bad", label: "TMX 不存在", type: "1", level: 0, tmxId: "99999" },
    });
    checkEqual(badTmx.status, 400, "TMX 不在 map 目录清单 → 400（40000，中文点名缺哪个文件）");
    checkEqual(badTmx.body?.code, 40000, "资源类校验用参数码 40000（不是地图不存在 50032 —— 语义不同）");

    const snapWithDerived = await api(base, "GET", "/api/game-config", { token: playerToken });
    const snapDerived = (snapWithDerived.body?.data?.maps ?? []).find((row) => row.id === idA);
    check(Boolean(snapDerived), "新行立刻进配置快照（下次进游戏能选到它）");
    checkEqual(snapDerived?.src, "map/5098/5098", "快照下发 TMX 路径 —— 客户端 mapSrcOf 读它加载地图");

    // 换资源（PATCH /:id/resources，#1446）
    const changeTmx = await api(base, "PATCH", `/api/admin/maps/${idA}/resources`, {
      token: rootToken,
      body: { tmxId: "5099" },
    });
    checkEqual(changeTmx.status, 200, "换 TMX → 200");
    checkEqual(changeTmx.body?.data?.src, "map/5099/5099", "资源目录指到新 TMX");
    checkEqual(JSON.stringify(changeTmx.body?.data?.applied), JSON.stringify(["tmx"]), "回执点名本次换过的项");
    const afterChange = await api(base, "GET", `/api/admin/maps/${idA}`, { token: rootToken });
    checkEqual(afterChange.body?.data?.cols, 5, "换 TMX 后几何重算（5099 是 5 格）");
    checkEqual(afterChange.body?.data?.width, 80, "像素尺寸跟着重算（5×16）");

    const changeNothing = await api(base, "PATCH", `/api/admin/maps/${idA}/resources`, { token: rootToken, body: {} });
    checkEqual(changeNothing.status, 400, "两选一都不传 → 400（中文提示「什么都不换就别调」）");
    const samePreview = await api(base, "PATCH", `/api/admin/maps/${idA}/resources`, {
      token: rootToken,
      body: { previewFrom: "5099" },
    });
    checkEqual(samePreview.status, 400, "预览图来源与本图资源目录相同 → 400（已经就是这份）");

    const changePreview = await api(base, "PATCH", `/api/admin/maps/${idA}/resources`, {
      token: rootToken,
      body: { previewFrom: "5098" },
    });
    checkEqual(changePreview.status, 200, "换预览图（5098 → 5099 目录）→ 200");
    checkEqual(JSON.stringify(changePreview.body?.data?.applied), JSON.stringify(["preview"]), "回执点名只换了 preview");
    const copied = fs.readFileSync(path.join(mapResourcesRoot, "map", "5099", "preview.jpg"));
    checkEqual(copied.toString(), "preview-of-5098", "目标目录的 preview.jpg 已被来源那份覆盖（文件真的复制了）");

    const missingTmx = await api(base, "PATCH", `/api/admin/maps/${idA}/resources`, {
      token: rootToken,
      body: { tmxId: "99999" },
    });
    checkEqual(missingTmx.status, 400, "换到清单外的 TMX → 400");

    const createdB = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      body: { id: idB, label: "派生图B", type: "1", level: 9, tmxId: "5098" },
    });
    checkEqual(createdB.status, 201, "同一份 TMX 可以再建一张（一张客户端地图做多份配置）");
    checkEqual(createdB.body?.data?.src, "map/5098/5098", "两行共用同一 TMX 目录（互不依赖）");

    const delB = await api(base, "DELETE", `/api/admin/maps/${idB}`, { token: rootToken });
    checkEqual(delB.status, 200, "删派生图 B → 200");
    checkEqual(delB.body?.data?.deleted, true, "删除回执 deleted=true");
    const delA = await api(base, "DELETE", `/api/admin/maps/${idA}`, { token: rootToken });
    checkEqual(delA.status, 200, "删派生图 A → 200（同 TMX 目录的行互不为引用）");
    const delAgain = await api(base, "DELETE", `/api/admin/maps/${idA}`, { token: rootToken });
    checkEqual(delAgain.status, 404, "再删一次 → 404（行没了，不是幂等 200）");

    const original = await api(base, "GET", "/api/admin/maps/0", { token: rootToken });
    checkEqual(original.status, 200, "删派生图不影响出厂图（原始地图行还在）");

    const outOfRange = await api(base, "GET", "/api/admin/maps/999", { token: rootToken });
    checkEqual(outOfRange.status, 404, "99 号图不存在 → 404");
    checkEqual(outOfRange.body?.code, 50032, "用地图专属业务码 50032（不是 50000 兜底）");
    const nonsense = await api(base, "GET", "/api/admin/maps/abc", { token: rootToken });
    checkEqual(nonsense.status, 404, "id 形态不对同样 404（不 400：客户端不该猜 id 长什么样）");
    checkEqual(nonsense.body?.code, 50032, "同一个业务码");

    // #1432 起出厂图扩到 372 张（62~371），「不存在」的靶子改用 99999（任何图的 id 都够不到）
    const patchMissing = await api(base, "PATCH", "/api/admin/maps/99999", {
      token: rootToken,
      body: { label: "幽灵图", type: "0", level: 0 },
    });
    checkEqual(patchMissing.status, 404, "改一张不存在的图 → 404");
    checkEqual(patchMissing.body?.code, 50032, "同样是 50032（不是「参数不合法」）");

    //#endregion

    //#region 五·补、新角色落地地图（#1449）

    group("五·补、新角色落地地图：管理端选一张安全图，建号落点与服务端准入闸同时跟着走");

    // 出厂没指定过 → 兜底 0 号图（与 #1449 之前逐字一致）
    const initialDefault = await api(base, "GET", "/api/admin/maps/initial", { token: rootToken, zoneId: ADMIN_ZONE });
    checkEqual(initialDefault.status, 200, "读新角色落地地图 → 200");
    checkEqual(initialDefault.body?.data?.id, "0", "没设置过时回退 0 号图");
    checkEqual(initialDefault.body?.data?.configured, false, "没设置过 configured=false（页面显示「未设置」态）");

    // 换图靶子要自己造：出厂的无门槛安全图只有 0 号（9 号洛阳要 10 级）
    const landingId = "e2e-landing";
    await api(base, "DELETE", `/api/admin/maps/${landingId}`, { token: rootToken, zoneId: ADMIN_ZONE });
    const landingCreated = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      zoneId: ADMIN_ZONE,
      body: { id: landingId, label: "落地测试图", type: "0", level: 0, tmxId: "5098" },
    });
    checkEqual(landingCreated.status, 201, "建一张安全图当落地图靶子");

    const setLanding = await api(base, "PATCH", "/api/admin/maps/initial", {
      token: rootToken,
      zoneId: ADMIN_ZONE,
      body: { mapId: landingId },
    });
    checkEqual(setLanding.status, 200, "把落地图换成新建的安全图 → 200");
    checkEqual(setLanding.body?.data?.id, landingId, "回执是新落地图");
    checkEqual(setLanding.body?.data?.configured, true, "显式设置过 configured=true");

    const initialAfter = await api(base, "GET", "/api/admin/maps/initial", { token: rootToken, zoneId: ADMIN_ZONE });
    checkEqual(initialAfter.body?.data?.id, landingId, "回读是同一个值（不是只写进去没生效）");

    const listAfterLanding = await api(base, "GET", "/api/admin/maps", { token: rootToken, zoneId: ADMIN_ZONE });
    const landingRow = (listAfterLanding.body?.data?.list ?? []).find((row) => row.id === landingId);
    const zeroRow = (listAfterLanding.body?.data?.list ?? []).find((row) => row.id === "0");
    checkEqual(landingRow?.isInitial, true, "列表里新落地图 isInitial=true（卡片徽标读它）");
    checkEqual(zeroRow?.isInitial, false, "原来的 0 号图变 false（全表只有一条）");

    // #1449 的关键联动：建号写 onMap 与 #859 准入闸读的是同一个值
    const landingPlayer = await registerPlayer(base, "landing_player");
    const landingCreate = await api(base, "POST", "/api/roles", {
      token: landingPlayer,
      body: { name: "落地测试员", occupation: "1", sex: "1" },
    });
    checkEqual(landingCreate.status, 201, "建号 → 201");
    const landingRoleId = landingCreate.body?.data?.id;
    const landingRole = await api(base, "GET", `/api/roles/${landingRoleId}`, { token: landingPlayer });
    checkEqual(landingRole.body?.data?.data?.onMap, landingId, "新角色 onMap = 落地图（不是写死的 0）");

    // 不合规的靶子一律拒：野外图 / 有等级门槛的安全图 / 不存在的图
    const toWild = await api(base, "PATCH", "/api/admin/maps/initial", { token: rootToken, zoneId: ADMIN_ZONE, body: { mapId: "1" } });
    checkEqual(toWild.status, 400, "野外地图 → 400（落地图只能选安全图）");
    const toGated = await api(base, "PATCH", "/api/admin/maps/initial", { token: rootToken, zoneId: ADMIN_ZONE, body: { mapId: "9" } });
    checkEqual(toGated.status, 400, "有等级门槛的安全图（9 号洛阳 10 级）→ 400（新角色恒 1 级）");
    const toMissing = await api(base, "PATCH", "/api/admin/maps/initial", { token: rootToken, zoneId: ADMIN_ZONE, body: { mapId: "99999" } });
    checkEqual(toMissing.status, 404, "不存在的图 → 404");
    checkEqual(toMissing.body?.code, 50032, "沿用地图不存在的业务码 50032");

    const deleteLanding = await api(base, "DELETE", `/api/admin/maps/${landingId}`, { token: rootToken, zoneId: ADMIN_ZONE });
    checkEqual(deleteLanding.status, 409, "删当前落地图 → 409（先换一张再删）");

    // 收尾：不碰 0 号图 —— 第三节把它改成了「野外 / 5 级」，而改回安全图会被 #1157 拦
    // （它自带刷怪区，安全图不刷怪）。所以换到另一张自建的安全图，再把靶子删掉；
    // 这台 e2e 的库是 :memory:，留下的第二张测试图跑完即随进程消失。
    const landing2 = "e2e-landing-2";
    await api(base, "DELETE", `/api/admin/maps/${landing2}`, { token: rootToken, zoneId: ADMIN_ZONE });
    const secondCreated = await api(base, "POST", "/api/admin/maps", {
      token: rootToken,
      zoneId: ADMIN_ZONE,
      body: { id: landing2, label: "落地中转图", type: "0", level: 0, tmxId: "5098" },
    });
    checkEqual(secondCreated.status, 201, "再建一张安全图中转（0 号图带刷怪区，改不回安全图）");
    const moveLanding = await api(base, "PATCH", "/api/admin/maps/initial", { token: rootToken, zoneId: ADMIN_ZONE, body: { mapId: landing2 } });
    checkEqual(moveLanding.status, 200, "落地图从中转图走一趟 → 200");
    const deleteLandingAfter = await api(base, "DELETE", `/api/admin/maps/${landingId}`, { token: rootToken, zoneId: ADMIN_ZONE });
    checkEqual(deleteLandingAfter.status, 200, "换走之后靶子可以删了（落地图标记不再挡它）");

    //#endregion

    //#region 六、权限

    group("六、权限：观察员能读，写 403");

    const viewerToken = await registerAdmin(base, "mapviewer", "MapAdmin#2");
    const viewerId = (await api(base, "GET", "/api/admin/admins", { token: rootToken })).body?.data?.list?.find(
      (row) => row.username === "mapviewer",
    )?.id;
    const demote = await api(base, "PATCH", `/api/admin/admins/${viewerId}`, { token: rootToken, body: { role: "viewer" } });
    checkEqual(demote.status, 200, "把第二个管理员降为只读观察员");

    const viewerList = await api(base, "GET", "/api/admin/maps", { token: viewerToken, zoneId: ADMIN_ZONE });
    checkEqual(viewerList.status, 200, "观察员可读列表（gameConfig:read 就够）");
    const viewerDetail = await api(base, "GET", "/api/admin/maps/3", { token: viewerToken, zoneId: ADMIN_ZONE });
    checkEqual(viewerDetail.status, 200, "观察员可读详情");
    const viewerWrite = await api(base, "PATCH", "/api/admin/maps/0", {
      token: viewerToken, zoneId: ADMIN_ZONE,
      body: { label: "观察员改的", type: "0", level: 1 },
    });
    checkEqual(viewerWrite.status, 403, "观察员改玩法配置 → 403（写入口存在，但他没有 gameConfig:write）");

    const detailNoToken = await api(base, "GET", "/api/admin/maps/0");
    checkEqual(detailNoToken.status, 401, "没有令牌读不到详情");

    //#endregion

    //#region 七、文档契约

    group("七、文档契约：save / create / delete 三个写入口，权限与 DTO 形状都要对");

    const docs = await fetch(`${base}/api-docs-json`);
    const doc = await docs.json();
    const listPath = doc.paths?.["/api/admin/maps"];
    const detailPath = doc.paths?.["/api/admin/maps/{id}"];
    check(Boolean(listPath?.get && listPath?.post), "列表有 get，新增地图走 post（#1401）");
    check(Boolean(detailPath?.get && detailPath?.patch && detailPath?.delete && detailPath?.put === undefined), "详情有 get + patch + delete、没有 put");
    check(Boolean(detailPath?.get && detailPath?.patch && detailPath?.put === undefined), "详情有 get + patch、没有 put");
    checkEqual(listPath?.get?.["x-olua-permissions"]?.join(","), "gameConfig:read", "列表要求 gameConfig:read");
    checkEqual(detailPath?.get?.["x-olua-permissions"]?.join(","), "gameConfig:read", "详情同样只要读权限");
    checkEqual(
      detailPath?.patch?.["x-olua-permissions"]?.join(","),
      "gameConfig:write",
      "保存要写权限（读权限的人只能看）",
    );
    checkEqual(listPath?.get?.["x-olua-audience"], "admin", "列表归管理端受众");
    checkEqual(
      listPath?.get?.["x-olua-data-schema"]?.$ref,
      "#/components/schemas/MapListDto",
      "列表响应类型是 MapListDto",
    );
    checkEqual(
      detailPath?.patch?.["x-olua-data-schema"]?.$ref,
      "#/components/schemas/MapSummaryDto",
      "保存响应类型是 MapSummaryDto（回显保存后的那一行）",
    );

    const schemas = doc.components?.schemas ?? {};
    const detailSchema = schemas.MapDetailDto?.properties ?? {};
    check(
      Boolean(detailSchema.id && detailSchema.label),
      "MapDetailDto 里带着列表字段（继承在文档里也是扁平的，读文档的人不用翻父类）",
    );
    check(
      Boolean(detailSchema.layers && detailSchema.spawnAreas && detailSchema.collisions && detailSchema.sources),
      "MapDetailDto 有图层 / 刷怪区 / 碰撞盒 / 来源四块",
    );
    checkEqual(
      detailSchema.spawnAreas?.items?.$ref,
      "#/components/schemas/MapSpawnAreaDto",
      "spawnAreas 指向 MapSpawnAreaDto（不是随手的 object）",
    );
    checkEqual(
      detailSchema.collisions?.items?.$ref,
      "#/components/schemas/MapCollisionDto",
      "collisions 指向 MapCollisionDto",
    );
    check(
      schemas.MapGroupDto === undefined && schemas.MapObjectDto === undefined,
      "文档里没有 MapGroupDto / MapObjectDto（TMX 对象组已经不是接口的一部分了）",
    );
    check(Boolean(schemas.SaveMapConfigDto), "有 SaveMapConfigDto（写入口只有这一个形状）");
    checkEqual(
      Object.keys(schemas.SaveMapConfigDto?.properties ?? {}).sort().join(","),
      "label,level,type",
      "写模型只有三个字段（#1177 删战斗力 / 战魂阶）：**没有 src / 尺寸 / 图层** —— 资源本体不是一个可编辑的字段",
    );
    check(Boolean(schemas.CreateMapDto), "有 CreateMapDto（#1446 新增地图选 map 目录 TMX）");
    checkEqual(
      Object.keys(schemas.CreateMapDto?.properties ?? {}).sort().join(","),
      "id,label,level,previewFrom,tmxId,type",
      "新增模型的六个字段：id / 名称 / 类型 / 等级 / TMX 目录 / 预览图来源（可选）—— 几何从 TMX 解析，资源路径不可手写",
    );

    //#endregion
  } finally {
    server.kill();
  }
}

//#endregion

main()
  .then(() => {
    if (failed) {
      console.log(`\n❌ 服务端 e2e（地图管理）：${passed} 条通过 / ${failed} 条失败`);
      console.log(failures.map((label) => `   · ${label}`).join("\n"));
      process.exit(1);
    }
    console.log(`\n✅ 服务端 e2e（地图管理）：${passed} 条通过 / 0 条失败`);
  })
  .catch((error) => {
    console.error("\n💥 e2e 运行失败：", error);
    process.exit(1);
  });
