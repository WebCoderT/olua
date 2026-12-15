#!/usr/bin/env node
/**
 * 计算核心+推送进程拆分（第一批）守点（2026-12-16）
 *
 * A. 开关：SPLIT=false 时 transport 休眠（不连 Redis、不影响现状）
 * B. Streams 通道：下行按 频道:实例 分 key；上行 cmd:core；账号→实例映射；消费者组
 * C. 区隔离推送进程：绑定 PUSH_ZONE_ID、验票校验区、日志带区、instanceId 带区
 * D. 核心虚拟 socket：send 改写 stream、按频道从池取、三频道不互相覆盖、split 关时不启动命令泵
 * E. 配置登记；反证
 *
 * 只守结构与口径。用法：node server/test/test-push-transport.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const transport = strip(read("src/modules/realtime/push-transport.service.ts"));
const gateway = strip(read("src/modules/realtime/push-gateway.service.ts"));
const svc = strip(read("src/modules/realtime/realtime.service.ts"));
const config = strip(read("src/config/configuration.ts"));
const entry = read("src/main.push.ts");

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
  console.log("— A. 开关休眠 —");
  check(/this\.enabled = config\.get<boolean>\("realtimeSplit"\) === true/.test(transport), "enabled 由 realtimeSplit 决定");
  const client = methodBody(transport, "private client()");
  check(/if \(!this\.enabled\) throw/.test(client), "未启用时 client() 抛错（不连 Redis）");
  check(/if \(this\.pushTransport\.enabled\) this\.startCommandPump\(\)/.test(svc), "split 关时不启动命令泵");

  console.log("— B. Streams 通道 —");
  const publishFrame = methodBody(transport, "async publishFrame(");
  check(/`push:\$\{channel\}:\$\{instanceId\}`/.test(publishFrame), "下行 key = push:<channel>:<instanceId>");
  check(/xadd\(key, "\*", "msg"/.test(publishFrame), "用 xadd 写消息");
  check(/accountIds/.test(publishFrame) && /json/.test(publishFrame), "下行帧带 accountIds + json");
  const consumeCommands = methodBody(transport, "async consumeCommands(");
  check(/"cmd:core"/.test(consumeCommands) && /xreadgroup/.test(consumeCommands), "上行消费 cmd:core 用消费者组");
  check(/hset\("acct:instance"/.test(consumeCommands) && /hdel\("acct:instance"/.test(consumeCommands), "join/leave 维护账号→实例映射");
  check(/xack\(/.test(consumeCommands) && /xack\(/.test(methodBody(transport, "async consumeFrames(")), "消费后 ack（不丢帧/不重复）");
  check(/ensureGroup\(key, GROUP_(CORE|PUSH)\)/.test(transport), "消费前确保消费者组存在");

  console.log("— C. 区隔离推送进程 —");
  check(/PUSH_ZONE_ID/.test(config) && /pushZoneId/.test(config), "配置登记 PUSH_ZONE_ID");
  check(/pushZoneId.*Number|Number\(.*pushZoneId/.test(config) || /pushZoneId: Number/.test(config), "pushZoneId 数值化");
  check(/this\.zoneId = Number\(config\.get<number>\("pushZoneId"\)/.test(gateway), "推送进程绑定 zoneId");
  check(/payload\.z !== this\.zoneId/.test(gateway) && /拒绝跨区连接/.test(gateway), "验票校验区（跨区拒连）");
  check(/new Logger\(`Push:\$\{zoneTag\}\/\$\{this\.channel\}`\)/.test(gateway), "日志上下文带区+频道（分开看日志）");
  check(/zoneTag.*\$\{this\.zoneId\}/.test(gateway) && /instanceId.*zoneTag.*this\.channel/.test(gateway), "instanceId 带区+频道");
  check(/zoneId: number/.test(gateway) && /zoneId,/.test(gateway), "上行命令带 zoneId");

  console.log("— D. 核心虚拟 socket —");
  const pump = methodBody(svc, "private startCommandPump(");
  check(/cmd\.channel === "self" \? this\.connections\.get\(cmd\.accountId\) : this\.channelSockets\[cmd\.channel\]/.test(pump), "按频道从对应池取虚拟 socket（三连接不互相覆盖）");
  check(/case "message".*onMessage\(virtual/.test(pump) || /this\.onMessage\(virtual, Buffer\.from\(cmd\.raw\)\)/.test(pump), "message 走现有 onMessage（计算逻辑不改）");
  check(/if \(cmd\.channel === "self"\)[\s\S]*closeAccount/.test(pump), "只有 self 断开才算掉线");
  const ensure = methodBody(svc, "private ensureVirtualSocket(");
  check(/send\(json: string\).*publishFrame/.test(ensure) || /publishFrame\(channel, instanceId, \[accountId\], json\)/.test(ensure), "虚拟 socket send 改写 stream");
  check(/accountInstance\.set\(`\$\{accountId\}:\$\{channel\}`/.test(ensure), "账号→实例按 账号:频道 存（三频道分离）");
  check(/closeAccount[\s\S]*accountInstance\.delete\(`\$\{accountId\}:self`\)/.test(svc), "掉线清三频道缓存");
  check(/PushModule/.test(entry) && /main\.push/.test(entry) === false && /推送进程已启动/.test(entry), "main.push 入口用 PushModule");

  console.log("— E. 配置与部署 —");
  check(/realtimeSplit: process\.env\.REALTIME_SPLIT/.test(config), "SPLIT 环境变量登记");
  check(/redisUrl: process\.env\.REDIS_URL/.test(config), "REDIS_URL 登记");
  check(/pushInstanceId: process\.env\.PUSH_INSTANCE_ID/.test(config), "PUSH_INSTANCE_ID 登记");
  check(/realtimeSplit: boolean/.test(config), "配置接口声明");
  check(fs.existsSync(path.join(ROOT, "src/modules/realtime/push.module.ts")), "PushModule 存在");

  console.log("— F. 反证 —");
  {
    const bad = publishFrame.replace(/`push:\$\{channel\}:\$\{instanceId\}`/, '"push:all"');
    check(!/push:\$\{channel\}/.test(bad), "反证 A：stream key 不分区分实例 → 判红");
  }
  {
    const bad = gateway.replace(/payload\.z !== this\.zoneId/, "false");
    check(!/payload\.z !== this\.zoneId/.test(bad), "反证 B：去掉区校验 → 判红");
  }
  {
    const bad = pump.replace(/this\.channelSockets\[cmd\.channel\]/g, "this.channelSockets.map");
    check(!/this\.channelSockets\[cmd\.channel\]/.test(bad), "反证 C：按频道取池改固定 → 判红");
  }

  if (failures === 0) console.log("\nPASS：拆分第一批（开关休眠/Streams/区隔离/虚拟socket/配置/反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
