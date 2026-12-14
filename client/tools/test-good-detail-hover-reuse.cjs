#!/usr/bin/env node
/**
 * 物品详情悬停复用守点（#2163）
 *
 * 背包里鼠标来回划格子时，旧实现每次 MOUSE_ENTER 都 instantiate 整份
 * GoodDetailDialog.prefab、MOUSE_LEAVE 再 destroy，几十次建毁就是卡顿来源。
 * 这里钉住新的接线：全应用一份实例、换物品只 fill、移出隐藏不销毁、宽限期内复用。
 *
 * 用法：node client/tools/test-good-detail-hover-reuse.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const builder = read("assets/ui/helpers/parts/dialog-builder.ts");
const body = read("assets/ui/components/dialogs/GoodDetailBody.ts");
const game = read("assets/ui/Game.ts");

let passed = 0;
const failures = [];
function check(ok, label) {
  if (ok) {
    passed += 1;
    console.log(`  [OK] ${label}`);
  } else {
    failures.push(label);
    console.log(`  [!!] ${label}`);
  }
}

console.log("— 一份实例，换物只填数据 —");
check(/public static createEmpty\(\): GoodDetailBody/.test(body), "GoodDetailBody 提供 createEmpty（实例化与填数据分离）");
check(/public static mount\(data: GoodDetailData\)[\s\S]{0,160}createEmpty\(\)/.test(body), "mount 仍复用 createEmpty（一次性入口行为不变）");
check(/let hoverView: HoverDetailView \| null = null/.test(builder), "详情窗口是模块级单份复用实例");
check(/function ensureHoverDetailView\(\): HoverDetailView[\s\S]*?GoodDetailBody\.createEmpty\(\)/.test(builder), "复用实例只建一次");
check(/view\.body\.fill\(data\)/.test(builder), "换物品只 fill 数据，不再 instantiate");
check(/view\.syncSize\(\)/.test(builder) && /view\.data = data/.test(builder), "尺寸同步读当前数据（背景不会停留在第一件）");

console.log("— 移出隐藏、宽限复用 —");
check(/const HOVER_DETAIL_HIDE_DELAY_MS = 100/.test(builder), "相邻格移动有 100ms 收起宽限");
check(/clearTimeout\(hoverHideTimer\)/.test(builder), "新 ENTER 取消在途收起");
check(/hoverView\.node\.active = false/.test(builder), "移出只隐藏复用窗口");
check(!/detailDialog\.destroy\(\)/.test(builder), "悬停链路不再每次 destroy 详情节点");
check(/hoverOwner !== anchor\) return/.test(builder), "B 先 ENTER 时 A 的 LEAVE / DESTROYED 不误收 B 的详情");
check(/hoverKey === key && view\.node\.active && view\.placementAnchor === placementAnchor/.test(builder), "同物品同状态跨格只摆位、不重填");
check(/markClickThrough\(node\)/.test(builder), "复用窗口标点击穿透（纯展示不拦世界点击）");

console.log("— 层级：每次显示前置顶，不被后来弹窗盖住 —");
const layer = read("assets/ui/core/LayerManager.ts");
check(/static bringOverlayToFront\(node: Node\)/.test(layer), "LayerManager 提供 bringOverlayToFront 临时浮层置顶入口");
check(/node\.parent !== this\.UILayer\) return/.test(layer), "置顶只处理挂在 UILayer 上的节点，不越界改别的父节点");
check(/if \(node\.getSiblingIndex\(\) !== last\) node\.setSiblingIndex\(last\)/.test(layer), "置顶只在必要时改兄弟序号（幂等）");
check(!/dialogNodes/.test(layer.match(/bringOverlayToFront[\s\S]*?\n  }/)?.[0] ?? ""), "置顶不动 dialogNodes 登记（临时浮层不参与点击置顶 / ESC 关窗）");
// 置顶调用必须在早退判断之前：同物品跨格只摆位、Ctrl 切换对比两条路径也要置顶
const showBlock = builder.match(/const show = \(\) => \{[\s\S]*?\n    \};/)?.[0] ?? "";
check(/bringOverlayToFront\(view\.node\)[\s\S]*?hoverKey === key && view\.node\.active/.test(showBlock), "置顶位于早退判断之前（跨格只摆位也置顶）");
check(/const view = ensureHoverDetailView\(\);\s*\n\s*\/\/[\s\S]*?bringOverlayToFront\(view\.node\)/.test(showBlock), "拿到复用实例后立即置顶");

console.log("— 生命周期 —");
check(/export function resetGoodDetailHover\(\)/.test(builder), "提供全局清理入口");
check(/GameUiHelper\.resetGoodDetailHover\(\)/.test(game), "Game.onDestroy 清掉复用实例引用");
check(/if \(hoverCtrlUnsubscribe\) return/.test(builder), "Ctrl 对比监听只挂一份");

console.log("");
if (failures.length === 0) {
  console.log(`PASS：物品详情悬停复用守点（共 ${passed} 条断言）`);
  process.exit(0);
}
console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
process.exit(1);
