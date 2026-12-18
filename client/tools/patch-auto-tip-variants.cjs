#!/usr/bin/env node
/**
 * 自动战斗提示两态烘进 prefab（#2301，幂等）
 *
 * 战斗（金）与寻路（灰）原来靠运行时改描边 / 点色 / 字色；现在两套静态件都烘在
 * `AutoBattleTip.prefab`，组件只按业务 mode 切 active。
 *
 * 用法：node client/tools/patch-auto-tip-variants.cjs
 */
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { color, scriptType } = require("./lib/prefab-builder.cjs");

const REL = "ui/prefabs/hud/AutoBattleTip.prefab";
const FILL = color(25, 18, 9, 219);
const GRAY = color(237, 226, 204, 204);
const GRAY_DOT = color(237, 226, 204, 255);
const GRAY_GLOW = color(237, 226, 204, 110);

const ctx = patch.load(REL);
const objs = ctx.b.objs;
const rootId = ctx.rootIdx;
const viewType = scriptType("ui/components/hud/AutoBattleTipView.ts.meta");
const view = objs.find((o) => o && o.__type__ === viewType);
if (!view) throw new Error(`${REL}: 找不到 AutoBattleTipView 组件`);
const childNamed = (name) => (objs[rootId]._children ?? []).map((ref) => ref.__id__).find((id) => {
  if (objs[id]?._name === name) return true;
  const info = objs[id]?._prefab && objs[objs[id]._prefab.__id__];
  const inst = info?.instance && objs[info.instance.__id__];
  return (inst?.propertyOverrides ?? []).some((ref) => {
    const ov = objs[ref.__id__];
    return ov?.propertyPath?.[0] === "_name" && ov.value === name;
  });
});
const ensure = (name, build) => childNamed(name) ?? build();

const plate = ensure("TipPlatePath", () => ctx.b.glassPanel("TipPlatePath", rootId, {
  w: 140, h: 30, fill: FILL, border: GRAY, radius: 15, active: false,
}));
const glow = ensure("TipDotGlowPath", () => ctx.b.fillCircle("TipDotGlowPath", rootId, {
  x: -54, y: 0, w: 22, h: 22, fill: GRAY_GLOW, active: false,
}));
const dot = ensure("TipDotPath", () => ctx.b.fillCircle("TipDotPath", rootId, {
  x: -54, y: 0, w: 8, h: 8, fill: GRAY_DOT, active: false,
}));
const label = ensure("LabelPath", () => ctx.b.text("LabelPath", rootId, {
  x: 6, y: 0, w: 112, h: 30, fontSize: 14, lineHeight: 30,
  text: "自动寻路中", color: GRAY, hAlign: 1, active: false,
}));

view.platePathNode = { __id__: plate };
view.dotGlowPathNode = { __id__: glow };
view.dotPathNode = { __id__: dot };
view.labelPathNode = { __id__: label };
patch.commit(ctx);
console.log("自动战斗提示两态已烘进 AutoBattleTip.prefab（幂等）");
