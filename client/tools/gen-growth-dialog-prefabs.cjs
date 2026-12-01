#!/usr/bin/env node
/**
 * 成长线三栏三窗的 prefab 生成器（#1603 批 3c）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `WarSoulDialog.prefab`（880×540：左列表 + 中动画/信息 + 右属性/消耗/提示/升级）
 * - `TitleUpgradeDialog.prefab`（同构；中栏是称号名牌动画）
 * - `RankUpgradeDialog.prefab`（同构；中栏是军衔徽记）
 *
 * 三窗**同源**（`configs/layout/dialogs/growth.ts` 的 growthCardList / growthCenter /
 * growthAttribute / growthCost / growthUpgradeButton / growthShowline 一处改三窗同变），
 * 所以本文件只有一张差异表 `KINDS`，几何常量 `GEOM` 三窗共用。
 *
 * 三个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供、页脚是实体 `DialogFoot`），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点，第一子节点是 `editor_preview`
 * （真外壳 + 三栏示意，运行时 Body.onLoad 整块隐藏）。
 *
 * 用法：node client/tools/gen-growth-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS, color } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** 玉色（tokens 的 jade，生成器其它批没抄，这里按令牌补一个） */
const TOKENS_JADE = color(111, 191, 142);

/**
 * 三窗共用的几何（`growth.ts` 的私有常量，三窗 layout 都引用它们）
 *
 * 这里只抄生成器要用的部分：左列表 / 中栏容器 / 右栏属性与消耗列 / 提示行 / 按钮 / 页脚。
 */
const GEOM = {
  width: 880,
  height: 540,
  /** growthCardList：216×392 @(-314,29)，卡片 212×46、gap 6、padding 3 */
  list: { x: -314, y: 29, width: 216, height: 392, gap: 6, padding: 3, cardWidth: 212, cardHeight: 46 },
  /** growthCenter：368×392 @(-4,29)，圆角 r2 */
  center: { x: -4, y: 29, width: 368, height: 392 },
  /** growthAttribute：右栏属性列顶边 (310,213)，宽 224 */
  attribute: { x: 310, y: 213 },
  /** growthCost：分隔线 y=-8、消耗行 -26、余额行 -50，两端 x 198/422（中心 310、宽 224） */
  cost: { centerX: 310, leftX: 198, rightX: 422, width: 224, lineY: -8, costY: -26, balanceY: -50, height: 18 },
  /** growthShowline：224×44 @(310,-140)，内边距 8、勾与字间距 8、勾 15 */
  showline: { x: 310, y: -140, width: 224, height: 44, padding: 8, gap: 8, checkSize: 15, lineHeight: 13 },
  /** growthUpgradeButton：224×46 @(310,-90)、16 号字 */
  button: { x: 310, y: -90, width: 224, height: 46, fontSize: 16 },
  /** dialogFootLayout(880×540, 300)：线 -246、字 -262、两端 ∓270 */
  foot: { lineY: -246, textY: -262, leftX: -270, rightX: 270, width: 300, height: 14 },
};

/**
 * 三窗差异表（其余全部同源）
 *
 * `stage` 是「中栏展示物」：战魂/称号是动画槽位（尺寸不同），军衔是徽记（圆形）。
 * `stageShape` 只影响 `editor_preview` 里的示意图画法，运行时槽位是空节点。
 */
const KINDS = [
  {
    key: "soul",
    prefab: "WarSoulDialog",
    body: "WarSoulBody",
    title: "战魂",
    eyebrow: "成长",
    center: "soul_center",
    list: "soul_list",
    stage: "soul_animation_slot",
    stageShape: { kind: "rect", x: -4, y: 102, width: 300, height: 224, text: "战魂动画（帧）" },
    info: {
      name: { x: -4, y: -35 },
      desc: { x: -4, y: -77 },
      current: { x: -4, y: -113 },
      sample: { name: "烈焰战魂", desc: "以火为躯的战魂，攻击附带灼烧。\n进阶后灼烧层数与上限同步提升。", current: "当前：3 阶 · 烈焰战魂" },
    },
    infoSlot: "soul_info_slot",
    attributeSlot: "soul_attribute_slot",
    divider: "soul_cost_divider",
    cost: "soul_cost",
    costText: "消耗",
    balance: "soul_balance",
    balanceText: "绑定元宝",
    showline: "soul_showline",
    showlineText: "勾选「外显」后，当前战魂挂在主角右上角",
    button: "soul_upgrade_button",
    buttonText: "升 级",
    foot: "war_soul_foot",
    footTexts: { left: "左栏列出全部等级 · 点一档看差异", right: "升级消耗绑定元宝，由服务端结算" },
  },
  {
    key: "title",
    prefab: "TitleUpgradeDialog",
    body: "TitleUpgradeBody",
    title: "称号",
    eyebrow: "成长",
    center: "title_center",
    list: "title_list",
    stage: "title_animation_slot",
    stageShape: { kind: "rect", x: -4, y: 85, width: 300, height: 110, text: "称号名牌（帧）" },
    info: {
      name: { x: -4, y: 5 },
      desc: { x: -4, y: -37 },
      current: { x: -4, y: -73 },
      sample: { name: "御前行走", desc: "可自由出入内廷的称号，全服可见。\n解锁后常显于角色头顶。", current: "当前：7 级 · 御前行走" },
    },
    infoSlot: "title_info_slot",
    attributeSlot: "title_attribute_slot",
    divider: "title_cost_divider",
    cost: "title_cost",
    costText: "消耗",
    balance: "title_balance",
    balanceText: "绑定元宝",
    showline: "title_showline",
    showlineText: "称号解锁后常显头顶，全服可见",
    button: "title_upgrade_button",
    buttonText: "升 级",
    foot: "title_upgrade_foot",
    footTexts: { left: "左栏列出全部等级 · 点一档看差异", right: "升级消耗绑定元宝，由服务端结算" },
  },
  {
    key: "rank",
    prefab: "RankUpgradeDialog",
    body: "RankUpgradeBody",
    title: "军衔",
    eyebrow: "成长",
    center: "rank_center",
    list: "rank_list",
    stage: "rank_badge_slot",
    stageShape: { kind: "circle", x: -4, y: 85, diameter: 150, text: "徽记" },
    info: {
      name: { x: -4, y: -15 },
      desc: { x: -4, y: -57 },
      current: { x: -4, y: -93 },
      sample: { name: "三等男爵", desc: "以战功授衔，衔名常显于头顶红字。\n晋升后军衔红字随之更换。", current: "当前：42 阶 · 三等男爵" },
    },
    infoSlot: "rank_info_slot",
    attributeSlot: "rank_attribute_slot",
    divider: "rank_cost_divider",
    cost: "rank_cost",
    costText: "晋升",
    balance: "rank_balance",
    balanceText: "绑定元宝",
    showline: "rank_showline",
    showlineText: "晋升后头顶军衔红字同步更换",
    button: "rank_upgrade_button",
    buttonText: "晋 升",
    foot: "rank_upgrade_foot",
    footTexts: { left: "左栏列出全部阶位 · 点一档看差异", right: "晋升消耗绑定元宝，由服务端结算" },
  },
];

/**
 * `editor_preview` 里的三栏示意
 *
 * 只画「外壳看不到、运行时才生成」的东西：左列表卡片、中栏展示物、中栏信息三行、
 * 右栏属性三行。真实静态件（中栏容器 / 消耗行 / 提示行 / 按钮 / 页脚）就在根下，
 * 打开 prefab 时本来就能看见 —— 再 mock 一份就叠两层（#1582 起的口径）。
 *
 * 中栏容器是半透明深底（`surface.sunken` alpha 140），示意会被它压暗一点 —— 可接受：
 * 示意本身是「这里将来会出现动画」的提示，不是像素级预览。
 */
function buildPreview(b, preview, k) {
  const { list } = GEOM;
  const cardX = list.x;
  const top = list.y + list.height / 2 - list.padding;
  // ① 左列表：三张卡片示意（与真实卡片同尺寸 / 同间距 / 同三件结构）
  ["一阶", "二阶", "三阶"].forEach((name, index) => {
    const y = top - list.cardHeight / 2 - index * (list.cardHeight + list.gap);
    const cardName = `preview_card_${index + 1}`;
    const card = b.group(cardName, preview, { x: cardX, y, w: list.cardWidth, h: list.cardHeight });
    b.roundRect(`${cardName}_bg`, card, {
      x: 0,
      y: 0,
      w: list.cardWidth,
      h: list.cardHeight,
      fill: index === 0 ? T.line[1] : T.surface.input,
      stroke: index === 0 ? T.gold[3] : T.line[1],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    b.fillCircle(`${cardName}_step`, card, {
      x: -list.cardWidth / 2 + 12 + 13,
      y: 0,
      w: 26,
      h: 26,
      fill: index === 0 ? T.gold[3] : T.surface[3],
    });
    b.label(`${cardName}_step_label`, card, {
      x: -list.cardWidth / 2 + 12 + 13,
      y: 0,
      w: 26,
      h: 26,
      text: `${index + 1}`,
      fontSize: 11,
      color: index === 0 ? T.text.onGold : T.text[3],
    });
    b.label(`${cardName}_name`, card, {
      x: -10,
      y: 0,
      w: 96,
      h: list.cardHeight,
      text: name,
      fontSize: 13,
      color: index === 0 ? T.gold[4] : T.text[3],
      hAlign: 0,
    });
    b.label(`${cardName}_state`, card, {
      x: 66,
      y: 0,
      w: 56,
      h: list.cardHeight,
      text: index === 0 ? "已激活" : "未激活",
      fontSize: 11,
      color: index === 0 ? TOKENS_JADE : T.text[4],
    });
  });

  // ② 中栏展示物（矩形 = 动画槽位；圆形 = 军衔徽记）
  const stage = k.stageShape;
  if (stage.kind === "circle") {
    b.fillCircle("preview_stage", preview, { x: stage.x, y: stage.y, w: stage.diameter, h: stage.diameter, fill: T.surface[2] });
    b.label("preview_stage_text", preview, {
      x: stage.x,
      y: stage.y,
      w: stage.diameter,
      h: 20,
      text: stage.text,
      fontSize: 11,
      color: T.gold[2],
    });
  } else {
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
  }

  // ③ 中栏信息三行（名称 / 描述 / 当前）
  b.label("preview_name", preview, {
    x: k.info.name.x,
    y: k.info.name.y,
    w: 340,
    h: 26,
    text: k.info.sample.name,
    fontSize: 20,
    color: T.gold[5],
  });
  b.label("preview_desc", preview, {
    x: k.info.desc.x,
    y: k.info.desc.y,
    w: 340,
    h: 34,
    text: k.info.sample.desc,
    fontSize: 11,
    color: T.text[3],
    wrap: true,
    lineHeight: 15,
  });
  b.label("preview_current", preview, {
    x: k.info.current.x,
    y: k.info.current.y,
    w: 340,
    h: 18,
    text: k.info.sample.current,
    fontSize: 11,
    color: T.gold[4],
  });

  // ④ 右栏属性三行示意（标题 + 两行 kv，行距 = 18 + spacing 6）
  const attr = GEOM.attribute;
  ["属性（较下一阶）", "攻击　　　+12", "生命　　　+80"].forEach((text, index) => {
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
 * 生成一窗
 * @param k KINDS 里的一项
 */
function buildKind(k) {
  const b = new PrefabBuilder(k.prefab);
  const W = GEOM.width;
  const H = GEOM.height;

  const root = b.node(k.prefab, null, {});
  b.ui(root, W, H);
  // 第一子节点：外壳 = DialogFrame.prefab 的嵌套实例（#1662），运行时 Body.onLoad 隐藏。
  // 页脚不在这里 mock —— 三窗的页脚都是**实体** DialogFoot（在根下，打开 prefab 就能看见）。
  const preview = shellPreview(b, root, { width: W, height: H, title: k.title, eyebrow: k.eyebrow });
  buildPreview(b, preview, k);

  // ① 中栏容器（glassPanel：先填边框色再内缩 1px 填底，= 旧工厂 createGrowthCenter 的 paintRoundedPanel）
  const center = b.glassPanel(k.center, root, {
    x: GEOM.center.x,
    y: GEOM.center.y,
    w: GEOM.center.width,
    h: GEOM.center.height,
    fill: T.surface.sunken,
    border: T.line[1],
    radius: T.radius.r2,
  });
  // ② 左列表滚动区（视口 + 顶对齐内容容器；间距 / 内边距与 createScrollView 同款）
  const scroll = b.group(k.list, root, { x: GEOM.list.x, y: GEOM.list.y, w: GEOM.list.width, h: GEOM.list.height });
  const content = b.group(`${k.list}_content`, scroll, {
    x: 0,
    y: GEOM.list.height / 2 - GEOM.list.padding,
    w: GEOM.list.width,
    h: GEOM.list.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: GEOM.list.gap });
  b.scrollView(scroll, content);
  // ③ 三个槽位（运行时往里建动画 / 信息 / 属性行；空节点只提供位置锚点）
  const stageSlot = b.group(k.stage, root, { x: k.stageShape.x, y: k.stageShape.y });
  const infoSlot = b.group(k.infoSlot, root, { x: 0, y: 0 });
  const attributeSlot = b.group(k.attributeSlot, root, { x: GEOM.attribute.x, y: GEOM.attribute.y });
  // ④ 右栏消耗区：分隔线 + 两行 kv（名称贴左缘、数值贴右缘，与 createGrowthCostRow 同式）
  b.fillRect(k.divider, root, { x: GEOM.cost.centerX, y: GEOM.cost.lineY, w: GEOM.cost.width, h: 1, fill: T.line[1] });
  const costRow = b.group(k.cost, root, { x: GEOM.cost.centerX, y: GEOM.cost.costY, w: GEOM.cost.width, h: GEOM.cost.height });
  b.label(`${k.cost}_label`, costRow, { x: -52, y: 0, w: 120, h: GEOM.cost.height, text: k.costText, fontSize: 11, color: T.text[3], hAlign: 0 });
  const costValue = b.label(`${k.cost}_value`, costRow, { x: 42, y: 0, w: 140, h: GEOM.cost.height, text: "—", fontSize: 12, color: T.text[1], hAlign: 2 });
  const balanceRow = b.group(k.balance, root, { x: GEOM.cost.centerX, y: GEOM.cost.balanceY, w: GEOM.cost.width, h: GEOM.cost.height });
  b.label(`${k.balance}_label`, balanceRow, { x: -52, y: 0, w: 120, h: GEOM.cost.height, text: k.balanceText, fontSize: 11, color: T.text[3], hAlign: 0 });
  const balanceValue = b.label(`${k.balance}_value`, balanceRow, { x: 42, y: 0, w: 140, h: GEOM.cost.height, text: "0", fontSize: 12, color: T.text[1], hAlign: 2 });

  // ⑤ 按钮下提示行（框 + 金勾槽位 + 文本；勾是 Graphics 现画，运行时有、编辑器里没有）
  const showline = b.group(k.showline, root, { x: GEOM.showline.x, y: GEOM.showline.y, w: GEOM.showline.width, h: GEOM.showline.height });
  b.glassPanel(`${k.showline}_bg`, showline, {
    x: 0,
    y: 0,
    w: GEOM.showline.width,
    h: GEOM.showline.height,
    fill: T.surface.input,
    border: T.line[1],
    radius: T.radius.r2,
  });
  const check = b.group(`${k.showline}_check`, showline, {
    x: -GEOM.showline.width / 2 + GEOM.showline.padding + GEOM.showline.checkSize / 2,
    y: 0,
    w: GEOM.showline.checkSize,
    h: GEOM.showline.checkSize,
  });
  const textLeft = -GEOM.showline.width / 2 + GEOM.showline.padding + GEOM.showline.checkSize + GEOM.showline.gap;
  const textWidth = GEOM.showline.width - GEOM.showline.padding * 2 - GEOM.showline.checkSize - GEOM.showline.gap;
  const showlineText = b.label(`${k.showline}_text`, showline, {
    x: textLeft + textWidth / 2,
    y: 0,
    w: textWidth,
    h: GEOM.showline.height - GEOM.showline.padding * 2,
    text: k.showlineText,
    fontSize: 11,
    color: T.text[3],
    hAlign: 0,
    wrap: true,
    lineHeight: GEOM.showline.lineHeight,
  });

  // ⑥ 升级 / 晋升按钮（`buttonTone.primary`，与三窗 createToneButton 的第 6 个实参一致；
  // layout.upgradeButton.tone 目前没有被读取）
  const button = b.toneButton(k.button, root, {
    x: GEOM.button.x,
    y: GEOM.button.y,
    w: GEOM.button.width,
    h: GEOM.button.height,
    text: k.buttonText,
    fontSize: GEOM.button.fontSize,
    tone: "primary",
  });

  // ⑦ 页脚（实体 DialogFoot：本窗页脚一直是手工建的，prefab 直接带，运行时只 setTexts）
  const foot = b.group(k.foot, root, { x: 0, y: 0, w: GEOM.foot.width, h: GEOM.foot.height });
  const rule = b.fillRect("Rule", foot, { x: 0, y: GEOM.foot.lineY, w: GEOM.foot.width, h: 1, fill: T.line[1] });
  const footLeft = b.label("Left", foot, {
    x: GEOM.foot.leftX,
    y: GEOM.foot.textY,
    w: GEOM.foot.width,
    h: GEOM.foot.height,
    text: k.footTexts.left,
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });
  const footRight = b.label("Right", foot, {
    x: GEOM.foot.rightX,
    y: GEOM.foot.textY,
    w: GEOM.foot.width,
    h: GEOM.foot.height,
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

  b.custom(scriptType(`ui/components/dialogs/${k.body}.ts.meta`), root, {
    editorPreview: { __id__: preview },
    center: { __id__: center },
    scroll: { __id__: scroll },
    content: { __id__: content },
    stageSlot: { __id__: stageSlot },
    infoSlot: { __id__: infoSlot },
    attributeSlot: { __id__: attributeSlot },
    showline: { __id__: showline },
    showlineCheck: { __id__: check },
    showlineText: { __id__: b.compIdOf(showlineText, "cc.Label") },
    costValue: { __id__: b.compIdOf(costValue, "cc.Label") },
    balanceValue: { __id__: b.compIdOf(balanceValue, "cc.Label") },
    upgradeButton: { __id__: button.tone },
    foot: { __id__: footComp },
  });
  return b;
}

for (const kind of KINDS) {
  const b = buildKind(kind);
  const out = b.finish();
  console.log(`${kind.prefab}: ${out.nodes} 节点 / ${out.components} 组件`);
}
