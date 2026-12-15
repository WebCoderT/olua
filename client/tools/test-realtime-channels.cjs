#!/usr/bin/env node
/**
 * 三通道客户端守点（阶段二，2026-12-16）
 *
 * A. URL：self 路径不变；map/combat 拼 /<channel>[/s<k>]；票据走 query
 * B. 三连接：self socket 状态机不变；map/combat 走轻量 BroadcastSocket（心跳/收帧/重连）
 * C. 收帧分发：map 帧→world/monster-ai/drop*；combat 帧→players；其它忽略不重复
 * D. worldJoin 时序：self+map 都 welcome 才发（world 帧发到 map 连接）
 * E. stop 清三连接；兼容老服务端（无 channels 时跳过广播连接、不等 map）
 * F. 反证
 *
 * 用法：node client/tools/test-realtime-channels.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const client = strip(read("assets/ui/utils/net/RealtimeClient.ts"));

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};
const methodBody = (src, sig) => {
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

function main() {
  console.log("— A. URL 构造 —");
  const urlFn = methodBody(client, "function buildChannelUrl(");
  check(/channel === "self" \? root : `\$\{root\}\/\$\{channel\}`/.test(urlFn), "self 不加频道段、map/combat 加 /<channel>");
  check(/shard > 0 \? `\$\{withChannel\}\/s\$\{shard\}`/.test(urlFn), "分片拼在频道之后（/map/s1）");
  check(/ticket=\$\{encodeURIComponent\(ticket\)\}/.test(urlFn), "票据拼进 query");

  console.log("— B. 三连接结构 —");
  check(/broadcastSockets:\s*Partial<Record<"map" \| "combat", BroadcastSocket>>/.test(client), "有两条广播连接字段");
  const open = methodBody(client, "private static async open(");
  check(/channels = result\.channels \?\? \{\}/.test(open), "取票保存 channels（老服务端空）");
  check(/this\.openBroadcastChannels\(\)/.test(open), "open 后建广播连接");
  const openOne = methodBody(client, "private static openOneBroadcast(");
  check(/buildChannelUrl\(ticket, shard, channel\)/.test(openOne), "广播连接用频道 URL");
  check(/已有连接就不重复建|broadcastSockets\[channel\]\?\.socket/.test(openOne), "幂等：已有连接不重建");

  console.log("— C. 收帧分发 —");
  const dispatch = methodBody(client, "private static dispatchBroadcastFrame(");
  for (const c of ['case "world"', 'case "monster-ai"', 'case "dropSpawn"', 'case "dropRemove"', 'case "dropNotice"', 'case "players"']) {
    check(dispatch.includes(c), `分发 ${c}`);
  }
  check(!/dispatchSettle|dispatchRoleUpdate|dispatchStatuses/.test(dispatch), "广播连接不分发 self 帧（不重复）");
  const onBc = methodBody(client, "private static onBroadcastFrame(");
  check(/frame\.type === "welcome"/.test(onBc) && /setInterval/.test(onBc), "广播连接 welcome 起心跳 ping");

  console.log("— D. worldJoin 时序 —");
  const maybe = methodBody(client, "private static maybeResendWorldJoin(");
  check(/currentStatus !== RealtimeStatus\.Connected/.test(maybe), "self 未连不发");
  check(/broadcastSockets\.map/.test(maybe) && /!mapState\.welcomeSeen/.test(maybe), "map 未 welcome 不发");
  check(/CombatChannel\.resendWorldJoin\(\)/.test(maybe), "就绪后发 worldJoin");
  // welcome 两处都调 maybeResendWorldJoin
  check((client.match(/maybeResendWorldJoin\(\)/g) || []).length >= 3, "self welcome 与 map welcome 都触发检查");

  console.log("— E. stop 与兼容 —");
  const stop = methodBody(client, "static stop(");
  check(/for \(const channel of \["map", "combat"\]/.test(stop), "stop 清两条广播连接");
  check(/clearInterval\(state\.pingTimer\)/.test(stop) && /clearTimeout\(state\.retryTimer\)/.test(stop), "stop 清心跳与重试定时器");
  check(/if \(mapState && !mapState\.welcomeSeen\) return/.test(maybe), "老服务端无 map 连接时不等待（兼容）");
  const retry = methodBody(client, "private static retryBroadcast(");
  check(/RealtimeApi\.ticket/.test(retry) && /openOneBroadcast/.test(retry), "广播断线重新取票重建（票据一次性）");

  console.log("— F. 反证 —");
  {
    const bad = urlFn.replace(/channel === "self" \? root : `\$\{root\}\/\$\{channel\}`/, "root");
    check(!/root\}\/\\?\$\{channel\}/.test(bad), "反证 A：URL 不加频道段 → 判红");
  }
  {
    const bad = maybe.replace(/!mapState\.welcomeSeen/, "false");
    check(!/!mapState\.welcomeSeen/.test(bad), "反证 B：不等 map → 判红");
  }
  {
    const bad = dispatch.replace(/case "players":\s*CombatChannel\.dispatchPlayers\(data\);\s*break;/, "");
    check(!/case "players"/.test(bad), "反证 C：不分发 players → 判红");
  }

  if (failures === 0) console.log("\nPASS：三通道客户端（URL/三连接/分发/worldJoin 时序/stop 兼容/反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
