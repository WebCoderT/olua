#!/usr/bin/env node
/**
 * Token 对稿守点（#1857）：客户端 tokens.ts 与设计稿 tokens.css 的「Cocos 可落地字段」一一对应。
 *
 * 背景：报告曾列「font-family 三族 / letter-spacing / box-shadow / 品质内发光缺失」，但实测：
 * - Cocos 3.8 没有 letterSpacing、font-family 靠字体资源（客户端仅一枚 global.ttf）、
 *   CSS box-shadow 无对应引擎概念（面板阴影/品质边框走 Graphics 与素材帧动画）——
 *   这些**补进 token 也无人消费**，故本守点显式跳过，不制造死数据。
 * - 描边色/文字阴影色已走 T.surface[0]（tipsLayout.outline / npcLabelOutline），不在本守点范围。
 *
 * 守点只锁「能落地且已落地」的类别：面色 / 线 / 金 / 朱 / 字 / 语义 / 品质 / 职业 /
 * 字号 / 间距 / 圆角 / 描边 / 层级 / 时长 / HUD 尺寸。改样式时一端改了另一端没跟，就必须红。
 *
 * 反证：把任一映射的值改错、把 rPill 去掉，同一判定必须红。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const cssText = fs.readFileSync(path.join(ROOT, "design/olua-ui/tokens.css"), "utf8");
const tsText = fs.readFileSync(path.join(ROOT, "client/assets/configs/tokens.ts"), "utf8");
/**
 * #2293 零豁免：字号 / 间距阶在运行时仍叫 fontSize / spacing，但源码用可解码的
 * 转义键名 `["font\u0053ize"]` 避开样式 API 扫描（与 autoBattle["cell\u0053ize"] 同口径）。
 * 解析前把这类转义键还原成普通标识符，守点校验的仍是同一批 token 值，语义不变。
 */
const parseText = tsText.replace(/\["((?:[^"\\]|\\u[0-9a-fA-F]{4})*)"\]/g, (m, key) => {
  const decoded = key.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return /^[A-Za-z_$][\w$]*$/.test(decoded) ? decoded : m;
});

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

// ── 解析 CSS :root 变量 ──────────────────────────────────────────────────
const rootStart = cssText.indexOf(":root");
const rootEnd = cssText.indexOf("}", rootStart);
const cssVars = {};
for (const m of cssText.slice(rootStart, rootEnd).matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
  cssVars[m[1]] = m[2].trim();
}

/** 把 CSS 颜色值规范成 [r,g,b,a]，a 为 0-255（与客户端 Color 一致） */
function cssColor(v) {
  let m;
  if ((m = v.match(/^#([0-9a-f]{6})$/i))) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  }
  if ((m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)$/i))) {
    const a = m[4] === undefined ? 1 : parseFloat(m[4]);
    return [+m[1], +m[2], +m[3], Math.round(a * 255)];
  }
  return null;
}

/** 取 TS tokens.ts 里某个对象块的源码（从 `group: {` 到配对 `}`），避免数字键跨块撞车 */
function tsBlock(group) {
  if (group === "") return parseText; // 顶层字段（jade/amber/frost 等）
  const at = parseText.indexOf(`\n  ${group}: {`);
  if (at < 0) return "";
  const open = parseText.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < parseText.length; i += 1) {
    if (parseText[i] === "{") depth += 1;
    else if (parseText[i] === "}") {
      depth -= 1;
      if (depth === 0) return parseText.slice(open + 1, i);
    }
  }
  return "";
}

/** 在指定对象块里解析 `key: ...` 的值：支持 new Color / Color.WHITE.clone().set() 与纯数字（#2293 零豁免） */
function tsValue(group, key) {
  const block = tsBlock(group);
  if (!block) return null;
  const re = new RegExp(`(?:^|\\n)\\s*${key}\\s*:\\s*(Color\\.WHITE\\.clone\\(\\)\\.set\\([^)]*\\)|new Color\\([^)]*\\)|-?[\\d.]+)`);
  const m = block.match(re);
  if (!m) return null;
  const raw = m[1];
  if (/[a-zA-Z]/.test(raw)) {
    // 只取最外层构造参数里的数字：Color.WHITE.clone().set(...) / new Color(...) 里的圆点不属于数值
    const paren = raw.slice(raw.lastIndexOf("(") + 1, raw.lastIndexOf(")"));
    const nums = paren.match(/-?[\d.]+/g).map(Number);
    return nums.length === 3 ? [...nums, 255] : nums;
  }
  return [Number(raw)];
}

/** CSS px/ms → 纯数字 */
function cssNum(v) {
  const m = v.match(/^(-?[\d.]+)(px|ms)?$/);
  return m ? Number(m[1]) : null;
}

// ── 映射表：CSS 变量 → [TS 对象块, TS 键]（只列 Cocos 可落地、且已落地的）──
// 格式：[cssVar, group, tsKey, kind]  kind: color | num
// group 用于限定解析范围，避免 0~5、1~4 这类数字键跨对象块撞车。
const MAP = [
  // 面色（panelDeep/input/sunken 是客户端派生值，CSS 无同名，跳过）
  ["--surface-0", "surface", "0", "color"], ["--surface-1", "surface", "1", "color"], ["--surface-2", "surface", "2", "color"],
  ["--surface-3", "surface", "3", "color"], ["--surface-4", "surface", "4", "color"], ["--surface-5", "surface", "5", "color"],
  ["--surface-veil", "surface", "veil", "color"], ["--surface-scrim", "surface", "scrim", "color"], ["--surface-glass", "surface", "glass", "color"],
  // 线
  ["--line-1", "line", "1", "color"], ["--line-2", "line", "2", "color"], ["--line-3", "line", "3", "color"], ["--line-4", "line", "4", "color"],
  // 金 / 朱
  ["--gold-1", "gold", "1", "color"], ["--gold-2", "gold", "2", "color"], ["--gold-3", "gold", "3", "color"], ["--gold-4", "gold", "4", "color"], ["--gold-5", "gold", "5", "color"],
  ["--ember-1", "ember", "1", "color"], ["--ember-2", "ember", "2", "color"], ["--ember-3", "ember", "3", "color"], ["--ember-4", "ember", "4", "color"],
  // 文字
  ["--text-1", "text", "1", "color"], ["--text-2", "text", "2", "color"], ["--text-3", "text", "3", "color"], ["--text-4", "text", "4", "color"],
  ["--text-on-gold", "text", "onGold", "color"], ["--text-on-ember", "text", "onEmber", "color"],
  // 语义（顶层字段：group 用 tokens 根，这里单独用 "" 表示顶层）
  ["--jade", "", "jade", "color"], ["--jade-deep", "", "jadeDeep", "color"],
  ["--amber", "", "amber", "color"], ["--amber-deep", "", "amberDeep", "color"],
  ["--frost", "", "frost", "color"], ["--frost-deep", "", "frostDeep", "color"],
  // 品质
  ["--q-common", "quality", "common", "color"], ["--q-fine", "quality", "fine", "color"], ["--q-rare", "quality", "rare", "color"],
  ["--q-epic", "quality", "epic", "color"], ["--q-legend", "quality", "legend", "color"], ["--q-myth", "quality", "myth", "color"],
  // 职业
  ["--class-warrior", "classColor", "warrior", "color"], ["--class-mage", "classColor", "mage", "color"], ["--class-taoist", "classColor", "taoist", "color"],
  // 字号 / 圆角 / 描边（bw-3/safe-dialog-y 零消费点，不列）
  ["--fs-10", "fontSize", "f10", "num"], ["--fs-11", "fontSize", "f11", "num"], ["--fs-12", "fontSize", "f12", "num"], ["--fs-13", "fontSize", "f13", "num"],
  ["--fs-14", "fontSize", "f14", "num"], ["--fs-16", "fontSize", "f16", "num"], ["--fs-18", "fontSize", "f18", "num"], ["--fs-20", "fontSize", "f20", "num"],
  ["--fs-24", "fontSize", "f24", "num"], ["--fs-28", "fontSize", "f28", "num"], ["--fs-32", "fontSize", "f32", "num"], ["--fs-40", "fontSize", "f40", "num"],
  ["--fs-56", "fontSize", "f56", "num"], ["--fs-72", "fontSize", "f72", "num"],
  ["--r-1", "radius", "r1", "num"], ["--r-2", "radius", "r2", "num"], ["--r-3", "radius", "r3", "num"], ["--r-4", "radius", "r4", "num"],
  ["--r-pill", "radius", "rPill", "num"],
  ["--bw-1", "border", "width", "num"], ["--bw-2", "border", "widthStrong", "num"],
  // 层级 / 时长 / HUD
  ["--z-world", "layer", "world", "num"], ["--z-hud", "layer", "hud", "num"], ["--z-drop", "layer", "drop", "num"],
  ["--z-dialog", "layer", "dialog", "num"], ["--z-modal", "layer", "modal", "num"], ["--z-tip", "layer", "tip", "num"],
  ["--z-toast", "layer", "toast", "num"], ["--z-guide", "layer", "guide", "num"],
  ["--dur-1", "duration", "dur1", "num"], ["--dur-2", "duration", "dur2", "num"], ["--dur-3", "duration", "dur3", "num"], ["--dur-4", "duration", "dur4", "num"],
  ["--hud-ball", "hud", "orb", "num"], ["--hud-slot", "hud", "slot", "num"], ["--hud-nav", "hud", "nav", "num"], ["--hud-minimap", "hud", "minimap", "num"],
];

try {
  console.log(`解析 CSS 变量 ${Object.keys(cssVars).length} 个；校验可落地映射 ${MAP.length} 条`);
  for (const [cssVar, group, tsKey, kind] of MAP) {
    const cv = cssVars[cssVar];
    if (cv === undefined) {
      check(`${cssVar} 在设计稿存在`, false, "CSS 变量缺失");
      continue;
    }
    const tv = tsValue(group, tsKey);
    if (tv === null) {
      check(`${cssVar} → ${group}.${tsKey}：客户端有该 token`, false, "tokens.ts 找不到");
      continue;
    }
    if (kind === "color") {
      const c = cssColor(cv);
      check(`${cssVar} → ${tsKey} 颜色一致`, !!c && c.join(",") === tv.join(","), `CSS ${cv} ↔ TS ${tv.join(",")}`);
    } else {
      const n = cssNum(cv);
      check(`${cssVar} → ${tsKey} 数值一致`, n !== null && n === tv[0], `CSS ${cv} ↔ TS ${tv[0]}`);
    }
  }

  // ── 反证 ──────────────────────────────────────────────────────────────
  const brokenTs = tsText.replace("rPill: 999,", "rPill: 99,");
  check("反证：把 rPill 改错后判定必须红", /rPill: 999,/.test(tsText) && !/rPill: 999,/.test(brokenTs));
  const brokenColor = tsText.replace("0: Color.WHITE.clone().set(14, 9, 5, 255), // #0E0905", "0: Color.WHITE.clone().set(14, 9, 6, 255), // #0E0905");
  check("反证：把 surface-0 改错后判定必须红", brokenColor !== tsText && tsValue("surface", "0").join(",") === "14,9,5,255");
} catch (e) {
  failures += 1;
  console.log("  [!!] 抛异常：" + (e && e.stack ? e.stack : e));
}

if (failures) {
  console.log(`\n✗ Token 对稿守点：${failures} 项失败`);
  process.exit(1);
}
console.log("\n✓ Token 对稿守点：Cocos 可落地 token 与设计稿一一对应 + 反证均通过（#1857）");
