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
 * 底板 / 贴图槽都是 `lib/` 基础件的嵌套实例（#1795），差异走 override。
 *
 * 用法：node client/tools/gen-hud-bottom-bar-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addSpriteSlot } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** npc-solid.png 白图：静态纯色板的贴图（左上角角色信息栏底板同款）。
 *  SpriteSlot.prefab 默认 spriteFrame=null，不传 frame 的 Sprite 不渲染 → 底板透明。 */
const SOLID_FRAME = { __uuid__: "3c6f7b8e-4d21-4f9a-9c30-8b5e2a1d7f44@f9941", __expectedType__: "cc.SpriteFrame" };
/** 底栏功能入口（几何逐值硬编码，原 bottomBarLayout.navButton 已随 #1859 删） */
const NAV = {
  size: 44,
  radius: T.radius.r2,
  icon: { x: 0, y: 6, size: 16 },
  label: { x: 0, y: -8.5, w: 44, h: 14, fontSize: 10 },
  key: { x: 16, y: 16, w: 18, h: 18, fontSize: 10 },
};
/** 技能快捷键格（几何逐值硬编码，原 bottomBarLayout.shortcutSlot 已随 #1859 删） */
const SLOT = {
  size: 48,
  radius: T.radius.r1,
  key: { x: 19, y: -19, w: 20, h: 10, fontSize: 10 },
  cooldown: { w: 40, h: 20, fontSize: 16 },
  empty: { x: 0, y: 2, w: 48, h: 16, fontSize: 12, text: "空" },
};

/** 底部功能入口按钮（组件 `BottomNavButtonView`） */
function buildBottomNavButton() {
  const b = new PrefabBuilder("BottomNavButton");
  const root = b.node("BottomNavButton", null, {});
  b.ui(root, NAV.size, NAV.size);

  // 底板用静态 Sprite（SpriteSlot + surface.glass），与左上角角色信息栏底板同款：
  // GlassPanel 是 Graphics 绘制，native 首帧绘制会丢（repaint 兜底也不可靠）；静态 Sprite
  // 所见即所得，无重绘时序问题。几何（44×44）保持一致，外观归 prefab。
  const plate = addSpriteSlot(b, root, {
    name: "NavPlate",
    w: NAV.size,
    h: NAV.size,
    color: T.surface.glass,
    frame: SOLID_FRAME,
    index: 0,
  });
  const icon = b.group("NavIcon", root, { x: NAV.icon.x, y: NAV.icon.y, w: NAV.icon.size, h: NAV.icon.size });
  b.graphics(icon);
  const label = b.text("Label", root, {
    x: NAV.label.x,
    y: NAV.label.y,
    w: NAV.label.w,
    h: NAV.label.h,
    text: "角色",
    fontSize: NAV.label.fontSize,
    color: T.text[2],
  });
  const key = b.text("ShortcutKey", root, {
    x: NAV.key.x,
    y: NAV.key.y,
    w: NAV.key.w,
    h: NAV.key.h,
    text: "B",
    fontSize: NAV.key.fontSize,
    color: T.text[4],
  });

  b.custom(scriptType("ui/components/hud/BottomNavButtonView.ts.meta"), root, {
    plateNode: { __id__: plate },
    icon: { __id__: icon },
    labelNode: { __id__: label },
    keyLabelNode: { __id__: key },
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

  const plate = addGlassPanel(b, root, {
    name: "SlotPlate",
    w: SLOT.size,
    h: SLOT.size,
    radius: SLOT.radius,
    fill: T.surface.glass,
    border: T.line[2],
  });
  // 图标：空 Sprite 占满格子（加载到技能图标后由 updateNodeIcon 填帧）—— 不传 frame
  const icon = addSpriteSlot(b, root, { name: "SlotIcon", w: SLOT.size, h: SLOT.size });
  // 空槽占位（未绑技能时显示）
  const empty = b.text("ShortcutEmpty", root, {
    x: SLOT.empty.x,
    y: SLOT.empty.y,
    w: SLOT.empty.w,
    h: SLOT.empty.h,
    text: SLOT.empty.text,
    fontSize: SLOT.empty.fontSize,
    color: T.text[4],
  });
  // 按键名（1~5）
  const key = b.text("ShortcutKeyLabel", root, {
    x: SLOT.key.x,
    y: SLOT.key.y,
    w: SLOT.key.w,
    h: SLOT.key.h,
    text: "1",
    fontSize: SLOT.key.fontSize,
    color: T.text[4],
  });
  // 冷却倒计时（常态隐藏）
  const cooldown = b.text("ShortcutCooldown", root, {
    w: SLOT.cooldown.w,
    h: SLOT.cooldown.h,
    text: "",
    fontSize: SLOT.cooldown.fontSize,
    color: T.text[2],
    active: false,
  });

  b.custom(scriptType("ui/components/hud/ShortcutKeySlotView.ts.meta"), root, {
    iconNode: { __id__: icon },
    emptyLabelNode: { __id__: empty },
    keyLabelNode: { __id__: key },
    cooldownLabelNode: { __id__: cooldown },
  });

  return b.finish("ui/prefabs/hud");
}

const written = [buildBottomNavButton(), buildShortcutKeySlot()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
