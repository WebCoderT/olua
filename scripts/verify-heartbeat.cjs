#!/usr/bin/env node
/**
 * 拆分模式长时端到端验证（心跳 + 三频道帧路由）
 * 模拟真实客户端：注册/建角/取票 → 连 self+map+combat 三条 WS → 每 5s 发 JSON ping
 * → worldJoin → 连续观察（默认 75 秒，超过核心 60s kick 周期），统计：
 *   - 断线/kick 次数（应为 0）
 *   - 各频道收到的帧类型（world/monster-ai/dropSpawn/players 等）
 *
 * 前置：make dev-split 正在运行
 * 用法：node scripts/verify-heartbeat.cjs [秒数，默认75]
 */
const WebSocket = require("../server/node_modules/ws");

const BASE = "http://127.0.0.1:3100/api";
const WSBASE = "ws://127.0.0.1:3100";
const DURATION = Number(process.argv[2] || 75) * 1000;
const PING_MS = Number(process.env.PING_MS || 1000); // 默认 1s；真实客户端节奏传 30000

async function api(method, route, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${BASE}/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json().catch(() => ({ code: -1 }));
}

(async () => {
  console.log("— 准备：注册 / 建角 / 选角 / 取票 —");
  const reg = await api("POST", "auth/register", { username: "hb" + Math.floor(Math.random() * 1e6), password: "pass1234" });
  const token = reg.data?.token;
  if (!token) { console.error("注册失败", reg); process.exit(1); }
  const role = await api("POST", "roles", { name: "心跳测试", occupation: "1", sex: "1" }, token);
  await api("POST", `roles/${role.data.id}/select`, undefined, token);
  const tk = await api("POST", "realtime/ticket", undefined, token);
  const channels = tk.data?.channels;
  console.log("取票频道:", channels ? Object.keys(channels).join(",") : "无");
  if (!channels?.self) { console.error("取票失败", tk); process.exit(1); }

  const stats = { self: {}, map: {}, combat: {} };
  const closes = { self: 0, map: 0, combat: 0 };
  const sockets = {};
  const paths = [["self", "/api/realtime"], ["map", "/api/realtime/map"], ["combat", "/api/realtime/combat"]];
  for (const [ch, path] of paths) {
    const url = `${WSBASE}${path}?ticket=${encodeURIComponent(channels[ch])}`;
    const ws = new WebSocket(url);
    sockets[ch] = ws;
    ws.on("message", (d) => {
      try {
        const f = JSON.parse(String(d));
        stats[ch][f.type] = (stats[ch][f.type] || 0) + 1;
        if (f.type === "world") stats[ch].__lastWorld = f.data;
      } catch { /* ignore */ }
    });
    ws.on("close", (code) => {
      closes[ch]++;
      console.log(`  [!!] ${ch} 连接关闭 code=${code} 时刻=${new Date().toISOString()}`);
    });
    ws.on("error", (e) => console.log(`  [!!] ${ch} 错误 ${e.message}`));
    await new Promise((r) => setTimeout(r, 200));
  }

  // 模拟真实玩家路径：新角色先进落地图 00000（0 怪），再走进有怪图 00001。
  // 直接进 00001 会被进图门槛 field:"start" 拒绝（新角色没有 mapAt），怪 None 是规则不是 bug。
  let monsterPos = null;
  setTimeout(() => {
    if (sockets.self.readyState === 1) {
      sockets.self.send(JSON.stringify({ type: "worldJoin", data: { mapId: "00000" } }));
      console.log("  已发 worldJoin(落地图 00000)");
    }
  }, 1200);
  setTimeout(() => {
    if (sockets.self.readyState === 1) {
      sockets.self.send(JSON.stringify({ type: "worldJoin", data: { mapId: "00001" } }));
      console.log("  已发 worldJoin(有怪图 00001)");
    }
  }, 2500);

  // 抓怪物坐标，把玩家挪到怪堆里（AOI 3×3 格裁剪才会推 monster-ai）
  const grabMonster = setInterval(() => {
    const wf = stats.map.__lastWorld;
    if (wf?.monsters?.length) {
      monsterPos = { x: wf.monsters[0].x, y: wf.monsters[0].y };
      clearInterval(grabMonster);
    }
  }, 500);

  // 每 1s 三条连接都发 ping + self 发 pos（站到怪物旁，模拟真实玩家）
  let px = 100;
  const pingTimer = setInterval(() => {
    for (const [ch, ws] of Object.entries(sockets)) {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "ping" }));
    }
    if (monsterPos && sockets.self.readyState === 1) {
      px += 1;
      sockets.self.send(JSON.stringify({ type: "pos", data: { mapId: "00001", x: monsterPos.x + px, y: monsterPos.y, hp: 100, moving: false, dir: "" } }));
    }
  }, PING_MS);

  console.log(`— 观察 ${DURATION / 1000} 秒（每 ${PING_MS / 1000}s ping 三频道）... —`);
  await new Promise((r) => setTimeout(r, DURATION));
  clearInterval(pingTimer);
  clearInterval(grabMonster);
  for (const ws of Object.values(sockets)) { try { ws.close(); } catch {} }

  console.log("\n=== 结果 ===");
  for (const ch of ["self", "map", "combat"]) {
    const types = Object.entries(stats[ch]).map(([k, v]) => `${k}:${v}`).join(" ");
    console.log(`  ${ch.padEnd(7)} 关闭${closes[ch]}次 | 帧: ${types || "无"}`);
  }
  const world = (stats.map.world || 0) + (stats.self.world || 0);
  const monster = (stats.map["monster-ai"] || 0) + (stats.combat["monster-ai"] || 0);
  const drop = (stats.map.dropSpawn || 0) + (stats.combat.dropSpawn || 0);
  const players = stats.combat.players || 0;
  const pong = (stats.self.pong || 0) + (stats.map.pong || 0) + (stats.combat.pong || 0);
  const totalCloses = closes.self + closes.map + closes.combat;
  console.log(`\n  汇总: world=${world} monster-ai=${monster} dropSpawn=${drop} players=${players} pong=${pong} 断线=${totalCloses}`);
  const ok = totalCloses === 0 && world > 0 && monster > 0 && pong > 0;
  console.log(ok ? "\nPASS：无断线，world/monster-ai/pong 均正常" : "\nFAIL：有断线或缺关键帧");
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
