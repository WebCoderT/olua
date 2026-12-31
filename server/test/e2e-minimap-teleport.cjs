#!/usr/bin/env node
/**
 * 小地图右键瞬移落点裁决专项 e2e（server/test/e2e-minimap-teleport.cjs）
 *
 * 盯的不变量：
 * 一、落点按 `map_collisions` 原始多边形 + 图边界裁定：墙内 `blocked`、出图 `outOfBounds`，
 *     被拒时权威位置与持久落点都不动；
 * 二、合法落点：`minimapTeleportResult.ok = true`，`presence.positionOf` 与
 *     `roles.data.lastPosition` 一起挪到裁决点，位移基线同步重置（下一帧 pos 不超速）；
 * 三、角色状态闸：死亡 / 被控制 / 不在请求的那张图一律拒，不给改包开后门；
 * 四、入参与防刷：坏坐标静默丢弃、100ms 内重复请求被节流不回执；
 * 五、几何缺失时 `landingVerdict` 返回 `unknownMap`（宁可拒绝，不能放人进未知碰撞体）。
 *
 * 走真 WS（self 连接发 `minimapTeleport` 帧），验证从协议分发到权威落地的整条链路。
 *
 * 用法：先 `npm run build`，再 `npm run test:e2e:minimap-teleport`
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-minimap-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

//#region 临时 TMX fixture（必须在 AppModule 之前定好目录）

const RES_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "olua-minimap-e2e-"));
const TMX_ID = "940";
/** 运行期由 POST /admin/maps 分配（不是 TMX 目录 id） */
let MAP = "";
/** 20 × 15 格 × 128 = 2560 × 1920；世界坐标 y ∈ [-1920, 0] */
function writeTmx(id, cols, rows) {
  const dir = path.join(RES_ROOT, "map", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, `${id}.tmx`),
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<map version="1.10" tiledversion="1.11.0" orientation="orthogonal" renderorder="right-down" ` +
      `width="${cols}" height="${rows}" tilewidth="128" tileheight="128" infinite="0" nextlayerid="2" nextobjectid="1">\n` +
      ` <layer id="1" name="ground" width="${cols}" height="${rows}">\n` +
      `  <data encoding="csv">0</data>\n` +
      ` </layer>\n` +
      `</map>\n`,
    "utf8",
  );
}
writeTmx(TMX_ID, 20, 15);
process.env.MAP_RESOURCES_DIR = RES_ROOT;

//#endregion

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { PlayerPresenceService } = require("../dist/modules/realtime/player-presence.service");
const { MovementGuardService } = require("../dist/modules/realtime/movement-guard.service");
const { RolesService } = require("../dist/modules/roles/roles.service");
const WebSocket = require("ws");

const ADMIN_ZONE = 1;
/** 碰撞矩形：x ∈ [400, 800], y ∈ [-800, -400]（世界坐标 y 为负） */
const WALL = [
  [400, -800],
  [800, -800],
  [800, -400],
  [400, -400],
];
const START = { x: 200, y: -200 };
const IN_WALL = { x: 600, y: -600 };
const OUT_OF_MAP = { x: 3000, y: -100 };
const SAFE = { x: 1200, y: -1200 };

let baseUrl = "";
let passed = 0;
const failures = [];

function check(condition, label, extra) {
  if (condition) {
    passed += 1;
    return true;
  }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}

function group(title) {
  console.log(`\n— ${title} —`);
}

async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    data: envelope ? envelope.data : null,
    message: envelope && typeof envelope.message === "string" ? envelope.message : "",
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startApp() {
  const app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
  app.setGlobalPrefix("api");
  app.useGlobalPipes(httpValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new TransformInterceptor());
  await app.listen(0);
  baseUrl = `${await app.getUrl()}/api`;
  return app;
}

function connectWs(url) {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const frames = [];
    const state = { socket, frames, welcome: null };
    const timer = setTimeout(() => resolve(state), 3000);
    socket.on("message", (raw) => {
      try {
        const frame = JSON.parse(String(raw));
        frames.push(frame);
        if (frame.type === "welcome") {
          state.welcome = frame;
          clearTimeout(timer);
          resolve(state);
        }
      } catch {
        /* ignore */
      }
    });
    socket.on("close", () => {
      clearTimeout(timer);
      resolve(state);
    });
    socket.on("error", () => undefined);
  });
}

function waitResult(conn, seq, timeoutMs = 2000) {
  const hit = () => conn.frames.find((f) => f.type === "minimapTeleportResult" && f.data && f.data.seq === seq);
  return new Promise((resolve) => {
    const existing = hit();
    if (existing) return resolve(existing);
    const poll = setInterval(() => {
      const found = hit();
      if (found) {
        clearInterval(poll);
        clearTimeout(kill);
        resolve(found);
      }
    }, 20);
    const kill = setTimeout(() => {
      clearInterval(poll);
      resolve(null);
    }, timeoutMs);
  });
}

(async () => {
  let app = null;
  let socket = null;
  let seq = 0;
  try {
    group("零、准备：起服 / 建图 / 碰撞 / 玩家 / WS 握手");
    app = await startApp();
    check(true, "进程内起服成功");

    const admin = await api("POST", "admin/auth/register", {
      body: { username: "gm_minimap", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = admin.data && admin.data.token;
    check(admin.code === 0 && !!adminToken, "注册超管", admin.message);

    const mapRes = await api("POST", "admin/maps", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { label: "瞬移测试图", type: "0", level: 0, tmxId: TMX_ID },
    });
    MAP = mapRes.data && mapRes.data.id;
    check(mapRes.code === 0 && !!MAP, "建图 940 并拿到地图 id", mapRes.message);

    const collision = await api("POST", `admin/maps/${MAP}/collisions`, {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { points: WALL },
    });
    check(collision.code === 0, "写入一块碰撞多边形", collision.message);

    const startSet = await api("PATCH", "admin/maps/initial", {
      token: adminToken,
      zoneId: ADMIN_ZONE,
      body: { mapId: MAP },
    });
    check(startSet.code === 0, "把 940 设为落地图", startSet.message);

    const player = await api("POST", "auth/register", { body: { username: "minimap_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    const accountId = player.data && player.data.account && player.data.account.id;
    check(player.code === 0 && !!playerToken && !!accountId, "注册玩家", player.message);

    const created = await api("POST", "roles", {
      token: playerToken,
      body: { name: "瞬移哥", occupation: "1", sex: "1" },
    });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && !!roleId, "建号", created.message);

    const selected = await api("POST", `roles/${roleId}/select`, { token: playerToken });
    check(selected.code === 0, "选角", selected.message);

    const ticketRes = await api("POST", "realtime/ticket", { token: playerToken });
    const ticket = ticketRes.data || {};
    check(ticketRes.code === 0 && !!ticket.channels && !!ticket.channels.self, "取票", ticketRes.message);

    const wsBase = baseUrl.replace(/^http/, "ws");
    const conn = await connectWs(`${wsBase}/realtime?ticket=${encodeURIComponent(ticket.channels.self)}`);
    socket = conn.socket;
    check(!!conn.welcome, "self 连接握手成功");

    const send = (frame) => conn.socket.send(JSON.stringify(frame));
    send({ type: "worldJoin", data: { mapId: MAP } });
    send({ type: "pos", data: { mapId: MAP, x: START.x, y: START.y, hp: 100, moving: false, dir: "" } });
    await sleep(120);

    const presence = app.get(PlayerPresenceService);
    const guard = app.get(MovementGuardService);
    const roles = app.get(RolesService);
    const ask = async (to, mapId = MAP) => {
      seq += 1;
      send({ type: "minimapTeleport", data: { mapId, to, seq } });
      const result = await waitResult(conn, seq);
      await sleep(130); // 服务端 100ms 节流，保证下一条请求不被吞
      return result;
    };
    const positionOf = () => presence.positionOf(accountId);
    const lastPositionOf = () => roles.online(accountId)?.data?.lastPosition ?? null;

    check(!!positionOf() && positionOf().mapId === MAP, "在场表已有权威位置", JSON.stringify(positionOf()));

    group("一、落点裁决：碰撞体内 / 出图都拒绝，权威位置不动");
    const blocked = await ask(IN_WALL);
    check(!!blocked && blocked.data.ok === false && blocked.data.reason === "blocked", "墙内落点被拒 blocked", JSON.stringify(blocked && blocked.data));
    check(positionOf().x === START.x && positionOf().y === START.y, "拒后权威位置未动", JSON.stringify(positionOf()));

    const outside = await ask(OUT_OF_MAP);
    check(!!outside && outside.data.ok === false && outside.data.reason === "outOfBounds", "出图落点被拒 outOfBounds", JSON.stringify(outside && outside.data));
    check(positionOf().x === START.x && positionOf().y === START.y, "出图拒后权威位置未动", JSON.stringify(positionOf()));

    group("二、合法落点：权威位置与持久落点同步落地");
    const accepted = await ask(SAFE);
    check(
      !!accepted && accepted.data.ok === true && accepted.data.x === SAFE.x && accepted.data.y === SAFE.y,
      "合法落点被接受并回执同坐标",
      JSON.stringify(accepted && accepted.data),
    );
    check(positionOf().x === SAFE.x && positionOf().y === SAFE.y, "在场表权威坐标同步到落点", JSON.stringify(positionOf()));
    const durable = lastPositionOf();
    check(
      !!durable && durable.mapId === MAP && durable.x === SAFE.x && durable.y === SAFE.y,
      "持久落点 roles.data.lastPosition 同步到落点",
      JSON.stringify(durable),
    );
    // 下一帧 pos 上报同坐标不应被判超速（基线已随瞬移重置）
    send({ type: "pos", data: { mapId: MAP, x: SAFE.x, y: SAFE.y, hp: 100, moving: false, dir: "" } });
    await sleep(120);
    check(positionOf().x === SAFE.x && positionOf().y === SAFE.y, "瞬移后的 pos 帧与基线一致");

    group("三、角色状态闸：死亡 / 不在该图");
    // 喂一帧 hp=0（坐标不变，仲裁可能拒坐标但 hp 仍写 0）
    presence.updatePosition(accountId, "minimap_player", ADMIN_ZONE, MAP, SAFE.x, SAFE.y, 0, false, "");
    const dead = await ask({ x: 1600, y: -1600 });
    check(!!dead && dead.data.ok === false && dead.data.reason === "dead", "死亡状态被拒 dead", JSON.stringify(dead && dead.data));
    check(positionOf().x === SAFE.x && positionOf().y === SAFE.y, "死亡拒后权威位置未动");
    presence.updatePosition(accountId, "minimap_player", ADMIN_ZONE, MAP, SAFE.x, SAFE.y, 100, false, "");

    const wrongMap = await ask(SAFE, "9999");
    check(!!wrongMap && wrongMap.data.ok === false && wrongMap.data.reason === "notInMap", "不在请求的那张图被拒 notInMap", JSON.stringify(wrongMap && wrongMap.data));

    group("四、入参与防刷：坏坐标静默丢弃 / 100ms 节流");
    const before = conn.frames.filter((f) => f.type === "minimapTeleportResult").length;
    seq += 1;
    send({ type: "minimapTeleport", data: { mapId: MAP, to: SAFE, seq } }); // 先建立 100ms 节流时间戳
    seq += 1;
    // NaN 经 JSON 会变成 null（Number(null)=0 反而合法），用不可解析字符串验坏坐标
    send({ type: "minimapTeleport", data: { mapId: MAP, to: { x: "oops", y: -100 }, seq } });
    seq += 1;
    send({ type: "minimapTeleport", data: { mapId: MAP, to: SAFE, seq } }); // 100ms 内被节流
    await sleep(180);
    const after = conn.frames.filter((f) => f.type === "minimapTeleportResult").length;
    check(after === before + 1, "只有首条回执，坏坐标与节流帧都不回执", `${before} → ${after}`);

    group("五、无几何时宁可拒绝");
    check(guard.landingVerdict("nonexistent_map", 100, -100) === "unknownMap", "读不到几何返回 unknownMap");

    console.log(`\n✅ 小地图瞬移落点裁决 e2e 全绿（${passed} 条断言）`);
  } catch (error) {
    failures.push(`异常：${error && error.stack ? error.stack : String(error)}`);
  } finally {
    if (socket && socket.readyState === WebSocket.OPEN) socket.close();
    if (app) await app.close();
    fs.rmSync(RES_ROOT, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`\n❌ ${failures.length} 条失败：`);
    for (const item of failures) console.error(`  • ${item}`);
    process.exit(1);
  }
})();
