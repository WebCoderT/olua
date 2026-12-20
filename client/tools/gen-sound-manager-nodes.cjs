#!/usr/bin/env node
/**
 * 幂等：给四份场景烘入常驻音效节点 `sound_manager`（#2296）
 *
 * 节点上三枚 AudioSource 的次序即 SoundManager.music / loop / sfx：
 *   music: loop=true, playOnAwake=false / loop: loop=true / sfx: loop=false。
 * 运行时只 `director.addPersistRootNode` + `getComponents(AudioSource)` 取数据接口，
 * 不再 `new Node` / `addComponent`。重跑不会新增重复节点。
 */
const fs = require("fs");
const path = require("path");

const DIR = path.resolve(__dirname, "../assets/scenes");
const SCENES = ["Game.scene", "Loading.scene", "Login.scene", "RoleSelector.scene"];
// 每份场景独立 UUID：旧版四份场景共用同一组 _id，编辑器层级面板会报重复 UUID（#2311）。
function idsFor(file) {
  const key = file.replace(/\.scene$/, "");
  return {
    node: `sndManagerNode_${key}`,
    comps: [`sndManagerMusic_${key}`, `sndManagerLoop_${key}`, `sndManagerSfx_${key}`],
  };
}

function audioSource(nodeIndex, id, loop) {
  return {
    __type__: "cc.AudioSource",
    _name: "",
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: nodeIndex },
    _enabled: true,
    _id: id,
    _clip: null,
    _loop: loop,
    _playOnAwake: false,
    _volume: 1,
    _mute: false,
    __prefab: null,
  };
}

for (const file of SCENES) {
  const abs = path.join(DIR, file);
  const doc = JSON.parse(fs.readFileSync(abs, "utf8"));
  const ids = idsFor(file);
  const existing = doc.findIndex((o) => o.__type__ === "cc.Node" && o._name === "sound_manager");
  if (existing >= 0) {
    let changed = false;
    if (doc[existing]._id !== ids.node) { doc[existing]._id = ids.node; changed = true; }
    const comps = (doc[existing]._components ?? [])
      .map((r) => doc[r.__id__])
      .filter((o) => o && o.__type__ === "cc.AudioSource");
    comps.forEach((c, i) => {
      if (ids.comps[i] && c._id !== ids.comps[i]) { c._id = ids.comps[i]; changed = true; }
    });
    if (changed) {
      fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + "\n", "utf8");
      console.log(`  ${file}: sound_manager UUID 已迁移为场景唯一值`);
    } else console.log(`  ${file}: sound_manager UUID 已唯一`);
    continue;
  }
  const sceneIndex = doc.findIndex((o) => o.__type__ === "cc.Scene");
  if (sceneIndex < 0) throw new Error(`[gen-sound-manager-nodes] ${file} 找不到 cc.Scene`);
  const nodeIndex = doc.length;
  const components = ids.comps.map((_, i) => ({ __id__: nodeIndex + 1 + i }));
  doc.push({
    __type__: "cc.Node",
    _name: "sound_manager",
    _objFlags: 0,
    __editorExtras__: {},
    _parent: { __id__: sceneIndex },
    _children: [],
    _active: true,
    _components: components,
    _prefab: null,
    _lpos: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 },
    _lrot: { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 },
    _lscale: { __type__: "cc.Vec3", x: 1, y: 1, z: 1 },
    _mobility: 0,
    _layer: 33554432,
    _euler: { __type__: "cc.Vec3", x: 0, y: 0, z: 0 },
    _id: ids.node,
  });
  doc.push(audioSource(nodeIndex, ids.comps[0], true));
  doc.push(audioSource(nodeIndex, ids.comps[1], true));
  doc.push(audioSource(nodeIndex, ids.comps[2], false));
  doc[sceneIndex]._children.push({ __id__: nodeIndex });
  fs.writeFileSync(abs, JSON.stringify(doc, null, 2) + "\n", "utf8");
  console.log(`  ${file}: 已烘 sound_manager + 3 AudioSource`);
}
