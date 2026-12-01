#!/usr/bin/env node
/**
 * 「总览双窗 / 属性加点 / 成就」四份 prefab 的生成器（#1607 批 3d）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `TitleWardrobeDialog.prefab`（880×540：页签 + 左列表 + 中名牌动画/信息 + 右属性/双槽位按钮 + 页脚）
 * - `SoulWardrobeDialog.prefab`（同构；中栏灵体动画 224 高、信息三行整体下移）
 * - `AttrAllocateDialog.prefab`（420×460：剩余点数 + 战斗属性两列 10 项 + 四维加点 + 底部说明）
 * - `AchievementDialog.prefab`（580×440：三分类页签 + 顶部小结 + 成就滚动列表）
 *
 * 总览两窗是**同一个引擎、两份几何**（`GrowthWardrobeDialog` 按 `GrowthWardrobeConfig` 差分），
 * 所以本文件用一张 `WARDROBE_KINDS` 差异表 + 一份共用几何 `WARDROBE`。
 * 属性 / 成就都是各自独立的 `BaseDialog` 子类，各一段。
 *
 * 四个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供），所以根尺寸 = 弹窗尺寸、
 * 子节点坐标以弹窗中心为原点，第一子节点是 `editor_preview`（真外壳 + 数据区示意，运行时 Body.onLoad 整块隐藏）。
 * 页脚的归属按原有代码分：
 * - 总览两窗本来就手工 `createDialogFoot` → prefab 里是**实体** `DialogFoot`（运行时只 setTexts）；
 * - 属性 / 成就走 `openFrame`（页脚由 `DialogFoot.prefab` 实例化）→ prefab 里**只 mock 在 editor_preview**。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/growth.ts` 的 title/soulWardrobeLayout、
 * `character.ts` 的 attrAllocateDialogLayout、`achievement.ts` 的 achievementDialogLayout、
 * `tokens.ts` 配色），本文件只做落盘需要的常量快照（与批 3a / 3c 同一口径）。
 *
 * 用法：node client/tools/gen-wardrobe-attr-achievement-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS, color } = require("./lib/prefab-builder.cjs");

const T = TOKENS;

//#region 总览双窗（growth.ts 的 titleWardrobeLayout / soulWardrobeLayout）
/**
 * 两窗共用的几何（`growth.ts` 的私有常量 wardrobeTabs / wardrobeCardList / growthCenter /
 * growthAttribute / wardrobeActions / growthShowline —— 两窗引用同一批，改一处两窗同变）
 */
const WARDROBE = {
  width: 880,
  height: 540,
  /** wardrobeTabs：105×24 两颗，columns [-369,-258]、y 213 */
  tabs: { y: 213, width: 105, height: 24, columns: [-369, -258] },
  /** wardrobeCardList：216×360 @(-314,7)、卡片 212×42、gap 6、padding 3 */
  list: { x: -314, y: 7, width: 216, height: 360, gap: 6, cardWidth: 212, cardHeight: 42, padding: 3 },
  /** growthCenter：368×392 @(-4,29) */
  center: { x: -4, y: 29, width: 368, height: 392 },
  /** growthAttribute：右栏属性列顶边 (310,213) */
  attribute: { x: 310, y: 213 },
  /** wardrobeActions.divider：y=-63、宽 224、中心 310 */
  actionDivider: { x: 310, y: -63, width: 224 },
  /** wardrobeActions 双按钮：109×38 @y -90，中心 x 252.5 / 367.5 */
  wear: { x: 252.5, y: -90, width: 109, height: 38, fontSize: 13 },
  effective: { x: 367.5, y: -90, width: 109, height: 38, fontSize: 13 },
  /** growthShowline：224×44 @(310,-140)，内边距 8、勾与字间距 8、勾 15 */
  showline: { x: 310, y: -140, width: 224, height: 44, padding: 8, gap: 8, checkSize: 15, lineHeight: 13 },
  /** dialogFootLayout(880×540, 300)：线 -246、字 -262、两端 ∓270 */
  foot: { lineY: -246, textY: -262, leftX: -270, rightX: 270, width: 300, height: 14 },
};

/**
 * 两窗差异表（其余全部同源）
 *
 * 差异只有三处：**中栏动画槽高度**（称号名牌 110 / 灵体帧 224）、**中栏信息三行的 y**
 * （动画更高 → 名称/描述/来源整体下移）、以及文案（按钮 / 提示行 / 页脚 / 页签示意数字）。
 */
const WARDROBE_KINDS = [
  {
    key: "title",
    prefab: "TitleWardrobeDialog",
    title: "称号总览",
    eyebrow: "TITLE · WARDROBE",
    list: "title_wardrobe_list",
    stage: { x: -4, y: 102, width: 300, height: 110, text: "称号名牌（帧）" },
    info: { name: { x: -4, y: 5 }, desc: { x: -4, y: -37 }, source: { x: -4, y: -95 } },
    sample: {
      name: "御前行走",
      desc: "可自由出入内廷的称号，全服可见。\n解锁后常显于角色头顶。",
      source: "第 7 档 · 佩戴中 · 属性生效中",
      tabAll: "全部 24",
      tabOwned: "已获得 7",
    },
    wearText: "佩戴外显",
    effectiveText: "属性生效",
    showlineText: "佩戴只管外显，属性按生效档计算",
    footTexts: {
      left: "升级仍走称号升级弹窗（角色信息 → 称号），佩戴切换不影响升级链进度",
      right: "佩戴（外显）与属性生效是两个独立槽位，可分别指向不同称号",
    },
  },
  {
    key: "soul",
    prefab: "SoulWardrobeDialog",
    title: "元神总览",
    eyebrow: "SOUL · WARDROBE",
    list: "soul_wardrobe_list",
    stage: { x: -4, y: 102, width: 300, height: 224, text: "灵体动画（帧）" },
    info: { name: { x: -4, y: -35 }, desc: { x: -4, y: -77 }, source: { x: -4, y: -132 } },
    sample: {
      name: "烈焰元神",
      desc: "以火为躯的灵体，攻击附带灼烧。\n进阶后灼烧层数与上限同步提升。",
      source: "第 3 档 · 佩戴中 · 属性生效中",
      tabAll: "全部 12",
      tabOwned: "已获得 3",
    },
    wearText: "佩戴外显",
    effectiveText: "属性生效",
    showlineText: "佩戴只管头顶灵体，属性按生效档计算",
    footTexts: {
      left: "升级仍走战魂升级弹窗（角色信息 → 战魂），佩戴切换不影响筑基进度",
      right: "佩戴（外显）与属性生效是两个独立槽位，可分别指向不同灵体",
    },
  },
];

/**
 * 总览窗的 `editor_preview` 示意
 *
 * 只画「运行时才生成」的东西：左列表卡片、中栏动画、中栏信息三行、右栏属性三行。
 * 真实静态件（页签 / 中栏容器 / 双按钮 / 提示行 / 页脚）就在根下，打开 prefab 时本来就能看见。
 */
function buildWardrobePreview(b, preview, k) {
  const { list } = WARDROBE;
  const top = list.y + list.height / 2 - list.padding;
  // ① 左列表三张卡片（212×42：圆徽 24 + 名称 + 右缘状态）
  [
    { name: "一档", state: "佩戴中", tone: 0 },
    { name: "二档", state: "已获得", tone: 1 },
    { name: "三档", state: "未获得", tone: 2 },
  ].forEach((card, index) => {
    const y = top - list.cardHeight / 2 - index * (list.cardHeight + list.gap);
    const cardName = `preview_card_${index + 1}`;
    const group = b.group(cardName, preview, { x: list.x, y, w: list.cardWidth, h: list.cardHeight });
    b.roundRect(`${cardName}_bg`, group, {
      x: 0,
      y: 0,
      w: list.cardWidth,
      h: list.cardHeight,
      fill: card.tone === 0 ? T.line[1] : T.surface.input,
      stroke: card.tone === 0 ? T.gold[3] : T.line[1],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    // 圆徽（外环 + 内底两块填充拼 1px 环）
    b.fillCircle(`${cardName}_step_ring`, group, {
      x: -list.cardWidth / 2 + 10 + 12,
      y: 0,
      w: 24,
      h: 24,
      fill: card.tone === 0 ? T.gold[3] : T.line[2],
    });
    b.fillCircle(`${cardName}_step`, group, {
      x: -list.cardWidth / 2 + 10 + 12,
      y: 0,
      w: 22,
      h: 22,
      fill: card.tone === 0 ? T.gold[3] : T.surface[3],
    });
    b.label(`${cardName}_step_label`, group, {
      x: -list.cardWidth / 2 + 10 + 12,
      y: 0,
      w: 24,
      h: 24,
      text: `${index + 1}`,
      fontSize: 11,
      color: card.tone === 0 ? T.text.onGold : T.text[3],
    });
    b.label(`${cardName}_name`, group, {
      x: -4,
      y: 0,
      w: 100,
      h: list.cardHeight,
      text: card.name,
      fontSize: 13,
      color: card.tone === 0 ? T.gold[4] : card.tone === 1 ? T.text[1] : T.text[4],
      hAlign: 0,
    });
    b.label(`${cardName}_state`, group, {
      x: 62,
      y: 0,
      w: 60,
      h: list.cardHeight,
      text: card.state,
      fontSize: 10,
      color: card.tone === 0 ? T.gold[4] : T.text[4],
    });
  });

  // ② 中栏动画槽示意（1px 边 + 居中说明字）
  const stage = k.stage;
  b.roundRect("preview_stage", preview, {
    x: stage.x,
    y: stage.y,
    w: stage.width,
    h: stage.height,
    fill: color(0, 0, 0, 0),
    stroke: T.line[2],
    lineWidth: 1,
    radius: T.radius.r2,
  });
  b.label("preview_stage_text", preview, {
    x: stage.x,
    y: stage.y,
    w: stage.width,
    h: 20,
    text: stage.text,
    fontSize: 11,
    color: T.text[4],
  });

  // ③ 中栏信息三行（名称 / 描述 / 来源行：金勾点 + 组合文案）
  b.label("preview_name", preview, {
    x: k.info.name.x,
    y: k.info.name.y,
    w: 340,
    h: 26,
    text: k.sample.name,
    fontSize: 16,
    color: T.gold[4],
  });
  b.label("preview_desc", preview, {
    x: k.info.desc.x,
    y: k.info.desc.y,
    w: 340,
    h: 34,
    text: k.sample.desc,
    fontSize: 11,
    color: T.text[3],
    wrap: true,
    lineHeight: 15,
  });
  b.fillCircle("preview_source_check", preview, {
    x: k.info.source.x - 170 + 7,
    y: k.info.source.y,
    w: 14,
    h: 14,
    fill: T.gold[3],
  });
  b.label("preview_source_text", preview, {
    x: k.info.source.x,
    y: k.info.source.y,
    w: 340,
    h: 18,
    text: k.sample.source,
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });

  // ④ 右栏属性对比三行（标题 + 两行 kv，行距 24）
  const attr = WARDROBE.attribute;
  ["属性（较生效中档）", "攻击　　　+12", "生命　　　+80"].forEach((text, index) => {
    b.label(`preview_attr_${index}`, preview, {
      x: attr.x,
      y: attr.y - 9 - index * 24,
      w: 224,
      h: 18,
      text,
      fontSize: index === 0 ? 13 : 12,
      color: index === 0 ? T.gold[4] : T.text[3],
      hAlign: 0,
    });
  });
}

/**
 * 生成一个总览窗
 * @param k WARDROBE_KINDS 里的一项
 */
function buildWardrobe(k) {
  const b = new PrefabBuilder(k.prefab);
  const W = WARDROBE.width;
  const H = WARDROBE.height;

  const root = b.node(k.prefab, null, {});
  b.ui(root, W, H);
  // 第一子节点：外壳 = DialogFrame.prefab 的嵌套实例（#1662），运行时 Body.onLoad 隐藏。
  // 页脚不在这里 mock —— 两窗的页脚都是**实体** DialogFoot（在根下）。
  const preview = shellPreview(b, root, { width: W, height: H, title: k.title, eyebrow: k.eyebrow });
  buildWardrobePreview(b, preview, k);

  // ① 页签（两颗实体 TabItem：prefab 化前称号走 TabStrip.prefab、元神走 tab-kit 手拼）
  const tabAll = b.tabItem(`${k.list}_tab_all`, root, {
    x: WARDROBE.tabs.columns[0],
    y: WARDROBE.tabs.y,
    w: WARDROBE.tabs.width,
    h: WARDROBE.tabs.height,
    text: k.sample.tabAll,
    fontSize: 11,
    radius: T.radius.r2,
    activeFill: T.gold[3],
    activeText: T.text.onGold,
    idleFill: T.surface.input,
    idleText: T.text[3],
    idleBorder: T.line[1],
  });
  const tabOwned = b.tabItem(`${k.list}_tab_owned`, root, {
    x: WARDROBE.tabs.columns[1],
    y: WARDROBE.tabs.y,
    w: WARDROBE.tabs.width,
    h: WARDROBE.tabs.height,
    text: k.sample.tabOwned,
    fontSize: 11,
    radius: T.radius.r2,
    activeFill: T.gold[3],
    activeText: T.text.onGold,
    idleFill: T.surface.input,
    idleText: T.text[3],
    idleBorder: T.line[1],
  });

  // ② 中栏容器（glassPanel：先填边框色再内缩 1px 填底，= 旧工厂 createGrowthCenter 的画法）
  const center = b.glassPanel("wardrobe_center", root, {
    x: WARDROBE.center.x,
    y: WARDROBE.center.y,
    w: WARDROBE.center.width,
    h: WARDROBE.center.height,
    fill: T.surface.sunken,
    border: T.line[1],
    radius: T.radius.r2,
  });

  // ③ 左列表滚动区（视口 + 顶对齐内容容器；间距 / 内边距与 createScrollView 同款）
  const scroll = b.group(k.list, root, { x: WARDROBE.list.x, y: WARDROBE.list.y, w: WARDROBE.list.width, h: WARDROBE.list.height });
  const content = b.group(`${k.list}_content`, scroll, {
    x: 0,
    y: WARDROBE.list.height / 2 - WARDROBE.list.padding,
    w: WARDROBE.list.width,
    h: WARDROBE.list.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: WARDROBE.list.gap });
  b.scrollView(scroll, content);

  // ④ 三个槽位（运行时往里建动画 / 信息 / 属性行；空节点只提供位置锚点）
  const stageSlot = b.group("wardrobe_animation_slot", root, { x: k.stage.x, y: k.stage.y });
  const infoSlot = b.group("wardrobe_info_slot", root, { x: 0, y: 0 });
  const attributeSlot = b.group("wardrobe_attribute_slot", root, { x: WARDROBE.attribute.x, y: WARDROBE.attribute.y });

  // ⑤ 动作区：分隔线 + 双按钮（ToneButton primary，109×38，文案随槽位状态换）
  b.fillRect("wardrobe_action_divider", root, {
    x: WARDROBE.actionDivider.x,
    y: WARDROBE.actionDivider.y,
    w: WARDROBE.actionDivider.width,
    h: 1,
    fill: T.line[1],
  });
  const wear = b.toneButton("wardrobe_wear_button", root, {
    x: WARDROBE.wear.x,
    y: WARDROBE.wear.y,
    w: WARDROBE.wear.width,
    h: WARDROBE.wear.height,
    text: k.wearText,
    fontSize: WARDROBE.wear.fontSize,
    tone: "primary",
  });
  const effective = b.toneButton("wardrobe_effective_button", root, {
    x: WARDROBE.effective.x,
    y: WARDROBE.effective.y,
    w: WARDROBE.effective.width,
    h: WARDROBE.effective.height,
    text: k.effectiveText,
    fontSize: WARDROBE.effective.fontSize,
    tone: "primary",
  });

  // ⑥ 按钮下提示行（框 + 金勾槽位 + 文本；勾是 Graphics 现画，运行时有、编辑器里没有）
  const showline = b.group("wardrobe_showline", root, {
    x: WARDROBE.showline.x,
    y: WARDROBE.showline.y,
    w: WARDROBE.showline.width,
    h: WARDROBE.showline.height,
  });
  b.glassPanel("wardrobe_showline_bg", showline, {
    x: 0,
    y: 0,
    w: WARDROBE.showline.width,
    h: WARDROBE.showline.height,
    fill: T.surface.input,
    border: T.line[1],
    radius: T.radius.r2,
  });
  const check = b.group("wardrobe_showline_check", showline, {
    x: -WARDROBE.showline.width / 2 + WARDROBE.showline.padding + WARDROBE.showline.checkSize / 2,
    y: 0,
    w: WARDROBE.showline.checkSize,
    h: WARDROBE.showline.checkSize,
  });
  const textLeft = -WARDROBE.showline.width / 2 + WARDROBE.showline.padding + WARDROBE.showline.checkSize + WARDROBE.showline.gap;
  const textWidth = WARDROBE.showline.width - WARDROBE.showline.padding * 2 - WARDROBE.showline.checkSize - WARDROBE.showline.gap;
  const showlineText = b.label("wardrobe_showline_text", showline, {
    x: textLeft + textWidth / 2,
    y: 0,
    w: textWidth,
    h: WARDROBE.showline.height - WARDROBE.showline.padding * 2,
    text: k.showlineText,
    fontSize: 11,
    color: T.text[3],
    hAlign: 0,
    wrap: true,
    lineHeight: WARDROBE.showline.lineHeight,
  });

  // ⑦ 页脚（实体 DialogFoot：本窗页脚一直是手工建的，prefab 直接带，运行时只 setTexts）
  const foot = b.group("wardrobe_foot", root, { x: 0, y: 0, w: WARDROBE.foot.width, h: WARDROBE.foot.height });
  const rule = b.fillRect("Rule", foot, { x: 0, y: WARDROBE.foot.lineY, w: WARDROBE.foot.width, h: 1, fill: T.line[1] });
  const footLeft = b.label("Left", foot, {
    x: WARDROBE.foot.leftX,
    y: WARDROBE.foot.textY,
    w: WARDROBE.foot.width,
    h: WARDROBE.foot.height,
    text: k.footTexts.left,
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });
  const footRight = b.label("Right", foot, {
    x: WARDROBE.foot.rightX,
    y: WARDROBE.foot.textY,
    w: WARDROBE.foot.width,
    h: WARDROBE.foot.height,
    text: k.footTexts.right,
    fontSize: 11,
    color: T.text[4],
    hAlign: 2,
  });
  const footComp = b.custom(scriptType("ui/components/dialogs/DialogFoot.ts.meta"), foot, {
    rule: { __id__: rule },
    leftLabel: { __id__: b.compIdOf(footLeft, "cc.Label") },
    rightLabel: { __id__: b.compIdOf(footRight, "cc.Label") },
  });

  b.custom(scriptType("ui/components/dialogs/GrowthWardrobeBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    center: { __id__: center },
    tabAll: { __id__: tabAll.item },
    tabOwned: { __id__: tabOwned.item },
    scroll: { __id__: scroll },
    content: { __id__: content },
    stageSlot: { __id__: stageSlot },
    infoSlot: { __id__: infoSlot },
    attributeSlot: { __id__: attributeSlot },
    showline: { __id__: showline },
    showlineCheck: { __id__: check },
    showlineText: { __id__: b.compIdOf(showlineText, "cc.Label") },
    wearButton: { __id__: wear.tone },
    effectiveButton: { __id__: effective.tone },
    foot: { __id__: footComp },
  });
  return b;
}

//#endregion

//#region 属性加点（character.ts 的 attrAllocateDialogLayout）
/**
 * 属性弹窗：剩余点数行 + 战斗属性总览（两列 10 项）+ 四维加点（四行）+ 底部说明条
 *
 * 总览行与四维行都是**数据驱动**（角色快照 / ATTR_POINT_KEYS），prefab 只给两个空容器
 * （`attr_overview` 420×460、`attr_rows` 388×190，中心锚点 —— 子件按弹窗绝对坐标摆）；
 * 静态件（点数行 / 三条分隔线 / 两个段标题 / 底部说明）是实体节点。
 */
function buildAttrAllocate() {
  const b = new PrefabBuilder("AttrAllocateDialog");
  const W = 420;
  const H = 460;
  /** 内容宽（= layout.points.width，分隔线通栏） */
  const WIDTH = 388;
  const root = b.node("AttrAllocateDialog", null, {});
  b.ui(root, W, H);
  // 第一子节点：外壳实例。**不传 foot** —— 本窗的「底部说明条」是内容的一部分（第 ⑤ 段是实体），
  // 页脚压根不走 openFrame 的 foot（layout 注释：该 layout 的 foot 不是 panel-foot 页脚）。
  const preview = shellPreview(b, root, { width: W, height: H, title: "属性", eyebrow: "角色" });
  buildAttrPreview(b, preview);

  // ① 剩余点数行（左灰标签 + 右金色数值）
  const points = b.group("attr_points", root, { x: 0, y: 211, w: WIDTH, h: 18 });
  b.label("attr_points_label", points, { x: -119, y: 0, w: 150, h: 18, text: "剩余属性点", fontSize: 13, color: T.text[3], hAlign: 0 });
  const pointsValue = b.label("attr_points_value", points, { x: 144, y: 0, w: 100, h: 18, text: "0", fontSize: 16, color: T.gold[4], hAlign: 2 });
  // ② 点数行下的分隔线
  b.fillRect("attr_points_divider", root, { x: 0, y: 194, w: WIDTH, h: 1, fill: T.line[1] });

  // ③ 战斗属性总览：段标题 + 分隔线 + 两列容器
  const overviewTitle = b.label("attr_overview_title", root, {
    x: -134,
    y: 186,
    w: 120,
    h: 18,
    text: "战斗属性",
    fontSize: 13,
    color: T.gold[4],
    hAlign: 0,
  });
  b.fillRect("attr_overview_divider", root, { x: 0, y: 176, w: WIDTH, h: 1, fill: T.line[1] });
  const overview = b.group("attr_overview", root, { x: 0, y: 0, w: W, h: H });

  // ④ 四维加点：段标题 + 分隔线 + 行容器
  const allocTitle = b.label("attr_alloc_title", root, {
    x: -134,
    y: 22,
    w: 120,
    h: 18,
    text: "四维加点",
    fontSize: 13,
    color: T.gold[4],
    hAlign: 0,
  });
  b.fillRect("attr_alloc_divider", root, { x: 0, y: 12, w: WIDTH, h: 1, fill: T.line[1] });
  const rows = b.group("attr_rows", root, { x: 0, y: 0, w: WIDTH, h: 190 });

  // ⑤ 底部说明条（两条小字 + 上方分隔线；位置见 layout.foot）
  b.fillRect("attr_foot_divider", root, { x: 0, y: -194, w: WIDTH, h: 1, fill: T.line[1] });
  const footLeft = b.label("attr_foot_left", root, {
    x: -84,
    y: -212,
    w: 260,
    h: 16,
    text: "加点后即时生效，由服务端结算",
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });
  const footRight = b.label("attr_foot_right", root, {
    x: 118,
    y: -212,
    w: 150,
    h: 16,
    text: "点数用尽后加号置灰",
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });

  b.custom(scriptType("ui/components/dialogs/AttrAllocateBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    pointsValue: { __id__: b.compIdOf(pointsValue, "cc.Label") },
    overview: { __id__: overview },
    rows: { __id__: rows },
    overviewTitle: { __id__: b.compIdOf(overviewTitle, "cc.Label") },
    allocTitle: { __id__: b.compIdOf(allocTitle, "cc.Label") },
    footLeft: { __id__: b.compIdOf(footLeft, "cc.Label") },
    footRight: { __id__: b.compIdOf(footRight, "cc.Label") },
  });
  return b;
}

/**
 * 属性窗的 `editor_preview` 示意：总览两列 10 行 + 四维四行（都贴真实行的几何）
 *
 * 真实行由代码生成（`createAttrOverviewRow` / `createAttrPointRow`），示意只为在编辑器里
 * 看得出「这两块将来有什么」。金点用 FillCircle 画（真行是 `createVectorDot` 的 Graphics）。
 */
function buildAttrPreview(b, preview) {
  // ① 战斗属性：两列 × 5 行（colX ±101、firstY 158、pitch 24、行宽 186；行内 dot 10 + label 50 + value 106）
  const labels = ["物攻", "魔攻", "道攻", "物防", "魔防", "道防", "生命", "回血", "法力", "战力"];
  const colX = [-101, 101];
  labels.forEach((text, index) => {
    const x = colX[index % 2];
    const y = 158 - Math.floor(index / 2) * 24;
    const row = `preview_overview_${index}`;
    b.fillCircle(`${row}_dot`, preview, { x: x - 88, y, w: 10, h: 10, fill: T.gold[3] });
    b.label(`${row}_label`, preview, { x: x - 93 + 20 + 25, y, w: 50, h: 18, text, fontSize: 12, color: T.text[1], hAlign: 0 });
    b.label(`${row}_value`, preview, {
      x: x - 93 + 20 + 50 + 10 + 53,
      y,
      w: 106,
      h: 18,
      text: index === 9 ? "12,480" : index === 6 ? "1,260" : "168",
      fontSize: 12,
      color: index === 9 ? T.gold[4] : T.text[1],
      hAlign: 2,
    });
  });
  // ② 四维四行（388×34 @y -9 / -52 / -95 / -138：名称 52 / 点数 58 / 说明 200 / 加号 30×24 贴右缘）
  const attrs = [
    { name: "力量", desc: "物理攻击" },
    { name: "敏捷", desc: "命中和闪避" },
    { name: "体质", desc: "生命上限" },
    { name: "精神", desc: "法力与回蓝" },
  ];
  const left = -388 / 2;
  attrs.forEach((attr, index) => {
    const y = -9 - index * (34 + 9);
    const row = `preview_attr_row_${index}`;
    const group = b.group(row, preview, { x: 0, y, w: 388, h: 34 });
    b.label(`${row}_name`, group, { x: left + 26, y: 0, w: 52, h: 34, text: attr.name, fontSize: 13, color: T.text[1], hAlign: 0 });
    b.label(`${row}_value`, group, { x: left + 52 + 29, y: 0, w: 58, h: 34, text: `${index}`, fontSize: 13, color: T.text[1] });
    b.label(`${row}_desc`, group, { x: left + 52 + 58 + 100, y: 0, w: 200, h: 34, text: attr.desc, fontSize: 10, color: T.text[3], hAlign: 0 });
    b.roundRect(`${row}_add`, group, {
      x: 194 - 15,
      y: 0,
      w: 30,
      h: 24,
      fill: T.surface[4],
      stroke: T.line[2],
      lineWidth: 1,
      radius: T.radius.r1,
    });
    b.label(`${row}_add_label`, group, { x: 194 - 15, y: 0, w: 30, h: 24, text: "+", fontSize: 12, color: T.gold[4] });
  });
}

//#endregion

//#region 成就弹窗（achievement.ts 的 achievementDialogLayout）
/**
 * 成就面板：三分类页签（96×32 @±102 / 0、y 159）+ 顶部小结 + 成就滚动列表（536×300 @(0,-27)）
 *
 * 成就行是数据驱动的（`AchievementStore` 的 achievements 按分类过滤），prefab 只带
 * 页签 / 小结 / 滚动区三件静态件；`editor_preview` 里画三行成就与页脚示意。
 */
function buildAchievement() {
  const b = new PrefabBuilder("AchievementDialog");
  const W = 580;
  const H = 440;
  /** achievementDialogLayout.list：536×300 @(0,-27) */
  const LIST = { x: 0, y: -27, width: 536, height: 300 };
  /** 页脚 textWidth（dialogFootLayout(580×440, 240)） */
  const FOOT_TEXT_WIDTH = 240;

  const root = b.node("AchievementDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "成就",
    eyebrow: "荣誉",
    foot: { left: "达成即自动记录，奖励要点一下才进包", right: "隐藏成就达成后才揭晓条件", textWidth: FOOT_TEXT_WIDTH },
  });
  buildAchievementPreview(b, preview, LIST);

  // ① 三分类页签（实体 TabItem；节点名与旧 createTabStrip 的 `<namePrefix>_tab_<分类>` 一致）
  const tabX = [-102, 0, 102];
  const tabTexts = ["战斗", "成长", "探索"];
  const tabNames = ["battle", "growth", "explore"];
  const tabs = tabNames.map((key, index) =>
    b.tabItem(`achievement_dialog_tab_${key}`, root, {
      x: tabX[index],
      y: 159,
      w: 96,
      h: 32,
      text: tabTexts[index],
      fontSize: 14,
      radius: T.radius.r2,
      activeFill: T.gold[4],
      activeText: T.surface[3],
      idleFill: T.surface[2],
      idleText: T.text[1],
      idleBorder: T.surface[3],
    }),
  );

  // ② 顶部小结（一行灰字，居中）
  const summary = b.label("achievement_summary", root, {
    x: 0,
    y: 133,
    w: 500,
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
    editorPreview: { __id__: preview },
    tabBattle: { __id__: tabs[0].item },
    tabGrowth: { __id__: tabs[1].item },
    tabExplore: { __id__: tabs[2].item },
    summary: { __id__: b.compIdOf(summary, "cc.Label") },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });
  return b;
}

/**
 * 成就窗的 `editor_preview` 示意：三行成就（532×60，行距 6）
 *
 * 行内四件与真实行同几何（名称 / 描述左对齐、进度居中、状态按钮贴右）；
 * 首行画成「可领取」态（暖底 + 金边 + 绿键），与另两行一眼分得开。
 */
function buildAchievementPreview(b, preview, LIST) {
  const top = LIST.y + LIST.height / 2;
  const rows = [
    { name: "初出茅庐", desc: "完成第一次击杀", progress: "1/1", action: "领取", claimable: true },
    { name: "小有名气", desc: "累计击杀 100 只怪物", progress: "37/100", action: "未达成", claimable: false },
    { name: "行遍大陆", desc: "踏足全部 6 张地图", progress: "1/6", action: "未达成", claimable: false },
  ];
  rows.forEach((row, index) => {
    const y = top - 30 - index * (60 + 6);
    const plate = `preview_row_${index}`;
    const group = b.group(plate, preview, { x: 0, y, w: 532, h: 60 });
    b.roundRect(`${plate}_bg`, group, {
      x: 0,
      y: 0,
      w: 532,
      h: 60,
      fill: row.claimable ? T.surface[3] : T.surface[1],
      stroke: row.claimable ? T.gold[2] : T.surface[3],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    b.label(`${plate}_name`, group, { x: -110, y: 12, w: 280, h: 20, text: row.name, fontSize: 13, color: T.text[1], hAlign: 0 });
    b.label(`${plate}_desc`, group, { x: -110, y: -12, w: 280, h: 18, text: row.desc, fontSize: 11, color: T.text[3], hAlign: 0 });
    b.label(`${plate}_progress`, group, { x: 120, y: 0, w: 80, h: 20, text: row.progress, fontSize: 13, color: T.text[2] });
    b.roundRect(`${plate}_action`, group, {
      x: 196,
      y: 0,
      w: 72,
      h: 24,
      fill: row.claimable ? T.jadeDeep : T.surface[2],
      lineWidth: 0,
      radius: T.radius.r1,
    });
    b.label(`${plate}_action_label`, group, {
      x: 196,
      y: 0,
      w: 72,
      h: 24,
      text: row.action,
      fontSize: 11,
      color: row.claimable ? T.text.onEmber : T.text[4],
    });
  });
}

//#endregion

for (const kind of WARDROBE_KINDS) {
  const out = buildWardrobe(kind).finish();
  console.log(`${kind.prefab}: ${out.nodes} 节点 / ${out.components} 组件`);
}
for (const [name, build] of [
  ["AttrAllocateDialog", buildAttrAllocate],
  ["AchievementDialog", buildAchievement],
]) {
  const out = build().finish();
  console.log(`${name}: ${out.nodes} 节点 / ${out.components} 组件`);
}
