#!/usr/bin/env node
/**
 * 选角立绘 prefab 生成器（#2276）
 *
 * 产出 `ui/prefabs/role/RolePreview.prefab`：旧 `createRolePreview` /
 * `setRolePreviewSelected` 在运行时 createNode + createSprite 拼出来的三态全烘进这一份：
 * - 站立帧 / 展示帧（800×800 RAW Sprite，展示帧默认隐藏）
 * - 脚下选中特效（300×100 CUSTOM Sprite，默认隐藏）
 * - RolePreviewView 持三件 @property；运行时只播动画、切 active、绑点击音。
 *
 * 图集路径沿用 configs/images.ts 的快照（.cjs 读不了 TS，改素材同步这里），
 * 首帧 uuid 从 plist.meta 现读，编辑器打开就有可见样例。
 * prefab / View 的 meta uuid 固定，重跑只覆盖 prefab 内容；RoleSelector.scene 幂等补 prefab 引用。
 *
 * 用法：node client/tools/gen-role-preview-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, prefabRef, color, vec2, vec3, size } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const PREFAB_REL = "ui/prefabs/role/RolePreview.prefab";
const VIEW_REL = "ui/components/role/RolePreviewView.ts";
const UUIDS = {
  [PREFAB_REL]: "e93b7c51-4a2d-4d18-9f60-2a5c8d7b1e34",
  [`${VIEW_REL}.meta`]: "b7e4a1fc-3d62-4c90-8a5b-6f20d4c7e913",
};
const ATLAS = {
  stand: "ui/create-role/preview/1-1-stand@0.plist.meta",
  show: "ui/create-role/preview/1-1-show@0.plist.meta",
  effect: "effect/select/player@0.plist.meta",
};
const LAYOUT = {
  root: { w: 208, h: 208 },
  frame: { w: 800, h: 800 },
  effect: { x: 0, y: -180, w: 300, h: 100 },
};

function ensureMeta(rel, content) {
  const file = path.join(ASSETS, rel);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(content, null, 2) + "\n");
}

function frameUuidOf(atlasRel) {
  const metaFile = path.join(ASSETS, "resources", atlasRel);
  if (!fs.existsSync(metaFile)) throw new Error(`找不到图集 meta：${atlasRel}`);
  const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
  const frames = Object.values(meta.subMetas ?? {}).filter((m) => m && m.importer === "sprite-frame" && m.uuid);
  if (!frames.length) throw new Error(`${atlasRel} 里没有 sprite-frame`);
  return frames[0].uuid;
}

function spriteProps(frameUuid, custom = false) {
  return {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: frameUuid ? { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" } : null,
    _type: 0,
    _fillType: 0,
    _sizeMode: custom ? 0 : 1, // 0=CUSTOM（特效按配置尺寸拉伸）/ 1=RAW（帧图集原画布）
    _fillCenter: vec2(0, 0),
    _fillStart: 0,
    _fillRange: 0,
    _trim: false,
    _isFlipX: false,
    _isFlipY: false,
  };
}

function buildPrefab() {
  ensureMeta(`${VIEW_REL}.meta`, { ver: "4.0.24", importer: "typescript", imported: true, uuid: UUIDS[`${VIEW_REL}.meta`], files: [], subMetas: {}, userData: {} });
  const b = new PrefabBuilder("RolePreview");
  const root = b.group("RolePreview", null, { w: LAYOUT.root.w, h: LAYOUT.root.h });
  const stand = b.group("stand_animation", root, { w: LAYOUT.frame.w, h: LAYOUT.frame.h });
  b.component("cc.Sprite", stand, spriteProps(frameUuidOf(ATLAS.stand)));
  const show = b.group("show_animation", root, { w: LAYOUT.frame.w, h: LAYOUT.frame.h, active: false });
  b.component("cc.Sprite", show, spriteProps(frameUuidOf(ATLAS.show)));
  const effect = b.group("select_effect", root, { x: LAYOUT.effect.x, y: LAYOUT.effect.y, w: LAYOUT.effect.w, h: LAYOUT.effect.h, active: false });
  b.component("cc.Sprite", effect, spriteProps(frameUuidOf(ATLAS.effect), true));

  b.custom(scriptType(`${VIEW_REL}.meta`), root, {
    standNode: { __id__: stand },
    showNode: { __id__: show },
    effectNode: { __id__: effect },
  });

  const out = b.finish("ui/prefabs/role");
  ensureMeta(`${PREFAB_REL}.meta`, {
    ver: "1.1.50",
    importer: "prefab",
    imported: true,
    uuid: UUIDS[PREFAB_REL],
    files: [".json"],
    subMetas: {},
    userData: { syncNodeName: "RolePreview" },
  });
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components} dangling=0`);
}

function patchScene() {
  const file = path.join(ASSETS, "scenes/RoleSelector.scene");
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const component = objs.find((o) => o && o.__type__ === scriptType("ui/RoleSelector.ts.meta"));
  if (!component) throw new Error("RoleSelector.scene 找不到 RoleSelector 组件");
  component.rolePreviewPrefab = prefabRef(PREFAB_REL);
  fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
}

buildPrefab();
patchScene();
