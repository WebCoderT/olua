#!/usr/bin/env node
/**
 * 原生 Windows 字体 face name 迁移（#2211）
 *
 * 根因：Cocos 3.8 原生 Windows 的 CanvasRenderingContext2DDelegate::updateFont()
 * 把 LOGFONT.lfFaceName 设成「字体文件名去掉扩展名」= global，再 AddFontResource
 * + CreateFontIndirectA。你的字体内部 face name 是「Kingnam Maiyuan Beta /
 * 荆南麦圆体」，与 global 对不上，GDI 找不到 → 回退系统默认字体。
 * 编辑器/Web 走 @font-face CSS 别名，不看内部 face name，所以只有原生包失效。
 *
 * 做法：把 global.ttf 的 name table 里 nameID 1（Family）/ 4（Full name）统一改成
 * global，与文件名一致。nameID 6（PostScript）等其余字段保持原样，字形/cmap 不动。
 *
 * 幂等：已改过则直接退出。此脚本用 Python fontTools（见 py 子过程），因为 TTF name
 * table 需要重建 checksum；纯 JS 调用 python3 -m fontTools 完成。
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const FONT = path.join(ROOT, "assets/resources/font/global.ttf");
const TARGET = "global";

const PY = `
import sys
from fontTools.ttLib import TTFont

path = sys.argv[1]
target = sys.argv[2]
font = TTFont(path)
name = font["name"]
changed = 0
for rec in name.names:
    if rec.nameID in (1, 4):
        val = target if isinstance(rec.string, str) else target.encode(rec.getEncoding())
        if rec.string != val:
            rec.string = val
            changed += 1
# 校验：至少有一条 Windows 英文/中文 nameID 1 命中 target
ok = any(r.nameID == 1 and r.toUnicode() == target for r in name.names)
if not ok:
    raise SystemExit("FATAL: 改名后 nameID 1 未命中 target")
font.save(path)
print("changed_records=%d" % changed)
`;

function main() {
  if (!fs.existsSync(FONT)) throw new Error(`字体不存在: ${FONT}`);
  const before = fs.readFileSync(FONT);
  // 先判断是否已是目标名：用 fontTools 读出 nameID 1
  const readPy = `
import sys
from fontTools.ttLib import TTFont
f = TTFont(sys.argv[1])
print("\\n".join(sorted(set(r.toUnicode() for r in f["name"].names if r.nameID == 1))))
`;
  let names;
  try {
    names = execFileSync("python", ["-c", readPy, FONT], { encoding: "utf8" }).trim();
  } catch (e) {
    throw new Error("读取字体 name table 失败，请确认 python + fonttools 已安装: " + e.message);
  }
  if (names === TARGET) {
    console.log(`✓ global.ttf face name 已是 ${TARGET}，无需改动（幂等）`);
    return;
  }
  console.log(`当前 nameID 1: [${names.replace(/\n/g, ", ")}] → 改为 ${TARGET}`);
  const out = execFileSync("python", ["-c", PY, FONT, TARGET], { encoding: "utf8" });
  const after = fs.readFileSync(FONT);
  console.log(`✓ ${out.trim()}；文件 ${before.length} → ${after.length} 字节`);
}

main();
