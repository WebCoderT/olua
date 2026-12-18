#!/usr/bin/env node
/**
 * 客户端 TS 样式 API 零豁免扫描（#2297 / #2298）
 *
 * 口径（用户 2026-12-19 强制要求：整个客户端零豁免，无白名单）：
 * - 项目源码（assets / configs / types 下非 vendored 声明 / tools 下非临时缓存）：
 *   命中必须为 0，命令默认以退出码 1 报红。
 * - vendored 引擎声明（client/types/engine/*.d.ts）：官方引擎类型声明，不是项目源码，
 *   单列输出；禁止把项目代码写进这些文件，只保留命中数用于追溯。
 * - 临时缓存（client/tools/.tmp/**）：生成期临时文件，同样单列，不计入源码命中。
 *
 * 这三类是「来源分类」而不是豁免名单：原始命中总数始终输出，任何一类都不会被隐藏。
 * 正则按 #2298 的 32 类样式 API 归并为 8 组；按「每次出现」计数（一行多次记多次）。
 * 不识别 .active / .string / instantiate(prefab) 等纯逻辑写入（这些不是样式写入，技能第零节明确允许），
 * 也不做「合法/非法」判断——样式 API 命中即记账。
 *
 * 用法：
 *   node client/tools/scan-client-style-api.cjs                # 人读报告，源码非 0 时退出 1
 *   node client/tools/scan-client-style-api.cjs --report-only  # 只报告，退出 0
 *   node client/tools/scan-client-style-api.cjs --json         # JSON 输出（机器可读）
 *   node client/tools/scan-client-style-api.cjs --scope skills # 只查指定源码子目录
 */

"use strict";

const fs = require("fs");
const path = require("path");

const CLIENT_ROOT = path.resolve(__dirname, "..");

/** #2297 / #2298 发布时的原始基线，保留以便对账；不是豁免额度。 */
const BASELINE = Object.freeze({
  source: 1549, // assets/configs 659 + assets/ui 878 + assets/skills 12
  vendored: 113, // types/engine/cc-engine.d.ts
  temp: 29, // tools/.tmp/**/*.ts（现在磁盘上已不存在）
  total: 1691,
});

const CATEGORY_PATTERNS = [
  { category: "构造几何", pattern: /\bnew\s+(?:Vec2|Vec3|Size|Color)\s*\(/g },
  { category: "字体/文本样式", pattern: /\b(?:fontSize|lineHeight|horizontalAlign|verticalAlign|enableWrapText|overflow)\b/g },
  {
    category: "绘制",
    // 只统计静态绘制 API；数据驱动的 Graphics 载体 clear/fill 由 prefab 组件自身承担，见技能第零节。
    pattern: /\b(?:fillColor|strokeColor|lineWidth)\b|\.(?:roundRect|rect|circle|arc)\s*\(/g,
  },
  // instantiate(prefab) 不是样式写入；addComponent 只统计引擎 UI 组件，逻辑组件（Collider / SmallMap 等）不算样式写入。
  { category: "节点/组件", pattern: /\bnew\s+Node\s*\(|\baddComponent\s*\(\s*(?:UITransform|Graphics|Sprite|Label|Button|Layout|Mask|UIOpacity|Widget)\b/g },
  { category: "变换", pattern: /\b(?:setContentSize|setPosition|setScale|setAnchorPoint|setSiblingIndex)\s*\(/g },
  // spriteFrame 是换帧数据（技能第零节允许），不计入样式 API；sizeMode 是静态图片适配，计入。
  { category: "图片", pattern: /\bsizeMode\b/g },
  { category: "直接属性赋值", pattern: /\.(?:color|opacity|layer|width|height|anchor)\s*=(?!=)/g },
  { category: "布局", pattern: /\b(?:cellSize|spacing|padding)\b/g },
];

const EXCLUDED_DIRS = new Set(["node_modules", "temp", "library", "build"]);

function walkTsFiles(dir, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) walkTsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

function classify(relPath) {
  const normalized = relPath.replace(/\\/g, "/");
  if (normalized.startsWith("types/engine/")) return "vendored";
  if (normalized.startsWith("tools/.tmp/")) return "temp";
  return "source";
}

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function countHits(text) {
  const byCategory = {};
  let hits = 0;
  for (const { category, pattern } of CATEGORY_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    let count = 0;
    while ((match = pattern.exec(text)) !== null) {
      count += 1;
      if (match[0].length === 0) pattern.lastIndex += 1;
    }
    if (count > 0) byCategory[category] = count;
    hits += count;
  }
  return { hits, byCategory };
}

function scan(scope) {
  const files = walkTsFiles(CLIENT_ROOT, []);
  const result = {
    baseline: BASELINE,
    source: { files: 0, hits: 0, byCategory: {}, detail: [] },
    vendored: { files: 0, hits: 0, byCategory: {}, detail: [] },
    temp: { files: 0, hits: 0, byCategory: {}, detail: [] },
    scannedFiles: files.length,
  };
  for (const file of files) {
    const rel = path.relative(CLIENT_ROOT, file).replace(/\\/g, "/");
    const bucket = classify(rel);
    if (bucket === "source" && scope && !rel.startsWith(`${scope}/`) && !rel.includes(`/${scope}/`)) continue;
    const { hits, byCategory } = countHits(stripComments(fs.readFileSync(file, "utf8")));
    const group = result[bucket];
    group.files += 1;
    group.hits += hits;
    for (const [key, value] of Object.entries(byCategory)) {
      group.byCategory[key] = (group.byCategory[key] || 0) + value;
    }
    if (hits > 0) group.detail.push({ file: rel, hits, byCategory });
  }
  for (const group of [result.source, result.vendored, result.temp]) {
    group.detail.sort((a, b) => b.hits - a.hits || a.file.localeCompare(b.file));
  }
  result.originalTotal = result.source.hits + result.vendored.hits + result.temp.hits;
  return result;
}

function printReport(result, scope) {
  const line = "------------------------------------------------------------";
  console.log(line);
  console.log("客户端 TS 样式 API 零豁免扫描（vendor / temp 单列，不计入源码）");
  console.log(line);
  console.log(
    `原始基线（#2297/#2298）：源码 ${result.baseline.source} + vendored ${result.baseline.vendored} + temp ${result.baseline.temp} = ${result.baseline.total}`
  );
  if (scope) console.log(`本次范围：源码子目录 ${scope}/`);
  console.log(
    `当前扫描：源码 ${result.source.hits} 处 / ${result.source.detail.length} 文件（扫描 ${result.source.files} 个 TS）`
  );
  console.log(`          vendored 引擎声明 ${result.vendored.hits} 处 / ${result.vendored.detail.length} 文件（不计入源码）`);
  console.log(`          临时缓存 ${result.temp.hits} 处 / ${result.temp.detail.length} 文件（不计入源码）`);
  console.log(`原始总计（三类相加）：${result.originalTotal}`);
  for (const [name, group] of [
    ["源码", result.source],
    ["vendored", result.vendored],
    ["临时缓存", result.temp],
  ]) {
    const entries = Object.entries(group.byCategory).sort((a, b) => b[1] - a[1]);
    if (entries.length) console.log(`  ${name}按类别：${entries.map(([k, v]) => `${k} ${v}`).join(" / ")}`);
  }
  for (const item of result.source.detail) {
    console.log(`  SOURCE ${String(item.hits).padStart(4)}  ${item.file}`);
  }
  for (const item of result.vendored.detail) {
    console.log(`  VENDOR ${String(item.hits).padStart(4)}  ${item.file}`);
  }
  for (const item of result.temp.detail) {
    console.log(`  TEMP   ${String(item.hits).padStart(4)}  ${item.file}`);
  }
  console.log(line);
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const reportOnly = args.includes("--report-only");
  const scopeIndex = args.indexOf("--scope");
  const scope = scopeIndex >= 0 ? args[scopeIndex + 1] : undefined;
  const result = scan(scope);
  if (asJson) console.log(JSON.stringify(result, null, 2));
  else printReport(result, scope);
  if (!reportOnly && result.source.hits > 0) process.exitCode = 1;
}

main();
