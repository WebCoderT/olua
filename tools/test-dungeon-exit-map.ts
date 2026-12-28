/**
 * 副本收场回图（#2402）的守点单测
 *
 * 跑法：`node --experimental-strip-types tools/test-dungeon-exit-map.ts`（`make admin-test` 会带上）
 *
 * 最容易 quietly 回潮的三处：
 * 1. 收场又改成「优先送回进本前那张图」，后台配置的 origin_map_id 被降成兜底；
 * 2. 拿场次行 `map_instances.origin_map_id` 当配置回图（没配时那列写的是副本底图本身，会把人留在副本）；
 * 3. `instanceClosing` 预告与 `settleInstance` 实际送人各算各的，提示与落点不一致。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

function bodyOf(source: string, signature: string): string {
  const at = source.indexOf(signature);
  assert.ok(at >= 0, `找不到函数/方法：${signature}`);
  const open = source.indexOf("{", at);
  assert.ok(open >= 0, `找不到方法体：${signature}`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`方法体未闭合：${signature}`);
}

const runtime = read("server/src/modules/realtime/dungeon-runtime.service.ts");
const realtime = read("server/src/modules/realtime/realtime.service.ts");
const configService = read("server/src/modules/game-config/game-config.service.ts");
const dto = read("server/src/modules/game-config/dto/dungeon.dto.ts");
const protocol = read("server/src/modules/realtime/realtime.protocol.ts");
const adminPage = read("admin/src/pages/DungeonsPage.tsx");

// 一、配置回图只从副本定义读，不拿场次行的兜底列冒充
const configured = bodyOf(runtime, "configuredOriginMapIdOf(dungeonId: string): string");
check(configured.includes("this.dungeons.findById(dungeonId)?.origin_map_id"), "从 dungeons.origin_map_id 读配置回图");
check(!configured.includes("map_instances"), "不从场次行读配置回图");

// 二、收场目标：后台配置优先，未配才退回进本前那张图
const originMapOf = bodyOf(realtime, "private originMapOf(row: MapInstanceRow, accountId: string): string");
check(originMapOf.includes("this.dungeons.configuredOriginMapIdOf(row.dungeon_id)"), "按当前场次所属副本定义取配置回图");
check(originMapOf.includes("if (configured) return configured;"), "配了就一律返回配置回图，优先于个人原图");
check(originMapOf.includes("this.instanceOrigins.get(accountId) || row.origin_map_id"), "没配时退回进本前那张图，再兜底行上 origin_map_id");

// 三、预告与落地同源，且确实送人（没有绕过 originMapOf 的旧写法）
const settle = bodyOf(realtime, "private settleInstance(row: MapInstanceRow");
check(settle.includes("this.relocateTo(socket, this.originMapOf(row, accountId))"), "收场把人直接传送到 originMapOf");
const sweep = bodyOf(realtime, "private sweepInstances(): void");
check(sweep.includes("const origin = this.originMapOf(row, accountId);"), "instanceClosing 与实际收场用同一目标图");
check(!realtime.includes("this.instanceOrigins.get(accountId) ?? row.origin_map_id"), "旧「优先进本前原图」口径已清除");
check(realtime.includes("originMapOf(row, accountId)"), "统一出口存在且被调用");

// 四、配置侧与文案口径
check(configService.includes("散场要回普通地图，不能回副本地图"), "后台仍禁止把散场回图配成副本地图");
check(dto.includes("收场后直接传送回哪张图"), "DTO 描述与「直接传送」口径一致");
check(protocol.includes("后台配置的散场回图"), "协议注释同步配置优先");
check(adminPage.includes("配了 = 收场后一律直接传送回这张图"), "管理端提示同步配置优先");

console.log(`PASS ${passed} checks`);
