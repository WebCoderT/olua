#!/usr/bin/env node
/**
 * 技能行 prefab 生成器（#1651）
 *
 * 生成 `ui/prefabs/dialogs/SkillRow.prefab` —— 技能列表的一行：
 * 图标槽 / 名称 / 说明 / 快捷键标注 / 升级按钮，由 `components/dialogs/SkillRow.ts` 承载。
 *
 * 节点树不在这里写：与「弹窗里的预览行」共用 `lib/skill-row-parts.cjs` 的 `addSkillRow()`
 * （两处各写一遍就会漂，正是 #1651 要修的问题）。几何抄
 * `configs/character.ts` 的 `skillListDialogLayout.row`（#1891 自 dialogs/character.ts 迁入）。
 *
 * 行高是编出来的 60（代表两行说明）：真实行高由 `SkillRow.apply()` 按
 * `wrappedHeight(说明, 198, 10, 14, 4)` 现算 —— 一条说明可能 2 行也可能 4 行。
 *
 * 用法：node client/tools/gen-skill-row-prefab.cjs
 */
const { PrefabBuilder } = require("./lib/prefab-builder.cjs");
const { addSkillRow } = require("./lib/skill-row-parts.cjs");

function buildSkillRow() {
  const b = new PrefabBuilder("SkillRow");
  addSkillRow(b, null, { name: "SkillRow" });
  return b.finish();
}

const out = buildSkillRow();
console.log(`SkillRow: ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
