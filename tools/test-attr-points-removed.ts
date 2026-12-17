/**
 * 四维加点彻底作废的契约守点（#2185）
 *
 * 跑法：node --experimental-strip-types tools/test-attr-points-removed.ts
 *
 * 加点 / 洗点功能 2026-12-16 已删除；本守点钉住「残留代码也清干净」：
 * 服务端属性汇总不再用 attrs 放大面板 / 暴击率，管理端成长页不再暴露两个配置项，
 * 客户端不再接收 attrPoints / attrs 帧字段。存档里的历史字段保留（防客户端写），
 * 但没有任何地方读它参与计算。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// CRLF 下断言里的 \n 会匹配 0 次，统一行尾
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const roleAttributes = read("server/src/modules/combat/role-attributes.ts");
const gameConfig = read("server/src/common/constants/game-config.ts");
const growthPage = read("admin/src/pages/GrowthPage.tsx");
const role = read("client/assets/entities/Role.ts");
const combatChannel = read("client/assets/ui/utils/net/CombatChannel.ts");
const realtimeMonitor = read("admin/src/api/realtimeMonitor.ts");
const apiModels = read("admin/src/api/models.ts");

console.log("服务端 · 属性汇总不再碰四维");
ok("暴击率只剩成长标量（没有 ratio × agi）", () => {
  assert.match(roleAttributes, /const critRate = clamp01\(growthScalarOf\("critRate"\) \?\? 0\);/);
  assert.doesNotMatch(roleAttributes, /ratio \* attrs\.agi/);
});
ok("六项攻防不再被四维放大（ATTR_RANGE_KEY_OF / factorOf 已删）", () => {
  assert.doesNotMatch(roleAttributes, /ATTR_RANGE_KEY_OF/);
  assert.doesNotMatch(roleAttributes, /factorOf/);
  assert.match(roleAttributes, /let low = base \? scaled\(base\[0\]\) : 0;/);
});
ok("不再从存档读 attrs", () => {
  assert.doesNotMatch(roleAttributes, /attrAllocationOf\(data\.attrs\)/);
});
ok("属性点 util 文件已删除，全仓无引用", () => {
  assert.ok(!fs.existsSync(path.join(ROOT, "server/src/common/utils/attr-points.util.ts")));
  for (const rel of [
    "server/src/modules/combat/role-attributes.ts",
    "server/src/modules/realtime/realtime.service.ts",
    "server/src/modules/roles/roles.service.ts",
  ]) {
    assert.doesNotMatch(read(rel), /attr-points\.util/);
  }
});
ok("成长标量 schema 移除 attrPointRatio / attrResetCost", () => {
  assert.doesNotMatch(gameConfig, /"attrPointRatio"/);
  assert.doesNotMatch(gameConfig, /"attrResetCost"/);
});

console.log("管理端 · 成长页不再暴露属性点配置");
ok("GrowthPage 无属性点标签", () => {
  assert.doesNotMatch(growthPage, /attrPointRatio/);
  assert.doesNotMatch(growthPage, /attrResetCost/);
});
ok("实时监视模型的快照不含 attrPoints", () => {
  assert.doesNotMatch(realtimeMonitor, /attrPoints/);
});
ok("生成模型不再导出属性点类型", () => {
  assert.doesNotMatch(apiModels, /AttrPointKey/);
});

console.log("客户端 · 不再接收四维帧字段");
ok("Role 实体保留历史字段但注明“不参与计算”", () => {
  assert.ok(role.includes("attrs: Record<AttrPointKey, number>"));
  assert.ok(role.includes("attrPoints: number"));
  assert.match(role, /不再参与任何面板计算/);
});
ok("实时帧不带 attrPoints / attrs（老字段只在存档里）", () => {
  assert.doesNotMatch(combatChannel, /attrPoints\?:/);
  assert.doesNotMatch(combatChannel, /attrs\?:/);
});

console.log("\n✅ 属性点残留清理：所有断言通过");
