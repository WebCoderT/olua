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
 * - NavBar：7 颗 `BottomNavButton` 实例（顺序 = `configs/bottomNav.bottomNavItems` 去掉 settings）
 * - SettingsButton：1 颗（设置独立摆在第二条竖分隔线之后，#1361 口径）
 * - ExpBar：1 条 `RoleExpBar`；HpOrb / MpOrb：各 1 颗 `RoleOrb`（液面色 + 小标题 override）
 * - ShortcutBar：5 格 `ShortcutKeySlot`（按键名 1~5）
 * - AutoFight：1 颗 `AutoFightButton`；GrowthEntries：2 颗 `GrowthEntryButton`（kind + 文字）
 * - 根节点挂 `BottomBarView` 组件，`@property` 集中引用全部子件节点 ——
 *   门面只拿引用传数据 / 绑事件，不再 `new` / `instantiate` / 改样式。
 *
 * 文案烘进 prefab 与运行时 `setLabel` 等写同一份值（两条路同源 `configs`），所见即所得；
 * 数据变化（解锁置灰、图标、冷却）仍走 View 的数据接口。
 *
 * 用法：node client/tools/gen-bottom-bar-prefab.cjs
 */
const { PrefabBuilder, scriptType, prefabFileIds, vec3, color, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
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
const BACKDROP_META = scriptType("ui/components/common/HudBackdrop.ts.meta");
const VSEP_META = scriptType("ui/components/common/VerticalRule.ts.meta");

/** 底部功能入口数据表（`configs/bottomNav.bottomNavItems` 的镜像；改配置要同步这里） */
const NAV_ITEMS = [
  { key: "role", label: "角色", shortcutKey: "C" },
  { key: "bag", label: "背包", shortcutKey: "B" },
  { key: "skill", label: "技能", shortcutKey: "K" },
  { key: "group", label: "组队", shortcutKey: "G" },
  { key: "friend", label: "好友", shortcutKey: "F" },
  { key: "mall", label: "商城", shortcutKey: "M" },
  { key: "lottery", label: "抽奖", shortcutKey: "Y" },
];
/** 设置独立一颗（`bottomNavItems` 最后一条） */
const SETTINGS_ITEM = { key: "settings", label: "设置", shortcutKey: "ESC" };
/** 成长线入口（`configs/layout/hud.growthEntryButton.entries` 的镜像） */
const GROWTH_ENTRIES = [
  { key: "title", label: "称号", kind: "title" },
  { key: "soul", label: "元神", kind: "soul" },
];
/** 快捷键按键名（`role.shortcutKeys` 的显示名，1~5） */
const SLOT_KEYS = ["1", "2", "3", "4", "5"];

/** 功能按钮横排：7×44 + 6×6 = 344，第 i 颗中心 x = -150 + 50i（#1818 加「抽奖」后 6→7 颗） */
const navX = (i) => -150 + 50 * i;
/** 快捷键横排：5×48 + 4×4 = 256，第 i 格中心 x = -104 + 52i */
const slotX = (i) => -104 + 52 * i;
/** 成长入口横排：2×62 + 1×6 = 130，中心 x = ±34 */
const growthX = (i) => -34 + 62 * i;

/** Color 序列化（token Color → cc.Color 对象） */
const col = (c) => color(c.r, c.g, c.b, c.a);

/** 液面两端色（`configs/layout/tokens.ts` 的镜像；生成器镜像未收录这几个，改 token 要同步） */
const ORB_COLORS = {
  hpTop: color(224, 86, 47, 255), // hpHi #E0562F 生命亮端
  hpBottom: T.ember[1], // #7E2110 血槽深端
  mpTop: color(124, 194, 228, 255), // mpHi #7CC2E4 法力亮端
  mpBottom: color(36, 80, 107, 255), // frostDeep #24506B
};

/** 文字 override（打进嵌套实例内部的子节点：localID = [实例根 fileId, 子节点 fileId]） */
function textOverride(target, rootName, nodeName, value) {
  return {
    localID: [target.nodes[rootName], target.nodes[nodeName]],
    path: ["_string"],
    value,
  };
}

/** 几何 override（实例根的位置；尺寸与本体一致不写） */
const placeOverride = (rootName, x, y) => ({ node: rootName, path: ["_lpos"], value: vec3(x, y, 0) });

function buildBottomBar() {
  const b = new PrefabBuilder("BottomBar");
  const root = b.node("BottomBar", null, { x: 0, y: -475 });
  b.ui(root, 900, 110);

  // 底衬（HudBackdrop 绘制组件，#1363 起在 prefab，executeInEditMode 编辑器可见）
  const backdrop = b.group("BackdropAnchor", root, { x: 0, y: 6, w: 988, h: 126 });
  b.custom(BACKDROP_META, backdrop, {});

  // 两条竖分隔线（VerticalRule，同上；Vsep1 在最后一颗按钮与「设置」之间，#1818 6→7 颗后右移）
  for (const [name, x] of [["Vsep0", -60], ["Vsep1", 300]]) {
    const vsep = b.group(name, root, { x, y: -17, w: 1, h: 44 });
    b.custom(VSEP_META, vsep, {});
  }

  // —— NavBar：7 颗功能按钮（#1818 加「抽奖」；条整体右移保证首颗不压 Vsep0）——
  const navTarget = prefabFileIds(REL.nav);
  const navBar = b.group("NavBar", root, { x: 114, y: -17, w: 344, h: 44 });
  const navRefs = NAV_ITEMS.map((item, i) => ({
    __id__: b.instance(navBar, {
      rel: REL.nav,
      name: `bottom_nav_${item.key}`,
      overrides: [
        placeOverride("BottomNavButton", navX(i), 0),
        textOverride(navTarget, "BottomNavButton", "Label", item.label),
        textOverride(navTarget, "BottomNavButton", "ShortcutKey", item.shortcutKey),
      ],
    }),
  }));

  // —— SettingsButton：独立一颗 ——
  const settingsAnchor = b.group("SettingsButton", root, { x: 324, y: -17, w: 44, h: 44 });
  const settingsRef = b.instance(settingsAnchor, {
    rel: REL.nav,
    name: "bottom_nav_settings",
    overrides: [
      placeOverride("BottomNavButton", 0, 0),
      textOverride(navTarget, "BottomNavButton", "Label", SETTINGS_ITEM.label),
      textOverride(navTarget, "BottomNavButton", "ShortcutKey", SETTINGS_ITEM.shortcutKey),
    ],
  });

  // —— ExpBar：经验条行 ——
  const expAnchor = b.group("ExpBar", root, { x: -202, y: -32, w: 256, h: 5 });
  const expRef = b.instance(expAnchor, { rel: REL.expBar, name: "RoleExpBar", overrides: [placeOverride("RoleExpBar", 0, 0)] });

  // —— HpOrb / MpOrb：血球与蓝球（液面色 + 小标题不同）——
  const orbTarget = prefabFileIds(REL.orb);
  const makeOrb = (anchorName, x, y, caption, fillTop, fillBottom) => {
    const anchor = b.group(anchorName, root, { x, y, w: 90, h: 90 });
    return b.instance(anchor, {
      rel: REL.orb,
      name: `role_${anchorName.toLowerCase()}`,
      overrides: [
        placeOverride("RoleOrb", 0, 0),
        // 液面两端色（RoleOrbView 的 @property Color）
        { comp: `RoleOrb|${ORB_META}`, path: ["fillTop"], value: col(fillTop) },
        { comp: `RoleOrb|${ORB_META}`, path: ["fillBottom"], value: col(fillBottom) },
        // 小标题（打进实例内部的 OrbCaption 文字）
        textOverride(orbTarget, "RoleOrb", "OrbCaption", caption),
      ],
    });
  };
  const hpRef = makeOrb("HpOrb", -393, 6, "生命", ORB_COLORS.hpTop, ORB_COLORS.hpBottom);
  const mpRef = makeOrb("MpOrb", 393, 6, "法力", ORB_COLORS.mpTop, ORB_COLORS.mpBottom);

  // —— ShortcutBar：5 格快捷键 ——
  const slotTarget = prefabFileIds(REL.slot);
  const shortcutBar = b.group("ShortcutBar", root, { x: -202, y: 5, w: 256, h: 48 });
  const slotRefs = SLOT_KEYS.map((label, i) => ({
    __id__: b.instance(shortcutBar, {
      rel: REL.slot,
      name: `shortcut_slot_${label}`,
      overrides: [placeOverride("ShortcutKeySlot", slotX(i), 0), textOverride(slotTarget, "ShortcutKeySlot", "ShortcutKeyLabel", label)],
    }),
  }));
  const shortcutBarRef = shortcutBar;

  // —— AutoFight：挂机开关 ——
  const autoFightAnchor = b.group("AutoFight", root, { x: -202, y: 56, w: 256, h: 26 });
  const autoFightRef = b.instance(autoFightAnchor, { rel: REL.autoFight, name: "auto_fight_button", overrides: [placeOverride("AutoFightButton", 0, 0)] });

  // —— GrowthEntries：两颗成长线入口 ——
  const growthTarget = prefabFileIds(REL.growth);
  const growthAnchor = b.group("GrowthEntries", root, { x: 106, y: 30, w: 130, h: 30 });
  const growthRefs = GROWTH_ENTRIES.map((entry, i) => ({
    __id__: b.instance(growthAnchor, {
      rel: REL.growth,
      name: `growth_entry_${entry.key}`,
      overrides: [
        placeOverride("GrowthEntryButton", growthX(i), 0),
        // 图标形状（GrowthEntryButton 组件的 @property kind）
        { comp: `GrowthEntryButton|${GROWTH_META}`, path: ["kind"], value: entry.kind },
        textOverride(growthTarget, "GrowthEntryButton", "Label", entry.label),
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
