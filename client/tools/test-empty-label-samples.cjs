#!/usr/bin/env node
/**
 * 空文本样例守点（#2180）：RoleCard 类「样板行 / 固定展示位」的文本位必须烘进 prefab，
 * 打开即所见即所得；运行时照旧覆盖。防止有人把样例改回空串导致 prefab 又看不到内容。
 *
 * 与 migrate-empty-label-samples.cjs 共用同一份 SPECS 映射，避免守点与迁移口径分叉。
 */
const fs = require("fs");
const path = require("path");
const { SPECS, locateEmptyStrings } = require("./migrate-empty-label-samples.cjs");

const ROOT = path.resolve(__dirname, "..", "assets", "ui", "prefabs");

// 兼容：编辑器 Apply to Prefab 后，样例文字可能烘进 TextLabel 库件本体，实例不再
// override _string（所见即所得仍成立）。直接读库件本体，不抄字符串，避免两处口径分叉。
const TEXT_LABEL_UUID = "70823957-027c-42f2-958d-83924292f050";
const LIB_TEXT = (() => {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, "lib", "TextLabel.prefab"), "utf8"));
  for (const o of j) if (o && o.__type__ === "cc.Label" && typeof o._string === "string" && o._string) return o._string;
  return "";
})();

let failed = 0;
function check(ok, msg) {
  if (!ok) { failed++; console.error(`✗ ${msg}`); }
}

let covered = 0;
for (const [prefab, samples] of Object.entries(SPECS)) {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, prefab), "utf8"));
  // 收集所有非空 _string（含内联 Label），按节点名索引
  const filled = new Map();
  for (const n of j) {
    if (!(n && n.__type__ === "cc.Node")) continue;
    const pi = n._prefab && typeof n._prefab.__id__ === "number" ? j[n._prefab.__id__] : null;
    const inst = pi && pi.instance ? j[pi.instance.__id__] : null;
    if (!inst) continue;
    let cur = n._name || "(root)";
    let hasString = false;
    for (const r of inst.propertyOverrides || []) {
      const o = j[r.__id__];
      if (!o) continue;
      const p = (o.propertyPath || []).join(".");
      if (p === "_name") cur = o.value;
      if (p === "_string") { filled.set(cur, o.value); hasString = true; }
    }
    // 没有实例级 _string override 时，若来自 TextLabel 库件，则样例文字来自库件本体
    const asset = pi && pi.asset && typeof pi.asset.__uuid__ === "string" ? pi.asset.__uuid__ : "";
    if (!hasString && asset.indexOf(TEXT_LABEL_UUID) === 0 && LIB_TEXT) filled.set(cur, LIB_TEXT);
  }
  for (let idx = 0; idx < j.length; idx++) {
    const o = j[idx];
    if (!(o && o.__type__ === "cc.Label")) continue;
    for (const n of j) {
      if (n && n.__type__ === "cc.Node" && (n._components || []).some((c) => c.__id__ === idx)) {
        filled.set(n._name + "[inline]", o._string);
        break;
      }
    }
  }
  for (const [node, expect] of Object.entries(samples)) {
    covered++;
    check(filled.get(node) === expect, `${prefab} :: ${node} 样例="${filled.get(node)}"（期望 "${expect}"）`);
  }
}
check(covered === 41, `覆盖 ${covered} 处空文本样例（应恰好 41，与迁移映射一致）`);

if (failed) {
  console.error(`\n空文本样例守点失败：${failed} 项`);
  process.exit(1);
}
console.log(`空文本样例守点通过：${Object.keys(SPECS).length} 个 prefab / ${covered} 处样例在位`);
