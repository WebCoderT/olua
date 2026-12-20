#!/usr/bin/env node
/**
 * MenuRow 字段口径守点
 *
 * 历史坑：代码读 bakedNodes[0]/[1]，但 MenuRow.prefab 存的是具名字段 normal / danger，
 * 一开右键菜单就 fail-fast（与 RoundRect 同类错位）。本守点锁住代码与 prefab 同口径。
 *
 * 断言：
 * 1. 代码不再有 bakedNodes，改用 normal / danger 两个 @property(Node)；
 * 2. 业务状态字段是 isDanger（与 danger 节点字段区分）；
 * 3. prefab 组件实例有 normal / danger 字段、无 bakedNodes；
 * 4. 反证：把代码里的 normal 字段改回 bakedNodes 必须判红。
 *
 * 用法：node client/tools/test-menu-row-fields.cjs
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) return;
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

const src = read("assets/ui/components/common/MenuRow.ts");
const prefab = JSON.parse(read("assets/ui/prefabs/lib/MenuRow.prefab"));

// 1. 代码字段口径
check(!/bakedNodes/.test(src), "代码无 bakedNodes");
check(/@property\(\{ type: Node \}\) public normal: Node \| null = null/.test(src), "声明 normal 节点字段");
check(/@property\(\{ type: Node \}\) public danger: Node \| null = null/.test(src), "声明 danger 节点字段");
check(/!!\(this\.normal && this\.danger &&/.test(src), "isComplete 校验 normal + danger");
check(/this\.normal!\.active = hover && !this\.isDanger/.test(src), "applyState 用 normal 节点");
check(/this\.danger!\.active = hover && this\.isDanger/.test(src), "applyState 用 danger 节点");

// 2. 业务状态改名
check(/private isDanger = false/.test(src), "业务状态字段 isDanger");
check(!/private danger =/.test(src), "无同名 danger 业务字段");

// 3. prefab 字段口径
const comp = prefab.find((x) => x && x.__type__ && x.__type__.startsWith("3c7d1"));
check(!!comp, "prefab 有 MenuRow 组件");
if (comp) {
  check(comp.normal !== undefined, "prefab 有 normal 字段");
  check(comp.danger !== undefined, "prefab 有 danger 字段");
  check(comp.bakedNodes === undefined, "prefab 无 bakedNodes 字段");
}

// 4. 反证：把 normal 字段改回 bakedNodes 后必须判红
const broken = src.replace("@property({ type: Node }) public normal: Node | null = null", "@property({ type: Node }) public bakedNodes: Node | null = null");
check(/bakedNodes/.test(broken) && !/@property\(\{ type: Node \}\) public normal: Node \| null = null/.test(broken), "反证：改回 bakedNodes 后判红");

if (fail > 0) {
  console.error(`MenuRow 字段口径守点：${fail} 项未过`);
  process.exit(1);
}
console.log("MenuRow 字段口径守点：全部通过");
