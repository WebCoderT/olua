#!/usr/bin/env node
/**
 * 背包格子静态化的**逻辑**守点：运行时只复用 prefab 里的静态格，不动态生成图像节点。
 *
 * 只验源码逻辑（零件工厂 API / 复用链 / 关窗语义 / 一次绑定 / 事件归属），
 * 不验 prefab 节点几何、override、组件类型、scene 引用等 UI/数据形状 —— 那些由编辑器所见即所得保证。
 *
 * 用法：node client/tools/test-bag-static-cells.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}`);
};

const parts = read("assets/ui/helpers/parts/item-parts.ts");
check("零件工厂提供 collectStaticBagCells", /export function collectStaticBagCells\b/.test(parts));
check("零件工厂提供静态物品填充/清理", /export function fillBagSlotGood\b/.test(parts) && /export function clearBagSlotGood\b/.test(parts));
check("零件工厂已删除 createRoleBagCell", !/export function createRoleBagCell\b/.test(parts));
check("零件工厂已删除 createRoleBagCellRow", !/export function createRoleBagCellRow\b/.test(parts));
check(
  "collectStaticBagCells 缺格即报错、不返回 null",
  /export function collectStaticBagCells\(parent: Node\): Node\[\]\[\]/.test(parts) &&
    !/return null;/.test(parts.slice(parts.indexOf("export function collectStaticBagCells"), parts.indexOf("export function collectStaticBagCells") + 1800)),
);

const gridView = read("assets/ui/components/panel/BagGridView.ts");
check("BagGridView 从宿主取静态格子（无动态兜底）", /this\.cells = GameUiHelper\.collectStaticBagCells\(host\);/.test(gridView) && !/createRoleBagCellRow/.test(gridView));
check("BagGridView 触摸归属挂在宿主上", /this\.host\.on\(Node\.EventType\.TOUCH_START/.test(gridView));
check(
  "BagGridView 复用静态物品节点（无 clearChildren / createGood / 冷却标签动态创建）",
  /GameUiHelper\.fillBagSlotGood/.test(gridView) &&
    /GameUiHelper\.clearBagSlotGood/.test(gridView) &&
    !/clearChildren\(/.test(gridView) &&
    !/GameUiHelper\.createGood\(/.test(gridView) &&
    !/createGoodCooldownLabel/.test(gridView),
);
check("格子事件在构造时只绑一次（不在 renderCell 里反复解绑重绑）", /this\.cells\.forEach\(\(line, row\)/.test(gridView) && !/cell\.targetOff\(/.test(gridView));

const bagDialog = read("assets/ui/components/dialogs/BagDialog.ts");
check("BagDialog 把 bag_grid_slot 作为宿主传入", /new BagGridView\([\s\S]*?\n\s*host,\s*\n\s*\)/.test(bagDialog));
check("BagDialog 不把网格逻辑节点挂进宿主（避免 Layout 多算一行）", !/host\.addChild\(this\.bagGrid\)/.test(bagDialog));
check(
  "BagDialog 关闭隐藏复用整窗，再次打开只刷新数据",
  /retainDialogOnClose = true/.test(bagDialog) &&
    /this\.openFrame\(BAG_FRAME,[\s\S]*?\(\) => this\.reopen\(\)\)/.test(bagDialog) &&
    /private reopen\(\)/.test(bagDialog),
);

const dialogKit = read("assets/ui/components/dialogs/dialog-kit.ts");
check(
  "BaseDialog 支持保留型弹窗（关闭只隐藏，复用时只回调 reopen）",
  /retainDialogOnClose = false/.test(dialogKit) &&
    /this\.dialog\.active = false/.test(dialogKit) &&
    /if \(reopen\) reopen\(/.test(dialogKit),
);
const layerManager = read("assets/ui/core/LayerManager.ts");
check("ESC 关窗不销毁被隐藏的缓存弹窗", /isValid\(top\) && top\.active/.test(layerManager));
check("拖动幽灵挂宿主父节点", /const layer = this\.host\.parent;/.test(gridView));

const gameTs = read("assets/ui/Game.ts");
check("Game.ts 不再注入 slotPrefab", !/slotPrefab:\s*Prefab|Slot\.setPrefab|this\.slotPrefab/.test(gameTs));

const slotTs = read("assets/ui/components/common/Slot.ts");
check("Slot.ts 有 Sprite 时不补 Graphics", /!this\.node\.getComponent\(Sprite\)\s*&&\s*!this\.node\.getComponent\(Graphics\)/.test(slotTs));
check("Slot.repaint 跳过 Sprite 节点", /if \(this\.node\.getComponent\(Sprite\)\) return;/.test(slotTs));

if (failures === 0) {
  console.log("\nPASS：背包格子静态化的运行时逻辑守点全部通过（UI 形状由 prefab 编辑器保证，不在此检验）。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
