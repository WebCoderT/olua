#!/usr/bin/env node
/**
 * 菜单行公共件生成器（#2061，设计稿 38 号 `.ctx-item`）
 *
 * 生成 `ui/prefabs/lib/MenuRow.prefab`：160×32 的透明行 —— root（MenuRow 组件 + Graphics + UITransform）
 * + icon / label / hint 三枚 TextLabel 实例。默认不画任何底色，悬停时由组件画一层金 / 朱红。
 *
 * ## 为什么不用 ToneButton
 *
 * 按钮有底有框、文案居中、有按压缩放；菜单行是**透明列表项** —— 只有悬停才染底、文字左对齐、
 * 左侧单字图标、右对齐小字。拿按钮当行，整份菜单就会变成「一列实心按钮」（#2058 实测问题）。
 *
 * 配色全部写成 MenuRow 的 @property（prefab 烘值），生成器只给尺寸与初始文字。
 *
 * 用法：node client/tools/gen-menu-row-prefab.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
const WIDTH = 160;
const HEIGHT = 32;
const PAD = 8;
const ICON_W = 14;
const ICON_GAP = 8;
const HINT_W = 40;

const b = new PrefabBuilder("MenuRow");
const root = b.node("MenuRow", null, {});
b.ui(root, WIDTH, HEIGHT);
// 悬停底色画在行自身（Graphics 在子件之前渲染，文字压在上面）
b.graphics(root);

const iconX = -WIDTH / 2 + PAD + ICON_W / 2;
const labelLeft = -WIDTH / 2 + PAD + ICON_W + ICON_GAP;
const labelW = WIDTH - PAD * 2 - ICON_W - ICON_GAP - HINT_W - ICON_GAP;

const icon = b.text("MenuRow_icon", root, {
  x: iconX,
  y: 0,
  w: ICON_W,
  h: 20,
  text: "用",
  fontSize: 12,
  color: T.gold[3],
  hAlign: 1, // CENTER
});
const label = b.text("MenuRow_label", root, {
  x: labelLeft + labelW / 2,
  y: 0,
  w: labelW,
  h: 20,
  text: "菜单项",
  fontSize: 13,
  color: T.text[2],
  hAlign: 0, // LEFT
});
const hint = b.text("MenuRow_hint", root, {
  x: WIDTH / 2 - PAD - HINT_W / 2,
  y: 0,
  w: HINT_W,
  h: 20,
  text: "",
  fontSize: 10,
  color: T.text[4],
  hAlign: 2, // RIGHT
});

b.custom(scriptType("ui/components/common/MenuRow.ts.meta"), root, {
  iconNode: { __id__: icon },
  labelNode: { __id__: label },
  hintNode: { __id__: hint },
});
console.log("written", b.finish("ui/prefabs/lib").path);
