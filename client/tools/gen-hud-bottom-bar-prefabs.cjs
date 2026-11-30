#!/usr/bin/env node
/**
 * HUD 底栏固定件 prefab 生成器（#1632 批 2）
 *
 * 生成 `ui/prefabs/hud/` 下的：
 * - `BottomNavButton.prefab`（44×44）：底板 / 图标槽 / 名称 / 快捷键字样；七个入口共用一份
 * - `ShortcutKeySlot.prefab`（48×48）：底板 / 图标（空 Sprite）/ 空槽占位 / 按键名 / 冷却字；五格共用一份
 *
 * 几何与配色全部抄 `configs/hudLayout.bottomBarLayout.navButton / shortcutSlot` 与 `tokens`；
 * 图标本身是矢量（没有组件载体）→ prefab 只给同尺寸槽位，运行时由 View 组件现画 / 填 SpriteFrame。
 *
 * 用法：node client/tools/gen-hud-bottom-bar-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS, color } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** 底栏功能入口（`bottomBarLayout.navButton`） */
const NAV = {
  size: 44,
  radius: T.radius.r2,
  icon: { x: 0, y: 6, size: 16 },
  label: { x: 0, y: -8.5, w: 44, h: 14, fontSize: 10 },
  key: { x: 16, y: 16, w: 18, h: 18, fontSize: 10 },
};
/** 技能快捷键格（`bottomBarLayout.shortcutSlot`） */
const SLOT = {
  size: 48,
  radius: T.radius.r1,
  key: { x: 19, y: -19, w: 20, h: 10, fontSize: 10 },
  cooldown: { w: 40, h: 20, fontSize: 16 },
  empty: { x: 0, y: 2, w: 48, h: 16, fontSize: 12, text: "空" },
};

/** 空帧 Sprite（运行时 `updateNodeIcon` 填帧；口径同 `UiHelper.createSprite`：CUSTOM + trim=false） */
function sprite(b, nodeId) {
  b.component("cc.Sprite", nodeId, {
    _customMaterial: null,
    _srcBlendFactor: 2,
    _dstBlendFactor: 4,
    _color: color(255, 255, 255),
    _spriteFrame: null,
    _type: 0,
    _fillType: 0,
    _sizeMode: 0,
    _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
    _fillStart: 0,
    _fillRange: 0,
    _isTrimmedMode: false,
    _useGrayscale: false,
    _atlas: null,
  });
}

/** 底部功能入口按钮（组件 `BottomNavButtonView`） */
function buildBottomNavButton() {
  const b = new PrefabBuilder("BottomNavButton");
  const root = b.node("BottomNavButton", null, {});
  b.ui(root, NAV.size, NAV.size);

  const plate = b.glassPanel("NavPlate", root, {
    w: NAV.size,
    h: NAV.size,
    radius: NAV.radius,
    fill: T.surface.glass,
    border: T.line[2],
  });
  const icon = b.group("NavIcon", root, { x: NAV.icon.x, y: NAV.icon.y, w: NAV.icon.size, h: NAV.icon.size });
  b.graphics(icon);
  const label = b.label("Label", root, {
    x: NAV.label.x,
    y: NAV.label.y,
    w: NAV.label.w,
    h: NAV.label.h,
    text: "角色",
    fontSize: NAV.label.fontSize,
    color: T.text[2],
  });
  const key = b.label("ShortcutKey", root, {
    x: NAV.key.x,
    y: NAV.key.y,
    w: NAV.key.w,
    h: NAV.key.h,
    text: "B",
    fontSize: NAV.key.fontSize,
    color: T.text[4],
  });

  b.custom(scriptType("ui/components/hud/BottomNavButtonView.ts.meta"), root, {
    plate: { __id__: b.compIdOf(plate, scriptType("ui/components/common/GlassPanel.ts.meta")) },
    icon: { __id__: icon },
    label: { __id__: b.compIdOf(label, "cc.Label") },
    keyLabel: { __id__: b.compIdOf(key, "cc.Label") },
    idleColor: T.text[2],
    lockedColor: T.text[3],
    iconIdle: T.gold[3],
    iconLocked: T.text[4],
  });

  return b.finish("ui/prefabs/hud");
}

/** 技能快捷键格（组件 `ShortcutKeySlotView`） */
function buildShortcutKeySlot() {
  const b = new PrefabBuilder("ShortcutKeySlot");
  const root = b.node("ShortcutKeySlot", null, {});
  b.ui(root, SLOT.size, SLOT.size);

  const plate = b.glassPanel("SlotPlate", root, {
    w: SLOT.size,
    h: SLOT.size,
    radius: SLOT.radius,
    fill: T.surface.glass,
    border: T.line[2],
  });
  // 图标：空 Sprite 占满格子（加载到技能图标后由 updateNodeIcon 填帧）
  const icon = b.group("SlotIcon", root, { w: SLOT.size, h: SLOT.size });
  sprite(b, icon);
  // 空槽占位（未绑技能时显示）
  const empty = b.label("ShortcutEmpty", root, {
    x: SLOT.empty.x,
    y: SLOT.empty.y,
    w: SLOT.empty.w,
    h: SLOT.empty.h,
    text: SLOT.empty.text,
    fontSize: SLOT.empty.fontSize,
    color: T.text[4],
  });
  // 按键名（1~5）
  const key = b.label("ShortcutKeyLabel", root, {
    x: SLOT.key.x,
    y: SLOT.key.y,
    w: SLOT.key.w,
    h: SLOT.key.h,
    text: "1",
    fontSize: SLOT.key.fontSize,
    color: T.text[4],
  });
  // 冷却倒计时（常态隐藏）
  const cooldown = b.label("ShortcutCooldown", root, {
    w: SLOT.cooldown.w,
    h: SLOT.cooldown.h,
    text: "",
    fontSize: SLOT.cooldown.fontSize,
    color: T.text[2],
    active: false,
  });

  b.custom(scriptType("ui/components/hud/ShortcutKeySlotView.ts.meta"), root, {
    icon: { __id__: b.compIdOf(icon, "cc.Sprite") },
    emptyLabel: { __id__: b.compIdOf(empty, "cc.Label") },
    keyLabel: { __id__: b.compIdOf(key, "cc.Label") },
    cooldownLabel: { __id__: b.compIdOf(cooldown, "cc.Label") },
  });

  return b.finish("ui/prefabs/hud");
}

const written = [buildBottomNavButton(), buildShortcutKeySlot()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
