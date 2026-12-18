#!/usr/bin/env node
/**
 * 幂等：把七枚渲染层容器烘进 Game.scene 的 Canvas（#2296）
 *
 * 以前 LayerManager 在运行时 `new Node` 建图层容器；零豁免口径下改为场景静态节点，
 * 运行时只按名字取并 fail-fast。层级顺序 = 数组顺序（地面圈那层在掉落层之后、角色层之前）。
 * 生成结果是 scene 的静态件，重跑不会新增重复节点 / 不换 uuid。
 */
const fs = require("fs");
const path = require("path");

const SCENE = path.resolve(__dirname, "../assets/scenes/Game.scene");
const LAYERS = [
  { name: "map_layer", bit: 1, id: "lyrMapLayer0000000000000" },
  { name: "drop_layer", bit: 2, id: "lyrDropLayer000000000000" },
  { name: "effect_under_layer", bit: 64, id: "lyrEffectUnder000000000" },
  { name: "game_layer", bit: 4, id: "lyrGameLayer00000000000" },
  { name: "monster_layer", bit: 8, id: "lyrMonsterLayer0000000" },
  { name: "effect_layer", bit: 16, id: "lyrEffectLayer000000000" },
  { name: "ui_layer", bit: 32, id: "lyrUiLayer000000000000" },
];

function nodeTemplate(index, layer) {
  const zero = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
  return {
    __type__: "cc.Node",
    _name: layer.name,
    _objFlags: 0,
    __editorExtras__: {},
    _parent: { __id__: index },
    _children: [],
    _active: true,
    _components: [],
    _prefab: null,
    _lpos: { ...zero },
    _lrot: { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 },
    _lscale: { __type__: "cc.Vec3", x: 1, y: 1, z: 1 },
    _mobility: 0,
    _layer: layer.bit,
    _euler: { ...zero },
    _id: layer.id,
  };
}

const doc = JSON.parse(fs.readFileSync(SCENE, "utf8"));
const canvasIndex = doc.findIndex((o) => o.__type__ === "cc.Node" && o._name === "Canvas");
if (canvasIndex < 0) throw new Error("[gen-game-layer-nodes] Game.scene 里找不到 Canvas");
const canvas = doc[canvasIndex];
let changed = false;

for (const layer of LAYERS) {
  const existing = doc.find((o) => o.__type__ === "cc.Node" && o._name === layer.name);
  if (existing) {
    // 已有节点：只校验父子关系，不重写编辑器可能改过的变换
    if (existing._parent?.__id__ !== canvasIndex) throw new Error(`[gen-game-layer-nodes] ${layer.name} 不在 Canvas 下`);
    continue;
  }
  const index = doc.length;
  doc.push(nodeTemplate(canvasIndex, layer));
  canvas._children.push({ __id__: index });
  changed = true;
}

if (changed) {
  fs.writeFileSync(SCENE, JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.log(`✔ 已把 ${LAYERS.length} 枚渲染层烘进 Game.scene/Canvas（幂等）`);
} else {
  console.log("✔ 七枚渲染层已在 Game.scene/Canvas，无需改动");
}
