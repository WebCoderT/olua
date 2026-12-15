#!/usr/bin/env node
/**
 * 静态字体守点（#1907）：所有 prefab / scene 的 Label 必须把 global.ttf 烘进 `_font`，
 * TS 侧不得再出现运行时字体注入（那会把烘好的字体覆盖成系统字体，正是打包后字体失效的根因）。
 *
 * 与 migrate-static-font.cjs / migrate-remove-font-injection.cjs 共用口径。
 * 只检验结构与逻辑：不校验字体文件字节、字形、配色、位置。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const FONT_UUID = "621fa594-849f-483b-b60c-702eb27c17e2";

let failed = 0;
function check(ok, msg) {
  if (!ok) { failed++; console.error(`✗ ${msg}`); }
}

function walk(dir, out = [], ext) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out, ext);
    else if (ext.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

// A. 每个 cc.Label 的 _font 指向 global.ttf、_isSystemFontUsed === false；override 同理
let labelCount = 0;
for (const file of walk(ASSETS, [], [".prefab", ".scene"])) {
  let objs;
  try { objs = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
  const rel = path.relative(ASSETS, file);
  for (const obj of objs) {
    if (!obj || !obj.__type__) continue;
    if (obj.__type__ === "cc.Label") {
      labelCount++;
      check(obj._font && obj._font.__uuid__ === FONT_UUID, `${rel}: Label._font 必须烘 global.ttf（实际 ${obj._font && obj._font.__uuid__}）`);
      check(obj._isSystemFontUsed === false, `${rel}: Label._isSystemFontUsed 必须为 false`);
    }
    if (obj.__type__ === "CCPropertyOverrideInfo" && obj.properties && typeof obj.properties === "object") {
      if ("_font" in obj.properties) {
        check(obj.properties._font && obj.properties._font.__uuid__ === FONT_UUID, `${rel}: 字体 override 必须指向 global.ttf`);
      }
      if ("_isSystemFontUsed" in obj.properties) {
        check(obj.properties._isSystemFontUsed === false, `${rel}: _isSystemFontUsed override 必须为 false`);
      }
    }
  }
}
check(labelCount > 0, "至少要有烘了字体的 Label");

// B. TS 侧无运行时注入调用（applyDefaultFont / applyDefaultFontTree / watchDefaultFont）
for (const file of walk(ASSETS, [], [".ts"])) {
  const src = fs.readFileSync(file, "utf8");
  // 去掉注释再查，避免文档里提到旧方法名也误报
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  check(!/UiHelper\.(applyDefaultFont|applyDefaultFontTree|watchDefaultFont)\s*\(/.test(code),
    `${path.relative(ASSETS, file)}: 不得再调用运行时字体注入`);
}

// C. UiHelper 用同步 getGlobalFont，且不再异步 resources.load 字体
const uiHelper = fs.readFileSync(path.join(ASSETS, "ui/helpers/UiHelper.ts"), "utf8");
check(/getGlobalFont\s*\(/.test(uiHelper) && /assetManager\.assets\.get\(/.test(uiHelper),
  "UiHelper 必须提供同步 getGlobalFont（从 assetManager 缓存取字体）");
check(!/resources\.load\([^)]*uiImages\.defaultFont/.test(uiHelper),
  "UiHelper 不得再异步 resources.load 字体");

if (failed) {
  console.error(`\n字体静态化守点失败：${failed} 项`);
  process.exit(1);
}
console.log(`字体静态化守点通过：${labelCount} 个 Label 已烘 global.ttf，TS 无运行时注入`);
