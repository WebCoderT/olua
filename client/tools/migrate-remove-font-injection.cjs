#!/usr/bin env node
/**
 * 删除运行时字体注入的所有调用点（幂等）
 *
 * #1679 起字体已烘进 TextLabel.prefab 的每个 Label，#1907 移除 UiHelper 的注入机制。
 * 本脚本清掉 40+ 处 `getComponentsInChildren(Label).forEach(applyDefaultFont)`、
 * 三个场景的 `watchDefaultFont(this.node)`、LayerManager 的 `watchDefaultFont(child)`，
 * 以及删完后不再使用的 `Label` / `UiHelper` import。
 *
 * 只删这几类固定形态；遇到别的写法会保留并在末尾报告，避免误删业务代码。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../assets");

// 要整行删除的调用（正则，锚定行内容）
const DROP_LINE = [
  /^\s*this\.getComponentsInChildren\(Label\)\.forEach\(\(label\)\s*=>\s*UiHelper\.applyDefaultFont\(label\)\);\s*$/,
  /^\s*(?:this\.node|node|root)\.getComponentsInChildren\(Label\)\.forEach\(\(label\)\s*=>\s*UiHelper\.applyDefaultFont\(label\)\);\s*$/,
  /^\s*(?:this\.node|root|node)\.getComponentsInChildren\(Label\)\.forEach\(\(label\)\s*=>\s*UiHelper\.applyDefaultFont\(label\)\);\s*$/,
  /^\s*(?:if\s*\([^)]*\)\s*)?UiHelper\.applyDefaultFont\(this\.emptyTip\);\s*$/,
  /^\s*(?:if\s*\([^)]*\)\s*)?UiHelper\.applyDefaultFont\(label\);\s*$/,
  /^\s*UiHelper\.watchDefaultFont\(this\.node\);\s*$/,
  /^\s*UiHelper\.watchDefaultFont\(child\);\s*$/,
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 从 import 语句里移除一个标识符，若该 import 变空则整行删除 */
function removeImport(source, name) {
  // 匹配 import { ... } from "..."（可跨行）
  return source.replace(/import\s*\{([\s\S]*?)\}\s*from\s*(["'][^"']+["'])\s*;/g, (whole, body, mod) => {
    const parts = body.split(",");
    const kept = parts.filter((p) => p.trim() !== name && p.trim() !== "");
    if (kept.length === parts.filter((p) => p.trim() !== "").length) return whole; // 没动
    if (kept.length === 0) return ""; // 整个 import 删掉（连同换行由外层处理）
    return `import { ${kept.map((p) => p.trim()).join(", ")} } from ${mod};`;
  });
}

let changedFiles = 0;
let droppedLines = 0;
const leftovers = [];

for (const file of walk(ROOT)) {
  const raw = fs.readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const kept = [];
  let fileDropped = 0;

  for (const line of lines) {
    if (DROP_LINE.some((re) => re.test(line))) {
      fileDropped++;
      continue;
    }
    // 报告没被识别但仍含注入调用的残留
    if (/UiHelper\.(applyDefaultFont|applyDefaultFontTree|watchDefaultFont)/.test(line)) {
      leftovers.push(`${path.relative(ROOT, file)}: ${line.trim()}`);
    }
    kept.push(line);
  }

  if (!fileDropped) continue;

  let body = kept.join(eol);

  // 删掉注入调用后，Label / UiHelper 可能不再被使用 → 清 import
  // 判断"正文"（去掉 import 段）里是否还出现该标识符
  const withoutImports = body.replace(/import\s*\{[\s\S]*?\}\s*from\s*["'][^"']+["']\s*;/g, "");
  for (const name of ["Label", "UiHelper"]) {
    const stillUsed = new RegExp(`\\b${name}\\b`).test(withoutImports);
    if (!stillUsed) body = removeImport(body, name);
  }

  // removeImport 删空 import 后可能留下空行，压缩连续 2+ 空行
  body = body.replace(new RegExp(`(${eol}){3,}`, "g"), eol + eol);

  fs.writeFileSync(file, body, "utf8");
  changedFiles++;
  droppedLines += fileDropped;
  console.log(`  改 ${path.relative(ROOT, file)}: -${fileDropped} 行`);
}

console.log(`完成：${changedFiles} 个文件，删除 ${droppedLines} 行注入调用`);
if (leftovers.length) {
  console.log("⚠ 未识别的残留调用（需人工确认）：");
  leftovers.forEach((l) => console.log("  " + l));
}
