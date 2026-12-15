#!/usr/bin/env node
/**
 * 管理端实时监控 UI · 契约守点（2026-12-16）
 *
 * 与 server/test/test-admin-monitor.cjs（服务端口径）配对，这份守前端：
 * A. WS 客户端取票据走 /realtime/admin-ticket（同源，nginx 转实时进程），WS 地址同源拼接；
 * B. 快照按 roleId 筛当前角色那条，前端不另算属性（attributes 直接用快照里的）；
 * C. 状态到期显示「倒计时 + 绝对时间」，倒计时用 serverTime 校准（不吃客户端时钟）；
 * D. 实时卡嵌在角色详情页、仅在线才订阅；断线退避重连；
 * E. 反证。
 *
 * 只守结构与口径，不锁文案 / 样式。用法：node tools/test-admin-monitor-ui.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const client = strip(read("admin/src/api/realtimeMonitor.ts"));
const card = strip(read("admin/src/components/RoleRealtimeCard.tsx"));
const page = strip(read("admin/src/pages/RoleDetailPage.tsx"));

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

function main() {
  console.log("— A. WS 客户端 —");
  check(/\/realtime\/admin-ticket/.test(client), "取票据走 /realtime/admin-ticket");
  check(/http\.post<Ticket>/.test(client), "票据用 http.post（带令牌/zone 头）");
  check(/API_BASE_URL\.replace\([^\n]*"ws"\)/.test(client), "WS 地址同源拼接（http→ws）");
  check(/ticket=\$\{encodeURIComponent\(ticket\.ticket\)\}/.test(client), "票据拼进 WS query");
  check(/scheduleRetry\(/.test(client) && /2 \*\* this\.attempts/.test(client), "断线退避重连");

  console.log("— B. 按 roleId 筛选、前端零计算 —");
  check(/roles\.find\(\(r\) => r\.roleId === roleId\)/.test(card), "按 roleId 筛当前角色");
  check(!/\.attributes[^\n]*(\+|\*|\/)\s*\d/.test(card), "前端不另算属性（仅展示）");
  check(/entry\.attributes\[row\.key\]/.test(card), "属性直接读快照 attributes");

  console.log("— C. 到期显示与时钟校准 —");
  check(/formatRemaining\(/.test(card), "有倒计时显示");
  check(/formatExpireAt\(/.test(card) && /expireAt/.test(card), "有绝对到期时间显示");
  check(/snapshot\.serverTime - Date\.now\(\)/.test(card), "用 serverTime 校准时钟偏差");
  check(/setInterval\(\(\) => setTick/.test(card), "每秒刷新倒计时");

  console.log("— D. 嵌入详情页 —");
  check(/<RoleRealtimeCard roleId=\{role\.id\} online=\{role\.online\}/.test(page), "角色详情页嵌实时卡");
  check(/RoleRealtimeCard/.test(page) && /import.*RoleRealtimeCard/.test(page), "详情页引入实时卡组件");
  check(/if \(online\) realtimeMonitor\.start\(\)/.test(card), "仅在线才订阅 WS");

  console.log("— E. 反证 —");
  {
    const bad = card.replace(/roles\.find\(\(r\) => r\.roleId === roleId\)/, "roles[0]");
    check(!/r\.roleId === roleId/.test(bad), "反证 A：不按 roleId 筛 → 判红");
  }
  {
    const bad = client.replace("/realtime/admin-ticket", "/realtime/ticket");
    check(!/\/realtime\/admin-ticket/.test(bad), "反证 B：票据端点改错 → 判红");
  }
  {
    const bad = page.replace(/<RoleRealtimeCard roleId=\{role\.id\} online=\{role\.online\} \/>/, "");
    check(!/<RoleRealtimeCard roleId=\{role\.id\}/.test(bad), "反证 C：详情页去掉实时卡 → 判红");
  }

  if (failures === 0) console.log("\nPASS：管理端实时监控 UI（票据/同源 WS/按 roleId 筛选/零计算/到期显示/嵌入）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
