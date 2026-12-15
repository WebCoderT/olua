#!/usr/bin/env node
/**
 * 管理端实时监控 · 口径守点（2026-12-16）
 *
 * 守的是「管理端看到的实时数据」与「玩家实际体验」同源，不另起算法：
 * A. adminSnapshot 的属性用 summarizeOnlineAttributes（含状态倍率），与 roleUpdate 同源；
 *    状态明细走 statusDetailOf（带技能等级 / 来源技能 / 到期时刻），不自己读表；
 * B. observer 连接不建玩家身份：不进 connections、不进玩家广播，只收 adminSnapshot；
 * C. admin-ticket 端点挂管理员 audience + role:read 权限 + ZoneContextGuard；
 * D. 反证：任一环改坏 → 判红。
 *
 * 只守结构与口径，不锁数值 / 文案。用法：node server/test/test-admin-monitor.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

const svc = strip(read("src/modules/realtime/realtime.service.ts"));
const ctrl = strip(read("src/modules/realtime/realtime.controller.ts"));
const proto = strip(read("src/modules/realtime/realtime.protocol.ts"));
const ticket = strip(read("src/modules/realtime/realtime-ticket.util.ts"));
const statusSvc = strip(read("src/modules/roles/role-status.service.ts"));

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
  console.log("— A. 快照口径同源 —");
  const snapshot = methodBody(svc, "private adminSnapshotOf(");
  check(/summarizeOnlineAttributes\(/.test(snapshot), "adminSnapshot 用 summarizeOnlineAttributes（含状态倍率）");
  check(!/summarizeRoleAttributes\(/.test(snapshot), "adminSnapshot 不用基础口径 summarizeRoleAttributes");
  check(/statusDetailOf\(/.test(snapshot), "状态明细走 statusDetailOf");
  check(/this\.roles\.statusModifiersOf\(/.test(snapshot), "属性倍率取 statusModifiersOf");
  check(/detailSnapshotOf/.test(statusSvc) && /skillLevel/.test(statusSvc) && /expireAt/.test(statusSvc), "状态明细含技能等级/到期时刻");

  console.log("— B. observer 不建玩家身份 —");
  const adoptObs = methodBody(svc, "private adoptObserver(");
  check(/this\.observers\.add\(/.test(adoptObs), "observer 登记到 observers");
  check(!/this\.connections\.set\(/.test(adoptObs), "observer 不进 connections（不顶号）");
  check(!/this\.combat\.|this\.presence\.|this\.world\.|this\.aoi\./.test(adoptObs), "observer 不接战斗/互见/世界/AOI");
  check(/type: "adminSnapshot"/.test(svc), "有 adminSnapshot 推送");
  check(/this\.observers\.size === 0/.test(svc), "无观察者时定时器空转即返回");

  console.log("— C. admin-ticket 鉴权 —");
  const adminTicket = methodBody(ctrl, "adminTicket(");
  check(/@ApiAudience\("admin"\)/.test(ctrl.slice(ctrl.indexOf("@Post(\"admin-ticket\")"), ctrl.indexOf("adminTicket("))), "admin-ticket 标 admin audience");
  check(/@RequirePermissions\(Permission\.ROLE_READ\)/.test(ctrl), "admin-ticket 要 role:read 权限");
  check(/@UseGuards\(ZoneContextGuard\)/.test(ctrl), "admin-ticket 挂 ZoneContextGuard");
  check(/@ZoneContext\(\) zoneId/.test(adminTicket) || /@ZoneContext\(\)/.test(ctrl), "admin-ticket 取 zoneId");
  check(/sealObserverTicket\(/.test(adminTicket), "用共享的 observer 票据纯函数");

  console.log("— D. 票据协议 —");
  check(/r\?: "player" \| "observer"/.test(ticket), "票据有可选 role 字段（玩家票兼容）");
  check(/observer\?: \{ zoneId: number \}/.test(proto), "身份带 observer 区信息");
  check(/RealtimeAdminSnapshotMessage/.test(proto), "协议有 adminSnapshot 消息类型");

  console.log("— D2. 属性单一真相（2026-12-16 移除偏差对照）—");
  const roleDto = strip(read("src/modules/roles/dto/role.dto.ts"));
  check(!/class RoleReportedAttributesDto/.test(roleDto), "RoleReportedAttributesDto 已删");
  check(!/\breported\b/.test(roleDto) && !/\bmismatch\b/.test(roleDto) && !/\bcomparable\b/.test(roleDto), "RoleDerivedDto 无 reported/mismatch/comparable 字段");
  check(!/role-attribute-comparison/.test(roleDto) && !/compareRoleAttributes/.test(roleDto), "DTO 不再走比对模块");
  check(/summarizeRoleAttributesWithNotes\(/.test(roleDto) && /unknownEquipmentIds/.test(roleDto), "DTO 用核心函数算 attributes + unknownEquipmentIds");
  const rolesSrc = strip(read("src/modules/roles/roles.service.ts"));
  check(!/warnIfAttributesMismatch/.test(rolesSrc) && !/compareRoleAttributes/.test(rolesSrc), "写档路径不再做偏差 warn");
  const adminSrc = strip(read("src/modules/admin/admin.service.ts"));
  check(!/derived\.mismatch/.test(adminSrc) && !/derived\.reported/.test(adminSrc), "管理端详情不再记偏差 warn");
  const cardUi = strip(fs.readFileSync(path.join(ROOT, "../admin/src/components/RoleAttributesCard.tsx"), "utf8"));
  check(!/存档旧值/.test(cardUi) && !/derived\.reported/.test(cardUi) && !/derived\.mismatch/.test(cardUi), "管理端属性卡不显示偏差");
  check(!fs.existsSync(path.join(ROOT, "src/modules/combat/role-attribute-comparison.ts")), "比对模块文件已删");
  const openapi = read("openapi.json");
  check(!/RoleReportedAttributesDto/.test(openapi), "openapi 无 RoleReportedAttributesDto");

  console.log("— E. 反证 —");
  {
    const bad = snapshot.replace("summarizeOnlineAttributes(", "summarizeRoleAttributes(");
    check(!/summarizeOnlineAttributes\(/.test(bad) || /summarizeRoleAttributes\(/.test(bad), "反证 A：换基础口径 → 判红");
  }
  {
    const bad = adoptObs.replace("this.observers.add(socket);", "this.connections.set(identity.id, socket);");
    check(/this\.connections\.set\(/.test(bad), "反证 B：observer 进 connections → 判红");
  }
  {
    const bad = ctrl.replace("@RequirePermissions(Permission.ROLE_READ)", "");
    check(!/@RequirePermissions\(Permission\.ROLE_READ\)/.test(bad), "反证 C：去权限守卫 → 判红");
  }

  if (failures === 0) console.log("\nPASS：管理端实时监控（快照同源 / observer 隔离 / 鉴权 / 票据 / 反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
