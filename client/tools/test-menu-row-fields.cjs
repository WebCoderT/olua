#!/usr/bin/env node
/**
 * MenuRow 字段口径守点
 *
 * 历史：代码曾读 bakedNodes[0]/[1]，后改读具名字段 normal / danger；
 * 现 prefab 已删除这两枚悬停底板节点（两个字段均为 null），运行时切 active 会 fail-fast。
 * 本守点锁住代码与 prefab 同口径：悬停底板已删除，组件只依赖三个 Label 与文字色档位。
 *
 * 断言：
 * 1. 代码不再有 bakedNodes / normal / danger 节点字段；
 * 2. isComplete 只校验三个 Label，applyState 不切任何悬停底板 active；
 * 3. 业务状态字段是 isDanger（danger 只作文字色档位）；
 * 4. prefab 组件实例的 normal / danger 均为 null，无 bakedNodes；
 * 5. 反证：把 normal 节点字段加回 must 判红。
 *
 * 用法：node client/tools/test-menu-row-fields.cjs
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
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
check(!/@property\(\{ type: Node \}\) public (normal|danger):/.test(src), "不声明已删除的 normal / danger 节点字段");
check(/return !!\(\s*this\.icon && this\.label && this\.hint\s*\)/.test(src), "isComplete 只校验三个 Label");
check(!/this\.(normal|danger)!?\.active/.test(src), "applyState 不切悬停底板 active");

// 2. 业务状态改名
check(/private isDanger = false/.test(src), "业务状态字段 isDanger");
check(!/private danger =/.test(src), "无同名 danger 业务字段");

// 3. prefab 字段口径
const comp = prefab.find((x) => x && x.__type__ && x.__type__.startsWith("3c7d1"));
check(!!comp, "prefab 有 MenuRow 组件");
if (comp) {
  check(comp.normal === null && comp.danger === null, "prefab normal / danger 均为 null（节点已删）");
  check(comp.bakedNodes === undefined, "prefab 无 bakedNodes 字段");
  check(!!comp.iconNode && !!comp.labelNode && !!comp.hintNode, "prefab 仍绑三个 Label 节点");
}

// 4. 反证：加回 normal 节点字段必须判红
const broken = src.replace("public get icon()", "@property({ type: Node }) public normal: Node | null = null;\n  public get icon()");
check(/@property\(\{ type: Node \}\) public normal:/.test(broken) && !/@property\(\{ type: Node \}\) public (normal|danger):/.test(src), "反证：加回 normal 节点字段后判红");

if (fail > 0) {
  console.error(`MenuRow 字段口径守点：${fail} 项未过`);
  process.exit(1);
}
console.log("MenuRow 字段口径守点：全部通过");
