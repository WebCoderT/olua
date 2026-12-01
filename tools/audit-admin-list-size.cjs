#!/usr/bin/env node
/**
 * 管理端列表请求的「每页条数」审计（静态扫描 `admin/src`，不参与构建）
 *
 * 为什么要有它：服务端 `PageQueryDto` 的 `size` 上限是 **100**（`@Max(100)`）。写大了
 * 不是「多拉几条」，是**整页 400** —— 前端 catch 到的是一个普通请求失败，页面上只剩
 * 「读取失败」，很难联想到罪魁祸首是一个写大的数字。这类事故已经发生过两次：
 *
 * - `e2e` 里列表断言写 `size=200` → 整页 400 → 后面一串断言「凭空红」；
 * - 状态页「关联特效」下拉报「特效库读取失败」（#1693）：`effect-library.ts` 从技能页
 *   抄来 `size: 200`，注释还写着「接口上限」。
 *
 * 扫描口径：只看 `.list(` 调用括号里的 `size:` 字面量 —— 注释里提到的数字、组件自己的
 * `size` 属性（按钮尺寸等）都不算。假 FAIL 会让人学会无视审计，所以宁可漏也不误报。
 *
 * 用法：node tools/audit-admin-list-size.cjs
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../admin/src");
const LIMIT = 100;

/** 收集 admin/src 下的 .ts / .tsx */
function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** 取 `(` 起到配对 `)` 之间的实参文本（嵌套括号 / 对象 / 字符串都按深度走） */
function callArgs(source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  return "";
}

/** 行号（从 1 开始），报错时给人看的 */
function lineOf(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (source[i] === "\n") line += 1;
  return line;
}

const findings = [];
let calls = 0;

for (const file of walk(ROOT)) {
  const source = fs.readFileSync(file, "utf8");
  const relative = path.relative(path.resolve(__dirname, ".."), file);
  const pattern = /\.list\s*\(/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const args = callArgs(source, match.index + match[0].length - 1);
    calls += 1;
    const sizePattern = /\bsize:\s*(\d+)/g;
    let sizeMatch;
    while ((sizeMatch = sizePattern.exec(args)) !== null) {
      const size = Number(sizeMatch[1]);
      if (size < 1 || size > LIMIT) {
        findings.push({
          file: relative,
          line: lineOf(source, match.index),
          size,
        });
      }
    }
  }
}

if (findings.length === 0) {
  console.log(`PASS：${calls} 处 .list( 调用的 size 都在 1~${LIMIT}（PageQueryDto 上限）`);
  process.exit(0);
}

console.log(`FAIL：${findings.length} 处列表请求的 size 越过 1~${LIMIT}（整页 400，页面只会显示「读取失败」）`);
for (const item of findings) {
  console.log(`  ${item.file}:${item.line}  size: ${item.size}`);
}
console.log("");
console.log("改法：单页取 100（抽成 PAGE_SIZE 常量），要全量就翻页（按 total 判据），别把数字写大。");
process.exit(1);
