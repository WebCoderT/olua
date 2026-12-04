#!/usr/bin/env node
/**
 * 文字基础 prefab（#1676）—— `ui/prefabs/lib/TextLabel.prefab`
 *
 * 全项目 UI prefab 里的**每一处文字**都是这份 prefab 的嵌套实例：
 * 文案 / 字号 / 行高 / 颜色 / 对齐 / 尺寸 / 位置走 override，**字体由本体提供**。
 *
 * 为什么字体要烘在本体里而不是逐实例 override：
 * - 全仓 180 条既有 override 里**没有一条**资源引用（`{__uuid__}`）—— 这条路径没有先例，
 *   不敢赌编辑器 / 运行时都认；而 prefab 本体引用资源是标准行为（SpriteFrame 一直这么用）。
 * - 烘在本体里 = 「换字体只改这一个文件」真正成立：`resources/font/global.ttf` 换掉、
 *   reimport 之后 uuid 不变（资源名固定 `font/global`，#1641），所有实例自动跟着变。
 *
 * 为什么 `_isSystemFontUsed` 必须 false：ttf 的 `_font` 非空时 Cocos 仍会看这个开关，
 * 留着 true 就会继续用系统字体（`_font` 白写）。
 *
 * 用法：node client/tools/gen-text-label-prefab.cjs
 */
const { PrefabBuilder, metaOf, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;

/** 全局字体：`resources/font/global.ttf`（`.gitignore` 只放行 `resources/font/` 这一棵，#1641） */
const FONT_UUID = metaOf("resources/font/global.ttf.meta").uuid;

/** 本体缺省框：实例都会 override 成自己的尺寸，这里只给编辑器里直接拖出来能看见的占位 */
const DEFAULT_W = 200;
const DEFAULT_H = 24;
/** 缺省字号 = `configs/tokens.ts（#1909 迁入）` 的 `fontSize.f14`（弹窗标题 / 行主文字，用得最多的一档） */
const DEFAULT_FONT_SIZE = 14;

function build() {
  const b = new PrefabBuilder("TextLabel");
  b.label("TextLabel", null, {
    w: DEFAULT_W,
    h: DEFAULT_H,
    fontSize: DEFAULT_FONT_SIZE,
    lineHeight: DEFAULT_H,
    overflow: 1, // CLAMP：文字被裁到框内（`UiHelper.createLabel` 的默认口径）
    hAlign: 1, // CENTER
    vAlign: 1, // CENTER
    color: T.text[1],
    font: FONT_UUID,
  });
  return b;
}

if (require.main === module) {
  console.log("written", build().finish("ui/prefabs/lib").path);
}

module.exports = { build, FONT_UUID };
