#!/usr/bin/env node
/**
 * HUD 自动挂机 / 自动寻路一组 prefab 生成器（#1632 批 1）
 *
 * 生成 `ui/prefabs/hud/` 下的三份：
 * - `AutoFightButton.prefab`（256×26）：底板 / 开启态外圈 / 图标槽 / 文字「挂机」
 * - `AutoBattleTip.prefab`（140×30）：「自动战斗中 / 自动寻路中」胶囊，一份样式实例化两份
 * - `RouteLine.prefab`（1×1）：路线绘制层，只承载节点 + Graphics（点线每帧现算）
 *
 * 几何与配色的唯一来源是 `configs/hudLayout`（bottomBarLayout.autoFight / tipsLayout）与
 * `configs/layout/tokens`；这里只是把它们抄进 prefab（编辑器里的初值），组件运行时按需覆盖。
 *
 * 用法：node client/tools/gen-hud-auto-battle-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** 挂机开关的几何（`bottomBarLayout.autoFight`） */
const AUTO = {
  width: 256,
  height: 26,
  radius: T.radius.r2,
  label: { x: 4, y: 0, w: 60, h: 12, fontSize: 10, spacingX: 1 },
  icon: { x: -16, y: 0, size: 14 },
  /** 开启态边框（稿 `.auto.on` 的 rgba(217,162,39,.7)） */
  onBorder: color(217, 162, 39, 178),
  /** 开启态外圈（稿 box-shadow 0 0 0 1px rgba(217,162,39,.3)） */
  onRing: color(217, 162, 39, 77),
};
/** 提示胶囊的几何（`tipsLayout`） */
const TIP = {
  width: 140,
  height: 30,
  radius: 15,
  fontSize: 14,
  dot: { x: -54, y: 0, size: 8 },
  glow: { x: -54, y: 0, size: 22, alpha: 110 },
  label: { x: 6, y: 0, w: 112, h: 30 },
};

/** 自动挂机开关按钮（组件 `AutoFightButtonView`） */
function buildAutoFightButton() {
  const b = new PrefabBuilder("AutoFightButton");
  const root = b.node("AutoFightButton", null, {});
  b.ui(root, AUTO.width, AUTO.height);

  // 外圈：比底板四周各大 1px，常态隐藏（开启时由组件亮出）
  const ring = b.glassPanel("AutoFightRing", root, {
    w: AUTO.width + 2,
    h: AUTO.height + 2,
    radius: AUTO.radius,
    fill: color(0, 0, 0, 0),
    border: AUTO.onRing,
    active: false,
  });
  // 底板：深玻璃底 + 发丝边（关闭态）；开启态边框由组件改成金
  const plate = b.glassPanel("AutoFightPlate", root, {
    w: AUTO.width,
    h: AUTO.height,
    radius: AUTO.radius,
    fill: T.surface.glass,
    border: T.line[2],
  });
  // 图标槽：矢量刀剑没有组件载体，运行时由组件画（编辑器里也画，见 executeInEditMode）
  const icon = b.group("AutoFightIcon", root, { x: AUTO.icon.x, y: AUTO.icon.y, w: AUTO.icon.size, h: AUTO.icon.size });
  b.graphics(icon);
  // 「挂机」文字
  const label = b.label("Label", root, {
    x: AUTO.label.x,
    y: AUTO.label.y,
    w: AUTO.label.w,
    h: AUTO.label.h,
    text: "挂机",
    fontSize: AUTO.label.fontSize,
    color: T.text[2],
    overflow: 1,
  });
  const labelComp = b.compIdOf(label, "cc.Label");
  // 字距（稿 `.auto` 的 letter-spacing: 1）—— builder 的缺省是 0，这里单独写
  b.objs[labelComp]._spacingX = AUTO.label.spacingX;

  b.custom(scriptType("ui/components/hud/AutoFightButtonView.ts.meta"), root, {
    plate: { __id__: b.compIdOf(plate, scriptType("ui/components/common/GlassPanel.ts.meta")) },
    ring: { __id__: ring },
    label: { __id__: labelComp },
    icon: { __id__: icon },
    onBorder: AUTO.onBorder,
    onColor: T.gold[5],
    offBorder: T.line[2],
    offColor: T.text[2],
  });

  return b.finish("ui/prefabs/hud");
}

/** 「自动战斗中 / 自动寻路中」提示胶囊（组件 `AutoBattleTipView`） */
function buildAutoBattleTip() {
  const b = new PrefabBuilder("AutoBattleTip");
  const root = b.node("AutoBattleTip", null, {});
  b.ui(root, TIP.width, TIP.height);

  // 底板（描边 = 强调色，运行时按战斗 / 寻路改色）
  const plate = b.glassPanel("TipPlate", root, {
    w: TIP.width,
    h: TIP.height,
    radius: TIP.radius,
    fill: T.surface.glass,
    border: T.gold[3],
  });
  // 光晕（Graphics 无模糊：大圆低透明近似 box-shadow）
  const glow = b.fillCircle("TipDotGlow", root, {
    x: TIP.glow.x,
    y: TIP.glow.y,
    w: TIP.glow.size,
    h: TIP.glow.size,
    fill: color(217, 162, 39, TIP.glow.alpha),
  });
  // 状态点
  const dot = b.fillCircle("TipDot", root, {
    x: TIP.dot.x,
    y: TIP.dot.y,
    w: TIP.dot.size,
    h: TIP.dot.size,
    fill: T.gold[3],
  });
  // 文字（运行时由控制器按状态覆盖，prefab 里放示意文案）
  const label = b.label("Label", root, {
    x: TIP.label.x,
    y: TIP.label.y,
    w: TIP.label.w,
    h: TIP.label.h,
    text: "自动战斗中",
    fontSize: TIP.fontSize,
    color: T.gold[3],
    overflow: 1,
  });

  b.custom(scriptType("ui/components/hud/AutoBattleTipView.ts.meta"), root, {
    plate: { __id__: b.compIdOf(plate, scriptType("ui/components/common/GlassPanel.ts.meta")) },
    dotGlow: { __id__: b.compIdOf(glow, scriptType("ui/components/common/FillCircle.ts.meta")) },
    dot: { __id__: b.compIdOf(dot, scriptType("ui/components/common/FillCircle.ts.meta")) },
    label: { __id__: b.compIdOf(label, "cc.Label") },
  });

  return b.finish("ui/prefabs/hud");
}

/**
 * 路线绘制层（无脚本组件）
 *
 * 路线是「起点 + A* 余下路点 + 实时终点」，每帧节流重画 —— 没有任何静态外观可烘。
 * prefab 只承载节点（名字 / 图层 / Graphics 的混合设置）本身，换图时随旧地图销毁重建。
 */
function buildRouteLine() {
  const b = new PrefabBuilder("RouteLine");
  const root = b.node("RouteLine", null, {});
  b.ui(root, 1, 1);
  b.graphics(root);
  return b.finish("ui/prefabs/hud");
}

const written = [buildAutoFightButton(), buildAutoBattleTip(), buildRouteLine()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
