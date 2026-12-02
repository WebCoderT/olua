#!/usr/bin/env node
/**
 * HUD 战斗浮层 prefab 生成器（#1632 批 3）
 *
 * 生成 `ui/prefabs/hud/` 下的三件：
 * - `Joystick.prefab`（175×172）：底座 + 手柄两张图（空 Sprite，运行时按 configs 填帧）
 * - `MonsterInfoPanel.prefab`（276×80）：底板 + 名称 + 等级 + 血条槽 + 血量文字
 * - `MonsterSelectIndicator.prefab`：光圈节点 `monster_select_effect`（空 Sprite，图集帧运行时播）
 *
 * 状态图标条**不在这里**（#1760）：图标直接挂在 `RoleInfoBar.prefab` 的 `StatusIcons` 下，
 * 排列由那个节点自己的 Layout 管，不再单出一份 prefab。
 *
 * 几何抄 `configs/layout/hud.ts`（joystickLayout / monsterInfoPanelLayout）；
 * 贴图与图集都不进 prefab（改图只改 configs），血条这类矢量几何进不去（#1572）→ 留同尺寸槽位。
 * 底板 / 贴图槽都是 `lib/` 基础件的嵌套实例（#1795），差异走 override。
 *
 * 用法：node client/tools/gen-hud-battle-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addSpriteSlot } = require("./lib/lib-parts.cjs");

const T = TOKENS;

/** 摇杆（`joystickLayout`） */
const JOYSTICK = { w: 175, h: 172, handle: { w: 72, h: 73 } };
/** 怪物信息面板（`monsterInfoPanelLayout`） */
const MONSTER = {
  w: 276,
  h: 80,
  name: { x: 14, y: 22, w: 150, h: 18, fontSize: 14 },
  level: { x: 112, y: 22, w: 60, h: 14, fontSize: 10 },
  hpBar: { x: 34, y: 2, w: 190, h: 14 },
  hpText: { x: 34, y: 2, w: 120, h: 12, fontSize: 10 },
  border: color(198, 58, 32, 128),
};
/** 空帧 Sprite（`_sizeMode` 0 = CUSTOM，口径同 `UiHelper.createSprite` 给了尺寸时） */
function sprite(b, nodeId, sizeMode = 0) {
  b.component("cc.Sprite", nodeId, {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: null,
    _type: 0,
    _fillType: 0,
    _sizeMode: sizeMode,
    _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
    _fillStart: 0,
    _fillRange: 0,
    _isTrimmedMode: false,
    _useGrayscale: false,
    _atlas: null,
  });
}

/** 操作摇杆（组件 `JoystickView`） */
function buildJoystick() {
  const b = new PrefabBuilder("Joystick");
  const root = b.node("Joystick", null, {});
  b.ui(root, JOYSTICK.w, JOYSTICK.h);

  // 运行时 `UiHelper.loadSprite` 填帧的槽位：不传 frame，prefab 里就是一枚空 SpriteSlot 实例
  const background = addSpriteSlot(b, root, { name: "JoystickBg", x: 0, y: 0, w: JOYSTICK.w, h: JOYSTICK.h });
  // 手柄初始停在正中间（拖动位移由输入层写入；锚点在自身中心，位移即相对底座中心）
  const handle = addSpriteSlot(b, root, { name: "JoystickHandle", x: 0, y: 0, w: JOYSTICK.handle.w, h: JOYSTICK.handle.h });

  b.custom(scriptType("ui/components/hud/JoystickView.ts.meta"), root, {
    backgroundNode: { __id__: background },
    handleNode: { __id__: handle },
  });

  return b.finish("ui/prefabs/hud");
}

/** 怪物信息面板（组件 `MonsterInfoPanelView`） */
function buildMonsterInfoPanel() {
  const b = new PrefabBuilder("MonsterInfoPanel");
  const root = b.node("MonsterInfoPanel", null, {});
  b.ui(root, MONSTER.w, MONSTER.h);

  const plate = addGlassPanel(b, root, {
    name: "MonsterInfoBg",
    w: MONSTER.w,
    h: MONSTER.h,
    radius: T.radius.r3,
    fill: T.surface.glass,
    border: MONSTER.border,
  });
  const name = b.text("MonsterName", root, {
    x: MONSTER.name.x,
    y: MONSTER.name.y,
    w: MONSTER.name.w,
    h: MONSTER.name.h,
    text: "怪物",
    fontSize: MONSTER.name.fontSize,
    color: T.text[1],
    hAlign: 0,
  });
  const level = b.text("MonsterLevel", root, {
    x: MONSTER.level.x,
    y: MONSTER.level.y,
    w: MONSTER.level.w,
    h: MONSTER.level.h,
    text: "1 级",
    fontSize: MONSTER.level.fontSize,
    color: T.ember[4],
  });
  // 血条槽：只有尺寸，矢量条由视图组件 onLoad 现画（Graphics 指令不进 prefab）
  const hpBar = b.group("MonsterHpBar", root, { x: MONSTER.hpBar.x, y: MONSTER.hpBar.y, w: MONSTER.hpBar.w, h: MONSTER.hpBar.h });
  // 血量文字盖在条上居中
  const hpText = b.text("MonsterHpText", root, {
    x: MONSTER.hpText.x,
    y: MONSTER.hpText.y,
    w: MONSTER.hpText.w,
    h: MONSTER.hpText.h,
    text: "0 / 0",
    fontSize: MONSTER.hpText.fontSize,
    color: color(255, 255, 255),
  });

  b.custom(scriptType("ui/components/hud/MonsterInfoPanelView.ts.meta"), root, {
    plateNode: { __id__: plate },
    nameLabelNode: { __id__: name },
    levelLabelNode: { __id__: level },
    hpBar: { __id__: hpBar },
    hpTextNode: { __id__: hpText },
    hpFill: T.ember[2],
  });

  return b.finish("ui/prefabs/hud");
}

/** 选中怪物指示器（组件 `MonsterSelectIndicatorView`） */
function buildMonsterSelectIndicator() {
  const b = new PrefabBuilder("MonsterSelectIndicator");
  // 根没有 UITransform（位置每帧按目标脚下算）；光圈节点**必须有** ——
  // 它是 RAW 精灵，帧动画每帧写 spriteFrame 时引擎要走 `_applySpriteSize` →
  // `node._uiProps.uiTransformComp.setContentSize`，没有 UITransform 就是每帧一条空指针（#1729）
  const root = b.node("MonsterSelectIndicator", null, {});
  const effect = b.group("monster_select_effect", root, { w: 100, h: 100 });
  sprite(b, effect, 2);

  b.custom(scriptType("ui/components/hud/MonsterSelectIndicatorView.ts.meta"), root, {
    effect: { __id__: effect },
  });

  return b.finish("ui/prefabs/hud");
}

const written = [buildJoystick(), buildMonsterInfoPanel(), buildMonsterSelectIndicator()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
