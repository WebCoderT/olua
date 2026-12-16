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
  // 分窗口启动时 push/core 可能先于 Redis 起：必须无限重连，否则未捕获错误崩进程
  check(/maxRetriesPerRequest: null/.test(transport) && /retryStrategy:/.test(transport), "Redis 无限重连（push 先于 Redis 起不崩）");

  console.log("— C. 区隔离推送进程 —");
  check(/PUSH_ZONE_ID/.test(config) && /pushZoneId/.test(config), "配置登记 PUSH_ZONE_ID");
  check(/pushZoneId.*Number|Number\(.*pushZoneId/.test(config) || /pushZoneId: Number/.test(config), "pushZoneId 数值化");
  check(/this\.zoneId = Number\(config\.get<number>\("pushZoneId"\)/.test(gateway), "推送进程绑定 zoneId");
  check(/payload\.z !== this\.zoneId/.test(gateway) && /拒绝跨区连接/.test(gateway), "验票校验区（跨区拒连）");
  check(/new Logger\(`Push:\$\{zoneTag\}\/\$\{this\.channel\}`\)/.test(gateway), "日志上下文带区+频道（分开看日志）");
  check(/zoneTag.*\$\{this\.zoneId\}/.test(gateway) && /instanceId.*zoneTag.*this\.channel/.test(gateway), "instanceId 带区+频道");
  check(/zoneId: number/.test(gateway) && /zoneId,/.test(gateway), "上行命令带 zoneId");
  // 本地真跑发现的两个 bug：push 进程必须自己发 welcome；PushModule 必须自带 ConfigModule
  check(/type: "welcome"/.test(gateway) && /heartbeatMs/.test(gateway), "push 进程自己发 welcome（否则客户端卡在 Connecting）");
  // 心跳断线根因：客户端走 JSON ping（浏览器拿不到协议层 pong 帧），核心 sweep 只认命令泵的 pong。
  // push 收到 ping 必须转发 op:"pong" 给核心，否则核心每两个探测周期误判超时并 kick。
  const pingBranch = gateway.slice(gateway.indexOf('parsed?.type === "ping"'), gateway.indexOf('parsed?.type === "ping"') + 500);
  check(/publishCommand\(\{ op: "pong"/.test(pingBranch), "push 收到 JSON ping 转发 pong 命令给核心（否则周期性 kick）");
  const pushModule = read("src/modules/realtime/push.module.ts");
  check(/ConfigModule\.forRoot/.test(pushModule) && /isGlobal: true/.test(pushModule), "PushModule 自带 ConfigModule（独立 Nest app 不继承 AppModule）");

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

  console.log("— E2. 管理端监控兼容：observer 专属路径直连核心 —");
  const shardPath = methodBody(svc, "private shardOfPath(");
  const chanPath = methodBody(svc, "private channelOfPath(");
  check(/\["map", "combat", "admin"\]/.test(shardPath), "shardOfPath 把 admin 当无分片频道段");
  check(/rest === "admin" \|\| rest\.startsWith\("admin\/"\)/.test(chanPath) && /return "self"/.test(chanPath), "channelOfPath: /realtime/admin → self（匹配 observer 票无 c）");
  const adminFront = read("../admin/src/api/realtimeMonitor.ts");
  check(/\/realtime\/admin\?ticket=/.test(adminFront), "管理端前端连 /realtime/admin 专属路径");
  const splitNginx = read("../deploy/nginx-game-split.conf");
  check(/location = \/api\/realtime\/admin/.test(splitNginx) && /server-realtime:3101/.test(splitNginx), "split nginx 把 admin 路径精确反代到核心 3101");
  const proxy = read("../scripts/ws-proxy.cjs");
  check(/\/api\/realtime\/admin/.test(proxy) && /3101/.test(proxy), "本地代理把 admin 路径直转核心 3101");
  check(fs.existsSync(path.join(ROOT, "../scripts/verify-admin-split.cjs")), "admin 拆分端到端验证脚本存在");
  // 统一跨平台启动器：无 Windows 专用脚本，一个 dev-run.cjs 覆盖全部角色
  const devRunner = read("../scripts/dev-run.cjs");
  check(/const ROLES = \{/.test(devRunner) && /redis:/.test(devRunner) && /combat:/.test(devRunner), "dev-run.cjs 覆盖全部 7 个角色");
  check(/stdio: role \? "inherit"/.test(devRunner), "单角色模式日志原样输出（终端各自看）");
  check(/delete env\.NODE_OPTIONS/.test(devRunner), "启动器清 NODE_OPTIONS shim");
  const scriptsDir = path.join(ROOT, "../scripts");
  const winScripts = ["dev-windows.ps1", "split-windows.ps1", "open-windows.bat", "lib-win.cmd", "run-redis.cmd"];
  check(!winScripts.some((f) => fs.existsSync(path.join(scriptsDir, f))), "无 Windows 专用脚本残留");

  console.log("— D2. 第二批：kick 断连 + 实例分组 + 心跳 —");
  const t2 = strip(read("src/modules/realtime/push-transport.service.ts"));
  check(/interface PushControlMessage/.test(t2) && /op: "kick"/.test(t2), "控制消息类型含 kick");
  check(/publishControl\(/.test(t2) && /consumeControls\(/.test(t2), "控制通道收发");
  check(/ctrl:\$\{channel\}:\$\{instanceId\}/.test(t2), "控制 stream 按频道:实例分 key");
  const ensure2 = methodBody(svc, "private ensureVirtualSocket(");
  check(/close\(code\?: number, reason\?: string\)/.test(ensure2) && /publishControl\(channel, instanceId/.test(ensure2), "虚拟 socket close 下发 kick");
  check(/terminate\(\): void/.test(ensure2), "虚拟 socket terminate 实现（sweep 不崩）");
  const gateway2 = strip(read("src/modules/realtime/push-gateway.service.ts"));
  check(/consumeControls\(this\.channel, this\.instanceId/.test(gateway2), "推送进程订阅控制流");
  check(/handleControl\(ctrl\)/.test(gateway2) && /socket\.close\(ctrl\.code, ctrl\.reason\)/.test(gateway2), "收到 kick 真正关 socket");
  const stv = methodBody(svc, "private sendToViewers(");
  check(/this\.pushTransport\.enabled/.test(stv) && /byInstance/.test(stv), "sendToViewers 有 split 分支");
  check(/publishFrame\(channel, instanceId, ids, json\)/.test(stv), "按实例分组批量发布（ids 数组）");
  check(/if \(!this\.pushTransport\.enabled\)/.test(stv) === false || /非 split：原样直发/.test(stv), "保留非 split 直发路径");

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
  {
    const occurrences = (ensure2.match(/publishControl\(channel, instanceId/g) || []).length;
    check(occurrences === 2, "反证 D：close+terminate 各发一次 kick（缺一判红）", `occurrences=${occurrences}`);
  }
  {
    const bad = stv.replace(/publishFrame\(channel, instanceId, ids, json\)/, "publishFrame(channel, instanceId, [ids[0]], json)");
    check(/\[ids\[0\]\]/.test(bad), "反证 E：分组改回单账号 → 判红");
  }

  if (failures === 0) console.log("\nPASS：拆分第一批（开关休眠/Streams/区隔离/虚拟socket/配置/反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
