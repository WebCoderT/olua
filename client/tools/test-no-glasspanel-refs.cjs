#!/usr/bin/env node
/**
 * 已删 prefab 引用守点（GlassPanel #2318）
 *
 * GlassPanel.prefab（uuid 512f0cf6-...）在 #2318 删除，但 28 个 prefab/scene 里
 * 残留了 54 处嵌套实例引用（PrefabInfo.asset 指向已删 prefab），编辑器层级面板显示
 * (Missing Node)。本守点扫全部 prefab/scene，确保没有资源引用指向不存在的 prefab。
 *
 * 判据：收集所有现存 .meta 的 uuid，再扫 prefab/scene 里 __expectedType__=cc.Prefab
 * 的 __uuid__ 引用，任何一个不在现存集合里就判红。
 *
 * 用法：node client/tools/test-no-glasspanel-refs.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');

// 1. 现存 uuid
const uuids = new Set();
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', 'library', 'temp'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.meta')) {
      try {
        const m = /["']?uuid["']?\s*:\s*["']?([0-9a-f-]{36})/.exec(fs.readFileSync(p, 'utf8'));
        if (m) uuids.add(m[1]);
      } catch { /* ignore */ }
    }
  }
})(ASSETS);

// 2. 扫 prefab/scene 里的 cc.Prefab 引用
const bad = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', 'library', 'temp'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.prefab') || p.endsWith('.scene')) {
      let txt;
      try { txt = fs.readFileSync(p, 'utf8'); } catch { continue; }
      const re = /"__uuid__":\s*"([0-9a-f-]{36})"[^{}]*"__expectedType__":\s*"cc\.Prefab"/g;
      let m;
      while ((m = re.exec(txt))) {
        if (!uuids.has(m[1])) {
          const line = txt.slice(0, m.index).split('\n').length;
          bad.push(`${path.relative(ROOT, p)}:${line} -> ${m[1]}`);
        }
      }
    }
  }
})(ASSETS);

if (bad.length) {
  console.error(`发现 ${bad.length} 处指向不存在 prefab 的引用（Missing Node 根源）：`);
  bad.forEach((b) => console.error('  ' + b));
  process.exit(1);
}
console.log('已删 prefab 引用守点通过：无指向不存在 prefab 的引用');
