#!/usr/bin/env node
/**
 * 技能详情弹窗 prefab「可视化样例」增量补丁（#2155）
 *
 * 背景：`gen-skill-detail-static.cjs` 烘的框架里，字段行的值位（sd_v_*）是空串、
 * 三个动态容器（sd_dyn_*）是空节点 —— 在 Cocos 编辑器里打开只能看到字段名，
 * 看不到值、也看不到档数行的样子，没法可视化调样式。本脚本补两样东西：
 *
 * 1. 每个 sd_v_<key> 的 `_string` override 空串 → "示例值"（本机调试看的占位文案，
 *    运行时 SkillDetailDialog.setField 会按后端快照重写，不写死数值）。
 * 2. 三个动态容器各烘一行 `sd_tpl` 模板（字段名 label + 值 label），
 *    运行时 addFieldTo 走 instantiate(sd_tpl) 复用 —— 编辑器里改这行的样式/位置即生效。
 *
 * 用 prefab-patch 追加，不碰 DialogFrame 嵌套实例与 Game.scene 注入；幂等：
 * 已有 sd_tpl 就跳过烘行，sd_v 已是"示例值"就跳过填值。
 */
const patch = require("./lib/prefab-patch.cjs");

const REL = "ui/prefabs/dialogs/SkillDetailDialog.prefab";
const PLACEHOLDER = "示例值";
const DYN = [
  ["sd_dyn_cooldown", "冷却", "冷却"],
  ["sd_dyn_mp", "魔法", "耗蓝"],
  ["sd_dyn_damage", "伤害", "伤害系数"],
];

const W = 558, LABEL_W = 132, VALUE_W = 426, ROW_H = 22;
const C = {
  dim: { r: 237, g: 226, b: 204, a: 148 },
  text: { r: 237, g: 226, b: 204, a: 255 },
};

/** 找到某个 stub 节点（TextLabel 实例占位）上的 _string override 并返回其对象 id */
function stringOverrideOf(objs, stubId) {
  const stub = objs[stubId];
  const infoId = stub?._prefab?.__id__;
  const info = infoId != null ? objs[infoId] : null;
  const instId = info?.instance?.__id__;
  const inst = instId != null ? objs[instId] : null;
  if (!inst) return null;
  for (const r of inst.propertyOverrides ?? []) {
    const ov = objs[r.__id__];
    if (ov && (ov.propertyPath ?? []).join(".") === "_string") return r.__id__;
  }
  return null;
}

function main() {
  const ctx = patch.load(REL);
  const { b } = ctx;
  const objs = b.objs;

  // 1. 静态字段值位填占位符（只动空串，幂等）
  let filled = 0;
  for (let i = 0; i < objs.length; i += 1) {
    const o = objs[i];
    if (!o || typeof o._name !== "string" || !/^sd_v_/.test(o._name)) continue;
    const ovId = stringOverrideOf(objs, i);
    if (ovId == null) continue;
    if (objs[ovId].value === "") {
      objs[ovId].value = PLACEHOLDER;
      filled += 1;
    }
  }

  // 2. 三个动态容器各烘一行模板（幂等）
  let templated = 0;
  for (const [containerName, fieldSample, valueSample] of DYN) {
    const containerId = patch.findNode(objs, containerName);
    if (containerId < 0) throw new Error(`${REL}: 找不到容器 ${containerName}`);
    if (patch.hasChild(objs, containerId, "sd_tpl")) {
      console.log(`  skip ${containerName}: sd_tpl 已在位`);
      continue;
    }
    const row = b.group("sd_tpl", containerId, { w: W, h: ROW_H });
    b.text("field_label", row, {
      x: -W / 2 + LABEL_W / 2, w: LABEL_W, h: ROW_H,
      fontSize: 11, text: fieldSample, color: C.dim, hAlign: 0, vAlign: 1,
    });
    b.text("field_value", row, {
      x: -W / 2 + LABEL_W + VALUE_W / 2, w: VALUE_W, h: ROW_H,
      fontSize: 11, text: valueSample, color: C.text, hAlign: 0, vAlign: 1,
    });
    templated += 1;
  }

  const stat = patch.commit(ctx);
  console.log(`ok ${REL}: 填值位 ${filled} 处 / 模板行 ${templated} 行（+${stat.nodes} nodes / +${stat.comps} comps）`);
}

if (require.main === module) main();
module.exports = { main, PLACEHOLDER, DYN };
