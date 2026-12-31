#!/usr/bin/env node
/**
 * 小地图右键瞬移落点裁决客户端守点（client/tools/test-minimap-teleport.cjs）
 *
 * 盯的不变量（反证见文末）：
 * 一、`MapPreviewDialog.teleportTo` 不再 `findWalkablePoint(...) ?? worldPoint` 兜底 —— 本地
 *     吸附失败直接提示并拒绝，绝不把人挪进碰撞体；
 * 二、客户端**不先落地**：先发 `CombatChannel.requestMinimapTeleport`，只在回执 `ok = true`
 *     且 seq / mapId 对得上时才 `setWorldPositionByTransfer`；
 * 三、超时 / 拒绝 / 连接不在都不落地，并给中文提示键（走 texts.ts，不手写中文）；
 * 四、两端协议帧字段一致（服务端 realtime.protocol.ts ↔ 客户端 CombatChannel.ts）。
 *
 * 用法：node client/tools/test-minimap-teleport.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const REPO = path.resolve(ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

let passed = 0;
const failures = [];
function check(condition, label) {
  if (condition) {
    passed += 1;
    return true;
  }
  failures.push(label);
  return false;
}

const dialog = strip(read("assets/ui/features/map-preview/MapPreviewDialog.ts"));
const channel = strip(read("assets/ui/utils/net/CombatChannel.ts"));
const realtimeClient = strip(read("assets/ui/utils/net/RealtimeClient.ts"));
const texts = strip(read("assets/configs/texts.ts"));
const serverProtocol = strip(fs.readFileSync(path.join(REPO, "server/src/modules/realtime/realtime.protocol.ts"), "utf8").replace(/\r\n/g, "\n"));

const bodyOf = (src, sig) => {
  const start = src.indexOf(sig);
  if (start < 0) return "";
  const open = src.indexOf("{", start + sig.length - 1);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return "";
};

const fieldsOf = (src, name) => {
  const body = bodyOf(src, `interface ${name} `);
  if (!body) return null;
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[a-zA-Z_]\w*\??:/.test(line))
    .map((line) => line.replace(/\?:/, ":").replace(/:\s*/, ":").replace(/\s+/g, ""))
    .sort();
};

/** 服务端帧的 `data: { ... }` 顶层字段（与客户端扁平 Frame 逐项比对） */
const dataFieldsOf = (src, name) => {
  const body = bodyOf(src, `interface ${name} `);
  if (!body) return null;
  const data = bodyOf(body, "data:");
  if (!data) return null;
  return data
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[a-zA-Z_]\w*\??:/.test(line))
    .map((line) => line.replace(/\?:/, ":").replace(/:\s*/, ":").replace(/\s+/g, ""))
    .sort();
};

console.log("小地图右键瞬移落点裁决（客户端）");

check(!dialog.includes("?? worldPoint"), "teleportTo 不再用原始点击点兜底（那是能飞进碰撞体的根因）");
check(dialog.includes('GameUiHelper.createTip("map_teleport_blocked_tip")'), "本地吸附失败提示无法落脚");

const teleportTo = bodyOf(dialog, "private teleportTo(");
check(teleportTo.includes("AutoBattle.findWalkablePoint(worldPoint)"), "落点先做本地 PathGrid 吸附");
check(teleportTo.includes("if (!snapped)"), "吸附不到可站立格直接拒绝");
check(teleportTo.includes("CombatChannel.requestMinimapTeleport(mapId, snapped)"), "把吸附后的候选落点交服务端裁决");
check(!/setWorldPositionByTransfer/.test(teleportTo), "teleportTo 本身不先落地");
check(teleportTo.includes("this.pendingTeleport = { seq, mapId }"), "记录待裁决的 seq 与 mapId");
check(teleportTo.includes("MINIMAP_TELEPORT_TIMEOUT_MS"), "服务端无回执有超时兜底");

const onResult = bodyOf(dialog, "private onTeleportResult(");
check(onResult.includes("pending.seq !== frame.seq || pending.mapId !== frame.mapId"), "过期 / 换图回执直接丢弃");
check(onResult.includes("if (!frame.ok)"), "ok=false 时不落地");
check(onResult.includes('GameUiHelper.createTip(blocked ? "map_teleport_blocked_tip" : "map_teleport_unavailable_tip")'), "按拒绝原因给提示");
check(onResult.includes('this.roleDisplay.setWorldPositionByTransfer(Vec3.ZERO.clone().set(frame.x, frame.y, 0))'), "只在 ok=true 后用服务端落点瞬移");
check(dialog.includes("CombatChannel.onMinimapTeleportResult = (frame) => this.onTeleportResult(frame)"), "构造函数接线裁决回执");

check(channel.includes('type: "minimapTeleport"'), "requestMinimapTeleport 发 minimapTeleport 帧");
check(channel.includes("static dispatchMinimapTeleportResult("), "CombatChannel 分发裁决回执");
check(realtimeClient.includes('frame.type === "minimapTeleportResult"'), "RealtimeClient 接裁决回执帧");

check(texts.includes('map_teleport_blocked_tip: "该位置无法落脚"'), "落点非法文案在 texts.ts");
check(texts.includes('map_teleport_unavailable_tip: "当前无法传送"'), "不可用文案在 texts.ts");

const serverReq = dataFieldsOf(serverProtocol, "RealtimeMinimapTeleportMessage");
const serverRes = dataFieldsOf(serverProtocol, "RealtimeMinimapTeleportResultMessage");
const clientRes = fieldsOf(channel, "MinimapTeleportResultFrame");
check(
  !!serverReq &&
    serverReq.join("|") === ["mapId:string;", "seq:number;", "to:{x:number;y:number};"].join("|"),
  "服务端请求帧带 mapId / to / seq",
  JSON.stringify(serverReq),
);
check(
  channel.includes('RealtimeClient.send({ type: "minimapTeleport", data: { mapId, to, seq: this.pathSeq } })'),
  "客户端请求帧字段与服务端逐项一致",
);
check(
  !!serverRes && !!clientRes && JSON.stringify(serverRes) === JSON.stringify(clientRes),
  "裁决回执两端字段逐项一致",
  `${JSON.stringify(serverRes)} vs ${JSON.stringify(clientRes)}`,
);

console.log(`\n${passed} 条通过 / ${failures.length} 条失败`);
if (failures.length) {
  for (const item of failures) console.error(`  [!!] ${item}`);
  process.exit(1);
}
