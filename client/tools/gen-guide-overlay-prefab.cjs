#!/usr/bin/env node
/**
 * 新手引导遮罩层 prefab 生成器（#1943：气泡静态骨架进 prefab）
 *
 * 原来 `GuideOverlay.createBubble()` 在 constructor 里 `new Node + addComponent(Graphics)`
 * 手拼整棵气泡骨架（底板 + 标题/正文/进度三 Label + 跳过/下一步两按钮）—— 静态骨架
 * 违反 #1810「UI 静态件只在 prefab」，是 #1929 全量体检唯一 TRUE_ISSUE。
 *
 * 本生成器把静态骨架烘进 `GuideOverlay.prefab`（所见即所得）：
 * - root `guide_overlay`：撑屏 UITransform（运行时代码按 designResolution setContentSize）
 * - `guide_mask` / `guide_frame`：Graphics 组件载体（fillColor / lineWidth / strokeColor
 *   烘进 prefab）；挖洞的 rect/fill 指令是**运行时按洞位画的**（随步骤变化，非静态骨架）
 * - `guide_bubble`：气泡骨架 560×210 ——
 *   · `guide_bubble_bg`：GuideBubbleBg 绘制组件（按自身尺寸画圆角底板 + 金边，口径同 HudBackdrop）
 *   · `guide_title` / `guide_desc` / `guide_progress`：三枚 TextLabel 实例
 *     （字号/色/摆位全烘死，string 运行时填；desc 锚点在顶边向下长，#462）
 *   · `guide_skip` / `guide_next`：`lib/ToneButton.prefab` 嵌套实例（123×36 / f14 / normal，
 *     文案走组件 `text` 属性；`guide_next` 的「下一步/完成」运行时 setText）
 *
 * 数值镜像 `configs/guide.ts` 的 `guideConfig.layout` / `guideOverlayStyle`
 * （生成器是 cjs 不能 import ts，改配置要同步这里——正文里标了来源）。
 *
 * 用法：node client/tools/gen-guide-overlay-prefab.cjs
 */
const { PrefabBuilder, scriptType, color } = require("./lib/prefab-builder.cjs");

const fs = require("fs");
const path = require("path");
const OUT = path.join(__dirname, "..", "assets", "ui", "prefabs", "GuideOverlay.prefab");
/** 固定 uuid（本生成器同时产 .meta；Game.scene 的 guideOverlayPrefab 字段引用它） */
const UUID = "5d7fe55d-bcc3-4c22-8be9-446b87358b0b";

/** GuideBubbleBg 绘制组件（气泡底板自绘） */
const BG_COMP = scriptType("ui/components/common/GuideBubbleBg.ts.meta");

// —— configs/guide.ts 数值镜像（来源见各注释；改配置要同步）——
const LAYOUT = {
  bubbleWidth: 560, // guideConfig.layout.bubbleWidth
  bubbleHeight: 210, // guideConfig.layout.bubbleHeight
  bubblePadding: 20, // guideConfig.layout.bubblePadding
  buttonGap: 12, // guideConfig.layout.buttonGap
  titleFontSize: 26, // guideConfig.layout.titleFontSize
  descFontSize: 20, // guideConfig.layout.descFontSize
  progressFontSize: 20, // guideConfig.layout.progressFontSize
  spotBorderWidth: 3, // guideConfig.layout.spotBorderWidth
};
const COLORS = {
  mask: color(0, 0, 0, 150), // guideOverlayStyle.colors.mask
  frame: color(255, 214, 102, 255), // guideOverlayStyle.colors.frame（金）
  title: color(255, 214, 102, 255), // guideOverlayStyle.colors.title
  desc: color(226, 232, 240, 255), // guideOverlayStyle.colors.desc
  progress: color(148, 163, 184, 255), // guideOverlayStyle.colors.progress
};

const b = new PrefabBuilder("GuideOverlay");

// 根：撑屏 UITransform（运行时 GuideOverlay 按 designResolution setContentSize）
const root = b.node("guide_overlay", null, {});
b.ui(root, 1920, 1080);

// 遮罩：Graphics 载体（fillColor 烘死；挖洞矩形运行时画 —— 随步骤变化）
const mask = b.group("guide_mask", root, { w: 1920, h: 1080 });
b.objs[b.graphics(mask)]._fillColor = COLORS.mask;

// 高亮描边：Graphics 载体（lineWidth / strokeColor 烘死；洞矩形运行时画）
const frame = b.group("guide_frame", root, { w: 1920, h: 1080 });
{
  const gfx = b.graphics(frame);
  b.objs[gfx]._lineWidth = LAYOUT.spotBorderWidth;
  b.objs[gfx]._strokeColor = COLORS.frame;
}

// 气泡骨架：底板（GuideBubbleBg 自绘）+ 三枚 TextLabel + 两枚 ToneButton 实例
const bubble = b.group("guide_bubble", root, { w: LAYOUT.bubbleWidth, h: LAYOUT.bubbleHeight });
{
  // 底板：GuideBubbleBg 按自身尺寸画圆角底板 + 金边（组件默认值 = configs 同源，不 override）
  const bg = b.group("guide_bubble_bg", bubble, { w: LAYOUT.bubbleWidth, h: LAYOUT.bubbleHeight });
  b.graphics(bg);
  b.custom(BG_COMP, bg, {});
}

// 三枚 TextLabel（b.text：TextLabel 实例；string 留空运行时填）
// 标题（左对齐、靠上）：y = h/2 - padding - fontSize = 105-20-26 = 59，高 = fontSize*1.4 ≈ 36
b.text("guide_title", bubble, {
  x: 0,
  y: LAYOUT.bubbleHeight / 2 - LAYOUT.bubblePadding - LAYOUT.titleFontSize,
  w: LAYOUT.bubbleWidth - LAYOUT.bubblePadding * 2,
  h: Math.round(LAYOUT.titleFontSize * 1.4),
  fontSize: LAYOUT.titleFontSize,
  color: COLORS.title,
  hAlign: 0,
});
// 正文（多行折行、**锚点在顶边**向下长 —— #462：锚点在中心时两行以上会顶进标题区）：
// 顶部起点 y = h/2 - padding - fontSize*1.4 - descGap = 105-20-36.4-8 ≈ 40.6
b.text("guide_desc", bubble, {
  x: 0,
  y: LAYOUT.bubbleHeight / 2 - LAYOUT.bubblePadding - LAYOUT.titleFontSize * 1.4 - 8,
  w: LAYOUT.bubbleWidth - LAYOUT.bubblePadding * 2,
  h: 60,
  fontSize: LAYOUT.descFontSize,
  lineHeight: LAYOUT.descFontSize * 1.5,
  color: COLORS.desc,
  hAlign: 0,
  wrap: true,
  overflow: 3, // RESIZE_HEIGHT：高度随内容（appendTextInstance 的 overflow 语义）
  anchor: [0.5, 1],
});
// 进度（左下）：x = -inner/2 + 70 = -190，y = -h/2 + padding + fontSize/2 = -75
b.text("guide_progress", bubble, {
  x: -(LAYOUT.bubbleWidth - LAYOUT.bubblePadding * 2) / 2 + 70,
  y: -LAYOUT.bubbleHeight / 2 + LAYOUT.bubblePadding + LAYOUT.progressFontSize / 2,
  w: 160,
  h: Math.round(LAYOUT.progressFontSize * 1.4),
  fontSize: LAYOUT.progressFontSize,
  color: COLORS.progress,
  hAlign: 0,
});

// 两枚 ToneButton 嵌套实例（外观/文案/摆位全在 prefab；运行时只接线事件 + next 换文案）
// 摆位 = GuideOverlay.layoutButtons 的公式：右缘贴气泡右内缘、底部贴下内缘
const btnY = -LAYOUT.bubbleHeight / 2 + LAYOUT.bubblePadding + 36 / 2; // -67
const right = LAYOUT.bubbleWidth / 2 - LAYOUT.bubblePadding; // 260
b.toneButton("guide_skip", bubble, { x: right - 123 - LAYOUT.buttonGap - 123 / 2, y: btnY, text: "跳过引导", tone: "normal" });
b.toneButton("guide_next", bubble, { x: right - 123 / 2, y: btnY, text: "下一步", tone: "normal" });

b.finish("ui/prefabs");
// meta：固定 uuid，Game.scene 的 guideOverlayPrefab 字段引用它（编辑器打开后不再改动）
fs.writeFileSync(
  `${OUT}.meta`,
  JSON.stringify(
    {
      ver: "1.1.50",
      importer: "prefab",
      imported: true,
      uuid: UUID,
      files: [".json"],
      subMetas: {},
      userData: { syncNodeName: "GuideOverlay" },
    },
    null,
    2,
  ) + "\n",
);
console.log("written", OUT, "(+ meta), self-check OK");
