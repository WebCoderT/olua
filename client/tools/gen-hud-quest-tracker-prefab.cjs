#!/usr/bin/env node
/**
 * 任务追踪栏 prefab 生成器（#1632 批 4）
 *
 * 生成 `ui/prefabs/hud/QuestTracker.prefab`（330×116，锚点上对齐）：
 * 标题 / 计数 / 渐隐细线槽 / 「详」按钮 —— 任务行与溢出提示仍运行时生成（行数随任务变）。
 *
 * 几何抄 `configs/layout/hud.ts` 的 `questTrackerLayout`（坐标以标题行中心为参照，根锚点 (0.5, 1)）；
 * 细线是逐条 alpha 递减的矢量几何（Graphics 指令不进 prefab，#1572）→ 留同尺寸槽位，
 * 由 `QuestTrackerView.onLoad` 按槽位宽度现画。
 *
 * 用法：node client/tools/gen-hud-quest-tracker-prefab.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** `questTrackerLayout`：宽 330 / 标题行 20 / 最多 4 行 × 24 */
const LAYOUT = {
  width: 330,
  headHeight: 20,
  rowHeight: 24,
  maxRows: 4,
  title: { x: -145, y: -10, w: 50, h: 16, fontSize: 13, spacingX: 2 },
  count: { x: -113, y: -10, w: 60, h: 14, fontSize: 10 },
  rule: { x: 19, y: -10, w: 224, h: 1 },
  detail: { x: 153, y: -10, w: 24, h: 20, fontSize: 11 },
};

const b = new PrefabBuilder("QuestTracker");
const root = b.node("QuestTracker", null, {});
// 命中区口径同旧代码：宽 = 栏宽，高 = 标题行 + 最多 maxRows 行，锚点上对齐（行从标题行往下排）
b.ui(root, LAYOUT.width, LAYOUT.headHeight + LAYOUT.rowHeight * LAYOUT.maxRows, [0.5, 1]);

const title = b.label("QuestHeadTitle", root, {
  x: LAYOUT.title.x,
  y: LAYOUT.title.y,
  w: LAYOUT.title.w,
  h: LAYOUT.title.h,
  text: "任务",
  fontSize: LAYOUT.title.fontSize,
  color: T.gold[4],
  hAlign: 0,
});
b.objs[b.compIdOf(title, "cc.Label")]._spacingX = LAYOUT.title.spacingX;
const count = b.label("QuestHeadCount", root, {
  x: LAYOUT.count.x,
  y: LAYOUT.count.y,
  w: LAYOUT.count.w,
  h: LAYOUT.count.h,
  text: "0 / 0",
  fontSize: LAYOUT.count.fontSize,
  color: T.text[4],
  hAlign: 0,
});
// 渐隐细线槽：只有尺寸，12 条 alpha 递减的填充由视图组件 onLoad 现画
const rule = b.group("QuestHeadRule", root, { x: LAYOUT.rule.x, y: LAYOUT.rule.y, w: LAYOUT.rule.w, h: LAYOUT.rule.h });
// 「详」按钮（ToneButton 载体：金框小键，点击直达任务详情弹窗）
const detail = b.toneButton("QuestDetailButton", root, {
  x: LAYOUT.detail.x,
  y: LAYOUT.detail.y,
  w: LAYOUT.detail.w,
  h: LAYOUT.detail.h,
  text: "详",
  fontSize: LAYOUT.detail.fontSize,
  tone: "gold",
});

b.custom(scriptType("ui/components/hud/QuestTrackerView.ts.meta"), root, {
  titleLabel: { __id__: b.compIdOf(title, "cc.Label") },
  countLabel: { __id__: b.compIdOf(count, "cc.Label") },
  rule: { __id__: rule },
  detail: { __id__: detail.node },
});

const result = b.finish("ui/prefabs/hud");
console.log(`${result.path}  节点 ${result.nodes} / 组件 ${result.components} / objects ${result.objects}`);
