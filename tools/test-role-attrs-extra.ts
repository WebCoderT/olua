/**
 * 属性弹窗新增行的契约守点（#2202）
 *
 * 跑法：node --experimental-strip-types tools/test-role-attrs-extra.ts
 *
 * 盯三件事：
 * 1. 破甲 defIgnore 跨端链路通的：服务端帧推 → 协议字段 → 客户端实体 + 接收 + 帧类型；
 * 2. RoleInfoBody 三行（暴伤 / 破甲 / 回血）在数据驱动列表里且文案 / 百分比格式化齐全；
 * 3. 新行节点靠运行时从 critRate 克隆补齐（prefab 不动），幂等且插在暴击率下方。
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
const body = read("client/assets/ui/components/dialogs/RoleInfoBody.ts");
const texts = read("client/assets/configs/texts.ts");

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
  const block = body.slice(body.indexOf("const ROLE_ATTRIBUTE_ROWS"), body.indexOf("];", body.indexOf("const ROLE_ATTRIBUTE_ROWS")));
  const order = ["critRate", "critDamage", "defIgnore", "hpRecover", "combat"];
  let prev = -1;
  for (const key of order) {
    const at = block.indexOf(`"${key}"`);
    assert.ok(at > prev, `${key} 应在 ${order[order.indexOf(key) - 1] ?? "开头"} 之后`);
    prev = at;
  }
});
ok("三行都有文案（暴伤 / 破甲专属键、回血走物品表）", () => {
  assert.match(body, /key === "critDamage"\) return getText\("label_attr_crit_damage"\)/);
  assert.match(body, /key === "defIgnore"\) return getText\("label_attr_def_ignore"\)/);
  assert.match(texts, /label_attr_crit_damage: "暴击伤害"/);
  assert.match(texts, /label_attr_def_ignore: "破甲"/);
});
ok("暴击率 / 破甲 / 暴伤都按百分比显示", () => {
  assert.match(body, /key === "critRate" \|\| key === "defIgnore"/);
  assert.match(body, /key === "critDamage"\)/);
  assert.match(body, /value \* 100\)\.toFixed\(2\)/);
});

console.log("新行节点 · 运行时克隆（prefab 不动）");
ok("从 critRate 行克隆三行、幂等、插在其下方", () => {
  assert.match(body, /const EXTRA_ATTRIBUTE_ROWS: Array<keyof Role> = \["critDamage", "defIgnore", "hpRecover"\]/);
  assert.match(body, /list\.getChildByName\("critRate"\)/);
  assert.match(body, /instantiate\(template\) as Node/);
  assert.match(body, /const existing = list\.getChildByName\(key\)/);
  assert.match(body, /row\.setSiblingIndex\(Math\.max\(0, idx \+ 1\)\)/);
});
ok("updateAttributes 先补行再填值", () => {
  assert.match(body, /this\.ensureExtraAttributeRows\(list\);\s*\n\s*ROLE_ATTRIBUTE_ROWS\.forEach/);
});

console.log(`\n✅ 属性弹窗新增行：${passed} 项全部通过`);
