#!/usr/bin/env node
/**
 * 原生 Windows 字体 face name 守点（#2211）
 *
 * Cocos 3.8 原生 Windows 用 GDI 画字：updateFont() 把 lfFaceName 设成「字体文件名
 * 去掉扩展名」= global，再 AddFontResource + CreateFontIndirectA。字体内部 face name
 * 必须与之一致，否则回退系统默认字体。编辑器/Web 走 @font-face 别名看不出来。
 *
 * 本守点直接读 TTF name table，要求：
 * - nameID 1（Family）在所有平台记录都是 global
 * - nameID 4（Full name）在所有平台记录都是 global
 * - 字体文件名保持 global.ttf（引擎据此派生 lfFaceName）
 * - 中文字符仍在（改 name 时不能毁掉 cmap）
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const FONT = path.join(ROOT, "assets/resources/font/global.ttf");

let pass = 0;
let fail = 0;
function check(name, cond, msg) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.error(`  ✗ ${name}${msg ? " — " + msg : ""}`);
  }
}

const PY = `
import sys
from fontTools.ttLib import TTFont
f = TTFont(sys.argv[1])
fams = [r.toUnicode() for r in f["name"].names if r.nameID == 1]
fulls = [r.toUnicode() for r in f["name"].names if r.nameID == 4]
cmap = f.getBestCmap()
print("FAMS=" + "|".join(sorted(set(fams))))
print("FULLS=" + "|".join(sorted(set(fulls))))
print("HAS_CN=" + str(0x4E2D in cmap and 0x80CC in cmap))
print("CMAP_N=" + str(len(cmap)))
`;

console.log("— 原生字体 face name 守点（#2211）—");
if (!fs.existsSync(FONT)) {
  console.error(`  ✗ 字体不存在: ${FONT}`);
  process.exit(1);
}
check("字体文件名是 global.ttf（引擎派生 lfFaceName 的依据）", path.basename(FONT) === "global.ttf");

let out;
try {
  out = execFileSync("python", ["-c", PY, FONT], { encoding: "utf8" });
} catch (e) {
  console.error("  ✗ 无法读取字体 name table（需 python + fonttools）: " + e.message);
  process.exit(1);
}
const kv = {};
for (const line of out.trim().split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i > 0) kv[line.slice(0, i)] = line.slice(i + 1);
}
const fams = (kv.FAMS || "").split("|").filter(Boolean);
const fulls = (kv.FULLS || "").split("|").filter(Boolean);

check("nameID 1（Family）所有记录都是 global", fams.length > 0 && fams.every((v) => v === "global"), `实际: ${fams.join(", ")}`);
check("nameID 4（Full name）所有记录都是 global", fulls.length > 0 && fulls.every((v) => v === "global"), `实际: ${fulls.join(", ")}`);
check("中文字符仍在（改 name 未毁 cmap）", kv.HAS_CN === "True");
check("cmap 字符数 > 5000（未被裁剪）", Number(kv.CMAP_N) > 5000, `实际: ${kv.CMAP_N}`);

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
