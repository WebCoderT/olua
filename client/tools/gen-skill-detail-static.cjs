#!/usr/bin/env node
/**
 * 把技能详情弹窗 content 里的「固定框架 + 字段名」烘进 prefab（2026-12-16）
 *
 * 之前 content 里只有两块假预览（skill_detail_static / skill_detail_body），运行时
 * `removeAllChildren()` 后全动态建行 —— 打开 prefab 看不到真实详情结构。本脚本：
 * 1. 清掉两块假预览（连子树对象一起置 null，避免孤儿）；
 * 2. 烘入四段标题 + 固定字段行（label 写死、value 留空，运行时只填文本 / 切 active）；
 * 3. 留三个动态容器（冷却 / 魔法 / 伤害系数档数随后台配置变，运行时仍动态建行）。
 *
 * 用 prefab-patch 在既有 prefab 上追加，不动 DialogFrame 嵌套实例与 Game.scene 注入。
 * 幂等：sd_sec_basic 已在位就跳过。
 *
 * 节点名约定（运行时 SkillDetailDialog 按此找 value 填文本）：
 *   段标题 sd_sec_<key> / 字段行 sd_f_<key>（value 子节点 sd_v_<key>）
 *   描述 sd_desc / 特效 sd_effect_main / sd_effect_extra / 当前档 sd_tier_current
 *   动态容器 sd_dyn_cooldown / sd_dyn_mp / sd_dyn_damage
 */
const patch = require("./lib/prefab-patch.cjs");

const REL = "ui/prefabs/dialogs/SkillDetailDialog.prefab";
const CONTENT = "skill_detail_content";

// 四段标题（文案由运行时按 texts 重写，prefab 里烘的是编辑器可见样例）
const SECTIONS = [
  ["basic", "基础信息"],
  ["growth", "成长数值"],
  ["combat", "战斗特效"],
  ["effects", "特效槽位"],
];

// 固定字段行：<key, 编辑器样例文案>。运行时按 sd_v_<key> 填真实值。
// aoe_radius / max_targets 只对区域技能显示（运行时切 active，默认 false）。
const FIELDS = [
  ["type", "技能类型"], ["target", "目标类型"], ["occupation", "职业"],
  ["level_req", "开启等级"], ["distance", "施法距离"],
  ["aoe_radius", "伤害半径"], ["max_targets", "最大目标数"],
  ["behavior", "释放行为"], ["action", "施法动作"],
  ["level", "熟练等级"],
  ["crit_rate", "自带暴击率"], ["crit_damage", "自带暴击倍率"],
  ["def_ignore", "无视防御"], ["second_hit", "二段连击"],
  ["push", "击退距离"], ["push_chance", "撞飞概率"], ["pull", "拉人距离"],
  ["status", "挂载状态"], ["require_target", "需要目标"], ["can_auto", "自动释放"],
];

// 默认隐藏的字段（运行时按技能目标类型切 active）
const HIDDEN_BY_DEFAULT = new Set(["aoe_radius", "max_targets"]);

const W = 558, LABEL_W = 132, VALUE_W = 426, ROW_H = 22;
const C = {
  gold: { r: 232, g: 200, b: 135, a: 255 },
  text: { r: 237, g: 226, b: 204, a: 255 },
  dim: { r: 237, g: 226, b: 204, a: 148 },
};

/** 置 null 一棵子树（节点 + 其组件 + PrefabInfo + 递归子节点），对象留在数组里但不再被引用 */
function nullSubtree(objs, nodeId) {
  if (nodeId == null || !objs[nodeId]) return;
  const node = objs[nodeId];
  for (const c of node._components ?? []) {
    const comp = objs[c.__id__];
    if (comp?.__prefab) objs[comp.__prefab.__id__] = null;
    objs[c.__id__] = null;
  }
  for (const ch of node._children ?? []) nullSubtree(objs, ch.__id__);
  if (node._prefab) objs[node._prefab.__id__] = null;
  objs[nodeId] = null;
}

/** 一段标题行 */
function section(b, parent, key, sample) {
  const row = b.group(`sd_sec_${key}`, parent, { w: W, h: ROW_H });
  b.text("label", row, { x: -W / 2 + W / 2 - 4, w: W - 8, h: ROW_H, fontSize: 12, text: sample, color: C.gold, hAlign: 0, vAlign: 1 });
  return row;
}

/** 字段名 + 空值行（默认隐藏的字段整行 inactive，运行时按条件切 active） */
function field(b, parent, key, label) {
  const active = !HIDDEN_BY_DEFAULT.has(key);
  const row = b.group(`sd_f_${key}`, parent, { w: W, h: ROW_H, active });
  b.text("label", row, { x: -W / 2 + LABEL_W / 2, w: LABEL_W, h: ROW_H, fontSize: 11, text: label, color: C.dim, hAlign: 0, vAlign: 1 });
  b.text(`sd_v_${key}`, row, { x: -W / 2 + LABEL_W + VALUE_W / 2, w: VALUE_W, h: ROW_H, fontSize: 11, text: "", color: C.text, hAlign: 0, vAlign: 1 });
  return row;
}

/** 整行文本（描述 / 特效 / 档位样例）：可换行、高度自适应 */
function textRow(b, parent, name, sample) {
  return b.text(name, parent, { w: W, h: ROW_H, fontSize: 11, text: sample, color: C.text, hAlign: 0, vAlign: 1, overflow: 3, wrap: true });
}

/** 动态档数容器：纵向 Layout，运行时往里塞 N 行 */
function dynContainer(b, parent, name) {
  const id = b.group(name, parent, { w: W, h: ROW_H });
  b.layout(id, { type: 2, resizeMode: 0, spacingY: 4, align: true });
  return id;
}

function main() {
  const ctx = patch.load(REL);
  const { b } = ctx;
  const objs = b.objs;
  const contentId = patch.findNode(objs, CONTENT);
  if (contentId < 0) throw new Error(`${REL}: 找不到 ${CONTENT}`);
  if (patch.hasChild(objs, contentId, "sd_sec_basic")) {
    console.log(`skip ${REL}: 静态字段框架已在位`);
    return;
  }
  // 清掉两块假预览（置 null 子树）
  const content = objs[contentId];
  for (const ch of [...(content._children ?? [])]) nullSubtree(objs, ch.__id__);
  content._children = [];

  // 按 renderDetail 的顺序烘：基础段 → 成长段 → 战斗段 → 特效段，动态容器夹在成长段里
  section(b, contentId, "basic", "基础信息");
  const desc = textRow(b, contentId, "sd_desc", "技能描述（运行时填）");
  for (const [key, label] of FIELDS.slice(0, 9)) field(b, contentId, key, label);

  section(b, contentId, "growth", "成长数值");
  field(b, contentId, "level", "熟练等级");
  dynContainer(b, contentId, "sd_dyn_cooldown");
  dynContainer(b, contentId, "sd_dyn_mp");
  dynContainer(b, contentId, "sd_dyn_damage");

  section(b, contentId, "combat", "战斗特效");
  for (const [key, label] of FIELDS.filter(([k]) => !["type", "target", "occupation", "level_req", "distance", "aoe_radius", "max_targets", "behavior", "action", "level"].includes(k))) {
    field(b, contentId, key, label);
  }

  section(b, contentId, "effects", "特效槽位");
  textRow(b, contentId, "sd_effect_main", "主特效（运行时填）");
  textRow(b, contentId, "sd_effect_extra", "附加特效（运行时填）");
  textRow(b, contentId, "sd_tier_current", "当前等级冷却 / 耗蓝（运行时填）");

  const stat = patch.commit(ctx);
  console.log(`ok ${REL}: +${stat.nodes} nodes / +${stat.comps} comps`);
}

if (require.main === module) main();
module.exports = { main, FIELDS, SECTIONS };
