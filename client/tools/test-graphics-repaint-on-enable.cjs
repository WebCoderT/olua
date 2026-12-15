#!/usr/bin/env node
/**
 * Graphics 重新激活重绘守点（#2204）
 *
 * 缓存复用弹窗（retainDialogOnClose=true：个人信息 / 背包 / 商城 / 抽奖 / 成长总览 …）
 * 关闭只 active=false、重开只 active=true，不重新 instantiate。底板 / 描边 / 格子 / 按钮底
 * 都是各组件用 Graphics 现画的；这些组件原来只在 onLoad 与「尺寸变化时的 update」里 repaint。
 * 原生 JSB 下 Graphics 在节点 active=false→true 时 onEnable 只换材质、不重建几何渲染数据，
 * 结果就是「第一次按钮打开有背景，之后快捷键 / 按钮打开都没背景」——技能 / 好友那些弹窗
 * retain=false，每次销毁重建走 onLoad，所以始终正常。
 *
 * 修复：每个 Graphics 绘制组件在 onEnable 里补一次幂等 repaint（clear + 重画）。
 * 本守点确保这批组件都保留这条重绘路径，防止回潮。只检验源码结构，不跑引擎、不比像素。
 *
 * 用法：node client/tools/test-graphics-repaint-on-enable.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const COMMON = path.join(ROOT, "assets/ui/components/common");

// 所有「用 Graphics 现画外观」的组件（缺少 onEnable 重绘就会在缓存弹窗复用后丢底板）
const DRAW_COMPONENTS = [
  "VectorPlate",
  "FillRect",
  "VerticalRule",
  "FillCircle",
  "RoundRect",
  "GlassPanel",
  "Card",
  "Badge",
  "Dot",
  "Slot",
  "ListRow",
  "ToneButton",
  "GuideBubbleBg",
  "HudBackdrop",
];

let failed = 0;
function check(ok, msg) {
  if (!ok) { failed++; console.error(`✗ ${msg}`); }
}

/** 取 protected onEnable() 方法体（到下一个同级方法或类尾） */
function methodBody(src, name) {
  const m = src.match(new RegExp(`(?:protected|public|private)\\s+${name}\\s*\\([^)]*\\)\\s*\\{`));
  if (!m) return null;
  const start = m.index + m[0].length;
  let depth = 1;
  let i = start;
  while (i < src.length && depth > 0) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") depth--;
    i++;
  }
  return src.slice(start, i - 1);
}

for (const name of DRAW_COMPONENTS) {
  const file = path.join(COMMON, `${name}.ts`);
  check(fs.existsSync(file), `${name}.ts 存在`);
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, "utf8");
  // 确实是 Graphics 绘制组件（不是误列的纯逻辑组件）
  check(/getComponent\(Graphics\)|addComponent\(Graphics\)|extends\s+\w*Graphics|bgGfx/.test(src), `${name} 确实用 Graphics 绘制`);
  // 有 onEnable 且在其中调 repaint
  const body = methodBody(src, "onEnable");
  check(body !== null, `${name} 定义了 onEnable（节点重新激活时重绘）`);
  check(body !== null && /this\.repaint\(\)/.test(body), `${name}.onEnable 调 this.repaint()`);
}

if (failed === 0) {
  console.log(`[graphics-repaint-on-enable] PASS (${DRAW_COMPONENTS.length} 个绘制组件)`);
} else {
  console.error(`[graphics-repaint-on-enable] FAIL (${failed})`);
  process.exitCode = 1;
}
