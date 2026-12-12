#!/usr/bin/env node
/**
 * 底部栏 prefab 生成器（#1813：底部栏 prefab 填满 —— 所见即所得）
 *
 * 旧版 `BottomBar.prefab` 只有底衬 + 两条竖线 + 8 个纯锚点空节点，7 颗功能按钮 /
 * 五格快捷键 / 经验条 / 血蓝球 / 挂机开关 / 两颗成长入口全靠门面代码 `new Xxx()`
 * 在运行时拼出来挂上去 —— 违反 #1810「UI 静态件只在 prefab」的新规则，用户打开
 * prefab 看到的是一片空锚点。
 *
 * 本生成器把**全部子件实例**烘进 prefab（嵌套实例，几何与文案走 override）：
 * - NavBar：6 颗 `BottomNavButton` 实例（顺序 = `configs/bottomNav.bottomNavItems` 去掉 settings；#1839 稿删「抽奖」）
 * - SettingsButton：1 颗（设置独立摆在第二条竖分隔线之后，#1361 口径）
 * - ExpBar：1 条 `RoleExpBar`；HpOrb / MpOrb：各 1 颗 `RoleOrb`（液面色 + 小标题 override）
 * - ShortcutBar：10 格 `ShortcutKeySlot`（按键名 1~9、0，#1839 稿）
 * - AutoFight：1 颗 `AutoFightButton`；GrowthEntries：5 颗 `GrowthEntryButton`（kind + 文字，#1839 稿 .nav-sub）
 * - 根节点挂 `BottomBarView` 组件，`@property` 集中引用全部子件节点 ——
 *   门面只拿引用传数据 / 绑事件，不再 `new` / `instantiate` / 改样式。
 *
 * 文案烘进 prefab 与运行时 `setLabel` 等写同一份值（两条路同源 `configs`），所见即所得；
 * 数据变化（解锁置灰、图标、冷却）仍走 View 的数据接口。
 *
 * 用法：node client/tools/gen-bottom-bar-prefab.cjs
 */
const { PrefabBuilder, scriptType, prefabFileIds, nestedCompFileId, TEXT_LABEL_REL, vec3, color, TOKENS } = require("./lib/prefab-builder.cjs");
const { addSpriteSlot } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** npc-solid.png 白图：静态纯色板的贴图（左上角角色信息栏底板同款）。
 *  SpriteSlot.prefab 默认 spriteFrame=null，不传 frame 的 Sprite 不渲染 → 底板透明。 */
const SOLID_FRAME = { __uuid__: "3c6f7b8e-4d21-4f9a-9c30-8b5e2a1d7f44@f9941", __expectedType__: "cc.SpriteFrame" };
/** 目标子件 prefab（相对 client/assets） */
const REL = {
  nav: "ui/prefabs/hud/BottomNavButton.prefab",
  slot: "ui/prefabs/hud/ShortcutKeySlot.prefab",
  expBar: "ui/prefabs/hud/RoleExpBar.prefab",
  orb: "ui/prefabs/hud/RoleOrb.prefab",
  autoFight: "ui/prefabs/hud/AutoFightButton.prefab",
  growth: "ui/prefabs/hud/GrowthEntryButton.prefab",
};
const NAV_META = scriptType("ui/components/hud/BottomNavButtonView.ts.meta");
const ORB_META = scriptType("ui/components/hud/RoleOrbView.ts.meta");
const GROWTH_META = scriptType("ui/components/hud/GrowthEntryButton.ts.meta");
const VIEW_META = scriptType("ui/components/hud/BottomBarView.ts.meta");
const VSEP_META = scriptType("ui/components/common/VerticalRule.ts.meta");

/** 底部功能入口数据表（`configs/bottomNav.bottomNavItems` 的镜像；改配置要同步这里。
 *  #1839 稿 6 颗：「抽奖」已挪小地图活动条，不在导航里；#1991 字母快捷键回归，
 *  字样烘进 prefab（真相源 = 序列化值），监听在 BottomNavButton.navKeyCode） */
const NAV_ITEMS = [
  { key: "role", label: "角色", shortcutKey: "C" },
  { key: "bag", label: "背包", shortcutKey: "B" },
  { key: "skill", label: "技能", shortcutKey: "K" },
  { key: "group", label: "组队", shortcutKey: "Z" },
  { key: "friend", label: "好友", shortcutKey: "F" },
  { key: "mall", label: "商城", shortcutKey: "" },
];
/** 设置独立一颗（`bottomNavItems` 最后一条） */
const SETTINGS_ITEM = { key: "settings", label: "设置", shortcutKey: "ESC" };
/** 成长线入口（本文件常量快照，真相源 = 烘进 prefab 的序列化值；configs/hud.growthEntryButton 已于 #1911 退役。#1839 稿 .nav-sub 五颗） */
const GROWTH_ENTRIES = [
  { key: "title", label: "称号", kind: "title" },
  { key: "soul", label: "元神", kind: "soul" },
  { key: "rebirth", label: "转生", kind: "rebirth" },
  { key: "fashion", label: "时装", kind: "fashion" },
  { key: "noble", label: "贵族", kind: "noble" },
];
/** 快捷键按键名（`role.shortcutKeys` 的显示名，1~9、0；#1839 稿 10 格） */
const SLOT_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

// —— 逐值几何（原 configs/layout/hud.bottomBarLayout 口径，#1839 稿实测；配置已随 #1859 删）——
/** 功能按钮横排：6×44 + 5×6 = 294，第 i 颗中心 x = -125 + 50i（相对 NavBar 中心） */
const navX = (i) => -125 + 50 * i;
/** 快捷键横排：10×44 + 9×4 = 476，第 i 格中心 x = -216 + 48i（相对 ShortcutBar 中心） */
const slotX = (i) => -216 + 48 * i;
/** 成长入口横排：5×70 + 4×6 = 374，第 i 颗中心 x = -152 + 76i（相对 GrowthEntries 中心） */
const growthX = (i) => -152 + 76 * i;
/** 锚点摆位（相对根中心）：稿逐值 —— 球 ±500/-1、快捷列 -199/-24、竖线 52/380、导航 219、设置 415、
 *  挂机 -405/15、成长行 250/23、经验行 0/-39、底衬 0/11（1202×126） */
const PLACE = {
  backdrop: { x: 0, y: 11, w: 1202, h: 126 },
  vsep0: { x: 52, y: -24 },
  vsep1: { x: 380, y: -24 },
  navBar: { x: 219, y: -24, w: 294, h: 44 },
  settings: { x: 415, y: -24, w: 44, h: 44 },
  expBar: { x: 0, y: -39, w: 874, h: 5 },
  hpOrb: { x: -500, y: -1, w: 90, h: 90 },
  mpOrb: { x: 500, y: -1, w: 90, h: 90 },
  shortcutBar: { x: -199, y: -24, w: 476, h: 44 },
  autoFight: { x: -405, y: 15, w: 62, h: 22 },
  growth: { x: 250, y: 23, w: 374, h: 30 },
};

/** Color 序列化（token Color → cc.Color 对象） */
const col = (c) => color(c.r, c.g, c.b, c.a);

/** 液面两端色（`configs/tokens.ts` 的镜像，#1909 迁入；生成器镜像未收录这几个，改 token 要同步） */
const ORB_COLORS = {
  hpTop: color(224, 86, 47, 255), // hpHi #E0562F 生命亮端
  hpBottom: T.ember[1], // #7E2110 血槽深端
  mpTop: color(124, 194, 228, 255), // mpHi #7CC2E4 法力亮端
  mpBottom: color(36, 80, 107, 255), // frostDeep #24506B
};

/**
 * 文字 override（打进嵌套实例内部的 cc.Label 组件；#1925/#1927）
 *
 * 目标是实例里的**嵌套实例**（`Label`/`ShortcutKey` 都是 TextLabel 实例），两段 localID：
 * - 第一段 = 占位节点的 `PrefabInstance.fileId`（`slots[节点名]`，#1925）
 * - 第二段 = **嵌套资产（TextLabel.prefab）内部 `cc.Label` 组件自己的 compPrefab fileId**（#1927）
 *   —— 文字在组件上不在节点上；#1927 之前烘的是占位节点在宿主里的 PrefabInfo.fileId
 *   （= TextLabel 资产根节点），下标到节点上没有 `_string` 属性 → 整条静默跳过，
 *   界面显示资产默认文案（全变「角色」/「称号」）。编辑器手改产物已验证本形态生效。
 */
function textOverride(target, nodeName, value) {
  const slot = target.slots[nodeName];
  if (!slot) throw new Error(`textOverride: 目标里找不到嵌套实例占位节点 ${nodeName}`);
  return {
    localID: [slot, nestedCompFileId(TEXT_LABEL_REL, "cc.Label")],
    path: ["_string"],
    value,
  };
}

/** 几何 override（实例根的位置；尺寸与本体一致不写） */
const placeOverride = (rootName, x, y) => ({ node: rootName, path: ["_lpos"], value: vec3(x, y, 0) });

function buildBottomBar() {
  const b = new PrefabBuilder("BottomBar");
  const root = b.node("BottomBar", null, { x: 0, y: -475 });
  b.ui(root, 1090, 92);

  // 底衬：常驻 HUD 统一半透明黑板，与左上角角色信息栏同一套（SpriteSlot + surface.glass）。
  // 旧版是 HudBackdrop 用 Graphics 叠 24 层椭圆画径向暗角，native 上反复重画会闪成透明 ——
  // 换成静态 Sprite 纯色板：所见即所得，也不会再有 Graphics 重绘时序问题（index 0 压在最底）。
  addSpriteSlot(b, root, {
    name: "BackdropAnchor",
    x: PLACE.backdrop.x, y: PLACE.backdrop.y, w: PLACE.backdrop.w, h: PLACE.backdrop.h,
    color: T.surface.glass,
    frame: SOLID_FRAME,
    index: 0,
  });

  // 两条竖分隔线（VerticalRule，同上；稿 .vsep：44 高与导航组同底线，Vsep1 在导航与「设置」之间）
  for (const [name, place] of [["Vsep0", PLACE.vsep0], ["Vsep1", PLACE.vsep1]]) {
    const vsep = b.group(name, root, { x: place.x, y: place.y, w: 1, h: 44 });
    b.custom(VSEP_META, vsep, {});
  }

  // —— NavBar：6 颗功能按钮（#1839 稿删「抽奖」，入口在小地图活动条）——
  const navTarget = prefabFileIds(REL.nav);
  const navBar = b.group("NavBar", root, PLACE.navBar);
  const navRefs = NAV_ITEMS.map((item, i) => ({
    __id__: b.instance(navBar, {
      rel: REL.nav,
      name: `bottom_nav_${item.key}`,
      overrides: [
        placeOverride("BottomNavButton", navX(i), 0),
        textOverride(navTarget, "Label", item.label),
        textOverride(navTarget, "ShortcutKey", item.shortcutKey),
      ],
    }),
  }));

  // —— SettingsButton：独立一颗（第二条竖分隔线之后；成长行右缘与它对齐）——
  const settingsAnchor = b.group("SettingsButton", root, PLACE.settings);
  const settingsRef = b.instance(settingsAnchor, {
    rel: REL.nav,
    name: "bottom_nav_settings",
    overrides: [
      placeOverride("BottomNavButton", 0, 0),
      textOverride(navTarget, "Label", SETTINGS_ITEM.label),
      textOverride(navTarget, "ShortcutKey", SETTINGS_ITEM.shortcutKey),
    ],
  });

  // —— ExpBar：经验行（稿 `.exp`：贯穿整个中段 874 宽，贴 mid 底边）——
  const expAnchor = b.group("ExpBar", root, PLACE.expBar);
  const expRef = b.instance(expAnchor, { rel: REL.expBar, name: "RoleExpBar", overrides: [placeOverride("RoleExpBar", 0, 0)] });

  // —— HpOrb / MpOrb：血球与蓝球（液面色 + 小标题不同）——
  const orbTarget = prefabFileIds(REL.orb);
  const makeOrb = (anchorName, place, caption, fillTop, fillBottom) => {
    const anchor = b.group(anchorName, root, place);
    return b.instance(anchor, {
      rel: REL.orb,
      name: `role_${anchorName.toLowerCase()}`,
      overrides: [
        placeOverride("RoleOrb", 0, 0),
        // 液面两端色（RoleOrbView 的 @property Color）
        { comp: `RoleOrb|${ORB_META}`, path: ["fillTop"], value: col(fillTop) },
        { comp: `RoleOrb|${ORB_META}`, path: ["fillBottom"], value: col(fillBottom) },
        // 小标题（打进实例内部的 OrbCaption 文字）
        textOverride(orbTarget, "OrbCaption", caption),
      ],
    });
  };
  const hpRef = makeOrb("HpOrb", PLACE.hpOrb, "生命", ORB_COLORS.hpTop, ORB_COLORS.hpBottom);
  const mpRef = makeOrb("MpOrb", PLACE.mpOrb, "法力", ORB_COLORS.mpTop, ORB_COLORS.mpBottom);

  // —— ShortcutBar：10 格快捷键（#1839 稿，与导航按钮同尺寸同底线）——
  const slotTarget = prefabFileIds(REL.slot);
  const shortcutBar = b.group("ShortcutBar", root, PLACE.shortcutBar);
  const slotRefs = SLOT_KEYS.map((label, i) => ({
    __id__: b.instance(shortcutBar, {
      rel: REL.slot,
      name: `shortcut_slot_${label}`,
      overrides: [placeOverride("ShortcutKeySlot", slotX(i), 0), textOverride(slotTarget, "ShortcutKeyLabel", label)],
    }),
  }));
  const shortcutBarRef = shortcutBar;

  // —— AutoFight：挂机开关（稿 `.auto` 小按钮，贴快捷列上方左对齐）——
  const autoFightAnchor = b.group("AutoFight", root, PLACE.autoFight);
  const autoFightRef = b.instance(autoFightAnchor, { rel: REL.autoFight, name: "auto_fight_button", overrides: [placeOverride("AutoFightButton", 0, 0)] });

  // —— GrowthEntries：五颗成长入口（稿 `.nav-sub`：悬在设置组正上方，右缘对齐设置钮右缘）——
  const growthTarget = prefabFileIds(REL.growth);
  const growthAnchor = b.group("GrowthEntries", root, PLACE.growth);
  const growthRefs = GROWTH_ENTRIES.map((entry, i) => ({
    __id__: b.instance(growthAnchor, {
      rel: REL.growth,
      name: `growth_entry_${entry.key}`,
      overrides: [
        placeOverride("GrowthEntryButton", growthX(i), 0),
        // 图标形状（GrowthEntryButton 组件的 @property kind）
        { comp: `GrowthEntryButton|${GROWTH_META}`, path: ["kind"], value: entry.kind },
        textOverride(growthTarget, "Label", entry.label),
      ],
    }),
  }));

  // —— BottomBarView 组件：集中引用全部子件节点 ——
  b.custom(VIEW_META, root, {
    navButtons: navRefs,
    settingsButton: { __id__: settingsRef },
    expBar: { __id__: expRef },
    hpOrb: { __id__: hpRef },
    mpOrb: { __id__: mpRef },
    shortcutSlots: slotRefs,
    shortcutBar: { __id__: shortcutBarRef },
    autoFight: { __id__: autoFightRef },
    growthEntries: growthRefs,
  });

  return b.finish("ui/prefabs/hud");
}

const written = buildBottomBar();
console.log(`${written.path}  节点 ${written.nodes} / 组件 ${written.components} / objects ${written.objects}`);
