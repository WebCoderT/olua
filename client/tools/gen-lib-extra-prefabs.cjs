#!/usr/bin/env node
/**
 * 基础件第二批（#1795 收尾）—— 把「每个生成器现场画一遍」的三种载体收成共用 prefab
 *
 * | prefab | 组件载体 | 替代什么 | 差异怎么表达 |
 * |---|---|---|---|
 * | `RoundPlate.prefab` | `RoundRect` | 死亡面板底块 / 区域卡 / 圆环 / 槽位板 | fill / stroke / lineWidth / radius |
 * | `Circle.prefab` | `FillCircle` | 挂机提示圆点 / 余额点 / 内观小圆 | fillColor |
 * | `SpriteSlot.prefab` | `cc.Sprite` | 装备槽 / 技能图标 / 摇杆底与手柄 / 小地图底图 | `_spriteFrame` / `_color` |
 * | `SpriteButton.prefab` | `cc.Sprite` + `cc.Button` | 老弹窗里「贴图 + 按钮」的关闭 / 翻页 / 提交键、外壳关闭键 | 同上 + `clickEvents` 由运行时接 |
 *
 * 与第一批（Scrim / Panel / Divider / ScrollArea）同口径：本体给**缺省值**，每处差异走
 * 实例 override（几何 + 组件字段）；单独打开每一枚都能看到真效果，不是空容器。
 *
 * 引用只走 `lib/lib-parts.cjs` 的 `addRoundPlate` / `addCircle` / `addSpriteSlot`，
 * 生成器里不再出现 `b.roundRect()` / `b.fillCircle()` / 裸 `cc.Sprite`。
 *
 * 生成器不写 `.meta`（uuid 写死在 meta 里，引用方从 meta 现读）。
 *
 * 用法：node client/tools/gen-lib-extra-prefabs.cjs
 */
const { PrefabBuilder, scriptType, color, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
const OUT = "ui/prefabs/lib";

/** 圆角板：缺省 100×40、只填充、圆角 6；描边型改 lineWidth/stroke */
function buildRoundPlate() {
  const b = new PrefabBuilder("RoundPlate");
  const root = b.node("RoundPlate", null, {});
  b.ui(root, 100, 40);
  b.graphics(root);
  b.component(scriptType("ui/components/common/RoundRect.ts.meta"), root, {
    fillColor: T.surface[3],
    strokeColor: color(0, 0, 0, 0),
    lineWidth: 0,
    radius: 6,
  });
  return b.finish(OUT);
}

/**
 * 比例条：缺省 140×8 金色（#1810）
 *
 * 承载「按数据填充」的进度显示：本体烘 Graphics + RatioBar 组件，
 * 外部实例只 override 尺寸 / 颜色，**代码只传 ratio**（RatioBar.setRatio），
 * 不碰 UITransform / Graphics —— 样式仍以 prefab 为准。
 */
function buildRatioBar() {
  const b = new PrefabBuilder("RatioBar");
  const root = b.node("RatioBar", null, {});
  b.ui(root, 140, 8);
  b.graphics(root);
  b.component(scriptType("ui/components/common/RatioBar.ts.meta"), root, {
    fillColor: T.gold[3],
    ratio: 1,
  });
  return b.finish(OUT);
}

/** 实心圆：缺省 16×16 金色；直径取 min(width,height)，由 FillCircle 决定 */
function buildCircle() {
  const b = new PrefabBuilder("Circle");
  const root = b.node("Circle", null, {});
  b.ui(root, 16, 16);
  b.graphics(root);
  b.component(scriptType("ui/components/common/FillCircle.ts.meta"), root, { fillColor: T.gold[3] });
  return b.finish(OUT);
}

/**
 * 贴图槽：缺省 50×50 空 Sprite（运行时 `UiHelper.loadSprite` 填帧）
 *
 * 有静态图的地方把 `_spriteFrame` 作为实例 override 打进来（`{__uuid__, __expectedType__}`）——
 * 引用形态与 prefab 本体一致，编辑器能直接看到那张图。
 */
function buildSpriteSlot() {
  const b = new PrefabBuilder("SpriteSlot");
  const root = b.node("SpriteSlot", null, {});
  b.ui(root, 50, 50);
  b.component("cc.Sprite", root, {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255, 255),
    _spriteFrame: null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 0,
    _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
    _fillStart: 0,
    _fillRange: 0,
    _isTrimmedMode: true,
    _useGrayscale: false,
    _atlas: null,
  });
  // 小地图底图那类节点要按 zoom 压透明度：挂在槽位上比在每个宿主里补一个组件省事，
  // 缺省 255 = 不透明，差异由实例的 `_opacity` override 给。
  b.component("cc.UIOpacity", root, { _opacity: 255 });
  return b.finish(OUT);
}

/**
 * 贴图按钮（#1795 收尾）：`cc.Sprite` + `cc.Button`
 *
 * `NpcDialog` 的翻页 / 提交 / 接取键与 `DialogFrame` / `WardrobeFrame` 的关闭键都是
 * 「一个 Sprite 底板 + 一枚 Button」，`NpcDialog.bindButton()` 运行时按名取 `Button`
 * 组件再监听 CLICK。做成实例后，`Button` 仍在 prefab 本体里（占位节点展开即得），
 * 宿主不用改一行接线。缺省帧 null（外壳关闭键本来就没有 Sprite 图）。
 */
function buildSpriteButton() {
  const b = new PrefabBuilder("SpriteButton");
  const root = b.node("SpriteButton", null, {});
  b.ui(root, 50, 50);
  b.component("cc.Sprite", root, {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255, 255),
    _spriteFrame: null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 0,
    _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
    _fillStart: 0,
    _fillRange: 0,
    _isTrimmedMode: true,
    _useGrayscale: false,
    _atlas: null,
  });
  b.component("cc.Button", root, {
    clickEvents: [],
    _interactable: true,
    _transition: 0,
    _normalColor: color(255, 255, 255, 255),
    _pressedColor: color(211, 211, 211, 255),
    _hoverColor: color(255, 255, 255, 255),
    _disabledColor: color(124, 124, 124, 255),
    _normalSprite: null,
    _pressedSprite: null,
    _hoverSprite: null,
    _disabledSprite: null,
    _duration: 0.1,
    _zoomScale: 1.2,
    _target: null,
  });
  b.component("cc.UIOpacity", root, { _opacity: 255 });
  return b.finish(OUT);
}

for (const out of [buildRoundPlate(), buildCircle(), buildRatioBar(), buildSpriteSlot(), buildSpriteButton()]) {
  console.log(`${out.name ?? ""} ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
}

module.exports = { buildRoundPlate, buildCircle, buildRatioBar, buildSpriteSlot, buildSpriteButton };
