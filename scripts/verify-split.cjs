#!/usr/bin/env node
/**
 * 拆分模式端到端验证（在 test-split.sh 已启动后运行）
 *
 * 用真 WS 客户端经代理(3100)连三条连接，验证：
 *   1. 注册/建角/选角/取票（三张票）
 *   2. 三条 WS 分别握手到 self/map/combat 三个 push 进程，各收 welcome
 *   3. worldJoin 上行 → 核心计算 → world 帧写 Redis Stream → map push 消费 → 客户端收到
 *   4. world 帧只到 map 连接、不落 self（频道职责隔离）
 *
 * 用法：node scripts/verify-split.cjs   （前置：bash scripts/test-split.sh 正在运行）
 */
const WebSocket = require("../server/node_modules/ws");
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");

const BASE = "http://127.0.0.1:3100/api";
const WS = "ws://127.0.0.1:3100";

async function api(method, route, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${BASE}/${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json().catch(() => ({ code: -1 }));
}

/** 从库里查落地图（is_initial=1），不写死 id */
function startMapId() {
  const db = new DatabaseSync(path.join(__dirname, "../server/data/olua.db"));
  try {
    const row = db.get ? db.get("SELECT map_id FROM maps WHERE is_initial=1 LIMIT 1") : null;
    if (row) return row.map_id;
    const rows = db.prepare("SELECT map_id FROM maps WHERE is_initial=1 LIMIT 1").all();
    return rows[0]?.map_id ?? "0";
  } finally {
    db.close();
  }
}

function connect(url) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const frames = [];
    const timer = setTimeout(() => resolve({ ws, frames, welcome: null }), 4000);
    ws.on("message", (data) => {
      try {
        const frame = JSON.parse(String(data));
        frames.push(frame);
        if (frame.type === "welcome") {
          clearTimeout(timer);
          resolve({ ws, frames, welcome: frame });
        }
      } catch {
        /* ignore */
      }
    });
    ws.on("error", () => {
      clearTimeout(timer);
      resolve({ ws, frames, welcome: null });
    });
  });
}

(async () => {
  let failed = 0;
  const check = (ok, label) => {
    console.log(`  ${ok ? "[OK]" : "[!!]"} ${label}`);
    if (!ok) failed += 1;
  };
  const sockets = [];
  try {
    console.log("— 1. 注册 / 建角 / 取票 —");
    const uname = `verify${Math.floor(Math.random() * 100000)}`;
    const reg = await api("POST", "auth/register", { username: uname, password: "pass1234" });
    const token = reg.data?.token;
    check(reg.code === 0 && !!token, "注册玩家");
    const role = await api("POST", "roles", { name: "验证角色", occupation: "1", sex: "1" }, token);
    check(role.code === 0 && !!role.data?.id, "建角色");
    await api("POST", `roles/${role.data.id}/select`, undefined, token);
    const tk = await api("POST", "realtime/ticket", undefined, token);
    check(tk.code === 0 && !!(tk.data?.channels?.self && tk.data?.channels?.map && tk.data?.channels?.combat), "取票返三张");

    console.log("— 2. 三条 WS 经代理握手 —");
    const channels = {};
    for (const [ch, path] of [["self", "/api/realtime"], ["map", "/api/realtime/map"], ["combat", "/api/realtime/combat"]]) {
      const c = await connect(`${WS}${path}?ticket=${encodeURIComponent(tk.data.channels[ch])}`);
      sockets.push(c.ws);
      channels[ch] = c;
    }
    check(!!channels.self.welcome && !!channels.map.welcome && !!channels.combat.welcome, "self/map/combat 都收到 welcome");

    console.log("— 3. worldJoin → 核心 → Redis → map push —");
    const startMap = startMapId();
    channels.self.ws.send(JSON.stringify({ type: "worldJoin", data: { mapId: startMap } }));
    await new Promise((r) => setTimeout(r, 2500));
    const worldOnMap = channels.map.frames.some((f) => f.type === "world");
    const worldOnSelf = channels.self.frames.some((f) => f.type === "world");
    check(worldOnMap, `world 帧到达 map 连接（落地图 ${startMap}）`);
    check(!worldOnSelf, "world 帧不落 self 连接（频道职责隔离）");

    if (failed === 0) console.log("\nPASS：拆分模式端到端（三握手 / worldJoin 跨进程 / world 帧只到 map）全部通过。");
    else console.log(`\n失败 ${failed} 项`);
  } catch (error) {
    failed += 1;
    console.error("\n[ERROR]", error && error.stack ? error.stack : error);
  } finally {
    for (const ws of sockets) {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    if (failed > 0) process.exitCode = 1;
  }
})();
