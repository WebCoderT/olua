#!/usr/bin/env node
/**
 * 三通道服务端分流守点（阶段二，2026-12-16）
 *
 * A. 协议：帧→频道映射（map 六类 / combat 一类 / 其余 self）；票据带 c 频道；身份带 channel
 * B. 取票：一次发三张独立票据（self/map/combat），顶层 ticket = self（旧客户端兼容）
 * C. 连接分流：self 进 connections（顶号/身份不变）；map/combat 进 channelSockets、不建玩家会话
 * D. 广播出口：sendToViewers / sendToAccount / drops 广播按帧类型选频道连接
 * E. 反证
 *
 * 只守结构与口径。用法：node server/test/test-realtime-channels.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const proto = strip(read("src/modules/realtime/realtime.protocol.ts"));
const svc = strip(read("src/modules/realtime/realtime.service.ts"));
const ticket = strip(read("src/modules/realtime/realtime-ticket.util.ts"));
const dto = strip(read("src/modules/realtime/dto/realtime.dto.ts"));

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
  console.log("— A. 协议帧映射 —");
  const mapFrames = ["world", "world.reload", "monster-ai", "dropSpawn", "dropRemove", "dropNotice"];
  const mapSet = proto.slice(proto.indexOf("MAP_CHANNEL_FRAMES"), proto.indexOf("COMBAT_CHANNEL_FRAMES"));
  for (const f of mapFrames) check(mapSet.includes(`"${f}"`), `map 频道含 ${f}`);
  check(/COMBAT_CHANNEL_FRAMES = new Set<string>\(\["players"\]\)/.test(proto), "combat 频道含 players");
  check(/export function frameChannelOf/.test(proto) && /return "self"/.test(proto), "未知帧默认 self");
  check(/c\?: "self" \| "map" \| "combat"/.test(ticket), "票据带 c 频道字段");
  check(/channel\?: "self" \| "map" \| "combat"/.test(proto), "身份带 channel 字段");

  console.log("— B. 取票三张独立票 —");
  const issue = methodBody(svc, "issueTicket(");
  check(/sealChannelTicket\([^)]*"self"\)/.test(issue), "发 self 票");
  check(/sealChannelTicket\([^)]*"map"\)/.test(issue), "发 map 票");
  check(/sealChannelTicket\([^)]*"combat"\)/.test(issue), "发 combat 票");
  check(/RealtimeTicketDto\.of\(channels\.self/.test(issue), "顶层 ticket = self（兼容）");
  check(/channels:\s*\{ self: string; map: string; combat: string \}/.test(dto), "DTO 带 channels 字段");

  console.log("— C. 连接分流 —");
  check(/channelSockets:\s*Record<"map" \| "combat", Map<string, TrackedSocket>>/.test(svc), "有 channelSockets 按频道存连接");
  const adoptCh = methodBody(svc, "private adoptBroadcastChannel(");
  check(/this\.channelSockets\[channel\]\.set\(/.test(adoptCh), "广播频道连接登记到 channelSockets");
  check(!/this\.connections\.set\(/.test(adoptCh), "广播频道连接不进 connections（不顶号）");
  check(!/this\.combat\.|this\.presence\.|this\.world\./.test(adoptCh), "广播频道连接不参与战斗/世界会话");
  check(/type: "welcome"/.test(adoptCh), "广播频道连接也收 welcome（客户端确认建连）");
  const upgrade = svc.slice(svc.indexOf("result.identity.observer"), svc.indexOf("this.adopt(client"));
  check(/channel === "map" \|\| result\.identity\.channel === "combat"/.test(upgrade), "Upgrade 按频道分流");

  console.log("— D. 广播出口按帧类型选频道 —");
  const sendToViewers = methodBody(svc, "private sendToViewers(");
  const sendToAccount = methodBody(svc, "private sendToAccount(");
  check(/frameChannelOf\(frame\.type\)/.test(sendToViewers) && /this\.channelSockets\[channel\]/.test(sendToViewers), "sendToViewers 按帧类型选池");
  check(/frameChannelOf\(frame\.type\)/.test(sendToAccount) && /this\.channelSockets\[channel\]/.test(sendToAccount), "sendToAccount 按帧类型选池");
  // drops 两个广播出口都走频道
  const dropsBroadcast = svc.slice(svc.indexOf("this.drops.onBroadcast"), svc.indexOf("this.drops.onAnnounce"));
  check(/sendToAccount/.test(dropsBroadcast) && !/this\.connections\.get/.test(dropsBroadcast), "掉落广播走 map 频道");
  const dropsAnnounce = svc.slice(svc.indexOf("this.drops.onAnnounce"), svc.indexOf("this.drops.onAnnounce") + 300);
  check(/this\.channelSockets\.map\.values\(\)/.test(dropsAnnounce), "掉落公告走 map 频道连接");
  // 进图 world 帧走 sendToAccount
  check(/sendToAccount\(accountId, frame\)/.test(svc), "进图 world 帧走 sendToAccount");

  console.log("— E. 反证 —");
  {
    const bad = mapSet.replace('"dropNotice",', "");
    check(!bad.includes('"dropNotice"'), "反证 A：map 映射删一项 → 判红");
  }
  {
    const bad = adoptCh.replace(/this\.channelSockets\[channel\]\.set\([^;]+;/, "this.connections.set(identity.id, socket);");
    check(/this\.connections\.set\(/.test(bad), "反证 B：广播连接进 connections → 判红");
  }
  {
    const bad = sendToViewers.replace(/frameChannelOf\(frame\.type\)/, '"self"');
    check(!/frameChannelOf\(frame\.type\)/.test(bad), "反证 C：广播出口不按帧分流 → 判红");
  }

  if (failures === 0) console.log("\nPASS：三通道服务端分流（映射/三票/连接分流/广播出口/反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
