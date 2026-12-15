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
    for (const r of inst.propertyOverrides || []) {
      const o = j[r.__id__];
      if (!o) continue;
      const p = (o.propertyPath || []).join(".");
      if (p === "_name") cur = o.value;
      if (p === "_string") filled.set(cur, o.value);
    }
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
