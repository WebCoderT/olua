/**
 * 属性弹窗新增行的契约守点（#2202）
 *
 * 跑法：node --experimental-strip-types tools/test-role-attrs-extra.ts
 *
 * 只校验代码逻辑（UI 外观 / prefab 结构由编辑器权威，不在此读）：
 * 1. 破甲 defIgnore 跨端链路通的：服务端帧推 → 协议字段 → 客户端实体 + 接收 + 帧类型；
 * 2. RoleInfoBody 三行（暴伤 / 破甲 / 回血）在属性行列表里紧跟暴击率，百分比格式化齐全；
 * 3. 行名静态文案全烘在 prefab，TS 只写数值。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let passed = 0;
function ok(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const protocol = read("server/src/modules/realtime/realtime.protocol.ts");
const realtime = read("server/src/modules/realtime/realtime.service.ts");
const role = read("client/assets/entities/Role.ts");
const applier = read("client/assets/ui/core/storage/battle-applier.ts");
const channel = read("client/assets/ui/utils/net/CombatChannel.ts");
const body = read("client/assets/ui/features/role/RoleInfoBody.ts");

console.log("服务端 · 破甲随 roleUpdate 帧下发");
ok("协议 RealtimeRoleUpdateMessage 带 defIgnore 字段", () => {
  assert.match(protocol, /defIgnore\?: number;/);
});
ok("roleUpdate 帧推 summary.defIgnore", () => {
  assert.match(realtime, /defIgnore: summary\.defIgnore,/);
});

console.log("客户端 · 破甲接收链路");
ok("Role 实体有 defIgnore 字段", () => {
  assert.match(role, /defIgnore: number = 0;/);
});
ok("battle-applier 接收帧里的 defIgnore", () => {
  assert.match(applier, /typeof update\.defIgnore === "number"/);
  assert.match(applier, /role\.defIgnore = update\.defIgnore/);
});
ok("RoleAuthorityUpdate 帧类型带 defIgnore", () => {
  assert.match(channel, /defIgnore\?: number;/);
});

console.log("属性弹窗 · 三行数据驱动");
ok("暴伤 / 破甲 / 回血三行在数据列表且紧跟暴击率", () => {
  // 属性行已改为显式 @property + attributeRows getter（2026-12-29 全拖入口径），
  // 按 getter 里的键序断言，不再钉旧常量 ROLE_ATTRIBUTE_ROWS。
  const at = body.indexOf("private get attributeRows()");
  assert.ok(at > 0, "attributeRows getter 存在");
  const block = body.slice(at, body.indexOf("];", at));
  const order = ["critRate", "critDamage", "defIgnore", "hpRecover", "combat"];
  let prev = -1;
  for (const key of order) {
    const at = block.indexOf(`"${key}"`);
    assert.ok(at > prev, `${key} 应在 ${order[order.indexOf(key) - 1] ?? "开头"} 之后`);
    prev = at;
  }
});
ok("行名文案全烘在 prefab，TS 只写数值", () => {
  assert.doesNotMatch(body, /label_attr_crit_damage|label_attr_def_ignore/);
  assert.doesNotMatch(body, /getChildByName/);
});
ok("暴击率 / 破甲 / 暴伤都按百分比显示", () => {
  assert.match(body, /key === "critRate" \|\| key === "defIgnore"/);
  assert.match(body, /key === "critDamage"\)/);
  assert.match(body, /value \* 100\)\.toFixed\(2\)/);
});

console.log(`\n✅ 属性弹窗新增行：${passed} 项全部通过`);
