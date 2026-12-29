#!/usr/bin/env node
/**
 * 任务追踪栏静态态烘进 prefab（#2301，幂等）
 *
 * - 标题渐隐细线：原运行时 Graphics 切条改 12 枚静态小段；
 * - 行 hover：加一枚默认隐藏的静态高亮底板，运行时只切 active；
 * - 可交付态：每行另烘两份翠色文字，运行时只切 active，不再传色值。
 *
 * 用法：node client/tools/patch-quest-tracker-static-states.cjs
 */
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { color } = require("./lib/prefab-builder.cjs");

const REL = "ui/features/hud/QuestTracker.prefab";
const RULE_STEPS = 12;
const BASE_LINE = { r: 194, g: 146, b: 66 };
const JADE = { r: 111, g: 191, b: 142 };

function overridesOf(objs, nodeId) {
  const info = objs[nodeId]?._prefab && objs[objs[nodeId]._prefab.__id__];
  const inst = info?.instance && objs[info.instance.__id__];
  const out = {};
  (inst?.propertyOverrides ?? []).forEach((ref) => {
    const ov = objs[ref.__id__];
    if (ov && ov.propertyPath?.length === 1) out[ov.propertyPath[0]] = ov.value;
  });
  return out;
}

function childNamed(objs, parentId, name) {
  return (objs[parentId]?._children ?? [])
    .map((ref) => ref.__id__)
    .find((id) => objs[id]?._name === name || overridesOf(objs, id)._name === name);
}

function patchRule(ctx) {
  const objs = ctx.b.objs;
  const ruleId = patch.findNode(objs, "QuestHeadRule");
  if (ruleId < 0) throw new Error(`${REL}: 找不到 QuestHeadRule`);
  const ui = (objs[ruleId]._components ?? []).map((r) => objs[r.__id__]).find((c) => c?.__type__ === "cc.UITransform");
  const width = ui?._contentSize?.width ?? 224;
  const height = ui?._contentSize?.height ?? 1;
  const step = width / RULE_STEPS;
  for (let i = 0; i < RULE_STEPS; i += 1) {
    const name = `quest_head_rule_static_${String(i + 1).padStart(2, "0")}`;
    if (patch.hasChild(objs, ruleId, name)) continue;
    const alpha = Math.round(66 * (1 - (i + 0.5) / RULE_STEPS));
    ctx.b.fillRect(name, ruleId, {
      x: -width / 2 + step * (i + 0.5),
      y: 0,
      w: step + 0.5,
      h: height,
      fill: color(BASE_LINE.r, BASE_LINE.g, BASE_LINE.b, alpha),
    });
  }
}

function patchRows(ctx) {
  const objs = ctx.b.objs;
  for (let rowIndex = 1; rowIndex <= 3; rowIndex += 1) {
    const rowName = `quest_tracker_static_row_${rowIndex}`;
    const rowId = patch.findNode(objs, rowName);
    if (rowId < 0) throw new Error(`${REL}: 找不到 ${rowName}`);
    const plateId = childNamed(objs, rowId, `${rowName}_plate`);
    if (plateId === undefined) throw new Error(`${REL}: ${rowName} 缺底板`);
    const hoverName = `${rowName}_plate_hover`;
    if (!patch.hasChild(objs, rowId, hoverName)) {
      ctx.b.fillRect(hoverName, rowId, { w: 324, h: 22, fill: color(217, 162, 39, 46), active: false });
    }

    for (const part of ["name", "progress"]) {
      const sourceName = `${rowName}_${part}`;
      const sourceId = childNamed(objs, rowId, sourceName);
      if (sourceId === undefined) throw new Error(`${REL}: ${rowName} 缺 ${sourceName}`);
      const src = overridesOf(objs, sourceId);
      const readyName = `${sourceName}_ready`;
      if (patch.hasChild(objs, rowId, readyName)) continue;
      const pos = src._lpos ?? { x: part === "name" ? -141 : 127, y: 0 };
      const size = src._contentSize ?? { width: part === "name" ? 43 : 21, height: 14 };
      ctx.b.text(readyName, rowId, {
        x: pos.x,
        y: pos.y,
        w: size.width,
        h: size.height,
        fontSize: src._fontSize ?? (part === "name" ? 12 : 11),
        lineHeight: src._lineHeight ?? src._fontSize ?? 12,
        text: src._string ?? "",
        color: color(JADE.r, JADE.g, JADE.b, part === "name" ? 255 : 180),
        hAlign: part === "name" ? 0 : 2,
        overflow: 0,
        anchor: [src._anchorPoint?.x ?? (part === "name" ? 0 : 1), 0.5],
        active: false,
      });
    }
  }
}

const ctx = patch.load(REL);
patchRule(ctx);
patchRows(ctx);
patch.commit(ctx);
console.log("任务追踪栏静态态已烘进 QuestTracker.prefab（幂等）");
