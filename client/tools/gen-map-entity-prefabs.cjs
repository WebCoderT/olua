#!/usr/bin/env node
/**
 * 地图实体 prefab 生成器（#2166）：NPC / 传送点共用一套结构，产出两份独立 prefab
 *
 * - `ui/prefabs/map/NpcEntity.prefab`
 * - `ui/prefabs/map/TeleportEntity.prefab`
 *
 * ## 为什么要烘成 prefab
 *
 * 旧 `createNpcNode` / `createTeleportNode`（monster-parts.ts）用 `new Node` +
 * `addComponent` 逐控件拼 100×170 的实体：名字条 100×20、精灵区 100×150、传送点光效，
 * 锚点 0.5/0（脚底）—— 几何口径靠两份注释「逐字同口径」维持，违反 #2142 第一硬规则。
 * 现在几何全烘进 prefab，运行时 `instantiate` + `MapEntity` 组件填后端快照数据，
 * 不写任何尺寸 / 位置 / 颜色（缩放与偏移是快照数据，由调用方作为数据传入）。
 *
 * ## 两份独立（不合并共用）
 *
 * 结构逐项同构，但各自独立 —— NPC 与传送点将来会分叉（传送点多光效），合并会强绑定。
 * 两份都挂 `MapEntity` 根组件，节点引用走 `@property`，运行时不按名字翻子节点。
 *
 * ## 几何口径（与旧 createNpcNode / createTeleportNode 逐项一致）
 *
 * - 根 100×170 锚点 [0.5, 0]：底边中心 = 快照落点 = 脚底
 * - 名字条 `entity_label` 100×20，中心 y=+160（顶）
 * - 精灵区 `entity_art_area` 100×150，中心 y=+75
 * - 外观 `entity_art` 铺满精灵区（100×150，中心），锚点默认中心；scale/pos 是快照数据
 * - 光效 `entity_effect` 同挂精灵区、同中心（仅 TeleportEntity，默认不 active，
 *   有 effect 数据时运行时开）—— 不占竖排布局
 *
 * ## 编辑器样板值（#2169）
 *
 * prefab 里给 label 一句占位文案、给 sprite 一张占位图，让编辑器打开就能看到效果 ——
 * **只是样板，不是数据**：运行时 MapEntity.setName 一定覆盖文案、AnimationHelper 播帧
 * 一定替换 spriteFrame（后端快照才是唯一数据来源）。占位图的 uuid 从 png.meta 现读，
 * 素材删了/改名就留空并 warn，不硬编码别人的 uuid。
 *
 * 幂等：每次重跑覆盖两份 prefab（几何单一来源 = 本脚本）。
 * 用法：node client/tools/gen-map-entity-prefabs.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, color, size, vec2 } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const OUT = "ui/prefabs/map";
const ENTITY_COMP = scriptType("ui/components/map/MapEntity.ts.meta");
/** 两份 prefab 的固定 uuid（写进 .meta，Game 场景按它注入） */
const UUIDS = {
  NpcEntity: "9f3a1c72-5e84-4b0d-8a61-2c7e4f9b3d15",
  TeleportEntity: "b6d2e884-7a13-4c9f-a50e-3d81f6c2b947",
};

/** cc.Sprite 落盘字段（对齐 Cocos 3.8.7 引擎写出形状，见 lib/SpriteSlot.prefab） */
function spriteProps(frameUuid = null) {
  return {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: frameUuid ? { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" } : null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 0, // CUSTOM：帧替换后按节点尺寸显示
    _fillCenter: vec2(0, 0),
    _fillStart: 0,
    _fillRange: 0,
    _trim: false,
    _isFlipX: false,
    _isFlipY: false,
  };
}

/**
 * 从一张 png 的 .meta 里读 spriteFrame 子资源 uuid（`@f9941`）
 *
 * 读不到（素材删了 / 改名 / meta 格式变）就返回 null —— prefab 留空 spriteFrame，
 * 编辑器看到空白但不会断链，运行时照常从后端数据播帧。
 */
function spriteFrameUuidOf(pngRel) {
  const metaFile = path.join(ASSETS, "resources", pngRel + ".png.meta");
  if (!fs.existsSync(metaFile)) {
    console.warn(`  · 占位图 ${pngRel} 的 meta 不存在，spriteFrame 留空`);
    return null;
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
    const frame = Object.values(meta.subMetas ?? {}).find((m) => m && m.name === "spriteFrame");
    if (!frame || !frame.uuid) throw new Error("meta 里没有 spriteFrame 子资源");
    return frame.uuid;
  } catch (error) {
    console.warn(`  · 占位图 ${pngRel} 读 spriteFrame 失败（${error.message}），留空`);
    return null;
  }
}

function ensureMeta(file, uuid) {
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, JSON.stringify({
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid,
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: true },
  }, null, 2) + "\n");
}

/**
 * 一份地图实体 prefab
 * @param {string} name 文件名（NpcEntity / TeleportEntity）
 * @param {boolean} withEffect 是否挂光效节点（传送点 true）
 * @param {{label: string, art: string, effect?: string}} sample 编辑器样板（文案 + 占位图相对路径）
 */
function buildEntity(name, withEffect, sample) {
  const artFrame = spriteFrameUuidOf(sample.art);
  const effectFrame = sample.effect ? spriteFrameUuidOf(sample.effect) : null;
  const b = new PrefabBuilder(name);
  // 根：100×170 锚点脚底（底边中心 = 快照落点）
  const root = b.group(name, null, { w: 100, h: 170, anchor: [0.5, 0] });

  // 名字条 100×20 在顶（中心 y=+160）
  const label = b.label("entity_label", root, {
    x: 0, y: 160, w: 100, h: 20, text: sample.label, fontSize: 12, color: color(255, 255, 255), hAlign: 1, vAlign: 1,
  });

  // 精灵区 100×150 在下（中心 y=+75）
  const artArea = b.group("entity_art_area", root, { x: 0, y: 75, w: 100, h: 150 });
  // 外观节点：铺满精灵区，挂 cc.Sprite（运行时 AnimationHelper 在它上面 add Animation 播帧）
  const art = b.group("entity_art", artArea, { w: 100, h: 150 });
  b.component("cc.Sprite", art, spriteProps(artFrame));

  // 光效节点（传送点专用）：同挂精灵区，默认隐藏，有 effect 数据时运行时开
  let effect = -1;
  if (withEffect) {
    effect = b.group("entity_effect", artArea, { w: 100, h: 150, active: false });
    b.component("cc.Sprite", effect, spriteProps(effectFrame));
  }

  // 根组件：填名字 / 设缩放偏移 / 播动画目标节点引用
  b.custom(ENTITY_COMP, root, {
    nameLabel: { __id__: label },
    artNode: { __id__: art },
    effectNode: effect >= 0 ? { __id__: effect } : null,
  });

  b.finish(OUT);
  const prefabFile = path.join(ASSETS, OUT, `${name}.prefab`);
  ensureMeta(prefabFile + ".meta", UUIDS[name]);
  console.log(`${name}.prefab generated`);
}

function main() {
  fs.mkdirSync(path.join(ASSETS, OUT), { recursive: true });
  buildEntity("NpcEntity", false, { label: "NPC", art: "npc/2110" });
  buildEntity("TeleportEntity", true, { label: "传送点", art: "teleport/00001", effect: "teleport/00001" });
}

main();
