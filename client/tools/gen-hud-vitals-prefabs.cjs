#!/usr/bin/env node
/**
 * HUD 血蓝经验 prefab 生成器（#1632 批 2 收口）
 *
 * 生成 `ui/prefabs/hud/` 下的：
 * - `RoleExpBar.prefab`（256×5）：等级文字 / 进度条槽 / 百分比文字三段横排
 * - `RoleOrb.prefab`（90×90）：球槽 / 球心数值 / 球下小标题（血球与蓝球共用一份）
 *
 * 几何抄 `configs/layout/hud.ts` 的 `bottomBarLayout.expBar / hpOrb / mpOrb`（血蓝两球尺寸与文字
 * 位置完全一致，差别只在液面两端色与「生命 / 法力」文案，运行时给）。
 *
 * 条与球本身是**矢量几何**（填充随进度变 / 圆形遮罩里的竖向渐变），Graphics 绘制指令不进 prefab
 * （#1572）→ prefab 只给同尺寸空槽位，视图组件 `onLoad` 用原工厂 `createVectorBar` /
 * `createRoundOrb` 补画（`executeInEditMode`，编辑器里照样看得见）。
 *
 * 用法：node client/tools/gen-hud-vitals-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
const WHITE = color(255, 255, 255);

/** 经验条行（`bottomBarLayout.expBar`）：总宽 256，条宽 = 总宽 − 两端文字 − 两个间距 */
const EXP = {
  w: 256,
  h: 5,
  level: { w: 34, h: 12, fontSize: 10 },
  percent: { w: 26, h: 12, fontSize: 10 },
  gap: 8,
};
/** 血球 / 蓝球（`bottomBarLayout.hpOrb` 与 `mpOrb` 同尺寸同文字位置） */
const ORB = {
  size: 90,
  value: { w: 120, h: 14, fontSize: 14 },
  caption: { x: 0, y: -56, w: 60, h: 12, fontSize: 10, text: "生命", spacingX: 2 },
};

/** 给节点上的 Label 补几个 `label()` 没暴露的字段（描边 / 字距） */
function patchLabel(b, nodeId, extra) {
  const label = b.objs[b.compIdOf(nodeId, "cc.Label")];
  Object.assign(label, extra);
}

/** 经验条行（组件 `RoleExpBarView`） */
function buildRoleExpBar() {
  const b = new PrefabBuilder("RoleExpBar");
  const root = b.node("RoleExpBar", null, {});
  b.ui(root, EXP.w, EXP.h);

  // 三段横排：等级贴左、条居中、百分比贴右（坐标口径同旧代码：都以行中心为原点）
  const barWidth = EXP.w - EXP.level.w - EXP.percent.w - EXP.gap * 2;
  const leftEdge = -EXP.w / 2;
  const level = b.label("ExpLevel", root, {
    x: leftEdge + EXP.level.w / 2,
    y: 0,
    w: EXP.level.w,
    h: EXP.level.h,
    text: "1 级",
    fontSize: EXP.level.fontSize,
    color: WHITE,
  });
  const barLeft = leftEdge + EXP.level.w + EXP.gap;
  const bar = b.group("ExpBar", root, { x: barLeft + barWidth / 2, y: 0, w: barWidth, h: EXP.h });
  const percent = b.label("ExpPercent", root, {
    x: leftEdge + EXP.w - EXP.percent.w / 2,
    y: 0,
    w: EXP.percent.w,
    h: EXP.percent.h,
    text: "0%",
    fontSize: EXP.percent.fontSize,
    color: WHITE,
  });

  b.custom(scriptType("ui/components/hud/RoleExpBarView.ts.meta"), root, {
    bar: { __id__: bar },
    levelLabel: { __id__: b.compIdOf(level, "cc.Label") },
    percentLabel: { __id__: b.compIdOf(percent, "cc.Label") },
    fillColor: T.gold[3],
  });

  return b.finish("ui/prefabs/hud");
}

/** 血球 / 蓝球（组件 `RoleOrbView`） */
function buildRoleOrb() {
  const b = new PrefabBuilder("RoleOrb");
  const root = b.node("RoleOrb", null, {});
  b.ui(root, ORB.size, ORB.size);

  // 球槽：直径 = prefab 里的尺寸，球体由视图组件 onLoad 现画进这里
  const slot = b.group("OrbSlot", root, { x: 0, y: 0, w: ORB.size, h: ORB.size });
  // 球心数值（描边口径同 createHpText：2px 深色描边，否则压在同色液面上会糊）
  const value = b.label("OrbValue", root, {
    x: 0,
    y: 0,
    w: ORB.value.w,
    h: ORB.value.h,
    text: "100 / 100",
    fontSize: ORB.value.fontSize,
    color: WHITE,
  });
  patchLabel(b, value, { _enableOutline: true, _outlineWidth: 2, _outlineColor: T.surface[0] });
  // 球下小标题（稿 .orb-cap：10px、字距拉开、text-3）
  const caption = b.label("OrbCaption", root, {
    x: ORB.caption.x,
    y: ORB.caption.y,
    w: ORB.caption.w,
    h: ORB.caption.h,
    text: ORB.caption.text,
    fontSize: ORB.caption.fontSize,
    color: T.text[3],
  });
  patchLabel(b, caption, { _spacingX: ORB.caption.spacingX });

  b.custom(scriptType("ui/components/hud/RoleOrbView.ts.meta"), root, {
    orb: { __id__: slot },
    valueLabel: { __id__: b.compIdOf(value, "cc.Label") },
    caption: { __id__: b.compIdOf(caption, "cc.Label") },
    // 血球缺省色（hpHi = ember3 / ember1）；蓝球由 RoleMpOrb 在挂载前改掉
    fillTop: T.ember[3],
    fillBottom: T.ember[1],
  });

  return b.finish("ui/prefabs/hud");
}

const written = [buildRoleExpBar(), buildRoleOrb()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
