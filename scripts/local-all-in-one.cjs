#!/usr/bin/env node
/**
 * 本机一键跑通三端（游戏 H5 + 管理端 + 拆进程服务端），不依赖 Docker / Electron。
 *
 * 拓扑（客户端零改动，沿用 web-desktop 的 DEV_MODE=true → http://<页面host>:3100/api）：
 *   http://127.0.0.1:3100/        → client/build/web-desktop（游戏静态页）
 *   http://127.0.0.1:18081/       → admin/dist（管理端静态页，独立端口隔离 localStorage）
 *   /api/realtime*                → 127.0.0.1:3101（server-realtime，含 WS upgrade）
 *   其余 /api/*                   → 127.0.0.1:3200（server 存档 / 管理 API）
 *   /game-resources/*             → client/assets/resources（管理端素材选择器）
 *
 * 数据落在 %LOCALAPPDATA%\olua\local-pack，首次启动从 server/data/olua.db 复制一份，
 * 不会污染主库；服务端仍严格按拆进程约束 REALTIME_EMBEDDED=false + 双进程运行。
 *
 * 用法：
 *   node scripts/local-all-in-one.cjs            # 常驻运行，Ctrl+C 逆序优雅退出
 *   node scripts/local-all-in-one.cjs --smoke    # 启动 + 自动化自检后退出（验证能不能跑通）
 *   node scripts/local-all-in-one.cjs --fresh    # 不复制现有库，用空库启动
 *
 * 环境变量（Electron 一键包用）：
 *   OLUA_BIND_HOST=0.0.0.0     网关对外监听地址（默认 127.0.0.1；内部服务端恒 127.0.0.1）
 *   OLUA_DATA_ROOT=<dir>       数据目录（默认 %LOCALAPPDATA%\olua\local-pack）
 *   OLUA_NODE_BIN=<node.exe>   随包捆绑的 Node 运行时（默认 process.execPath）
 *   OLUA_INIT_ADMIN=1          首次启动用一次性注册码预置初始超管，凭据写数据目录
 *   OLUA_FULL_PACK=false       精简包：不提供 /game-resources 原始素材（与 admin/.env.production 同开关）
 *   OLUA_CONTROL_PORT=3210     本机启停控制端口（只绑 127.0.0.1，不对外网开放）
 *
 * 本机控制接口（ Electron 启动器轮询与可视化开关的唯一来源）：
 *   GET  /__control/status     实时健康探测 + 服务状态
 *   POST /__control/start      启动 server/realtime/网关（幂等）
 *   POST /__control/stop       停止 server/realtime/网关（控制进程继续存活）
 *   POST /__control/restart    先停后启
 */
"use strict";

const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const SERVER_DIR = path.join(ROOT, "server");
const GAME_DIR = path.join(ROOT, "client", "build", "web-desktop");
const ADMIN_DIR = path.join(ROOT, "admin", "dist");
const RESOURCES_DIR = path.join(ROOT, "client", "assets", "resources");

const GATEWAY_PORT = Number(process.env.OLUA_GATEWAY_PORT || 3100);
const ADMIN_PORT = Number(process.env.OLUA_ADMIN_PORT || 18081);
const API_PORT = Number(process.env.OLUA_API_PORT || 3200);
const REALTIME_PORT = Number(process.env.OLUA_REALTIME_PORT || 3101);
/** 启停控制端口：恒只绑 127.0.0.1，即便 BIND_HOST=0.0.0.0 开放局域网也不暴露 */
const CONTROL_PORT = Number(process.env.OLUA_CONTROL_PORT || 3210);
/** 网关对外监听地址：默认仅本机；Electron 安装包传 0.0.0.0 以开放局域网 */
const BIND_HOST = process.env.OLUA_BIND_HOST || "127.0.0.1";
const NODE_BIN = process.env.OLUA_NODE_BIN || process.execPath;
const INIT_ADMIN = process.env.OLUA_INIT_ADMIN === "1";
/** 完整素材功能开关：false 时安装包不含 client/assets/resources，网关也不再映射 /game-resources */
const FULL_PACK = process.env.OLUA_FULL_PACK !== "false";
const DATA_ROOT = process.env.OLUA_DATA_ROOT || (process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "olua", "local-pack")
  : path.join(os.homedir(), ".olua", "local-pack"));
const DATA_DIR = path.join(DATA_ROOT, "data");
const DB_PATH = path.join(DATA_DIR, "olua.db");
const LOG_DIR = path.join(DATA_ROOT, "logs");
const CREDENTIALS_FILE = path.join(DATA_ROOT, "admin-credentials.json");
const JWT_SECRET_FILE = path.join(DATA_ROOT, "jwt-secret.txt");

const SMOKE = process.argv.includes("--smoke");
const FRESH = process.argv.includes("--fresh");

/** 取本机第一个非回环 IPv4，供局域网访问提示 */
function lanIPv4() {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === "IPv4" && !item.internal) return item.address;
    }
  }
  return "";
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".plist": "application/xml",
  ".tmx": "application/xml",
  ".tsx": "application/xml",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".bin": "application/octet-stream",
};

const children = [];
const servers = [];
let shuttingDown = false;
let controlServer = null;
/** stopped | starting | ready | stopping | error */
let serviceState = "stopped";
let serviceMessage = "服务已停止";
let meta = null;
let controlQueue = Promise.resolve();

function log(tag, msg) {
  const line = `[${tag}] ${msg}`;
  console.log(line);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, "local-all-in-one.log"), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // 日志不可写不影响主流程
  }
}

/** [meta] 行必须纯 ASCII：Windows 控制台代码页下中文路径可能让父进程 JSON.parse 失败 */
function asciiSafeJson(obj) {
  return JSON.stringify(obj).replace(/[\u007f-\uffff]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
}

function statusPayload() {
  return {
    state: serviceState,
    message: serviceMessage,
    running: serviceState === "ready" || serviceState === "starting",
    fullPack: FULL_PACK,
    controlPort: CONTROL_PORT,
    meta,
  };
}

function emitMeta() {
  log("meta", asciiSafeJson(statusPayload()));
}

function fail(msg) {
  const text = String(msg || "未知错误");
  console.error(`[local-pack] 失败：${text}`);
  serviceState = "error";
  serviceMessage = text;
  if (SMOKE) process.exitCode = 1;
  emitMeta();
}

function checkPrereqs() {
  const required = [
    [path.join(SERVER_DIR, "dist", "main.js"), "make server-build"],
    [path.join(SERVER_DIR, "dist", "main.realtime.js"), "make server-build"],
    [path.join(ADMIN_DIR, "index.html"), "make admin-build"],
    [path.join(GAME_DIR, "index.html"), "Cocos Creator 构建 web-desktop 到 client/build/web-desktop"],
  ];
  for (const [file, hint] of required) {
    if (!fs.existsSync(file)) throw new Error(`缺少 ${path.relative(ROOT, file)}，先执行：${hint}`);
  }
  if (process.platform === "win32" && process.versions.node.split(".")[0] < "22") {
    throw new Error(`Node ${process.version} 过低，服务端需要 >=22.5（node:sqlite）`);
  }
}

function prepareData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });
  if (!FRESH && !fs.existsSync(DB_PATH)) {
    const source = path.join(SERVER_DIR, "data", "olua.db");
    if (fs.existsSync(source)) {
      fs.copyFileSync(source, DB_PATH);
      log("data", `已复制现有库 ${path.relative(ROOT, source)} → ${DB_PATH}`);
    } else {
      log("data", `未找到 ${source}，服务端将新建空库 ${DB_PATH}`);
    }
  } else if (FRESH) {
    log("data", `--fresh：使用空库 ${DB_PATH}`);
  } else {
    log("data", `复用已有数据 ${DB_PATH}`);
  }
}

function buildEnv() {
  const env = { ...process.env };
  const envFile = path.join(SERVER_DIR, ".env");
  if (fs.existsSync(envFile)) {
    for (const raw of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (env[key] === undefined) env[key] = value;
    }
  }
  if (env.JWT_SECRET === "olua-dev-secret-please-change-me" || !env.JWT_SECRET) {
    // 开关重启服务时复用同一密钥，避免已登录的浏览器 token 全部失效
    if (fs.existsSync(JWT_SECRET_FILE)) {
      env.JWT_SECRET = fs.readFileSync(JWT_SECRET_FILE, "utf8").trim();
    } else {
      env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      fs.writeFileSync(JWT_SECRET_FILE, env.JWT_SECRET + "\n", "utf8");
    }
    log("env", "检测到默认 JWT_SECRET，已使用本机持久化随机密钥");
  }
  Object.assign(env, {
    NODE_ENV: "production",
    SERVER_HOST: "127.0.0.1",
    PORT: String(API_PORT),
    API_PREFIX: "api",
    DB_PATH,
    REALTIME_EMBEDDED: "false",
    REALTIME_PORT: String(REALTIME_PORT),
    REALTIME_SHARD_COUNT: "1",
    REALTIME_SHARD_INDEX: "0",
    TRUST_PROXY: "true",
    CORS_ORIGINS: "",
    LOG_DIR,
    EQUIPMENT_APPEARANCE_RES_DIR: RESOURCES_DIR,
    MAP_RESOURCES_DIR: RESOURCES_DIR,
    MONSTER_RESOURCES_DIR: RESOURCES_DIR,
    LOG_REQUESTS: "false",
  });
  if (INIT_ADMIN) {
    // 一次性随机注册码：只在本次进程内存里，不落盘；首个超管注册完成后，
    // 进程重启会换新码，等于关闭后续注册入口，避免安装包被人随便开后台。
    env.ADMIN_REGISTER_CODE = crypto.randomBytes(16).toString("hex");
  }
  return env;
}

function startChild(tag, script, env) {
  const child = spawn(NODE_BIN, ["--disable-warning=ExperimentalWarning", script], {
    cwd: SERVER_DIR,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.on("data", (buf) => {
    for (const line of buf.toString("utf8").split(/\r?\n/)) {
      if (line.trim()) log(tag, line.trimEnd());
    }
  });
  child.stderr.on("data", (buf) => {
    for (const line of buf.toString("utf8").split(/\r?\n/)) {
      if (line.trim()) log(`${tag}!`, line.trimEnd());
    }
  });
  child.on("exit", (code, signal) => {
    if (shuttingDown || serviceState === "stopping" || serviceState === "stopped") return;
    fail(`${tag} 意外退出（code=${code}, signal=${signal}）`);
  });
  children.push(child);
  return child;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function httpRequest(url, method = "GET", body = "", timeoutMs = 1500, extraHeaders = {}) {
  return new Promise((resolve) => {
    const headers = { ...extraHeaders };
    if (body) headers["content-type"] = "application/json";
    const req = http.request(url, { method, timeout: timeoutMs, headers }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body: text, headers: res.headers }));
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
    if (body) req.write(body);
    req.end();
  });
}

function httpGet(url, timeoutMs = 1500) {
  return httpRequest(url, "GET", "", timeoutMs);
}

async function waitHealth(tag, url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    const res = await httpGet(url);
    if (res && res.status === 200) {
      log("ready", `${tag} → ${url}`);
      return true;
    }
    await sleep(300);
  }
  throw new Error(`等待 ${tag} 超时（${url}）`);
}

function checkPorts(includeControl = false) {
  const ports = [GATEWAY_PORT, ADMIN_PORT, API_PORT, REALTIME_PORT];
  if (includeControl) ports.push(CONTROL_PORT);
  const seen = new Set();
  for (const port of ports) {
    if (seen.has(port)) throw new Error(`端口重复配置：${port}`);
    seen.add(port);
    awaitPortFree(port);
  }
}

function awaitPortFree(port) {
  return new Promise((resolve, reject) => {
    // 控制端口恒绑 127.0.0.1；服务网关按 BIND_HOST 绑定
    const host = port === CONTROL_PORT ? "127.0.0.1" : BIND_HOST;
    const probe = net.createServer();
    probe.once("error", () => reject(new Error(`端口 ${port} 已被占用，先关掉占用程序或设置 OLUA_*_PORT 覆盖`)));
    probe.listen(port, host, () => probe.close(() => resolve()));
  });
}

function safeStaticPath(root, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    return null;
  }
  const rel = decoded.replace(/^\/+/, "");
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

function serveStatic(req, res, root, spaFallback, stripPrefix = "") {
  const urlPath = stripPrefix && (req.url || "").startsWith(stripPrefix)
    ? "/" + (req.url || "").slice(stripPrefix.length)
    : (req.url || "/");
  let target = safeStaticPath(root, urlPath);
  if (!target) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
    target = path.join(target, "index.html");
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    if (spaFallback) target = path.join(root, "index.html");
    if (!fs.existsSync(target)) {
      res.writeHead(404).end("Not Found");
      return;
    }
  }
  const ext = path.extname(target).toLowerCase();
  const stat = fs.statSync(target);
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": stat.size,
    // 本地包：Cocos 重打后不能让浏览器缓存旧 config.json / import json，否则会报 3702
    "Cache-Control": "no-cache",
  });
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(target).pipe(res);
}

function proxyTarget(urlPath) {
  if (urlPath.startsWith("/api/realtime")) return REALTIME_PORT;
  if (urlPath.startsWith("/api/")) return API_PORT;
  return null;
}

function proxyHttp(req, res, port) {
  const portLabel = port === REALTIME_PORT ? "realtime" : "api";
  const headers = { ...req.headers };
  headers["x-forwarded-for"] = req.socket.remoteAddress || "127.0.0.1";
  headers["x-forwarded-proto"] = "http";
  const proxyReq = http.request(
    { hostname: "127.0.0.1", port, path: req.url, method: req.method, headers },
    (proxyRes) => {
      const out = { ...proxyRes.headers };
      delete out["transfer-encoding"];
      res.writeHead(proxyRes.statusCode || 502, out);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", (err) => {
    log(`${portLabel}!`, `代理失败 ${req.url}: ${err.message}`);
    if (!res.headersSent) res.writeHead(502).end("Bad Gateway");
    else res.end();
  });
  req.pipe(proxyReq);
}

function proxyUpgrade(req, socket, head) {
  const port = proxyTarget(req.url || "");
  if (!port) {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }
  const headers = { ...req.headers };
  headers["x-forwarded-for"] = socket.remoteAddress || "127.0.0.1";
  const proxyReq = http.request({
    hostname: "127.0.0.1",
    port,
    path: req.url,
    method: "GET",
    headers,
  });
  proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
    const statusLine = `HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage || "Switching Protocols"}`;
    const rawHeaders = Object.entries(proxyRes.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    socket.write(`${statusLine}\r\n${rawHeaders}\r\n\r\n`);
    if (proxyHead && proxyHead.length) socket.write(proxyHead);
    if (head && head.length) proxySocket.write(head);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
  });
  // 服务端的拒绝握手（如无票 401 / 错片 421）是以普通 HTTP 响应回的，不是 upgrade 事件
  proxyReq.on("response", (proxyRes) => {
    const statusLine = `HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage || "Unauthorized"}`;
    const rawHeaders = Object.entries(proxyRes.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    socket.write(`${statusLine}\r\n${rawHeaders}\r\n\r\n`);
    proxyRes.pipe(socket);
  });
  proxyReq.on("error", () => {
    socket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    socket.destroy();
  });
  proxyReq.end();
}

function createGateway(port, staticRoot) {
  const server = http.createServer((req, res) => {
    const url = req.url || "/";
    const targetPort = proxyTarget(url);
    if (targetPort) {
      proxyHttp(req, res, targetPort);
    } else if (url.startsWith("/game-resources/")) {
      if (FULL_PACK) {
        serveStatic(req, res, RESOURCES_DIR, false, "/game-resources");
      } else {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("精简包不含原始素材");
      }
    } else {
      // 明确的静态资源路径缺失时直接 404，不能 fallback 到 index.html ——
      // 否则 Cocos 拿到 HTML 当 json/js 解析会报 3702 之类的误导性错误
      const isAsset = /^\/(assets|cocos-js|src)\//.test(url) ||
        /\.(js|json|png|jpe?g|webp|bin|wasm|ttf|woff2?|css|svg|ico)$/i.test(url.split("?")[0]);
      serveStatic(req, res, staticRoot, !isAsset);
    }
  });
  server.on("upgrade", proxyUpgrade);
  server.listen(port, BIND_HOST, () => log("gateway", `监听 http://${BIND_HOST}:${port}/ (${path.basename(staticRoot)})`));
  servers.push(server);
  return server;
}

async function smokeCheck() {
  const checks = [
    ["游戏静态页", `http://127.0.0.1:${GATEWAY_PORT}/`, "text/html"],
    ["游戏同源 API", `http://127.0.0.1:${GATEWAY_PORT}/api/health`, '"status":"ok"'],
    ["管理端静态页", `http://127.0.0.1:${ADMIN_PORT}/`, "text/html"],
    ["管理端同源 API", `http://127.0.0.1:${ADMIN_PORT}/api/health`, '"status":"ok"'],
    ["实时进程健康", `http://127.0.0.1:${REALTIME_PORT}/api/health`, '"status":"ok"'],
  ];
  let ok = true;
  for (const [label, url, expected] of checks) {
    const res = await httpGet(url);
    const isMime = expected.includes("/");
    const pass = Boolean(
      res && res.status === 200 &&
      (isMime ? String(res.headers["content-type"] || "").includes(expected) : res.body.includes(expected)),
    );
    log(pass ? "PASS" : "FAIL", `${label} → ${url}${pass ? "" : ` (${res ? res.status + " " + res.body.slice(0, 120) : "无响应"})`}`);
    if (!pass) ok = false;
  }
  const resUrl = `http://127.0.0.1:${ADMIN_PORT}/game-resources/fashion/icon/001.png`;
  const resCheck = await httpGet(resUrl);
  const resOk = FULL_PACK
    ? Boolean(resCheck && resCheck.status === 200 && String(resCheck.headers["content-type"] || "").includes("image/png"))
    : Boolean(resCheck && resCheck.status === 404);
  log(resOk ? "PASS" : "FAIL", `${FULL_PACK ? "管理端素材目录" : "精简包素材目录已关闭"} → ${resUrl}`);
  if (!resOk) ok = false;
  // 用取票端点比对网关与实时进程的响应，确认 /api/realtime* 确实分流到 3101
  const viaGateway = await httpRequest(`http://127.0.0.1:${GATEWAY_PORT}/api/realtime/ticket`, "POST", "{}");
  const direct = await httpRequest(`http://127.0.0.1:${REALTIME_PORT}/api/realtime/ticket`, "POST", "{}");
  const signature = (res) => {
    if (!res) return "";
    try {
      const json = JSON.parse(res.body);
      return `${res.status}|${json.code}|${json.message}`;
    } catch {
      return `${res.status}|${res.body}`;
    }
  };
  const same = Boolean(viaGateway && direct && signature(viaGateway) === signature(direct));
  log(same ? "PASS" : "FAIL", `实时分流 /api/realtime* → :${REALTIME_PORT}（HTTP ${viaGateway ? viaGateway.status : "无"} / 直连 ${direct ? direct.status : "无"}）`);
  if (!same) ok = false;
  // 验证 WS upgrade 能透传到实时进程（无票握手会拒绝，但不是 404/502 即说明通道打通）
  const ws = await wsProbe(GATEWAY_PORT, "/api/realtime?ticket=probe");
  const wsOk = ws !== null && ws !== "404" && ws !== "502" && ws !== "超时";
  log(wsOk ? "PASS" : "FAIL", `WebSocket upgrade 透传 → :${REALTIME_PORT}（${ws}）`);
  if (!wsOk) ok = false;
  // 真票据握手：注册/登录 → 取票 → 经网关 WS 握手拿 101，完整验证进图链路
  const base = `http://127.0.0.1:${GATEWAY_PORT}`;
  const username = "local_pack_smoke";
  const password = "Smoke123456";
  const credentials = JSON.stringify({ username, password });
  let auth = await httpRequest(`${base}/api/auth/login`, "POST", credentials);
  if (!auth || auth.status !== 200) {
    auth = await httpRequest(`${base}/api/auth/register`, "POST", credentials);
  }
  let token = "";
  try { token = JSON.parse(auth ? auth.body : "{}").data?.token || ""; } catch { /* 忽略 */ }
  let ticket = "";
  if (token) {
    const ticketRes = await httpRequest(`${base}/api/realtime/ticket`, "POST", "{}", 1500, { authorization: `Bearer ${token}` });
    try { ticket = JSON.parse(ticketRes ? ticketRes.body : "{}").data?.ticket || ""; } catch { /* 忽略 */ }
  }
  const wsReal = ticket ? await wsProbe(GATEWAY_PORT, `/api/realtime?ticket=${encodeURIComponent(ticket)}`) : "无票据";
  const realOk = wsReal === "101";
  log(realOk ? "PASS" : "FAIL", `真票据 WebSocket 进图握手（${wsReal}）`);
  if (!realOk) ok = false;
  if (!ok) fail("自检未全部通过");
  else log("smoke", "全部自检通过，三端链路已跑通");
}

function wsProbe(port, path) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\n` +
        `Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    let data = "";
    const timer = setTimeout(() => { socket.destroy(); resolve("超时"); }, 2000);
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      if (data.includes("\r\n\r\n")) {
        clearTimeout(timer);
        socket.destroy();
        const status = /^HTTP\/1\.1 (\d+)/.exec(data);
        resolve(status ? status[1] : "响应异常");
      }
    });
    socket.on("error", () => { clearTimeout(timer); resolve("连接失败"); });
  });
}

/**
 * 首次启动预置初始超管（Electron 安装包用）。
 *
 * 走正规注册接口，靠 buildEnv 生成的一次性随机 ADMIN_REGISTER_CODE 拿到第一个 SUPER 角色；
 * 凭据只写在本机数据目录，不进安装包。已有凭据文件则直接复用，不重复注册。
 */
async function initSuperAdmin(env) {
  if (!INIT_ADMIN) return null;
  if (fs.existsSync(CREDENTIALS_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(CREDENTIALS_FILE, "utf8"));
      log("admin", `复用已有初始超管 ${saved.username}（见 ${CREDENTIALS_FILE}）`);
      return saved;
    } catch {
      // 凭据文件损坏则重新生成
    }
  }
  const password = "olua" + crypto.randomBytes(9).toString("base64url").replace(/[-_]/g, "A").slice(0, 12);
  let username = "admin";
  let credentials = null;
  let lastRes = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const body = JSON.stringify({ username, password, registerCode: env.ADMIN_REGISTER_CODE });
    const res = await httpRequest(`http://127.0.0.1:${ADMIN_PORT}/api/admin/auth/register`, "POST", body, 5000);
    lastRes = res;
    let ok = false;
    try {
      const json = JSON.parse(res ? res.body : "{}");
      ok = Boolean(res && (res.status === 200 || res.status === 201) && json.data && json.data.token);
    } catch { /* 忽略 */ }
    if (ok) {
      credentials = { username, password, createdAt: new Date().toISOString() };
      break;
    }
    // admin 已存在时换一个不冲突的账号名继续；其余错误直接停止
    if (res && res.status === 409 && attempt < 3) {
      username = `admin_${crypto.randomBytes(2).toString("hex")}`;
      continue;
    }
    break;
  }
  if (!credentials) {
    log("admin!", `预置超管注册失败（${lastRes ? lastRes.status + " " + lastRes.body.slice(0, 160) : "无响应"}），库中可能已有管理员`);
    return null;
  }
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  fs.writeFileSync(CREDENTIALS_FILE, JSON.stringify(credentials, null, 2) + "\n", "utf8");
  fs.writeFileSync(
    path.join(DATA_ROOT, "START_HERE.txt"),
    [
      "墨龙诀・初章 本地一键包 · 初始管理端账号",
      "================================",
      `管理端：http://127.0.0.1:${ADMIN_PORT}/`,
      `游戏：  http://127.0.0.1:${GATEWAY_PORT}/`,
      `账号：  ${credentials.username}`,
      `密码：  ${credentials.password}`,
      "",
      "首次登录后可自行修改密码；数据保存在本机，卸载不会自动删除。",
    ].join("\n") + "\n",
    "utf8",
  );
  log("admin", `已预置初始超管 ${credentials.username}（见 ${CREDENTIALS_FILE}）`);
  return credentials;
}

/** 真实健康探测：状态不靠一次性事件，而是每次按组件实际响应判定 */
async function probeComponents() {
  const [server, realtime, game, admin] = await Promise.all([
    httpGet(`http://127.0.0.1:${API_PORT}/api/health`, 800).then((r) => Boolean(r && r.status === 200)).catch(() => false),
    httpGet(`http://127.0.0.1:${REALTIME_PORT}/api/health`, 800).then((r) => Boolean(r && r.status === 200)).catch(() => false),
    httpGet(`http://127.0.0.1:${GATEWAY_PORT}/`, 800).then((r) => Boolean(r && r.status === 200)).catch(() => false),
    httpGet(`http://127.0.0.1:${ADMIN_PORT}/`, 800).then((r) => Boolean(r && r.status === 200)).catch(() => false),
  ]);
  return { server, realtime, game, admin };
}

async function refreshStatus() {
  const components = await probeComponents();
  const allOk = Object.values(components).every(Boolean);
  const anyOk = Object.values(components).some(Boolean);
  if (serviceState !== "starting" && serviceState !== "stopping") {
    if (allOk && children.length > 0 && servers.length > 0) {
      serviceState = "ready";
      serviceMessage = "服务已就绪";
    } else if (!anyOk && serviceState === "error") {
      // 保留启动失败原因，方便启动器显示诊断信息
    } else if (!anyOk) {
      serviceState = "stopped";
      serviceMessage = "服务已停止";
    } else {
      serviceState = "error";
      const bad = Object.entries(components).filter(([, ok]) => !ok).map(([name]) => name).join("、");
      serviceMessage = `组件异常：${bad}`;
    }
  }
  return { ...statusPayload(), components };
}

async function stopServices() {
  if (serviceState === "stopped" && children.length === 0 && servers.length === 0) {
    return refreshStatus();
  }
  serviceState = "stopping";
  serviceMessage = "正在停止服务端…";
  emitMeta();
  for (const server of servers.reverse()) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(), 1500);
      server.close(() => { clearTimeout(timer); resolve(); });
      // 断掉 HTTP keep-alive 连接，否则 server.close() 会一直等连接自然结束
      if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    });
  }
  servers.length = 0;
  for (const child of children.reverse()) {
    if (child.exitCode !== null) continue;
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 3000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
  }
  children.length = 0;
  serviceState = "stopped";
  serviceMessage = "服务已停止";
  log("stop", "服务端已停止（控制进程保持运行，可随时重新启动）");
  emitMeta();
  return refreshStatus();
}

async function startServices() {
  if (serviceState === "ready" || serviceState === "starting") return refreshStatus();
  serviceState = "starting";
  serviceMessage = "正在启动服务端…";
  emitMeta();
  try {
    checkPrereqs();
    await checkPorts(false);
    prepareData();
    const env = buildEnv();
    startChild("server", path.join("dist", "main.js"), env);
    await waitHealth("server", `http://127.0.0.1:${API_PORT}/api/health`, 45000);
    startChild("realtime", path.join("dist", "main.realtime.js"), env);
    await waitHealth("realtime", `http://127.0.0.1:${REALTIME_PORT}/api/health`, 45000);
    createGateway(GATEWAY_PORT, GAME_DIR);
    createGateway(ADMIN_PORT, ADMIN_DIR);
    await initSuperAdmin(env);
    const lanIp = BIND_HOST === "0.0.0.0" ? lanIPv4() : "";
    log("hint", `游戏：http://127.0.0.1:${GATEWAY_PORT}/   管理端：http://127.0.0.1:${ADMIN_PORT}/   Ctrl+C 退出`);
    if (lanIp) log("hint", `局域网：游戏 http://${lanIp}:${GATEWAY_PORT}/   管理端 http://${lanIp}:${ADMIN_PORT}/`);
    let credentials = null;
    try { credentials = JSON.parse(fs.readFileSync(CREDENTIALS_FILE, "utf8")); } catch { /* 忽略 */ }
    meta = {
      gameUrl: `http://127.0.0.1:${GATEWAY_PORT}/`,
      adminUrl: `http://127.0.0.1:${ADMIN_PORT}/`,
      lanGameUrl: lanIp ? `http://${lanIp}:${GATEWAY_PORT}/` : "",
      lanAdminUrl: lanIp ? `http://${lanIp}:${ADMIN_PORT}/` : "",
      credentials,
      credentialsFile: CREDENTIALS_FILE,
      fullPack: FULL_PACK,
    };
    serviceState = "ready";
    serviceMessage = "服务已就绪";
    emitMeta();
  } catch (err) {
    await stopServices();
    fail(err && err.message ? err.message : String(err));
  }
  return refreshStatus();
}

function enqueueControl(fn) {
  const next = controlQueue.then(fn, fn);
  controlQueue = next.catch(() => { /* 单项失败不影响后续控制请求 */ });
  return next;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function startControlServer() {
  await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const remote = req.socket.remoteAddress || "";
      if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(remote)) {
        sendJson(res, 403, { error: "仅允许本机访问" });
        return;
      }
      const pathname = (req.url || "/").split("?")[0];
      const handle = async () => {
        if (req.method === "GET" && pathname === "/__control/status") {
          return sendJson(res, 200, await refreshStatus());
        }
        if (req.method === "POST" && pathname === "/__control/start") {
          return sendJson(res, 200, await enqueueControl(startServices));
        }
        if (req.method === "POST" && pathname === "/__control/stop") {
          return sendJson(res, 200, await enqueueControl(stopServices));
        }
        if (req.method === "POST" && pathname === "/__control/restart") {
          return sendJson(res, 200, await enqueueControl(async () => {
            await stopServices();
            return startServices();
          }));
        }
        return sendJson(res, 404, { error: "Not Found" });
      };
      handle().catch((err) => sendJson(res, 500, { error: err && err.message ? err.message : String(err) }));
    });
    server.once("error", reject);
    server.listen(CONTROL_PORT, "127.0.0.1", () => {
      controlServer = server;
      log("control", `本机启停控制 http://127.0.0.1:${CONTROL_PORT}/__control/status`);
      resolve();
    });
  });
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await stopServices();
  if (controlServer) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(), 1000);
      controlServer.close(() => { clearTimeout(timer); resolve(); });
      if (typeof controlServer.closeAllConnections === "function") controlServer.closeAllConnections();
    });
    controlServer = null;
  }
  log("stop", "已逆序停止全部进程");
}

async function main() {
  log("start", `墨龙诀・初章 本地一键包 | gateway=${GATEWAY_PORT} admin=${ADMIN_PORT} api=${API_PORT} realtime=${REALTIME_PORT} control=${CONTROL_PORT}`);
  try {
    await checkPorts(true);
    await startControlServer();
  } catch (err) {
    fail(err && err.message ? err.message : String(err));
    process.exitCode = 1;
    return;
  }
  await startServices();
  if (SMOKE) {
    await smokeCheck();
    await shutdown();
    process.exit(process.exitCode || 0);
  }
}

process.on("SIGINT", () => { void shutdown().finally(() => process.exit(process.exitCode || 0)); });
process.on("SIGTERM", () => { void shutdown().finally(() => process.exit(process.exitCode || 0)); });
main().catch((err) => fail(err && err.stack ? err.stack : String(err)));
