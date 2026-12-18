#!/usr/bin/env node
/**
 * 物品 / 掉落 / 动态特效 / 仓库格 prefab 生成器（#2281）
 *
 * 产出四份公共件，替代 item-parts / dialog-builder 里已被删除的静态 UI 工厂：
 * - lib/DropItem.prefab       掉落物（图标 / 光柱 / 四段名称 / 归属标记）
 * - lib/GoodIcon.prefab       物品图标（图标 / 品质边框 / 数量角标 / 冷却）
 * - lib/ItemFxVisual.prefab   拖动幽灵 / 落点高亮 / 服装·武器内观 / 升级特效
 * - lib/WarehouseGrid.prefab  28×11 静态仓库格子
 *
 * 几何 / 字号 / 配色全部烘进 prefab；运行时 View 只填帧、写动态文案、切 active、绑事件。
 * 幂等：prefab / View meta 的 uuid 固定，重跑只覆盖内容（CRLF→LF 后 hash 不变）。
 *
 * 用法：node client/tools/gen-item-dialog-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, prefabRef, color, vec2, vec3, size, TOKENS } = require("./lib/prefab-builder.cjs");
const patch = require("./lib/prefab-patch.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const T = TOKENS;

const UUIDS = {
  "ui/prefabs/lib/DropItem.prefab": "5a9c1d74-2e18-4b30-9f6a-8c0d7e4b1a21",
  "ui/prefabs/lib/GoodIcon.prefab": "6b8d2e85-3f29-4c41-8a7b-9d1e8f5c2b32",
  "ui/prefabs/lib/ItemFxVisual.prefab": "7c9e3f96-403a-4d52-9b8c-ae2f906d3c43",
  "ui/prefabs/lib/WarehouseGrid.prefab": "8daf4097-514b-4e63-8c9d-bf3a017e4d54",
  "ui/components/common/DropItemView.ts.meta": "a1b2c3d4-1111-4a2b-8c3d-000000000001",
  "ui/components/common/GoodIconView.ts.meta": "a1b2c3d4-2222-4a2b-8c3d-000000000002",
  "ui/components/common/ItemFxView.ts.meta": "a1b2c3d4-3333-4a2b-8c3d-000000000003",
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function prefabMeta(name, uuid) {
  return { ver: "1.1.50", importer: "prefab", imported: true, uuid, files: [".json"], subMetas: {}, userData: { syncNodeName: name } };
}

function spriteProps(frameUuid = null, sizeMode = 1, trim = false) {
  return {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: frameUuid ? { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" } : null,
    _type: 0,
    _fillType: 0,
    _sizeMode: sizeMode, // 0=CUSTOM / 1=RAW
    _fillCenter: vec2(0, 0),
    _fillStart: 0,
    _fillRange: 0,
    _trim: trim,
    _isFlipX: false,
    _isFlipY: false,
  };
}

function viewMeta(rel, uuid) {
  ensureMeta(rel, { ver: "4.0.24", importer: "typescript", imported: true, uuid, files: [], subMetas: {}, userData: {} });
}

function buildDropItem() {
  const rel = "ui/prefabs/lib/DropItem.prefab";
  const b = new PrefabBuilder("DropItem");
  const root = b.group("DropItem", null, { w: 54, h: 54 });
  const light = b.group("drop_light", root, { x: 0, y: 7, w: 400, h: 400, active: false });
  b.component("cc.Sprite", light, spriteProps(null, 1));
  const icon = b.group("drop_icon", root, { x: 0, y: 7, w: 40, h: 40 });
  b.component("cc.Sprite", icon, spriteProps(null, 0));
  const name = b.group("drop_name", root, { x: 0, y: -23, w: 0, h: 12, anchor: [0.5, 1] });
  b.layout(name, { type: "horizontal", resizeMode: 0 });
  const segments = [0, 1, 2, 3].map((i) =>
    b.label(`drop_name_segment_${i}`, name, { w: 0, h: 12, fontSize: T.fontSize.f10, color: color(255, 255, 255), overflow: 0, active: false }),
  );
  const owner = b.group("drop_owner", root, { w: 0, h: 32, active: false });
  b.layout(owner, { type: "horizontal", resizeMode: 0 });
  const avatar = b.group("drop_owner_avatar", owner, { w: 32, h: 32 });
  b.component("cc.Mask", avatar, {
    _materials: [], _visFlags: 0, _srcBlendFactor: 2, _dstBlendFactor: 4,
    _color: color(255, 255, 255), _type: 2, _inverted: false, _segments: 64,
  });
  const pic = b.group("drop_owner_avatar_pic", avatar, { w: 32, h: 32 });
  b.component("cc.Sprite", pic, spriteProps(null, 0));
  const ownerName = b.label("drop_owner_name", owner, {
    w: 0, h: 12, fontSize: T.fontSize.f10, color: T.text[2], overflow: 0,
  });
  b.custom(scriptType("ui/components/common/DropItemView.ts.meta"), root, {
    iconNode: { __id__: icon }, lightNode: { __id__: light }, ownerNode: { __id__: owner },
    avatarNode: { __id__: avatar }, avatarPicNode: { __id__: pic }, ownerNameNode: { __id__: ownerName },
    segments: segments.map((id) => ({ __id__: id })),
  });
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("DropItem", UUIDS[rel]));
  console.log(`生成 ${out.path}`);
}

function buildGoodIcon() {
  const rel = "ui/prefabs/lib/GoodIcon.prefab";
  const b = new PrefabBuilder("GoodIcon");
  const root = b.group("GoodIcon", null, { w: 40, h: 40 });
  const icon = b.group("good_icon", root, { w: 40, h: 40 });
  b.component("cc.Sprite", icon, spriteProps(null, 0));
  const border = b.group("equipment_border", icon, { w: 56, h: 56, active: false });
  b.component("cc.Sprite", border, spriteProps(null, 0, true));
  const badge = b.label("good_stack_badge", icon, {
    x: 11, y: -17, w: 24, h: 16, fontSize: T.fontSize.f14, color: T.text[1],
    hAlign: 1, vAlign: 1, active: false,
  });
  const cooldown = b.label("good_cooldown", root, {
    w: 44, h: 18, fontSize: T.fontSize.f14, color: T.text[1], active: false,
  });
  b.custom(scriptType("ui/components/common/GoodIconView.ts.meta"), root, {
    iconNode: { __id__: icon }, borderNode: { __id__: border },
    badgeNode: { __id__: badge }, cooldownNode: { __id__: cooldown },
  });
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("GoodIcon", UUIDS[rel]));
  console.log(`生成 ${out.path}`);
}

function buildItemFx() {
  const rel = "ui/prefabs/lib/ItemFxVisual.prefab";
  const b = new PrefabBuilder("ItemFxVisual");
  const root = b.group("ItemFxVisual", null, { w: 50, h: 50 });
  const ghost = b.group("bag_drag_ghost", root, { w: 50, h: 50 });
  b.component("cc.Sprite", ghost, spriteProps(null, 0));
  b.component("cc.UIOpacity", ghost, { _opacity: 180 });
  // 高亮框：2px 古铜描边，内缩 3（44×44 居中在 50×50 里）
  const highlight = b.roundRect("bag_drag_highlight", root, {
    w: 44, h: 44, fill: color(0, 0, 0, 0), stroke: T.gold[4], lineWidth: 2, radius: 0,
  });
  const cloth = b.group("cloth_in_show", root, { w: 400, h: 400 });
  b.component("cc.Sprite", cloth, spriteProps(null, 1));
  const weapon = b.group("weapon_in_show", root, { w: 400, h: 400 });
  b.component("cc.Sprite", weapon, spriteProps(null, 1));
  const upgrade = b.group("upgrade_effect", root, { w: 0, h: 0 });
  b.component("cc.Sprite", upgrade, spriteProps(null, 1));
  b.custom(scriptType("ui/components/common/ItemFxView.ts.meta"), root, {
    ghostNode: { __id__: ghost }, highlightNode: { __id__: highlight },
    clothNode: { __id__: cloth }, weaponNode: { __id__: weapon }, upgradeNode: { __id__: upgrade },
  });
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("ItemFxVisual", UUIDS[rel]));
  console.log(`生成 ${out.path}`);
}

function buildWarehouseGrid() {
  const rel = "ui/prefabs/lib/WarehouseGrid.prefab";
  const b = new PrefabBuilder("WarehouseGrid");
  const root = b.group("WarehouseGrid", null, { w: 580, h: 0, anchor: [0.5, 1] });
  b.layout(root, { type: "vertical", resizeMode: 0, spacingY: 3 });
  for (let row = 0; row < 28; row++) {
    const rowNode = b.group(`warehouse_row_${row}`, root, { w: 580, h: 50 });
    b.layout(rowNode, { type: "horizontal", resizeMode: 0, spacingX: 3 });
    for (let col = 0; col < 11; col++) {
      b.roundRect(`warehouse_slot_${row}_${col}`, rowNode, {
        w: 50, h: 50, fill: T.surface[1], stroke: T.line[2], lineWidth: 1, radius: 2,
      });
    }
  }
  const out = b.finish("ui/prefabs/lib");
  ensureMeta(rel + ".meta", prefabMeta("WarehouseGrid", UUIDS[rel]));
  console.log(`生成 ${out.path} nodes=${out.nodes}`);
}

/** Slot.prefab 最小补丁：只加 GoodIconView 组件，不动既有节点 / fileId / 样式 */
function patchSlot() {
  const ctx = patch.load("ui/prefabs/lib/Slot.prefab");
  const { b, rootIdx } = ctx;
  const objs = b.objs;
  const type = scriptType("ui/components/common/GoodIconView.ts.meta");
  if (!objs.some((o) => o && o.__type__ === type && o.node?.__id__ === rootIdx)) {
    const ids = {};
    for (const name of ["good_icon", "equipment_border", "good_stack_badge", "good_cooldown"]) {
      const id = patch.findNode(objs, name);
      if (id < 0) throw new Error(`Slot.prefab 缺静态物品节点 ${name}`);
      ids[name] = id;
    }
    b.custom(type, rootIdx, {
      iconNode: { __id__: ids.good_icon }, borderNode: { __id__: ids.equipment_border },
      badgeNode: { __id__: ids.good_stack_badge }, cooldownNode: { __id__: ids.good_cooldown },
    });
    patch.commit(ctx);
    console.log("patch ui/prefabs/lib/Slot.prefab 挂 GoodIconView（幂等）");
  }
}

/** Game.scene 幂等补四份 prefab 引用 */
function patchScene() {
  const file = path.join(ASSETS, "scenes/Game.scene");
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const type = scriptType("ui/Game.ts.meta");
  const component = objs.find((o) => o && o.__type__ === type);
  if (!component) throw new Error("Game.scene 找不到 Game 组件");
  const fields = {
    dropItemPrefab: "ui/prefabs/lib/DropItem.prefab",
    goodIconPrefab: "ui/prefabs/lib/GoodIcon.prefab",
    itemFxVisualPrefab: "ui/prefabs/lib/ItemFxVisual.prefab",
    warehouseGridPrefab: "ui/prefabs/lib/WarehouseGrid.prefab",
  };
  let changed = false;
  for (const [field, rel] of Object.entries(fields)) {
    const ref = prefabRef(rel);
    if (JSON.stringify(component[field]) !== JSON.stringify(ref)) {
      component[field] = ref;
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
    console.log("patch scenes/Game.scene 四份 prefab 引用（幂等）");
  }
}

function main() {
  for (const [rel, uuid] of Object.entries(UUIDS)) {
    if (rel.endsWith(".ts.meta")) viewMeta(rel, uuid);
  }
  buildDropItem();
  buildGoodIcon();
  buildItemFx();
  buildWarehouseGrid();
  patchSlot();
  patchScene();
}

if (require.main === module) main();
module.exports = { main, UUIDS };
