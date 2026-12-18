#!/usr/bin/env node
/**
 * 矢量条改静态分段填充（#2301，幂等）
 *
 * 旧组件在运行时用 Graphics 画填充；现在填充本体烘成 prefab 里的一排静态小段，
 * 组件只按业务比例切段 active。脚本在既有 prefab 上追加小段并回填组件 segments 字段，
 * 不重烘整份 prefab；重复执行只校正已有字段，不追加第二份。
 *
 * 用法：node client/tools/gen-segment-bar-fills.cjs
 */
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { color } = require("./lib/prefab-builder.cjs");

const SEGMENTS = 24;

const SPECS = [
  { rel: "ui/prefabs/hud/MonsterHead.prefab", node: "monster_hp_bar_fill", type: "e8a4cH2K5NNV44Kbxs9nHol" },
  { rel: "ui/prefabs/hud/RoleExpBar.prefab", node: "exp_bar_fill", type: "7a31cbSnoRLUKP3LG2B4LSp" },
  { rel: "ui/prefabs/hud/MonsterInfoPanel.prefab", node: "monster_hp_fill", type: "7a31cbSnoRLUKP3LG2B4LSp", index: 0 },
  { rel: "ui/prefabs/dialogs/NobleDialog.prefab", node: "noble_recharge_fill", type: "7a31cbSnoRLUKP3LG2B4LSp", index: 0 },
  { rel: "ui/prefabs/role/BasicRole.prefab", node: "role_hp_bar_fill", type: "7a31cbSnoRLUKP3LG2B4LSp" },
];

function componentOf(objs, nodeId, type) {
  return (objs[nodeId]?._components ?? [])
    .map((ref) => objs[ref.__id__])
    .find((comp) => comp && comp.__type__ === type) ?? null;
}

function patchOne(spec) {
  const ctx = patch.load(spec.rel);
  const objs = ctx.b.objs;
  const matches = objs
    .map((o, i) => (o && o.__type__ === "cc.Node" && o._name === spec.node ? i : -1))
    .filter((i) => i >= 0);
  const fillId = spec.index === undefined ? matches[0] : matches[spec.index];
  if (fillId === undefined) throw new Error(`${spec.rel}: 找不到填充节点 ${spec.node}`);
  const comp = componentOf(objs, fillId, spec.type);
  if (!comp) throw new Error(`${spec.rel}: 填充节点缺组件 ${spec.type}`);
  const ui = componentOf(objs, fillId, "cc.UITransform");
  if (!ui) throw new Error(`${spec.rel}: 填充节点缺 UITransform`);

  const insetX = Math.max(0, comp.insetX ?? 0);
  const insetY = Math.max(0, comp.insetY ?? 0);
  const innerW = Math.max(0, ui._contentSize.width - insetX * 2);
  const innerH = Math.max(0, ui._contentSize.height - insetY * 2);
  if (innerW <= 0 || innerH <= 0) throw new Error(`${spec.rel}: 填充区尺寸非法`);
  const src = comp.fillColor ?? { r: 224, g: 86, b: 47, a: 255 };
  const fill = color(src.r, src.g, src.b, src.a);
  const segW = innerW / SEGMENTS;
  const sample = Number.isFinite(comp.ratio) ? comp.ratio : 1;

  const segments = [];
  for (let i = 0; i < SEGMENTS; i += 1) {
    const name = `bar_segment_${String(i + 1).padStart(2, "0")}`;
    let id = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name && o._parent?.__id__ === fillId);
    if (id < 0) {
      id = ctx.b.fillRect(name, fillId, {
        x: -innerW / 2 + segW * (i + 0.5),
        y: 0,
        w: segW,
        h: innerH,
        fill,
        active: (i + 1) / SEGMENTS <= sample + 1e-6,
      });
    }
    segments.push({ __id__: id });
  }
  comp.segments = segments;
  patch.commit(ctx);
  console.log(`${spec.rel}: ${spec.node} 静态段 ${segments.length} 节`);
}

SPECS.forEach(patchOne);
console.log("分段填充已烘入 5 份 prefab（幂等）");
