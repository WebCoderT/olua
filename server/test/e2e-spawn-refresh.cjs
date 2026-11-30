#!/usr/bin/env node
/**
 * 刷怪区定时刷新 e2e（server/test/e2e-spawn-refresh.cjs，issue #1559）
 *
 * ## 这一套在测什么
 *
 * 用户要的玩法：每个刷怪区配 `min` / `max` / `间隔秒`，**按自然时间对齐**检查
 * （30 秒 = 每分钟 :00/:30，3600 秒 = 每个整点；9:40 启动也等 10:00），到点：
 * 清掉尸体、存活数在 `min~max` 之间跳过、低于 `min` 随机补到区间内。
 *
 * 分两段：
 *
 * 1. **纯函数 + RoomManager 真实实现**（不起进程）：`nextRefreshAt` 的对齐、
 *    `randomSpawnCount` 的闭区间、首播铺满 `max`、到点前不补、到点清尸体 + 补足。
 *    RoomManager 用内存 mock 仓储 new 出来 —— 测的是 `dist` 里的**真实代码**，
 *    不是把公式抄一份到测试里。
 * 2. **真实接口**：`POST/PATCH /admin/maps/:id/spawn-areas` 的 `min` / `refreshSec`
 *    落库与校验（min > max 400、interval < 5 400、老客户端不传时保留旧值）。
 * 3. **重启段（#1625）**：`min = max` 是合法配置，重启（启动迁移再跑一遍）后不许被抹成 0。
 *
 * 用法：npm run test:e2e:spawn-refresh（前置 npm run build）
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const SERVER_DIR = path.join(__dirname, "..");
const ENTRY = path.join(SERVER_DIR, "dist", "main.js");
const ADMIN_CODE = "spawn-refresh-code";
const ADMIN_ZONE = 1;
const MAP_ID = "9001";
const AREA_ID = 7;

const { RoomManager } = require(path.join(SERVER_DIR, "dist/modules/world/room/room.manager.js"));
const { nextRefreshAt, randomSpawnCount, refreshIntervalMsOf } = require(
  path.join(SERVER_DIR, "dist/common/utils/spawn-refresh.util.js"),
);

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

/** 起一台存档服务并等它就绪，返回 { baseUrl, kill } */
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
      JWT_SECRET: "e2e-spawn-refresh-secret",
      JWT_EXPIRES_IN: "1h",
      ADMIN_REGISTER_CODE: ADMIN_CODE,
      LOG_REQUESTS: "false",
      DB_PATH: dbPath,
      // 不预加载、不跑世界：这一套的接口段只验配置落库
      REALTIME_EMBEDDED: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const errors = [];
  child.stderr.on("data", (chunk) => errors.push(String(chunk)));
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`服务进程提前退出（code=${child.exitCode}）\n${errors.join("")}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return { baseUrl, kill: () => child.kill("SIGTERM") };
    } catch {
      /* 还没起来 */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待服务启动超时\n${errors.join("")}`);
}

/** 发一次请求，返回 { status, body } */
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

/** 直接插一只怪（`map_spawn_areas.monster_key` 只要求 `monsters` 表里有这一行） */
function seedMonster(dbPath, key) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("INSERT OR REPLACE INTO monsters (id, label, max_hp, updated_at) VALUES (?, ?, ?, ?)").run(
      key,
      "刷新测试怪",
      100,
      Date.now(),
    );
  } finally {
    db.close();
  }
}

/** 直接插一张有几何的野外图（空库没有 maps 行，建区接口要求图有像素尺寸） */
function seedMap(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare(
      `INSERT OR REPLACE INTO maps
         (map_id, label, type, level, grid_cols, grid_rows, tile_width, tile_height,
          pixel_width, pixel_height, content, src_map_id, revive_cx, revive_cy, is_initial, updated_by, updated_at)
       VALUES (?, '刷新测试图', '1', 0, 10, 10, 128, 128, 1280, 1280, '{"layers":[],"groups":[]}', '', NULL, NULL, 0, 'e2e', 0)`,
    ).run(MAP_ID);
  } finally {
    db.close();
  }
}

//#region 一、纯函数与 RoomManager（真实实现 + mock 仓储）

/** 内存 mock 的刷怪区行（map_spawn_areas 的一行） */
function areaRow(overrides = {}) {
  return {
    id: AREA_ID,
    map_id: MAP_ID,
    name: "1号刷怪区",
    monster_key: "refresh_dummy",
    min: 5,
    max: 10,
    refresh_sec: 30,
    density_peak: null,
    density_off: null,
    peak_hours: null,
    cx: 640,
    cy: -640,
    w: 400,
    h: 400,
    updated_at: 0,
    ...overrides,
  };
}

/** 一间房的最小可用 RoomManager（仓储全用内存对象，避免起世界进程） */
function makeRoomManager(area) {
  const areas = [area];
  const monster = { id: area.monster_key, max_hp: 100 };
  const roomManager = new RoomManager(
    {
      listByRoom: () => [],
      removeMany: () => undefined,
      removeByRoom: () => 0,
    },
    { findByKey: (key) => (key === monster.id ? monster : null) },
    {
      listByMap: (mapId) => areas.filter((row) => row.map_id === mapId),
      findById: (id) => areas.find((row) => row.id === id) ?? null,
      countByMap: () => [],
    },
    {
      getById: (mapId) => (mapId === MAP_ID ? { map_id: MAP_ID, type: "1", pixel_width: 1280, pixel_height: 1280 } : null),
      listAll: () => [{ map_id: MAP_ID, type: "1", pixel_width: 1280, pixel_height: 1280 }],
    },
    { find: () => null },
  );
  return { roomManager, areas };
}

function testAlignedClock() {
  group("一、对齐：按自然时间，不是启动后 N 秒");
  // 东八区 2026-11-30 09:40:00 = UTC 01:40:00
  const nineForty = Date.UTC(2026, 10, 30, 1, 40, 0);
  checkEqual(nextRefreshAt(nineForty, 3600_000), Date.UTC(2026, 10, 30, 2, 0, 0), "9:40 加载、1 小时间隔 → 10:00 检查");
  checkEqual(nextRefreshAt(nineForty, 30_000), Date.UTC(2026, 10, 30, 1, 40, 30), "9:40:00、30 秒间隔 → 9:40:30");
  checkEqual(nextRefreshAt(Date.UTC(2026, 10, 30, 1, 40, 30), 30_000), Date.UTC(2026, 10, 30, 1, 41, 0), "正好落在检查点 → 给下一个（不当场刷）");
  checkEqual(refreshIntervalMsOf(30), 30_000, "30 秒 → 30000ms");
  checkEqual(refreshIntervalMsOf(0), 0, "0 → 关闭（调用方跳过）");
  checkEqual(refreshIntervalMsOf(Number.NaN), 0, "NaN → 关闭");

  checkEqual(randomSpawnCount(5, 10, () => 0), 5, "随机下限取到 5");
  checkEqual(randomSpawnCount(5, 10, () => 0.999999), 10, "随机上限取到 10（闭区间）");
  const mid = randomSpawnCount(5, 10, () => 0.5);
  check(mid >= 5 && mid <= 10, `随机值落在 5~10（实际 ${mid}）`);
  checkEqual(randomSpawnCount(7, 3, () => 0.5), 7, "min > max 时按 min 处理（不让 tick 崩）");
}

function testRefreshCheckpoint() {
  group("二、检查点：首播 / 到点前不补 / 到点清尸体补足");

  const { roomManager } = makeRoomManager(areaRow());
  const room = roomManager.ensure("1:9001:0");

  checkEqual(room.monsters.size, 10, "首播铺满 max（10 只）");
  const nextAt = room.refreshAt.get(AREA_ID);
  check(Number.isFinite(nextAt), "房间加载时初始化了下一个检查点");
  check(nextAt > Date.now(), "初始化的是「未来点」——启动那一拍不会当场刷");

  // 打死 7 只：尸体留到检查点（alive=false，等清）
  const all = [...room.monsters.values()];
  for (const monster of all.slice(0, 7)) {
    monster.alive = false;
    monster.hp = 0;
    monster.killedAt = Date.now();
    monster.respawnAt = nextAt;
  }
  const beforeSize = room.monsters.size;
  checkEqual(beforeSize, 10, "死亡实例仍在（尸体占位，等检查点清）");

  checkEqual(roomManager.refreshSpawnAreas(room, nextAt - 1), 0, "到点前 1ms：不刷新");
  checkEqual(room.monsters.size, 10, "到点前数量不变");

  const changed = roomManager.refreshSpawnAreas(room, nextAt);
  check(changed > 0, "到点：产生变化");
  const alive = [...room.monsters.values()].filter((monster) => monster.alive).length;
  const dead = [...room.monsters.values()].filter((monster) => !monster.alive).length;
  checkEqual(dead, 0, "尸体被清掉（不复活）");
  check(alive >= 5 && alive <= 10, `按 min~max 补足（实际 ${alive} 只）`);

  const nextAt2 = room.refreshAt.get(AREA_ID);
  checkEqual(nextAt2, nextAt + 30_000, "下一个检查点仍然对齐 30 秒网格");

  // 数量已在区间内：再过一个检查点也跳过
  const sizeInRange = room.monsters.size;
  checkEqual(roomManager.refreshSpawnAreas(room, nextAt2), 0, "存活数在区间内 → 跳过");
  checkEqual(room.monsters.size, sizeInRange, "跳过后数量不变");

  // 跨过多个周期（停服很久）：只补一次，不连环刷
  const far = nextAt2 + 30_000 * 100;
  roomManager.refreshSpawnAreas(room, far);
  check(room.monsters.size <= 10, "跨过 100 个周期也只执行一次，不连环刷");
}

function testPreload() {
  group("三、启动预加载：按区 × 有怪地图 × 公共线建出来");
  const { roomManager } = makeRoomManager(areaRow());
  const result = roomManager.preloadRooms([1]);
  checkEqual(result.rooms, 1, "预加载 1 间房（1 区 × 1 张有怪图 × 公共线）");
  checkEqual(result.monsters, 10, "房间里已有 10 只（首播）");
  check(Boolean(roomManager.get("1:9001:0")), "公共线房间在内存里");
}

//#endregion

(async () => {
  // 纯函数 / RoomManager 段先跑（不需要服务）
  testAlignedClock();
  testRefreshCheckpoint();
  testPreload();

  const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "olua-spawn-refresh-db-"));
  const dbPath = path.join(dbDir, "olua.db");
  // 重启段要换一台进程，所以是 let；`call` 跟着换 baseUrl
  let server = await startServer(dbPath);
  let call = (method, route, options) => api(server.baseUrl, method, route, options);
  try {
    const reg = await call("POST", "/api/admin/auth/register", {
      body: { username: "spawn_refresh", password: "spawn-pass-2", registerCode: ADMIN_CODE },
    });
    const token = reg.body?.data?.token;
    check(Boolean(token), "超管注册成功（拿令牌）");
    seedMap(dbPath);
    seedMonster(dbPath, "refresh_dummy");
    const monsterKey = "refresh_dummy";

    group("四、接口：min / refreshSec 落库与校验");

    const created = await call("POST", `/api/admin/maps/${MAP_ID}/spawn-areas`, {
      token,
      zoneId: ADMIN_ZONE,
      body: {
        name: "1号刷怪区",
        monsterKey,
        min: 5,
        count: 10,
        refreshSec: 30,
        cx: 640,
        cy: -640,
        w: 400,
        h: 400,
      },
    });
    checkEqual(created.status, 201, "新建刷怪区 201");
    checkEqual(created.body?.data?.min, 5, "min 落库 5");
    checkEqual(created.body?.data?.max, 10, "count 落库为 max = 10");
    checkEqual(created.body?.data?.refreshSec, 30, "refreshSec 落库 30");

    const inverted = await call("POST", `/api/admin/maps/${MAP_ID}/spawn-areas`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { name: "写反的区", monsterKey, min: 11, count: 10, refreshSec: 30, cx: 640, cy: -640, w: 400, h: 400 },
    });
    checkEqual(inverted.status, 400, "min > max → 400");
    check(String(inverted.body?.message ?? "").includes("不能大于"), "错误文案点名「不能大于」");

    const tooFast = await call("POST", `/api/admin/maps/${MAP_ID}/spawn-areas`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { name: "太快", monsterKey, min: 1, count: 10, refreshSec: 1, cx: 640, cy: -640, w: 400, h: 400 },
    });
    checkEqual(tooFast.status, 400, "refreshSec < 5 → 400");
    check(String(tooFast.body?.message ?? "").includes("5 秒"), "错误文案点名最少 5 秒");

    const areaId = created.body?.data?.id;
    const updated = await call("PATCH", `/api/admin/maps/${MAP_ID}/spawn-areas/${areaId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { name: "1号刷怪区", monsterKey, count: 12, cx: 640, cy: -640, w: 400, h: 400 },
    });
    checkEqual(updated.status, 200, "更新（不传 min / refreshSec）200");
    checkEqual(updated.body?.data?.min, 5, "老客户端不传 min → 保留旧值 5");
    checkEqual(updated.body?.data?.refreshSec, 30, "不传 refreshSec → 保留旧值 30");
    checkEqual(updated.body?.data?.max, 12, "count 改成 12");

    group("五、配置从列表读回来（管理端表单的数据源）");
    const detail = await call("GET", `/api/admin/maps/${MAP_ID}`, { token, zoneId: ADMIN_ZONE });
    const listed = (detail.body?.data?.spawnAreas ?? []).find((row) => row.id === areaId);
    check(Boolean(listed), "详情里有这个区");
    checkEqual(listed?.min, 5, "详情 min = 5");
    checkEqual(listed?.max, 12, "详情 max = 12");
    checkEqual(listed?.refreshSec, 30, "详情 refreshSec = 30");
    checkEqual(listed?.densityPeak, undefined, "旧字段 densityPeak 已从响应里消失");

    // #1625：密度时代的「min = max 一律抹成 0」迁移每次启动都跑，把「刚好维持 N 只」的区
    // 悄悄改成「0~N 随机」。真起第二台进程验证：重启不能动运营填的下限。
    group("六、重启：min = max 是合法配置，不许被启动迁移抹掉（#1625）");
    const tight = await call("PATCH", `/api/admin/maps/${MAP_ID}/spawn-areas/${areaId}`, {
      token,
      zoneId: ADMIN_ZONE,
      body: { name: "1号刷怪区", monsterKey, min: 1, count: 1, refreshSec: 30, cx: 640, cy: -640, w: 400, h: 400 },
    });
    checkEqual(tight.status, 200, "改成「刚好维持 1 只」（min = max = 1）200");
    checkEqual(tight.body?.data?.min, 1, "min 落库 1");
    checkEqual(tight.body?.data?.max, 1, "max 落库 1");

    server.kill();
    await new Promise((resolve) => setTimeout(resolve, 500));
    server = await startServer(dbPath);
    call = (method, route, options) => api(server.baseUrl, method, route, options);

    const restarted = await call("GET", `/api/admin/maps/${MAP_ID}`, { token, zoneId: ADMIN_ZONE });
    checkEqual(restarted.status, 200, "重启后同一个令牌还能读详情");
    const kept = (restarted.body?.data?.spawnAreas ?? []).find((row) => row.id === areaId);
    checkEqual(kept?.min, 1, "重启后 min 仍是 1（启动迁移不再把 min = max 抹成 0）");
    checkEqual(kept?.max, 1, "重启后 max 仍是 1");
  } finally {
    server.kill();
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.rmSync(dbDir, { recursive: true, force: true });
  }

  console.log(`\n${failed === 0 ? "✅" : "❌"} 刷怪区定时刷新：${passed} 条通过 / ${failed} 条失败`);
  if (failed > 0) {
    console.log("\n失败项：");
    failures.forEach((item) => console.log(`  - ${item}`));
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
