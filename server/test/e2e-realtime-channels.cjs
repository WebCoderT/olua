#!/usr/bin/env node
/**
 * 三通道实时连接 e2e（阶段二，2026-12-16）
 *
 * 真起服 + 真 WS，验证：
 * 一、**取票三张**：POST /api/realtime/ticket 返回 channels.self/map/combat，三张独立票；
 * 二、**解票带频道**：三张票 openTicket 后 c 分别是 self/map/combat，nonce 互不相同；
 * 三、**三连接同握手**：三条连接各连 /realtime、/realtime/map、/realtime/combat，都收到 welcome；
 * 四、**路径与票频道一致校验**：拿 map 票连 /realtime/combat 被拒（401）；
 * 五、**worldJoin 后 world 帧到 map 连接**：self 发 worldJoin，world 帧落在 map 连接、不落 self。
 * 六、**worldJoin 补推状态基线**（#2165）：进图时 self 连接收到一帧 statuses 快照（切图重载靠它重建
 *    图标栏），map/combat 连接不收；签名同步后，无状态变化时轮询不重复推。
 *
 * 走 dist/，前置 npm run build。用法：npm run test:e2e:realtime-channels
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ensureSchema, seedGrowthFixture } = require("./lib/config-fixtures.cjs");

const DB_PATH_FILE = path.join(os.tmpdir(), `olua-e2e-channels-${Date.now()}.db`);
process.env.DB_PATH = DB_PATH_FILE;
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-channels-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "100";
process.env.REALTIME_HEARTBEAT_MS = "5000";

ensureSchema(DB_PATH_FILE);
seedGrowthFixture(DB_PATH_FILE, { maxLevel: 200 });
// 插一张默认起始图：否则 worldJoin 会被 mapEnterRejectOf(unknown) 拒掉，没有 world 帧
{
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(DB_PATH_FILE);
  try {
    db.prepare("INSERT OR IGNORE INTO maps (map_id, label, type, level, grid_cols, grid_rows, tile_width, tile_height, pixel_width, pixel_height, content, updated_at) VALUES ('0', '测试主城', '0', 0, 40, 40, 128, 128, 5120, 5120, '{\"layers\":[],\"groups\":[]}', 0)").run();
  } finally {
    db.close();
  }
}

const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");
const { openTicket } = require("../dist/modules/realtime/realtime-ticket.util");

const WebSocket = require("ws");

let passed = 0;
let failed = 0;
function check(ok, label, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}`);
  } else {
    failed += 1;
    console.log(`  [!!] ${label}${detail ? " —— " + detail : ""}`);
  }
}
const group = (s) => console.log(`\n▶ ${s}`);

async function api(baseUrl, method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}/${route}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, ...(await response.json().catch(() => ({ code: -1 }))) };
}

/** 建一条 WS 连接，等 welcome（或 401 关闭），返回 { socket, frames, welcome, closeCode } */
function connectWs(url) {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const frames = [];
    const result = { socket, frames, welcome: null, closeCode: null };
    const timer = setTimeout(() => resolve(result), 3000);
    socket.on("open", () => undefined);
    socket.on("message", (raw) => {
      try {
        const frame = JSON.parse(String(raw));
        frames.push(frame);
        if (frame.type === "welcome") {
          result.welcome = frame;
          clearTimeout(timer);
          resolve(result);
        }
      } catch {
        /* ignore */
      }
    });
    socket.on("close", (code) => {
      result.closeCode = code;
      clearTimeout(timer);
      resolve(result);
    });
    socket.on("error", () => undefined);
  });
}

(async () => {
  let app = null;
  const sockets = [];
  try {
    group("零、起服 + 建玩家 + 取票");
    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    const baseUrl = `${await app.getUrl()}/api`;
    const wsBase = baseUrl.replace(/^http/, "ws");
    check(true, "进程内起服成功");

    const reg = await api(baseUrl, "POST", "auth/register", { body: { username: "chan_player", password: "pass1234" } });
    const token = reg.data && reg.data.token;
    check(reg.code === 0 && !!token, "注册玩家拿令牌", reg.message);
    const created = await api(baseUrl, "POST", "roles", { token, body: { name: "三通道哥", occupation: "1", sex: "1" } });
    const roleId = created.data && created.data.id;
    check(created.code === 0 && !!roleId, "建角色成功", created.message);
    await api(baseUrl, "POST", `roles/${roleId}/select`, { token });

    const ticketRes = await api(baseUrl, "POST", "realtime/ticket", { token });
    const ticket = ticketRes.data;
    check(ticketRes.code === 0 && !!ticket && !!ticket.channels, "取票返回 channels", ticketRes.message);
    check(!!(ticket.channels && ticket.channels.self && ticket.channels.map && ticket.channels.combat), "三张票齐全");

    group("一、解票带频道 + nonce 独立");
    const secret = "e2e-channels-secret";
    const self = openTicket(ticket.channels.self, secret);
    const map = openTicket(ticket.channels.map, secret);
    const combat = openTicket(ticket.channels.combat, secret);
    check(self && self.c === "self", "self 票 c=self");
    check(map && map.c === "map", "map 票 c=map");
    check(combat && combat.c === "combat", "combat 票 c=combat");
    check(self.n !== map.n && map.n !== combat.n && self.n !== combat.n, "三票 nonce 互不相同（不互相判重放）");

    group("二、三连接各握手收 welcome");
    const selfCon = await connectWs(`${wsBase}/realtime?ticket=${encodeURIComponent(ticket.channels.self)}`);
    sockets.push(selfCon.socket);
    const mapCon = await connectWs(`${wsBase}/realtime/map?ticket=${encodeURIComponent(ticket.channels.map)}`);
    sockets.push(mapCon.socket);
    const combatCon = await connectWs(`${wsBase}/realtime/combat?ticket=${encodeURIComponent(ticket.channels.combat)}`);
    sockets.push(combatCon.socket);
    check(!!selfCon.welcome, "self 连接收 welcome");
    check(!!mapCon.welcome, "map 连接收 welcome");
    check(!!combatCon.welcome, "combat 连接收 welcome");

    group("三、路径与票频道一致性校验");
    const wrong = await connectWs(`${wsBase}/realtime/combat?ticket=${encodeURIComponent(ticket.channels.map)}`);
    sockets.push(wrong.socket);
    // HTTP Upgrade 阶段的拒绝，ws 客户端只看到握手失败（closeCode 1006），拿不到 HTTP 401 状态码；
    // 判据是「没有 welcome」——证明拒绝生效即可
    check(!wrong.welcome, "拿 map 票连 combat 路径被拒（无 welcome）", `closeCode=${wrong.closeCode}`);

    group("四、worldJoin 后 world 帧到 map 连接");
    // 建连基线那一帧 statuses 已在 welcome 之后送达（pushRoleUpdate），记下此刻数量作为对比基准
    const selfStatusesBeforeJoin = selfCon.frames.filter((f) => f.type === "statuses").length;
    // self 连接发 worldJoin
    selfCon.socket.send(JSON.stringify({ type: "worldJoin", data: { mapId: "0" } }));
    await new Promise((r) => setTimeout(r, 1200));
    const worldOnMap = mapCon.frames.some((f) => f.type === "world");
    const worldOnSelf = selfCon.frames.some((f) => f.type === "world");
    check(worldOnMap, "world 帧到达 map 连接");
    check(!worldOnSelf, "world 帧不落在 self 连接（职责纯粹）");

    group("五、worldJoin 补推状态基线（#2165）");
    // 进图（attachToRoom）补一帧整份 statuses —— 切图重载复用 socket 时客户端靠它重建图标栏
    const selfStatuses = selfCon.frames.filter((f) => f.type === "statuses");
    check(
      selfStatuses.length > selfStatusesBeforeJoin,
      "worldJoin 后 self 连接收到补推的 statuses 帧",
      `before=${selfStatusesBeforeJoin} after=${selfStatuses.length}`,
    );
    check(
      selfStatuses.length >= 2 && selfStatuses.slice(1).every((f) => Array.isArray(f.data && f.data.statuses)),
      "补推的 statuses 帧带数组快照",
    );
    check(!mapCon.frames.some((f) => f.type === "statuses"), "statuses 帧不落在 map 连接");
    check(!combatCon.frames.some((f) => f.type === "statuses"), "statuses 帧不落在 combat 连接");

    // 签名同步：补推后 socket.statusSyncSignature 已更新，状态集合没变时下一轮 syncRoles 不重复推
    const countBeforeIdle = selfCon.frames.filter((f) => f.type === "statuses").length;
    await new Promise((r) => setTimeout(r, 400));
    const countAfterIdle = selfCon.frames.filter((f) => f.type === "statuses").length;
    check(countAfterIdle === countBeforeIdle, "状态未变时轮询不重复推 statuses（签名已同步）", `${countBeforeIdle} -> ${countAfterIdle}`);

    if (failed === 0) console.log(`\nPASS：三通道实时连接（三票/解票/三握手/频道校验/world 路由/worldJoin 状态基线）全部通过（${passed} 项）。`);
    else console.log(`\n失败 ${failed} 项 / 通过 ${passed} 项`);
  } catch (error) {
    failed += 1;
    console.error("\n[ERROR]", error && error.stack ? error.stack : error);
  } finally {
    for (const socket of sockets) {
      try {
        socket.close();
      } catch {
        /* ignore */
      }
    }
    if (app) await app.close();
    try {
      fs.rmSync(DB_PATH_FILE, { force: true });
    } catch {
      /* ignore */
    }
    if (failed > 0) process.exitCode = 1;
  }
})();
