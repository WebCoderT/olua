#!/usr/bin/env node
/**
 * 跨平台开发启动器（由 npm run dev / dev:<角色> 调用）
 *   无参数      —— 起全部（单区拆分：redis/proxy/api/core/self/map/combat），日志带前缀汇总
 *   带角色参数  —— 只起一个，日志原样输出到当前终端（你在多个终端各跑一条即可分区看日志）
 *
 * 用 ts-node 跑源码，改 server/src 下 .ts 立即生效。环境变量在此设置，跨平台通用。
 */
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.join(ROOT, "server");
const role = process.argv[2];
const redisPort = process.env.REDIS_PORT || "6380";
const redisUrl = `redis://127.0.0.1:${redisPort}`;

// Redis：环境变量 REDIS_SERVER > 本地 .tools/redis5 > PATH 里的 redis-server
let redisExe = process.env.REDIS_SERVER;
if (!redisExe) {
  const name = process.platform === "win32" ? "redis-server.exe" : "redis-server";
  const local = path.join(ROOT, ".tools", "redis5", name);
  redisExe = fs.existsSync(local) ? local : "redis-server";
}

const env = { ...process.env };
delete env.NODE_OPTIONS; // 受限终端注入的 shim 会让 node 子进程静默起不来
const TS = ["--disable-warning=ExperimentalWarning", "-r", "ts-node/register"];
const split = { ...env, REALTIME_SPLIT: "true", REDIS_URL: redisUrl };
const pushEnv = (port, channel, instance) => ({
  ...split,
  REALTIME_PORT: String(port),
  PUSH_CHANNEL: channel,
  PUSH_ZONE_ID: "1",
  PUSH_INSTANCE_ID: instance,
});

const ROLES = {
  redis: { cmd: redisExe, args: ["--port", redisPort, "--save", "", "--appendonly", "no"], cwd: ROOT, env },
  proxy: { cmd: process.execPath, args: [path.join(__dirname, "ws-proxy.cjs")], cwd: ROOT, env: { ...env, PROXY_PORT: "3100", API_PORT: "3200" } },
  api: { cmd: process.execPath, args: [...TS, "src/main.ts"], cwd: SERVER, env: { ...env, PORT: "3200" } },
  core: { cmd: process.execPath, args: [...TS, "src/main.realtime.ts"], cwd: SERVER, env: split },
  self: { cmd: process.execPath, args: [...TS, "src/main.push.ts"], cwd: SERVER, env: pushEnv(3111, "self", "z1-self-1") },
  map: { cmd: process.execPath, args: [...TS, "src/main.push.ts"], cwd: SERVER, env: pushEnv(3112, "map", "z1-map-1") },
  combat: { cmd: process.execPath, args: [...TS, "src/main.push.ts"], cwd: SERVER, env: pushEnv(3113, "combat", "z1-combat-1") },
};

if (role && !ROLES[role]) {
  console.error(`用法：node scripts/dev-run.cjs [${Object.keys(ROLES).join("|")}]`);
  process.exit(1);
}
const selected = role ? [role] : Object.keys(ROLES);
const COLORS = { redis: "33", core: "35", api: "36", proxy: "34", self: "32", map: "32", combat: "32" };
const children = [];
let shuttingDown = false;

/** 多进程模式：按行加前缀，避免多个进程的输出互相拼接 */
function pipePrefixed(stream, name) {
  let buf = "";
  const prefix = `\x1b[${COLORS[name] || "0"}m[${name}]\x1b[0m `;
  stream.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) process.stdout.write(prefix + line + "\n");
  });
  stream.on("end", () => { if (buf) process.stdout.write(prefix + buf + "\n"); });
}

for (const name of selected) {
  const r = ROLES[name];
  const child = spawn(r.cmd, r.args, {
    cwd: r.cwd,
    env: r.env,
    stdio: role ? "inherit" : ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  if (role) {
    child.on("exit", (code) => process.exit(code ?? 0));
  } else {
    pipePrefixed(child.stdout, name);
    pipePrefixed(child.stderr, name);
    child.on("exit", (code) => { if (!shuttingDown) console.log(`[${name}] 退出（code=${code}）`); });
  }
  child.on("error", (err) => {
    console.error(`[${name}] 启动失败：${err.message}`);
    if (role) process.exit(1);
  });
}

if (!role) {
  console.log(`\n[dev] 单区拆分开发已起 ${selected.length} 个进程：${selected.join(" / ")}\n` +
    `  proxy:3100 api:3200 core:3101 self:3111 map:3112 combat:3113 redis:${redisPort}\n` +
    `  Ctrl+C 全部停止。\n`);
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\n[dev] 停止全部进程...");
    for (const c of children) if (!c.killed) c.kill("SIGTERM");
    setTimeout(() => {
      for (const c of children) if (!c.killed) c.kill("SIGKILL");
      process.exit(0);
    }, 1500).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
} else {
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => children[0].kill(sig));
  }
}
