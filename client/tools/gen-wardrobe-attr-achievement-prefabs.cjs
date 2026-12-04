#!/usr/bin/env node
/**
 * 「总览双窗 / 成就」三份 prefab 的生成器（#1607 批 3d）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `WardrobeOverviewDialog.prefab`（880×540：页签 + 左列表 + 中栏三槽位 + 右属性/双按钮 + 提示行）
 * - `AchievementDialog.prefab`（580×440：三分类页签 + 顶部小结 + 成就滚动列表）
 *
 * 总览两窗（称号 / 元神）是**同一个引擎、同一份 prefab**（`GrowthWardrobeDialog` 按
 * `GrowthWardrobeConfig` 差分，静态件几何完全相同 —— #1689 起两份同构 prefab 合成一份），
 * 所以本文件只有一份共用几何 `WARDROBE` + 一份 prefab。
 * 成就弹窗是独立的 `BaseDialog` 子类，各一段。
 *
 * 四个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供），所以根尺寸 = 弹窗尺寸、
 * 子节点坐标以弹窗中心为原点。#1689 起没有 `editor_preview`：卡片 / 属性行 / 成就行都是
 * 运行时生成，prefab 只留静态件（页签 / 空槽位 / 消耗行 / 按钮 / 勾选行）。
 * 页脚（`DialogFoot` / `Foot` 子树 / `footTexts`）自 #1673 起整体退役。
 *
 * 几何与配色的唯一来源是 configs（`configs/growth.ts`（#1889 自 layout/dialogs/growth.ts 迁入）的 title/soulWardrobeLayout、
`AchievementDialog.ts` 内联 layout（#1895 自 layout/dialogs/achievement.ts 迁入）、
 * `tokens.ts` 配色），本文件只做落盘需要的常量快照（与批 3a / 3c 同一口径）。
 *
 * 用法：node client/tools/gen-wardrobe-attr-achievement-prefabs.cjs
 */
const { PrefabBuilder, scriptType, vec3, TOKENS, color , addNestedShell} = require("./lib/prefab-builder.cjs");
const { addTabBar } = require("./lib/tab-bar-part.cjs");
const { addGlassPanel, addDivider } = require("./lib/lib-parts.cjs");

const T = TOKENS;

//#region 总览双窗（growth.ts 的 titleWardrobeLayout / soulWardrobeLayout）
/**
 * 两窗共用的几何（`growth.ts` 的私有常量 wardrobeTabs / wardrobeCardList / growthCenter /
 * growthAttribute / wardrobeActions / growthShowline —— 两窗引用同一批，改一处两窗同变）
 */
const WARDROBE = {
  width: 800,
  height: 460,
  /** wardrobeTabs：72×24 两颗，columns [-343,-265]、y 180 */
  tabs: { y: 180, width: 72, height: 24, columns: [-343, -265] },
  /** wardrobeCardList：154×336 @(-302,6)、卡片 150×42、gap 6、padding 3 */
  list: { x: -302, y: 6, width: 154, height: 336, gap: 6, cardWidth: 150, cardHeight: 42, padding: 3 },
  /** growthCenter：404×336 @(-11,6) */
  center: { x: -11, y: 6, width: 404, height: 336 },
  /** 中栏动画槽位锚点（两窗同值；动画高度由运行时按档位定，槽位 = 稿 emblem/.plate 中心） */
  stage: { x: -11, y: 62 },
  /** growthAttribute：右栏属性列顶边 (291,174) */
  attribute: { x: 291, y: 174 },
  /** wardrobeActions.divider：y=-63、宽 176、中心 291 */
  actionDivider: { x: 291, y: -63, width: 176 },
  /** wardrobeActions 双按钮进脚部：220×36 @y -203，中心 x -113 / 113 */
  wear: { x: -113, y: -203, width: 220, height: 36, fontSize: 14 },
  effective: { x: 113, y: -203, width: 220, height: 36, fontSize: 14 },
  /** 提示行只给位置：框 / 金勾 / 文字几何全在 `lib/ShowLine.prefab`（#1689） */
  showline: { x: 0, y: -150 },
};

/**
 * 总览窗的静态件文案（几何见 WARDROBE）
 *
 * 标题 / 眉题 / 页签数字 / 提示行 / 按钮文案都是**运行时**按 `GrowthWardrobeConfig` 写的
 * （`createDialog({title, eyebrow})` + `setShowline` + `setText`），prefab 里只烘占位值 ——
 * 两窗共用这份 prefab，文案烘死就会串味。
 */
const WARDROBE_TEXT = {
  wear: "佩戴外显",
  effective: "属性生效",
  showline: "佩戴只管外显，属性按生效档计算",
};

/** 生成总览窗（称号 / 元神共用） */
function buildWardrobe() {
  const b = new PrefabBuilder("WardrobeOverviewDialog");
  const W = WARDROBE.width;
  const H = WARDROBE.height;

  const root = b.node("WardrobeOverviewDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "称号总览" });
  // ① 页签条（#1681：一条 `TabBar.prefab` 实例装下两颗页签）
  //
  // 原先是两颗实体 `TabItem`。衣柜的页签是**左栏**里的两枚（不居中于整窗），所以条根摆在
  // 两列的中点、条内居中排布正好落回 columns —— 与旧摆位逐像素一致。
  const tabBar = addTabBar(b, root, {
    name: "wardrobe_list_tabs",
    x: (WARDROBE.tabs.columns[0] + WARDROBE.tabs.columns[1]) / 2,
    y: WARDROBE.tabs.y,
    itemWidth: WARDROBE.tabs.width,
    itemHeight: WARDROBE.tabs.height,
    gap: WARDROBE.tabs.columns[1] - WARDROBE.tabs.columns[0] - WARDROBE.tabs.width,
    fontSize: 11,
  });
  // ② 中栏容器（glassPanel：先填边框色再内缩 1px 填底，= 旧工厂 createGrowthCenter 的画法）
  const center = addGlassPanel(b, root, {
    name: "wardrobe_center",
    x: WARDROBE.center.x,
    y: WARDROBE.center.y,
    w: WARDROBE.center.width,
    h: WARDROBE.center.height,
    fill: T.surface.sunken,
    border: T.line[1],
    radius: T.radius.r2,
  });

  // ③ 左列表滚动区（视口 + 顶对齐内容容器；间距 / 内边距与 createScrollView 同款）
  const scroll = b.group("wardrobe_list", root, { x: WARDROBE.list.x, y: WARDROBE.list.y, w: WARDROBE.list.width, h: WARDROBE.list.height });
  const content = b.group("wardrobe_list_content", scroll, {
    x: 0,
    y: WARDROBE.list.height / 2 - WARDROBE.list.padding,
    w: WARDROBE.list.width,
    h: WARDROBE.list.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: WARDROBE.list.gap });
  b.scrollView(scroll, content);

  // ④ 三个槽位（运行时往里建动画 / 信息 / 属性行；空节点只提供位置锚点）
  const stageSlot = b.group("wardrobe_animation_slot", root, { x: WARDROBE.stage.x, y: WARDROBE.stage.y });
  const infoSlot = b.group("wardrobe_info_slot", root, { x: 0, y: 0 });
  const attributeSlot = b.group("wardrobe_attribute_slot", root, { x: WARDROBE.attribute.x, y: WARDROBE.attribute.y });

  // ⑤ 动作区：分隔线 + 双按钮（ToneButton primary，109×38，文案随槽位状态换）
  addDivider(b, root, {
    name: "wardrobe_action_divider",
    x: WARDROBE.actionDivider.x,
    y: WARDROBE.actionDivider.y,
    w: WARDROBE.actionDivider.width,
    h: 1,
    color: T.line[1],
  });
  const wear = b.toneButton("wardrobe_wear_button", root, {
    x: WARDROBE.wear.x,
    y: WARDROBE.wear.y,
    w: WARDROBE.wear.width,
    h: WARDROBE.wear.height,
    text: WARDROBE_TEXT.wear,
    fontSize: WARDROBE.wear.fontSize,
    tone: "primary",
  });
  const effective = b.toneButton("wardrobe_effective_button", root, {
    x: WARDROBE.effective.x,
    y: WARDROBE.effective.y,
    w: WARDROBE.effective.width,
    h: WARDROBE.effective.height,
    text: WARDROBE_TEXT.effective,
    fontSize: WARDROBE.effective.fontSize,
    tone: "primary",
  });

  // ⑥ 按钮下提示行 = `lib/ShowLine.prefab` 实例（#1689）
  //   框 / 金勾 / 文字三件都在库件里（四个成长窗共用一份），文案由 `setShowline()` 运行时写。
  const showline = b.instance(root, {
    rel: "ui/prefabs/lib/ShowLine.prefab",
    overrides: [
      { node: "ShowLine", path: ["_name"], value: "wardrobe_showline" },
      { node: "ShowLine", path: ["_lpos"], value: vec3(WARDROBE.showline.x, WARDROBE.showline.y, 0) },
    ],
  });

  b.custom(scriptType("ui/components/dialogs/GrowthWardrobeBody.ts.meta"), root, {
    center: { __id__: center },
    tabBarNode: { __id__: tabBar },
    scroll: { __id__: scroll },
    content: { __id__: content },
    stageSlot: { __id__: stageSlot },
    infoSlot: { __id__: infoSlot },
    attributeSlot: { __id__: attributeSlot },
    showline: { __id__: showline },
    wearButtonNode: { __id__: wear.node },
    effectiveButtonNode: { __id__: effective.node },
  });
  return b;
}

//#endregion

//#region 成就弹窗（AchievementDialog.ts 内联 layout，#1895）
/**
 * 成就面板：三分类页签（96×32 @±102 / 0、y 158）+ 顶部小结 + 成就滚动列表（558×352 @(0,-44)）
 *
 * 成就行是数据驱动的（`AchievementStore` 的 achievements 按分类过滤），prefab 只带
 * 页签 / 小结 / 滚动区三件静态件；成就行运行时生成。
 */
function buildAchievement() {
  const b = new PrefabBuilder("AchievementDialog");
  const W = 600;
  const H = 460;
  /** AchievementDialog.ts 内联 layout.list：558×352 @(0,-44) */
  const LIST = { x: 0, y: -44, width: 558, height: 352 };
  const root = b.node("AchievementDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "成就" });
  // ① 分类页签条（#1681：一条 `TabBar.prefab` 实例装下三颗页签）
  const tabBar = addTabBar(b, root, {
    name: "achievement_dialog_tabs",
    x: 0,
    y: 158,
    itemWidth: 96,
    itemHeight: 32,
    gap: 6,
    fontSize: 14,
  });
  // ② 顶部小结（一行灰字，居中）
  const summary = b.text("achievement_summary", root, {
    x: 0,
    y: 122,
    w: 558,
    h: 20,
    text: "已达成 8 / 24　已领 5",
    fontSize: 11,
    color: T.text[4],
  });

  // ③ 成就滚动列表（视口 + 顶对齐内容容器；行距 = layout.row.gap 6）
  const scroll = b.group("achievement_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("achievement_list_content", scroll, {
    x: 0,
    y: LIST.height / 2,
    w: LIST.width,
    h: LIST.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 6 });
  b.scrollView(scroll, content);

  b.custom(scriptType("ui/components/dialogs/AchievementBody.ts.meta"), root, {
    tabBarNode: { __id__: tabBar },
    summaryNode: { __id__: summary },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });
  return b;
}

//#endregion

{
  const out = buildWardrobe().finish();
  console.log(`WardrobeOverviewDialog: ${out.nodes} 节点 / ${out.components} 组件`);
}
for (const [name, build] of [
  ["AchievementDialog", buildAchievement],
]) {
  const out = build().finish();
  console.log(`${name}: ${out.nodes} 节点 / ${out.components} 组件`);
}
