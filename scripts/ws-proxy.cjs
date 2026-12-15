#!/usr/bin/env node
/**
 * 本地拆分测试用的极简反向代理（模拟线上 nginx 的 /api/realtime* 分流）
 *
 * 监听 3100（客户端写死的 DEV_PORT）：
 *   WS  /api/realtime          → 3111（push self）
 *   WS  /api/realtime/map      → 3112（push map）
 *   WS  /api/realtime/combat   → 3113（push combat）
 *   HTTP /api/realtime/ticket  → 3200（存档进程，取票）
 *   HTTP 其它 /api/*           → 3200（存档进程）
 *   WS  其它                    → 3200（非拆分时的实时进程，本模式用不到）
 *
 * 只用 Node 内置模块，无依赖。日志按请求类型打印，便于观察分流。
 */
const http = require("node:http");
const net = require("node:net");

const LISTEN = Number(process.env.PROXY_PORT ?? 3100);
const API = Number(process.env.API_PORT ?? 3200);
const PUSH = { self: 3111, map: 3112, combat: 3113 };

function chooseWsTarget(pathname) {
  if (pathname === "/api/realtime/ticket") return null; // HTTP，不升级
  // 管理端 observer 专属路径：直连计算核心 3101（adminSnapshot 由核心聚合，push 层碰不到）
  if (pathname === "/api/realtime/admin") return 3101;
  if (pathname.startsWith("/api/realtime/map")) return PUSH.map;
  if (pathname.startsWith("/api/realtime/combat")) return PUSH.combat;
  if (pathname === "/api/realtime" || pathname.startsWith("/api/realtime/s") || pathname.startsWith("/api/realtime/")) {
    // /api/realtime[/s<k>] = self；注意 /map /combat 已在上面匹配
    if (pathname.startsWith("/api/realtime/map") || pathname.startsWith("/api/realtime/combat")) return null;
    return PUSH.self;
  }
  return API;
}

/** 转发 HTTP 请求到目标端口 */
function proxyHttp(req, res, port) {
  const headers = { ...req.headers, host: `127.0.0.1:${port}` };
  const upstream = http.request({ hostname: "127.0.0.1", port, method: req.method, path: req.url, headers }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on("error", (err) => {
    res.writeHead(502);
    res.end(`proxy upstream error: ${err.message}`);
  });
  req.pipe(upstream);
}

/** 隧道式转发 WebSocket 升级（把原始 socket 字节流接到目标端口） */
function proxyWs(req, clientSocket, head, port) {
  const target = net.connect(port, "127.0.0.1", () => {
    target.write(
      `${req.method} ${req.url} HTTP/1.1\r\n` +
        Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n",
    );
    if (head && head.length) target.write(head);
    clientSocket.pipe(target);
    target.pipe(clientSocket);
  });
  target.on("error", () => clientSocket.destroy());
  clientSocket.on("error", () => target.destroy());
  clientSocket.on("close", () => target.destroy());
  target.on("close", () => clientSocket.destroy());
}

const server = http.createServer((req, res) => {
  const pathname = (req.url || "/").split("?")[0];
  proxyHttp(req, res, API);
});

server.on("upgrade", (req, clientSocket, head) => {
  const pathname = (req.url || "/").split("?")[0];
  const port = chooseWsTarget(pathname);
  console.log(`[ws] ${pathname} → :${port}`);
  proxyWs(req, clientSocket, head, port ?? API);
});

server.listen(LISTEN, "0.0.0.0", () => {
  console.log(`[proxy] 监听 :${LISTEN}，API→:${API}，self→:${PUSH.self}，map→:${PUSH.map}，combat→:${PUSH.combat}`);
});
