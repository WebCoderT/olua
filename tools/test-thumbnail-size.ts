/**
 * 表格 / 列表缩略图的尺寸守点（#1720）
 *
 * 跑法：`node --experimental-strip-types tools/test-thumbnail-size.ts`
 * （也由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 守的是「缩略图别再被父容器压扁」这一件事。现场：`tableClass` 是
 * `w-full min-w-[720px]`，列宽走浏览器 **auto-layout**；为超宽行收列时，各列会被往
 * 「最小内容宽度」收。Tailwind preflight 给全局 `img` 的是
 *
 *   img, video { max-width: 100%; height: auto; }
 *
 * 带 `max-width: 100%` 的图片给不出最小宽度（能一路压到 0），于是「图」列被压到比
 * `size` 还窄，而组件写死的内联 `height: size` 还在 —— **宽度缩、高度不变 = 图标横向
 * 挤扁**，`object-contain` 也救不了（框本身就不是方的）。用户报的「表格滚动时图被压缩」
 * 就是它（滚动条一出现可用宽度变小，收列才开始）。
 *
 * 判据三条，都不是纯存在性检查 —— 老写法回潮任何一条就又由父容器说了算：
 * 1. `imgClass` 必须带 `max-w-none`（解除 preflight 的 100% 上限），且不许出现
 *    `max-w-full` / `w-full`；
 * 2. `<img>` 的宽高来自内联 `size`，不靠 CSS 宽度；
 * 3. 两个 canvas（图集首帧 / 帧动画）都按 `size` 上 `maxWidth / maxHeight` ——
 *    首帧还没画上来时 canvas 的默认内联尺寸是 300×150，宽表里会先把「图」列撑开、
 *    把邻居列挤窄（同一现场的另一半）。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

/** 读源码（路径相对仓库根，与其它 tools/test-*.ts 同口径） */
function source(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

/** 按「起始标记 → 结束标记」切一段（结束标记本身不含在结果里；找不到就整段返回） */
function slice(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  assert.ok(start >= 0, `切片起点不存在：${from}`);
  const rest = text.slice(start + from.length);
  const end = rest.indexOf(to);
  return end >= 0 ? rest.slice(0, end) : rest;
}

/** 取某段里第 n 个 `<canvas` 元素（从 `<canvas` 到 `/>`） */
function canvasAt(text: string, index = 0): string {
  let cursor = -1;
  for (let i = 0; i <= index; i += 1) {
    cursor = text.indexOf("<canvas", cursor + 1);
    assert.ok(cursor >= 0, `第 ${index + 1} 个 <canvas> 不存在`);
  }
  const end = text.indexOf("/>", cursor);
  assert.ok(end > cursor, "canvas 元素没有自闭合结尾");
  return text.slice(cursor, end);
}

const gameImage = source("admin/src/components/GameImage.tsx");
const frameAnimation = source("admin/src/components/FrameAnimation.tsx");
const gameIcon = slice(gameImage, "export function GameIcon(", "export type FirstFrame");
const gameFrame = slice(gameImage, "export function GameFrame(", "function FrameLightbox");
const animation = slice(frameAnimation, "export function FrameAnimation(", "function AnimationLightbox");

ok("imgClass 解除 preflight 的 max-width:100%（max-w-none）", () => {
  const match = gameImage.match(/const imgClass = "([^"]*)"/);
  assert.ok(match, "找不到 imgClass 常量（改结构了？守点要跟着搬）");
  const classes = match[1];
  assert.ok(classes.includes("max-w-none"), `imgClass 缺 max-w-none：${classes}`);
  assert.ok(!classes.includes("max-w-full"), `imgClass 不许出现 max-w-full：${classes}`);
  assert.ok(!/\bw-full\b/.test(classes), `imgClass 不许出现 w-full：${classes}`);
});

ok("GameIcon 的 <img> 宽高只由内联 size 给", () => {
  const img = slice(gameIcon, "<img", "/>");
  assert.ok(/style=\{\{\s*width: size,\s*height: size/.test(img), "<img> 没有内联 width/height = size");
  assert.ok(img.includes("max-w-none") || img.includes("{imgClass}"), "<img> 没吃到解除宽度上限的 imgClass");
});

ok("GameFrame 的画布按 size 上 maxWidth/maxHeight", () => {
  const canvas = canvasAt(gameFrame, 0);
  assert.ok(canvas.includes("maxWidth: size"), "画布没有 maxWidth: size（首帧未画时会撑开 300px）");
  assert.ok(canvas.includes("maxHeight: size"), "画布没有 maxHeight: size");
});

ok("FrameAnimation 的画布按 size 上 maxWidth/maxHeight", () => {
  const canvas = canvasAt(animation, 0);
  assert.ok(canvas.includes("maxWidth: size"), "帧动画画布没有 maxWidth: size");
  assert.ok(canvas.includes("maxHeight: size"), "帧动画画布没有 maxHeight: size");
});

ok("无图占位与懒挂载占位都自带宽高", () => {
  const noImage = slice(gameImage, "function NoImage(", "const imgClass");
  assert.ok(/style=\{\{\s*width: size,\s*height: size/.test(noImage), "NoImage 占位没有内联宽高");
  const placeholder = slice(animation, "ref={hostRef}", "const canvas");
  assert.ok(/style=\{\{\s*width: size,\s*height: size/.test(placeholder), "懒挂载占位没有内联宽高");
});

console.log(`\n${passed} 条通过`);
