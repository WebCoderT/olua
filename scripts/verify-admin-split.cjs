#!/usr/bin/env node
/**
 * 拆分模式下管理端实时监控端到端验证（在 test-split.sh 已启动后运行）
 *
 * 验证 observer 连接走 /realtime/admin 专属路径直连**计算核心**（绕过 push 层）：
 *   1. 注册超管 → 登录（body 带 zoneId）→ 取 admin-ticket（带 X-Zone-Id）
 *   2. 经代理连 /api/realtime/admin（代理直转核心 3101）
 *   3. 收到 welcome + adminSnapshot —— 证明快照由核心聚合后直推 observer
 *
 * 用法：node scripts/verify-admin-split.cjs
 */
const WebSocket = require("../server/node_modules/ws");

const BASE = "http://127.0.0.1:3100/api";
const ZONE = 1;
const REGISTER_CODE = "olua-admin-2026";

async function api(method, route, body, token, zoneId) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (zoneId !== undefined) headers["X-Zone-Id"] = String(zoneId);
  const response = await fetch(`${BASE}/${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return response.json().catch(() => ({ code: -1 }));
}

(async () => {
  let failed = 0;
  const check = (ok, label) => {
    console.log(`  ${ok ? "[OK]" : "[!!]"} ${label}`);
    if (!ok) failed += 1;
  };
  try {
    console.log("— 1. 注册超管 / 登录 / 取 admin-ticket —");
    const uname = `adminmon${Math.floor(Math.random() * 100000)}`;
    const reg = await api("POST", "admin/auth/register", { username: uname, password: "Admin#1234", registerCode: REGISTER_CODE });
    check(reg.code === 0, "注册超管");
    const login = await api("POST", "admin/auth/login", { username: uname, password: "Admin#1234", zoneId: ZONE });
    const token = login.data?.token;
    check(login.code === 0 && !!token, "登录（zoneId 在 body）");
    const tk = await api("POST", "realtime/admin-ticket", undefined, token, ZONE);
    check(tk.code === 0 && !!tk.data?.ticket, "取 admin-ticket");
    if (!tk.data?.ticket) throw new Error("没有票据，无法继续");

    console.log("— 2. observer 连 /realtime/admin（直连核心） —");
    const result = await new Promise((resolve) => {
      const url = `${BASE.replace(/^http/, "ws")}/realtime/admin?ticket=${encodeURIComponent(tk.data.ticket)}`;
      const ws = new WebSocket(url);
      const frames = [];
      const timer = setTimeout(() => {
        ws.close();
        resolve({ frames });
      }, 5000);
      ws.on("message", (data) => {
        const frame = JSON.parse(String(data));
        frames.push(frame);
        if (frame.type === "adminSnapshot") {
          clearTimeout(timer);
          ws.close();
          resolve({ frames });
        }
      });
      ws.on("error", () => {
        clearTimeout(timer);
        resolve({ frames });
      });
    });
    check(result.frames.some((f) => f.type === "welcome"), "收到 welcome");
    const snap = result.frames.find((f) => f.type === "adminSnapshot");
    check(!!snap && Array.isArray(snap.data?.roles), "收到 adminSnapshot（核心直推 observer）");

    if (failed === 0) console.log("\nPASS：拆分模式管理端监控（observer 专属路径直连核心 / welcome / adminSnapshot）全部通过。");
    else console.log(`\n失败 ${failed} 项`);
  } catch (error) {
    failed += 1;
    console.error("\n[ERROR]", error && error.stack ? error.stack : error);
  }
  if (failed > 0) process.exitCode = 1;
})();
