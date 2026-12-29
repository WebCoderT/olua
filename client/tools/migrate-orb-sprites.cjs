#!/usr/bin/env node
/**
 * 血球 / 蓝球：把运行时 Graphics 绘制迁成 prefab 里的静态 Sprite 图片（#2201）
 *
 * 背景：RoleOrbView.onLoad 过去调 GameUiHelper.createRoundOrb 现画金环、球腔、柔光、
 * 遮罩液面与黑圈 —— 绘制指令不进 prefab，编辑器里球槽是空节点，TS 也越过「只写逻辑 / 数据」
 * 的边界。本项目已放入两张球形图（resources/ui/bgs/hp_mp.png、hp_mp_frame.png），
 * 本脚本把它们烘进 RoleOrb.prefab：
 *
 *   OrbSlot
 *     ├─ OrbFrame  Sprite(hp_mp_frame)   底框 / 空球
 *     └─ OrbFill   Sprite(hp_mp, FILLED/VERTICAL)  液面：TS 只写 fillRange
 *
 * 幂等：已有 OrbFrame / OrbFill 就直接退出；编辑器周期性回写覆盖后可重跑。
 *
 * 用法：node client/tools/migrate-orb-sprites.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PREFAB = path.join(ROOT, "assets/ui/features/hud/RoleOrb.prefab");

/** sprite-frame 子资源 uuid（两张图 .meta 的 subMetas.f9941.uuid） */
const FRAME_UUID = "17f432f6-7a5f-454f-96d2-899870b8a7c8@f9941"; // hp_mp_frame.png
const FILL_UUID = "d630227e-5037-4474-ba95-306896e430a6@f9941";  // hp_mp.png

/** 固定 fileId（22 字符，Cocos 风格；写死保证多次重跑结果一致） */
const IDS = {
  frame: { node: "OrbFrame00000000000000", sprite: "OrbFrameSprite00000000", ut: "OrbFrameUITrans000000" },
  fill: { node: "OrbFill00000000000000", sprite: "OrbFillSprite00000000", ut: "OrbFillUITrans000000" },
};

const vec3 = () => ({ __type__: "cc.Vec3", x: 0, y: 0, z: 0 });
const quat = () => ({ __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 });
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const anchor = () => ({ __type__: "cc.Vec2", x: 0.5, y: 0.5 });
const white = () => ({ __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 });

/**
 * 追加一对静态 Sprite 节点（底框 / 液面）
 * 节点顺序 = 绘制层级：先底框、后液面，液面压在底框之上。
 */
function addSpriteLayer(objs, parentIdx, rootIdx, name, fileIds, spriteFrameUuid, filled) {
  const utIdx = objs.length;
  const spriteIdx = utIdx + 1;
  const nodeIdx = utIdx + 2;
  const infoIdx = utIdx + 3;
  const utCompInfoIdx = utIdx + 4;
  const spriteCompInfoIdx = utIdx + 5;

  objs.push(
    {
      __type__: "cc.UITransform",
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeIdx },
      _enabled: true,
      _id: "",
      _priority: 0,
      _contentSize: size(90, 90),
      _anchorPoint: anchor(),
      __prefab: { __id__: utCompInfoIdx },
    },
    {
      __type__: "cc.Sprite",
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeIdx },
      _enabled: true,
      __prefab: { __id__: spriteCompInfoIdx },
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: white(),
      _spriteFrame: { __uuid__: spriteFrameUuid, __expectedType__: "cc.SpriteFrame" },
      // cc.Sprite.Type.FILLED = 3；FillType.VERTICAL = 1（液面自下而上）
      _type: filled ? 3 : 0,
      _fillType: filled ? 1 : 0,
      _sizeMode: 0,
      _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
      _fillStart: 0,
      _fillRange: filled ? 1 : 0,
      _isTrimmedMode: true,
      _useGrayscale: false,
      _atlas: null,
      _id: "",
    },
    {
      __type__: "cc.Node",
      _name: name,
      _objFlags: 0,
      _parent: { __id__: parentIdx },
      _children: [],
      _active: true,
      _components: [{ __id__: utIdx }, { __id__: spriteIdx }],
      _lpos: vec3(),
      _lrot: quat(),
      _lscale: { __type__: "cc.Vec3", x: 1, y: 1, z: 1 },
      _layer: 33554432,
      _euler: vec3(),
      _id: "",
      _prefab: { __id__: infoIdx },
    },
    {
      __type__: "cc.PrefabInfo",
      root: { __id__: rootIdx },
      asset: { __id__: 0 },
      fileId: fileIds.node,
      instance: null,
      targetOverrides: null,
    },
    {
      __type__: "cc.CompPrefabInfo",
      fileId: fileIds.ut,
    },
    {
      __type__: "cc.CompPrefabInfo",
      fileId: fileIds.sprite,
    },
  );
  return { nodeIdx, spriteIdx };
}

const objs = JSON.parse(fs.readFileSync(PREFAB, "utf8"));
if (objs.some((o) => o && (o._name === "OrbFrame" || o._name === "OrbFill"))) {
  console.log("RoleOrb.prefab 已有静态图片节点，跳过");
} else {
  const root = objs.find((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  const slot = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "OrbSlot");
  const view = objs.find((o) => o && o.fillTop && o.fillBottom && o.captionNode);
  if (!root || !slot || !view) throw new Error("RoleOrb.prefab 结构不符预期（根 / OrbSlot / RoleOrbView 缺件）");
  const rootIdx = objs.indexOf(root);
  const slotIdx = objs.indexOf(slot);

  const frame = addSpriteLayer(objs, slotIdx, rootIdx, "OrbFrame", IDS.frame, FRAME_UUID, false);
  const fill = addSpriteLayer(objs, slotIdx, rootIdx, "OrbFill", IDS.fill, FILL_UUID, true);
  slot._children.push({ __id__: frame.nodeIdx }, { __id__: fill.nodeIdx });

  // 视图组件：删掉 Graphics 液面的两端色 @property，改为绑定填充 Sprite
  delete view.fillTop;
  delete view.fillBottom;
  view.fillSprite = { __id__: fill.spriteIdx };

  fs.writeFileSync(PREFAB, JSON.stringify(objs, null, 2) + "\n", "utf8");
  console.log("RoleOrb.prefab 已烘入 OrbFrame(hp_mp_frame) + OrbFill(hp_mp, FILLED/VERTICAL)");
}

/**
 * BottomBar.prefab：血球 / 蓝球实例上旧的 fillTop / fillBottom override 已无对应属性
 * （#2201 颜色归 prefab 图片，RoleOrbView 不再声明这两个 @property），不清会让
 * test-prefab-overrides 的陈旧属性审计报 error。删除对象后做全局 __id__ 重映射。
 */
const BAR = path.join(ROOT, "assets/ui/features/hud/BottomBar.prefab");
const bar = JSON.parse(fs.readFileSync(BAR, "utf8"));
const stale = [];
bar.forEach((o, i) => {
  if (o && o.__type__ === "CCPropertyOverrideInfo" && ["fillTop", "fillBottom"].includes(o.propertyPath?.[0])) stale.push(i);
});
if (!stale.length) {
  console.log("BottomBar.prefab 无陈旧 fillTop / fillBottom override，跳过");
} else {
  const del = new Set();
  for (const i of stale) {
    del.add(i);
    if (bar[i].targetInfo) del.add(bar[i].targetInfo.__id__);
  }
  let removed = 0;
  for (const o of bar) {
    if (o && o.__type__ === "cc.PrefabInstance" && Array.isArray(o.propertyOverrides)) {
      const before = o.propertyOverrides.length;
      o.propertyOverrides = o.propertyOverrides.filter((r) => !stale.includes(r.__id__));
      removed += before - o.propertyOverrides.length;
    }
  }
  const map = new Map();
  let next = 0;
  bar.forEach((_, i) => { if (!del.has(i)) map.set(i, next++); });
  const remap = (v) => {
    if (Array.isArray(v)) return v.map(remap);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) {
        if (k === "__id__" && typeof v[k] === "number") {
          if (!map.has(v[k])) throw new Error(`BottomBar.prefab dangling __id__ ${v[k]}`);
          out[k] = map.get(v[k]);
        } else out[k] = remap(v[k]);
      }
      return out;
    }
    return v;
  };
  const compact = bar.filter((_, i) => !del.has(i)).map(remap);
  fs.writeFileSync(BAR, JSON.stringify(compact, null, 2) + "\n", "utf8");
  console.log(`BottomBar.prefab 已清 ${removed} 条陈旧液面色 override（${del.size} 个对象），__id__ 已重映射`);
}
