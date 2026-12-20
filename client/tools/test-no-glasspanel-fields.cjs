#!/usr/bin/env node
/**
 * GlassPanel 删除后遗留字段守点（#2318 清理补丁）
 *
 * GlassPanel.prefab 删除后，28 个 prefab/scene 里 56 个嵌套实例节点被移除，
 * 组件里指向这些节点的 @property 字段也从 prefab 序列化里删除。
 * 若代码里还留着这些字段 + isComplete 校验，一加载就 fail-fast（RoleCard 踩过）。
 *
 * 本守点锁住：13 个已删底板字段不得在组件代码里作为 @property / this.xxx 引用回归。
 * 例外：ZoneSelectBody.rowTemplate/tagTemplate 是行模板（业务功能），已恢复为普通节点，允许保留。
 *
 * 用法：node client/tools/test-no-glasspanel-fields.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const COMPONENTS = path.join(ROOT, 'assets/ui/components');

// 已删的底板字段（GlassPanel 实例节点）
const deletedFields = [
  'bgNode', 'bgSelectedNode', 'bgEquippedNode', 'bgLockedNode',
  'bgWorldNode', 'bgPrivateNode', 'bgActiveNode',
  'plateNode', 'platePathNode', 'plateNormalNode', 'plateSelectedNode',
];
// center 字段在 GrowthBodyBase / NobleBody 已删，但契约常量里有同名字符串（工具用），只查 @property 声明
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.ts')) files.push(p);
  }
})(COMPONENTS);

const bad = [];
for (const f of files) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const field of deletedFields) {
    // 只查 @property 声明和 this.xxx 使用，不查注释/字符串
    const re = new RegExp(`(public\\s+${field}\\s*:|this\\.${field}\\b)`, 'g');
    if (re.test(txt)) bad.push(`${path.relative(ROOT, f)}: ${field}`);
  }
  // center 只查 @property(Node) 声明
  if (/@property\(\{ type: Node \}\)\s+public center\b/.test(txt)) bad.push(`${path.relative(ROOT, f)}: center(@property)`);
}
if (bad.length) {
  console.error(`发现 ${bad.length} 处已删底板字段回归：`);
  bad.forEach((b) => console.error('  ' + b));
  process.exit(1);
}
console.log('GlassPanel 遗留字段守点通过：11 个底板字段 + center 均无回归');
