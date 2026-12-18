#!/usr/bin/env node
/**
 * item-parts + dialog-builder 运行时 UI 收敛守点（#2281）
 *
 * - 源级：无调用方的静态工厂清零，纯数据 / 逻辑函数保留，两文件不再手拼 UI；
 * - 调用方：掉落 / 背包 / 仓库 / 内观 / 升级 / 拖动 / 状态底板全部走 prefab + View；
 * - prefab：四份公共件 0 dangling、节点齐全，三件套登记；
 * - 生成器二次运行内容 hash 不变（CRLF→LF 规范化）。
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const json = (rel) => JSON.parse(read(rel));
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");

let failures = 0;
const check = (ok, label) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}`);
};

function danglingOf(objs) {
  const bad = [];
  const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
  objs.forEach((o, i) => {
    if (!o || typeof o !== "object") return;
    Object.keys(o).forEach((k) => {
      const ref = o[k];
      if (ref && typeof ref === "object" && "__id__" in ref && !valid(ref)) bad.push(`${i}.${k}`);
    });
    for (const k of ["_children", "_components", "propertyOverrides", "nestedPrefabInstanceRoots"]) {
      (o[k] ?? []).forEach((ref, j) => {
        if (ref && typeof ref === "object" && "__id__" in ref && !valid(ref)) bad.push(`${i}.${k}[${j}]`);
      });
    }
  });
  return bad;
}

try {
  const item = code(read("assets/ui/helpers/parts/item-parts.ts"));
  const dialog = code(read("assets/ui/helpers/parts/dialog-builder.ts"));

  // 一、静态工厂清零
  const itemRemoved = [
    "createDropItem", "createDropNameRow", "createDropOwnerMark", "applyEquipmentLight", "createEquipmentLight",
    "createGood", "createGoodStackBadge", "createGoodCooldownLabel", "applyEquipmentBorder", "createEquipmentBorder",
    "createEquipmentDetailBackground", "createGoodTagRow", "applyEffectToNode", "applyBackgroundEffect",
    "createRoleClothInShow", "createRoleWeaponInshow", "createUpgradeEffect",
    "createWarehouseCell", "createWarehouseCellRow", "createBagDragGhost", "createBagDragHighlight",
  ];
  const dialogRemoved = [
    "applyHoverTipBodyStyle", "createHoverTipTitle", "createHoverTipRow", "createHoverTipDescription",
    "createGlassPlate", "restyleGlassPlate", "drawGlassPlate", "createDialogPanel",
    "createBigButton", "createMiddleButton", "createSmallButtion", "createToneButton", "createGoodDetailDialog",
  ];
  itemRemoved.forEach((name) => check(!new RegExp(`export function ${name}\\b`).test(item), `item-parts 已删 ${name}`));
  dialogRemoved.forEach((name) => check(!new RegExp(`export function ${name}\\b`).test(dialog), `dialog-builder 已删 ${name}`));
  check(!/addComponent\(|UiHelper\.create(Node|Label|Sprite|ScrollView|FlexRow)\(/.test(item + dialog), "两文件不再手拼 UI");

  // 二、纯数据 / 逻辑保留
  ["formatAttributeValue", "formatOriginTime", "spriteContentBox", "collectStaticBagCells", "collectStaticWarehouseCells"]
    .forEach((name) => check(new RegExp(`export function ${name}\\b`).test(item), `保留纯逻辑 ${name}`));
  ["DROP_ITEM", "GOOD_DETAIL", "BAG_SLOT_CONTENT", "ClothInShowSource"]
    .forEach((name) => check(new RegExp(`export (const|type) ${name}\\b`).test(item), `保留常量 / 类型 ${name}`));
  ["DIALOG_FRAME_SIZE", "createDialog", "bindGoodHoverDetail", "resetGoodDetailHover", "placeGoodDetailDialog"]
    .forEach((name) => check(new RegExp(`export (const|function) ${name}\\b`).test(dialog), `保留弹窗逻辑 ${name}`));

  // 三、调用方改走 prefab + View
  const callers = {
    "assets/ui/core/DropManager.ts": ["DropItemView.spawn"],
    "assets/ui/components/panel/BagGridView.ts": ["GoodIconView.fillSlot", "GoodIconView.clearSlot", "ItemFxView.spawnDragGhost"],
    "assets/ui/components/panel/WarehouseGridView.ts": ["WarehouseGridView.prefab", "GoodIconView.spawn"],
    "assets/ui/components/dialogs/RoleInfoBody.ts": ["GoodIconView.spawn"],
    "assets/ui/components/panel/RoleInShowView.ts": ["ItemFxView.spawnRoleShow"],
    "assets/ui/core/storage/level-up-show.ts": ["ItemFxView.spawnUpgradeEffect"],
    "assets/ui/utils/input/ShortcutSlotDragVisual.ts": ["ItemFxView.spawnDragGhost"],
    "assets/ui/components/dialogs/SkillRow.ts": ["ItemFxView.spawnDragHighlight"],
    "assets/ui/components/dialogs/GoodDetailBody.ts": ["applyBackground"],
    // #2287：状态底板随 createStatusIcon 收敛进 StatusIcon.prefab，经 StatusIconView 实例化
    "assets/ui/helpers/parts/tip-fx.ts": ["StatusIconView.spawn"],
  };
  Object.entries(callers).forEach(([rel, names]) => {
    const src = read(rel);
    names.forEach((name) => check(src.includes(name), `${rel} 接线 ${name}`));
  });
  const allCallers = Object.keys(callers).map((rel) => code(read(rel))).join("\n");
  [...itemRemoved, ...dialogRemoved].forEach((name) => check(!new RegExp(`\\b${name}\\s*\\(`).test(allCallers), `调用方不再调用 ${name}`));

  // 四、prefab 结构 / 三件套
  const { scriptType } = require("./lib/prefab-builder.cjs");
  const viewTypes = {
    "lib/DropItem.prefab": "ui/components/common/DropItemView.ts.meta",
    "lib/GoodIcon.prefab": "ui/components/common/GoodIconView.ts.meta",
    "lib/ItemFxVisual.prefab": "ui/components/common/ItemFxView.ts.meta",
  };
  for (const [rel, metaRel] of Object.entries(viewTypes)) {
    const objs = json(`assets/ui/prefabs/${rel}`);
    check(danglingOf(objs).length === 0, `${rel} 0 dangling（${danglingOf(objs).slice(0, 5).join(",")}）`);
    const type = scriptType(metaRel);
    check(objs.some((o) => o && o.__type__ === type), `${rel} 根挂 View 组件`);
  }
  const drop = json("assets/ui/prefabs/lib/DropItem.prefab");
  ["drop_icon", "drop_light", "drop_name", "drop_owner", "drop_owner_avatar", "drop_name_segment_3"]
    .forEach((name) => check(drop.some((o) => o && o.__type__ === "cc.Node" && o._name === name), `DropItem 烘死 ${name}`));
  const goodIcon = json("assets/ui/prefabs/lib/GoodIcon.prefab");
  ["good_icon", "equipment_border", "good_stack_badge", "good_cooldown"]
    .forEach((name) => check(goodIcon.some((o) => o && o.__type__ === "cc.Node" && o._name === name), `GoodIcon 烘死 ${name}`));
  const fx = json("assets/ui/prefabs/lib/ItemFxVisual.prefab");
  ["bag_drag_ghost", "bag_drag_highlight", "cloth_in_show", "weapon_in_show", "upgrade_effect"]
    .forEach((name) => check(fx.some((o) => o && o.__type__ === "cc.Node" && o._name === name), `ItemFxVisual 烘死 ${name}`));
  const grid = json("assets/ui/prefabs/lib/WarehouseGrid.prefab");
  check(danglingOf(grid).length === 0, "WarehouseGrid 0 dangling");
  check(grid.filter((o) => o && o.__type__ === "cc.Node" && /^warehouse_row_\d+$/.test(o._name ?? "")).length === 28, "WarehouseGrid 28 行");
  check(grid.filter((o) => o && o.__type__ === "cc.Node" && /^warehouse_slot_\d+_\d+$/.test(o._name ?? "")).length === 308, "WarehouseGrid 308 格");
  const slot = json("assets/ui/prefabs/lib/Slot.prefab");
  check(slot.some((o) => o && o.__type__ === scriptType("ui/components/common/GoodIconView.ts.meta")), "Slot.prefab 挂 GoodIconView");
  const scene = read("assets/scenes/Game.scene");
  ["dropItemPrefab", "goodIconPrefab", "itemFxVisualPrefab", "warehouseGridPrefab"]
    .forEach((field) => check(scene.includes(`"${field}"`), `Game.scene 接线 ${field}`));

  const catalog = read("tools/lib/prefab-catalog.cjs");
  const baseline = read("tools/lib/prefab-composition-baseline.json");
  const content = require("./lib/prefab-content.cjs");
  ["DropItem", "GoodIcon", "ItemFxVisual", "WarehouseGrid"].forEach((name) => {
    check(catalog.includes(`"${name}"`), `catalog 登记 ${name}`);
    check(baseline.includes(`"lib/${name}.prefab": 0`), `baseline 登记 ${name}`);
    check(Boolean(content.STATIC_SAMPLES.find((s) => s.prefab === `lib/${name}.prefab`)), `content 登记 ${name}`);
  });

  // 五、生成器幂等（二次运行 hash 不变）
  const generator = path.join(ROOT, "tools/gen-item-dialog-prefabs.cjs");
  const files = [
    "assets/ui/prefabs/lib/DropItem.prefab", "assets/ui/prefabs/lib/GoodIcon.prefab",
    "assets/ui/prefabs/lib/ItemFxVisual.prefab", "assets/ui/prefabs/lib/WarehouseGrid.prefab",
    "assets/ui/prefabs/lib/Slot.prefab", "assets/scenes/Game.scene",
  ].map((rel) => path.join(ROOT, rel));
  const before = files.map(sha);
  const r = spawnSync(process.execPath, [generator], { encoding: "utf8", cwd: ROOT });
  const after = files.map(sha);
  check(r.status === 0 && before.every((h, i) => h === after[i]), "生成器二次运行内容 hash 不变");

  if (failures === 0) console.log("PASS：item-parts / dialog-builder UI 收敛守点全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.stack || error.message}`);
  process.exitCode = 1;
}
