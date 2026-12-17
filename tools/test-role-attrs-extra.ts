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

console.log("新行节点 · prefab 里做好，TS 只填值");
ok("prefab 的 role_attributes 里有三行节点，紧跟暴击率", () => {
  const prefab = JSON.parse(read("client/assets/ui/prefabs/dialogs/RoleInfoDialog.prefab"));
  const c = prefab.find((o: any) => o && o.__type__ === "cc.Node" && o._name === "role_attributes");
  assert.ok(c, "role_attributes 容器存在");
  const names = c._children.map((x: any) => prefab[x.__id__] && prefab[x.__id__]._name);
  const crit = names.indexOf("critRate");
  assert.ok(crit >= 0, "暴击率行存在");
  for (const key of ["critDamage", "defIgnore", "hpRecover"]) {
    const at = names.indexOf(key);
    assert.ok(at > crit, `${key} 应在暴击率行之后`);
  }
  assert.ok(names.indexOf("combat") > names.indexOf("hpRecover"), "战斗力仍在末行");
});
ok("prefab 里三行的文案 override 正确（暴击伤害/破甲/每秒回血）", () => {
  const raw = read("client/assets/ui/prefabs/dialogs/RoleInfoDialog.prefab");
  for (const label of ["暴击伤害", "破甲", "每秒回血"]) {
    assert.ok(raw.includes(`"value": "${label}"`), `${label} 文案在 prefab 里`);
  }
});
ok("三行各有独立的子节点 PrefabInfo（不是全指向同一对象）", () => {
  const prefab = JSON.parse(read("client/assets/ui/prefabs/dialogs/RoleInfoDialog.prefab"));
  const c = prefab.find((o: any) => o && o.__type__ === "cc.Node" && o._name === "role_attributes");
  for (const key of ["critDamage", "defIgnore", "hpRecover"]) {
    const node = prefab[c._children.find((x: any) => prefab[x.__id__]._name === key).__id__];
    assert.equal(node._children.length, 2, `${key} 应有 name/value 两个子节点`);
    const ids = node._children.map((x: any) => prefab[x.__id__]._prefab.__id__);
    assert.notEqual(ids[0], ids[1], `${key} 两个子节点 PrefabInfo 不能相同`);
  }
});
ok("三行子节点登记在根 nestedPrefabInstanceRoots（否则编辑器显示 New Node 无文字）", () => {
  const prefab = JSON.parse(read("client/assets/ui/prefabs/dialogs/RoleInfoDialog.prefab"));
  const c = prefab.find((o: any) => o && o.__type__ === "cc.Node" && o._name === "role_attributes");
  const rootsInfo = prefab.find((o: any) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
  assert.ok(rootsInfo, "根 PrefabInfo 存在");
  const registered = new Set(rootsInfo.nestedPrefabInstanceRoots.map((r: any) => r.__id__));
  for (const key of ["critDamage", "defIgnore", "hpRecover"]) {
    const node = prefab[c._children.find((x: any) => prefab[x.__id__]._name === key).__id__];
    for (const child of node._children) {
      assert.ok(registered.has(child.__id__), `${key} 的子节点 ${child.__id__} 必须登记在 nestedRoots`);
    }
  }
});
ok("TS 只按节点名读节点填文字，不在运行时建 UI", () => {
  assert.match(body, /const row = list\.getChildByName\(key\);/);
  assert.doesNotMatch(body, /instantiate\(template\)/);
  assert.doesNotMatch(body, /setSiblingIndex/);
  assert.doesNotMatch(body, /ensureExtraAttributeRows/);
});
ok("补行脚本存在且幂等（已有同名行跳过）", () => {
  const script = read("client/tools/patch-role-attr-rows.cjs");
  assert.match(script, /ROWS\.filter\(\(r\) => !existingNames\.has\(r\.name\)\)/);
  assert.match(script, /_parent \/ root \/ asset \/ prefabRootNode/);
});

console.log(`\n✅ 属性弹窗新增行：${passed} 项全部通过`);
