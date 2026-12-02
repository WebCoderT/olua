#!/usr/bin/env node
/**
 * Game 场景 HUD 场景化生成器（登录/选角页同款做法落进游戏主场景）
 *
 * 产出 `assets/scenes/Game.scene`：六件**常驻 HUD 的 prefab 实例**直接建进场景 ——
 * 打开场景即所见即所得（此前实例化在 Game.start 运行时做，编辑器里主场景一片空）：
 *
 *   game_ui（普通容器，原点 = Canvas 中心）
 *   ├─ bottom_bar      = hud/BottomBar.prefab 实例（#1813 填满版）
 *   ├─ role_info_bar   = hud/RoleInfoBar.prefab 实例（左上角）
 *   ├─ small_map       = hud/SmallMap.prefab 实例（右上角；rail 入口按钮仍由 SmallMap 运行时实例化）
 *   ├─ quest_tracker   = hud/QuestTracker.prefab 实例（左侧标题行；任务行仍运行时生成）
 *   ├─ message_log     = hud/MessageLog.prefab 实例（右下角；消息行仍运行时生成）
 *   └─ joystick        = hud/Joystick.prefab 实例（**缺省隐藏**：触屏设备由 Joystick 构造时点亮）
 *
 * 运行时链路（Game.ts）：Game 组件的 `bottomBarNode` 等六个 `@property(Node)` 指到这些
 * 实例根，构造对应控制器时把场景节点交出去（收养子件 / 整树挂载），不再
 * `instantiate(prefab)` —— prefab 仍是外观唯一来源，实例化从「每次进场景」变成「场景自带」。
 * 控制器把实例挂进跟随主角的 ui_layer（LayerManager 口径不变），坐标语义与旧路径一致。
 *
 * 动态弹窗与其余 HUD 固定件（自动战斗提示 / 路线层 / 怪物面板 / 选中光圈）不改：
 * 它们是「按需创建」的，仍走 setPrefab 静态注入 + instantiate。
 *
 * 场景嵌入形态：同 gen-role-selector-scene —— 实例的 PrefabInfo 原样保留、
 * PrefabInstance.prefabRootNode 指向 prefab 资产、Scene._prefab 的
 * nestedPrefabInstanceRoots 登记全部实例根、搬树引用基 = treeOffset - 1。
 *
 * 用法：node client/tools/gen-game-scene.cjs
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { PrefabBuilder, scriptType } = require("./lib/prefab-builder.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(PROJECT_ROOT, "assets");
const SCENE_PATH = path.join(ASSETS, "scenes/Game.scene");

const GAME_COMP_TYPE = scriptType("ui/Game.ts.meta");

/** 六件常驻 HUD：实例名（stub _name）→ hud prefab 路径 → Game 组件字段（root = prefab 内部根节点名，override 用） */
const HUD_INSTANCES = [
  { name: "bottom_bar", rel: "ui/prefabs/hud/BottomBar.prefab", field: "bottomBarNode" },
  { name: "role_info_bar", rel: "ui/prefabs/hud/RoleInfoBar.prefab", field: "roleInfoBarNode" },
  { name: "small_map", rel: "ui/prefabs/hud/SmallMap.prefab", field: "smallMapNode" },
  { name: "quest_tracker", rel: "ui/prefabs/hud/QuestTracker.prefab", field: "questTrackerNode" },
  { name: "message_log", rel: "ui/prefabs/hud/MessageLog.prefab", field: "messageLogNode" },
  // 摇杆缺省隐藏：桌面端不建摇杆（sys.isMobile 才构造），触屏设备由 Joystick.mount 点亮
  { name: "joystick", rel: "ui/prefabs/hud/Joystick.prefab", field: "joystickNode", inactive: true },
];

//#region 生成 game_ui 树（builder 只建不落盘 —— finish 前的对象数组直接搬进场景）

const b = new PrefabBuilder("GameUI");
const root = b.node("game_ui", null);
b.ui(root, 1920, 1080);
const stubIds = {};
for (const hud of HUD_INSTANCES) {
  const overrides = [];
  if (hud.inactive) {
    // override 的 node 键 = prefab 内部根节点名（Joystick.prefab 的根就叫 Joystick）
    const rootName = JSON.parse(fs.readFileSync(path.join(ASSETS, hud.rel), "utf8")).find((o) => o?.__type__ === "cc.Node")?._name;
    if (!rootName) throw new Error(`${hud.rel} 里找不到根节点名`);
    overrides.push({ node: rootName, path: ["_active"], value: false });
  }
  stubIds[hud.name] = b.instance(root, { rel: hud.rel, name: hud.name, overrides });
}

//#endregion

//#region 场景六步手术（同 gen-role-selector-scene：幂等清理 → 重映射 → 搬树 → 登记 → 回填）

/** 随机 22 位 base64 id（场景节点 _id / 编辑器 fileId 同款格式） */
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const sceneId = () => Array.from({ length: 22 }, () => B64[crypto.randomInt(64)]).join("");

const scene = JSON.parse(fs.readFileSync(SCENE_PATH, "utf8"));
const sceneCanvas0 = scene.find((o) => o && o.__type__ === "cc.Node" && o._name === "Canvas");
if (!sceneCanvas0) throw new Error("Game.scene 里找不到 Canvas");
const cameraChildId = (sceneCanvas0._children ?? []).find((ref) => scene[ref.__id__]?._name === "Camera")?.__id__;

// --- 1. 幂等清理：Canvas 下除 Camera 外整棵删掉（上次生成的 game_ui 重建），Game 组件留在 Canvas 上 ---
const removedObjs = new Set();
/** 从起点对象出发收集整个引用闭包（_parent 向上指不收） */
const collectTree = (startId, into) => {
  const queue = [startId];
  while (queue.length) {
    const id = queue.pop();
    if (into.has(id) || !scene[id]) continue;
    into.add(id);
    const walk = (v) => {
      if (Array.isArray(v)) return v.forEach(walk);
      if (v && typeof v === "object") {
        if (Number.isInteger(v.__id__)) queue.push(v.__id__);
        else for (const [k, val] of Object.entries(v)) if (k !== "_parent") walk(val);
      }
    };
    for (const [k, val] of Object.entries(scene[id])) if (k !== "_parent") walk(val);
  }
};
for (const childRef of sceneCanvas0._children ?? []) {
  if (childRef.__id__ === cameraChildId) continue;
  collectTree(childRef.__id__, removedObjs);
}
sceneCanvas0._children = (sceneCanvas0._children ?? []).filter((ref) => !removedObjs.has(ref.__id__));
// Scene._prefab：登记表清空后整个 PrefabInfo 也删（重建时重新挂）
const sceneNode0 = scene[1];
if (sceneNode0._prefab) removedObjs.add(sceneNode0._prefab.__id__);
sceneNode0._prefab = null;

// --- 2. 重映射旧对象（删掉的 id 挖掉，其余平移；objs[0] 的 SceneAsset 最后重写，旧的不搬） ---
const keepOld = scene.map((obj, i) => (obj && i > 0 && !removedObjs.has(i) ? i : -1)).filter((i) => i >= 0);
const old2new = new Map(keepOld.map((old, i) => [old, i + 1])); // 新 objs[0] 留给 SceneAsset
const remapRefs = (value) => {
  if (Array.isArray(value)) return value.map(remapRefs);
  if (value && typeof value === "object") {
    if ("__id__" in value && Number.isInteger(value.__id__)) return { __id__: old2new.get(value.__id__) };
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = remapRefs(v);
    return out;
  }
  return value;
};
const objs = [null]; // 占位，最后写 SceneAsset
for (const old of keepOld) objs.push(remapRefs(scene[old]));
const newId = { sceneRoot: old2new.get(1), canvas: old2new.get(2), cameraNode: old2new.get(3) };

// --- 3. game_ui 树搬进场景（引用基 = treeOffset - 1：builder objs[0] 是 null 占位，引用从 1 起） ---
const treeOffset = objs.length;
const refBase = treeOffset - 1;
const shiftIds = (value) => {
  if (Array.isArray(value)) return value.map(shiftIds);
  if (value && typeof value === "object") {
    if (Number.isInteger(value.__id__)) return { __id__: value.__id__ + refBase };
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = shiftIds(v);
    return out;
  }
  return value;
};
let treeRootId = -1;
for (let i = 1; i < b.objs.length; i++) {
  const o = b.objs[i];
  if (!o) continue;
  const copy = shiftIds(JSON.parse(JSON.stringify(o)));
  if (o.__type__ === "cc.Node") {
    if (!o._prefab) copy._id = sceneId(); // 普通节点补场景 id；实例占位节点保持无 _id（编辑器样本形态）
    if (o._parent === null) {
      copy._parent = { __id__: newId.canvas }; // 树根挂 Canvas
      treeRootId = objs.length;
    }
  } else if (o.node && o.__prefab === null) {
    copy._id = sceneId(); // 组件补 _id（builder pre-finish 是空串）
  }
  if (o.__type__ === "cc.PrefabInfo") copy.fileId = sceneId(); // PrefabInfo.fileId 每场景现配
  objs.push(copy);
}
if (treeRootId < 0) throw new Error("game_ui 树没找到根节点（b.node(…, null) 没建？）");
objs[newId.canvas]._children.push({ __id__: treeRootId });

// 自检：builder 与场景类型逐对象对齐 + 引用有效性（偏 +1 时类型对齐也看不出，只看引用越界）
{
  const mismatches = [];
  for (let i = 1; i < b.objs.length; i++) {
    const bt = b.objs[i]?.__type__;
    const st = objs[refBase + i]?.__type__;
    if (bt !== st) mismatches.push(`#${i}: builder=${bt} scene@${refBase + i}=${st}`);
  }
  const shift = (v) => {
    if (Array.isArray(v)) return v.some(shift);
    if (v && typeof v === "object") {
      if (Number.isInteger(v.__id__)) return v.__id__ + refBase >= objs.length;
      return Object.values(v).some(shift);
    }
    return false;
  };
  for (let i = 1; i < b.objs.length; i++) {
    if (shift(b.objs[i])) mismatches.push(`#${i}: 引用越界`);
  }
  if (mismatches.length) throw new Error(`树搬引自检失败：\n${mismatches.slice(0, 10).join("\n")}`);
}

// --- 4. Game 组件接线：六件 HUD 的 @property(Node) 指到实例根，旧 prefab 字段一并清掉 ---
{
  const gameComp = objs.find((o) => o && o.__type__ === GAME_COMP_TYPE);
  if (!gameComp) throw new Error("Game.scene 里找不到 Game 组件");
  for (const hud of HUD_INSTANCES) {
    const stubId = stubIds[hud.name];
    if (!Number.isInteger(stubId)) throw new Error(`builder 里没记到实例 ${hud.name}`);
    gameComp[hud.field] = { __id__: stubId + refBase };
    delete gameComp[`${hud.field.replace(/Node$/, "")}Prefab`];
  }
}

// --- 5. Scene._prefab：登记全部实例根（编辑器保存就是这个形态） ---
const instanceStubIds = [];
objs.forEach((o) => {
  if (o && o.__type__ === "cc.PrefabInfo" && o.instance && Number.isInteger(o.root?.__id__)) {
    instanceStubIds.push(o.root.__id__);
  }
});
const sceneNode = objs[newId.sceneRoot];
sceneNode._prefab = {
  __id__: objs.push({
    __type__: "cc.PrefabInfo",
    root: null,
    asset: null,
    fileId: sceneNode._id,
    instance: null,
    targetOverrides: null,
    nestedPrefabInstanceRoots: instanceStubIds.map((id) => ({ __id__: id })),
  }) - 1,
};

// --- 6. 收尾：SceneAsset 回填 objs[0]（名字沿用 Game） ---
objs[0] = {
  __type__: "cc.SceneAsset",
  _name: "Game",
  _objFlags: 0,
  __editorExtras__: {},
  _native: "",
  scene: { __id__: newId.sceneRoot },
};
// _children 顺序 [Camera, game_ui]
objs[newId.canvas]._children = [
  { __id__: newId.cameraNode },
  { __id__: treeRootId },
];

fs.writeFileSync(SCENE_PATH, JSON.stringify(objs, null, 2) + "\n");
console.log(`Game.scene：${objs.filter(Boolean).length} 对象（Canvas 下 = Camera + game_ui 树，HUD 实例根 ${instanceStubIds.length} 枚）`);

//#endregion
