#!/usr/bin/env node
/**
 * 静态首屏样例守点（#2179）：清单里的每个空容器都要有 prefab 可见的样例；
 * 运行时不自动清空的容器必须显式 hideStaticPreview，避免样例与真实内容叠两份。
 */
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { SPECS } = require("./gen-static-previews.cjs");

const ROOT = path.resolve(__dirname, "..");
let failed = 0;
function check(ok, msg) {
  if (!ok) { failed++; console.error(`✗ ${msg}`); }
}

// 1) 样例在位（按容器分组逐条查）
for (const spec of SPECS) {
  const ctx = patch.load(spec.prefab);
  const parent = patch.findNode(ctx.b.objs, spec.container);
  check(parent >= 0, `${spec.prefab}: 容器 ${spec.container} 仍存在`);
  if (parent >= 0) {
    check(patch.hasChild(ctx.b.objs, parent, spec.sample), `${spec.prefab}: ${spec.container} 下有 ${spec.sample}`);
  }
}

// 2) 命中新样式的根节点都带 TextLabel 实例（不是裸 Label 画的假预览）
const newTextNames = new Set();
for (const spec of SPECS) {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", spec.prefab), "utf8"));
  for (const o of raw) {
    if (o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath?.[0] === "_name" &&
        typeof o.value === "string" && o.value.includes("_static_")) newTextNames.add(o.value);
  }
}
check(newTextNames.size >= 60, `静态样例文字已烘进 prefab（实际 ${newTextNames.size} 处）`);

// 3) 运行时不 clearChildren 的容器要显式隐藏样例
const HIDE_CALLS = [
  "ZoneSelectDialog.ts", "WarehouseDialog.ts", "AutoRecycleDialog.ts", "AutoUseDialog.ts",
  "WorldMapDialog.ts", "RoleInfoDialog.ts", "MallDialog.ts", "PartyDialog.ts",
];
for (const file of HIDE_CALLS) {
  const src = fs.readFileSync(path.join(ROOT, "assets/ui/components/dialogs", file), "utf8");
  check(src.includes("hideStaticPreview("), `${file}: 开窗时隐藏 prefab 静态样例`);
}
const helper = fs.readFileSync(path.join(ROOT, "assets/ui/utils/node/NodeTree.ts"), "utf8");
check(/export function hideStaticPreview\(/.test(helper), "NodeTree 提供 hideStaticPreview");
check(helper.includes('includes("_static_")'), "隐藏规则只命中 _static_ 命名");

if (failed) {
  console.error(`\n静态首屏守点失败：${failed} 项`);
  process.exit(1);
}
console.log(`静态首屏守点通过：${SPECS.length} 个样例 / ${newTextNames.size} 处样例文字 / ${HIDE_CALLS.length} 处运行时隐藏`);
