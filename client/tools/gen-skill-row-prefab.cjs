#!/usr/bin/env node
/**
 * 生成 ui/prefabs/dialogs/SkillRow.prefab —— 技能列表的一行（唯一结构源，#1651）
 *
 * 行结构全部由 lib/skill-row-parts.cjs 的 addSkillRow 构造：图标 / 名称 / 说明 /
 * 快捷键 / 升级按钮 / 详情按钮（2026-12-16 新增）。改间距 / 加子件改那份库 + configs.character，
 * 再跑本脚本；不要在编辑器里改完就算（两处会漂，#1651 的教训）。
 *
 * 几何快照 SKILL_ROW 必须与 configs/character.ts 的 skillListDialogLayout.row 一致
 * （守点 tools/audit-skill-row-prefab.cjs 逐 key 比对）。
 */
const { PrefabBuilder } = require("./lib/prefab-builder.cjs");
const { addSkillRow } = require("./lib/skill-row-parts.cjs");

const b = new PrefabBuilder("SkillRow");
// parentId=null：根节点即这一行（SkillRow 组件挂在根节点上，与现有 prefab 结构一致）
addSkillRow(b, null, { name: "SkillRow" });
const out = b.finish("ui/prefabs/dialogs");
console.log("生成", out.path, `objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
