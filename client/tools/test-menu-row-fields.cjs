#!/usr/bin/env node
/**
 * MenuRow 字段口径守点
 *
 * 历史：代码曾读 bakedNodes[0]/[1]（悬停底板）、iconNode / hintNode（左图标 / 右提示）；
 * 现 `MenuRow.prefab` 精简为单文案行：根 120×32，只有一枚 `MenuRow_label` 文本节点。
 * 本守点锁住代码与 prefab 同口径：只依赖 labelNode 与文字色档位。
 *
 * 断言：
 * 1. 代码不再有 bakedNodes / normal / danger / iconNode / hintNode 字段；
 * 2. isComplete 只校验 label，applyState 不切任何悬停底板 active；
 * 3. 业务状态字段是 isDanger（danger 只作文字色档位）；
 * 4. prefab 组件实例的 iconNode / hintNode 为 null，labelNode 已绑；
 * 5. 反证：把 iconNode 节点字段加回必须判红。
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

const src = read("assets/ui/features/base/MenuRow.ts");
const prefab = JSON.parse(read("assets/ui/features/base/MenuRow.prefab"));

// 1. 代码字段口径
check(!/bakedNodes/.test(src), "代码无 bakedNodes");
check(!/@property\(\{ type: Node \}\) public (normal|danger|iconNode|hintNode):/.test(src), "不声明已删除的节点字段");
check(/return !!this\.label;/.test(src), "isComplete 只校验 label");
check(!/this\.(normal|danger|hintNode)!?\.active/.test(src), "applyState 不切悬停底板 / 提示 active");
check(/setRow\(label: string, danger: boolean\)/.test(src), "setRow 只接单文案与危险档");

// 2. 业务状态改名
check(/private isDanger = false/.test(src), "业务状态字段 isDanger");
check(!/private danger =/.test(src), "无同名 danger 业务字段");

// 3. prefab 字段口径
const comp = prefab.find((x) => x && x.__type__ && x.__type__.startsWith("3c7d1"));
check(!!comp, "prefab 有 MenuRow 组件");
if (comp) {
  check(comp.iconNode === null && comp.hintNode === null, "prefab iconNode / hintNode 均为 null（节点已删）");
  check(!!comp.labelNode, "prefab 仍绑 labelNode");
  check(comp.normal === undefined && comp.danger === undefined && comp.bakedNodes === undefined, "prefab 无旧悬停底板字段");
}

// 4. 反证：加回 iconNode 节点字段必须判红
const broken = src.replace("public get label()", "@property({ type: Node }) public iconNode: Node | null = null;\n  public get label()");
check(/@property\(\{ type: Node \}\) public iconNode:/.test(broken) && !/@property\(\{ type: Node \}\) public (normal|danger|iconNode|hintNode):/.test(src), "反证：加回 iconNode 节点字段后判红");

if (fail > 0) {
  console.error(`MenuRow 字段口径守点：${fail} 项未过`);
  process.exit(1);
}
console.log("MenuRow 字段口径守点：全部通过");
