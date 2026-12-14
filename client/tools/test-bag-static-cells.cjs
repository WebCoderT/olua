#!/usr/bin/env node
/**
 * 背包格子必须在 prefab 里全量静态烘好，运行时只复用、不动态生成。
 *
 * 守三点：
 * A. BagDialog.prefab 的 bag_grid_slot 下 6 行 × 11 列 = 66 枚 Slot 实例，名字/摆位齐全；
 * B. 行/网格 Layout 组件在（编辑器里也能看到排布）；
 * C. TS 侧直接 collectStaticBagCells 复用，动态生成链（createRoleBagCell* / slotPrefab 注入）全部删除；
 * D. Slot 图片底样式由 Sprite 决定：Slot.ts 不得在 Sprite 节点上补 Graphics，prefab 保持 Sprite、无 Graphics；
 * E. 每格物品内容（图标 / 边框 / 数量角标 / 冷却标签）也静态烘进 Slot.prefab，运行时只填数据，
 *    且关闭背包只隐藏不销毁，下次打开复用整窗，消除满包打开的一次性节点创建尖峰；
 * F. 一键回收按物品 id 写几十条个人流水时合并成一次通知，避免 HUD 消息区被逐条全量重建。
 *
 * 用法：node client/tools/test-bag-static-cells.cjs
 */
const fs = require("fs");
const path = require("path");
const { prefabFileIds } = require("./lib/prefab-builder.cjs");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const objs = JSON.parse(read("assets/ui/prefabs/dialogs/BagDialog.prefab"));
const slotIds = prefabFileIds("ui/prefabs/lib/Slot.prefab");
const ROW = 6;
const COL = 11;
const CELL = 48;
const GAP = 3;
const ROW_W = COL * CELL + (COL - 1) * GAP;

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const idOf = (ref) => (ref && typeof ref === "object" && "__id__" in ref ? ref.__id__ : null);
const deref = (ref) => (idOf(ref) === null ? ref : objs[idOf(ref)]);

const gridIndex = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === "bag_grid_slot");
check("prefab 里有 bag_grid_slot", gridIndex >= 0);
const grid = objs[gridIndex];
const rows = objs.filter((o) => o && o.__type__ === "cc.Node" && idOf(o._parent) === gridIndex);
check("网格挂了 cc.Layout", (grid?._components ?? []).some((c) => deref(c)?.__type__ === "cc.Layout"));
check("静态行数量 = 6", rows.length === ROW, `${rows.length}`);

const names = [];
for (let row = 0; row < ROW; row++) {
  const rowNode = rows.find((o) => o._name === `bag_row_${row}`);
  check(`bag_row_${row} 存在`, !!rowNode);
  if (!rowNode) continue;
  check(`bag_row_${row} 是横排容器`, (rowNode._components ?? []).some((c) => deref(c)?.__type__ === "cc.Layout"));
  const cells = (rowNode._children ?? []).map((c) => objs[c.__id__]);
  check(`bag_row_${row} 有 11 格`, cells.length === COL, `${cells.length}`);
  cells.forEach((cell, col) => {
    const info = cell?._prefab ? objs[cell._prefab.__id__] : null;
    const inst = info?.instance ? objs[info.instance.__id__] : null;
    check(`[${row}][${col}] 是 Slot 实例`, info?.asset?.__uuid__ === slotIds.uuid && info?.fileId === slotIds.nodes.Slot && !!inst);
    const nameOverride = (inst?.propertyOverrides ?? [])
      .map((r) => objs[r.__id__])
      .find((o) => o?.propertyPath?.join(".") === "_name")?.value;
    const expected = `bag_slot_${row}_${col}`;
    check(`[${row}][${col}] 名字 = ${expected}`, nameOverride === expected, JSON.stringify(nameOverride));
    names.push(nameOverride);
    const expectedX = -ROW_W / 2 + CELL / 2 + col * (CELL + GAP);
    check(`[${row}][${col}] 横坐标 = ${expectedX}`, cell._lpos?.x === expectedX, `${cell._lpos?.x}`);
  });
}
check("66 格名字唯一", new Set(names).size === ROW * COL && names.every(Boolean), `${new Set(names).size}`);

const parts = read("assets/ui/helpers/parts/item-parts.ts");
check("零件工厂提供 collectStaticBagCells", /export function collectStaticBagCells\b/.test(parts));
check("零件工厂提供静态物品填充/清理", /export function fillBagSlotGood\b/.test(parts) && /export function clearBagSlotGood\b/.test(parts));
check("零件工厂已删除 createRoleBagCell", !/export function createRoleBagCell\b/.test(parts));
check("零件工厂已删除 createRoleBagCellRow", !/export function createRoleBagCellRow\b/.test(parts));
check("collectStaticBagCells 缺格即报错、不返回 null", /export function collectStaticBagCells\(parent: Node\): Node\[\]\[\]/.test(parts) && !/return null;/.test(parts.slice(parts.indexOf("export function collectStaticBagCells"), parts.indexOf("export function collectStaticBagCells") + 1800)));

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
check("Game.scene 不再引用 slotPrefab", !/"slotPrefab"/.test(read("assets/scenes/Game.scene")));

const slotTs = read("assets/ui/components/common/Slot.ts");
check("Slot.ts 有 Sprite 时不补 Graphics", /!this\.node\.getComponent\(Sprite\)\s*&&\s*!this\.node\.getComponent\(Graphics\)/.test(slotTs));
check("Slot.repaint 跳过 Sprite 节点", /if \(this\.node\.getComponent\(Sprite\)\) return;/.test(slotTs));
const slotObjs = JSON.parse(read("assets/ui/prefabs/lib/Slot.prefab"));
const slotTypes = slotObjs.filter((o) => o && typeof o === "object").map((o) => o.__type__);
check("Slot.prefab 保留 Sprite 图片底", slotTypes.includes("cc.Sprite"));
check("Slot.prefab 没有 Graphics", !slotTypes.includes("cc.Graphics"));
const slotNodeNames = slotObjs.filter((o) => o && o.__type__ === "cc.Node").map((n) => n._name);
for (const name of ["good_icon", "equipment_border", "good_stack_badge", "good_cooldown"]) {
  check(`Slot.prefab 静态预置 ${name}`, slotNodeNames.includes(name));
}
const slotSprites = slotObjs.filter((o) => o && o.__type__ === "cc.Sprite");
const slotLabels = slotObjs.filter((o) => o && o.__type__ === "cc.Label");
check("图标与边框预置 Sprite 组件", slotSprites.length >= 3, `${slotSprites.length}`);
check("数量角标与冷却标签预置 Label 组件", slotLabels.length >= 2, `${slotLabels.length}`);

const messageLogStore = read("assets/ui/core/MessageLogStore.ts");
check("MessageLogStore 提供批量写入", /static batch<T>\(run: \(\) => T\): T/.test(messageLogStore));
check(
  "批量写入期间 push 不逐条通知订阅者",
  /if \(this\.batchDepth > 0\)[\s\S]*?this\.batchedCount \+= 1;[\s\S]*?return;/.test(messageLogStore),
);
const roleDeltaLog = read("assets/ui/core/storage/role-delta-log.ts");
check("角色差分把整批流水合成一次通知", /MessageLogStore\.batch\(\(\) => report\(/.test(roleDeltaLog));

if (failures === 0) {
  console.log("\nPASS：背包 66 格全量烘进 prefab，运行时只复用不动态生成。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
