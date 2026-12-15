#!/usr/bin env node
/**
 * 把 global.ttf 静态烘进所有 prefab / scene 的 cc.Label（幂等）
 *
 * 背景（#1907）：字体资源 `font/global` 从 #1679 起就已烘进 TextLabel.prefab 的
 * `_font`（uuid 621fa594...、`_isSystemFontUsed: false`），但历史上仍保留了
 * `UiHelper.applyDefaultFont` 运行时注入，把 prefab 里烘好的字体又覆盖掉 ——
 * 原生包里异步加载拿到的 Font 类型不对时，界面就退回系统字体。
 *
 * 根治口径：
 *   1. prefab / scene 里所有 Label 的 `_font` 都指向 global.ttf，`_isSystemFontUsed: false`；
 *   2. 嵌套 PrefabInstance 若 override 了 `_font` / `_isSystemFontUsed`，改为烘字体的值；
 *   3. TS 侧不再做字体注入（另一件事，勿在本脚本内处理）。
 *
 * 只改这两类字段，不动文案、颜色、几何；幂等可重跑，编辑器回写覆盖后可再跑一次。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../assets");
const FONT_UUID = "621fa594-849f-483b-b60c-702eb27c17e2";
const FONT_REF = { __uuid__: FONT_UUID, __expectedType__: "cc.TTFFont" };

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".prefab") || entry.name.endsWith(".scene")) out.push(full);
  }
  return out;
}

/** 判断一个对象是否是「指向 global.ttf 的字体引用」 */
function isGlobalFont(v) {
  return Boolean(v && typeof v === "object" && v.__uuid__ === FONT_UUID);
}

let changedFiles = 0;
let changedLabels = 0;
let changedOverrides = 0;

for (const file of walk(ROOT)) {
  const raw = fs.readFileSync(file, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const objs = JSON.parse(raw);
  let fileChanged = 0;

  for (const obj of objs) {
    if (!obj || !obj.__type__) continue;

    // 1) Label 本体
    if (obj.__type__ === "cc.Label") {
      if (!isGlobalFont(obj._font) || obj._isSystemFontUsed !== false) {
        obj._font = { ...FONT_REF };
        obj._isSystemFontUsed = false;
        fileChanged++;
        changedLabels++;
      }
    }

    // 2) 嵌套 prefab 的字体 override（正常没有，防御性处理）
    if (obj.__type__ === "CCPropertyOverrideInfo" && obj.properties && typeof obj.properties === "object") {
      for (const [key, val] of Object.entries(obj.properties)) {
        if (key === "_font" && !isGlobalFont(val)) {
          obj.properties[key] = { ...FONT_REF };
          fileChanged++;
          changedOverrides++;
        } else if (key === "_isSystemFontUsed" && val !== false) {
          obj.properties[key] = false;
          fileChanged++;
          changedOverrides++;
        }
      }
    }
  }

  if (fileChanged) {
    const body = JSON.stringify(objs, null, 2);
    fs.writeFileSync(file, (eol === "\r\n" ? body.replace(/\n/g, "\r\n") : body) + eol, "utf8");
    changedFiles++;
    console.log(`  改 ${path.relative(ROOT, file)}: ${fileChanged} 处`);
  }
}

console.log(`完成：${changedFiles} 个文件，Label 本体 ${changedLabels} 处，override ${changedOverrides} 处`);
