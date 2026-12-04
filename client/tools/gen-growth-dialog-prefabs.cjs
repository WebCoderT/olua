#!/usr/bin/env node
/**
 * 成长线三栏四窗的 prefab 生成器（#1603 批 3c，转生窗 #1787）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `WarSoulDialog.prefab`（880×540：左列表 + 中动画/信息 + 右属性/消耗/提示/升级）
 * - `TitleUpgradeDialog.prefab`（同构；中栏是称号名牌动画）
 * - `RankUpgradeDialog.prefab`（同构；中栏是军衔徽记）
 * - `RebirthDialog.prefab`（同构；中栏是转生徽记，消耗区换成「消耗等级 / 当前等级」）
 *
 * 四窗**同源**（`configs/growth.ts`（#1889 自 layout/dialogs/growth.ts 迁入）的 growthCardList / growthCenter /
 * growthAttribute / growthCost / growthUpgradeButton / growthShowline 一处改四窗同变），
 * 所以本文件只有一张差异表 `KINDS`，几何常量 `GEOM` 四窗共用。
 *
 * 三个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供；页脚 #1673 已整体退役），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点。#1689 起没有 `editor_preview`：
 * 左列表 / 中栏展示物 / 属性行都是运行时生成，prefab 只留空槽位与静态件。
 *
 * 用法：node client/tools/gen-growth-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, vec3, TOKENS, color, addNestedShell } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addDivider } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** 玉色（tokens 的 jade，生成器其它批没抄，这里按令牌补一个） */
const TOKENS_JADE = color(111, 191, 142);

/**
 * 三窗共用的几何（`growth.ts` 的私有常量，三窗 layout 都引用它们）
 *
 * 这里只抄生成器要用的部分：左列表 / 中栏容器 / 右栏属性与消耗列 / 提示行 / 按钮 / 页脚。
 */
const GEOM = {
  width: 800,
  height: 460,
  /** growthCardList：154×336 @(-302,6)，卡片 150×46、gap 6、padding 3 */
  list: { x: -302, y: 6, width: 154, height: 336, gap: 6, padding: 3, cardWidth: 150, cardHeight: 46 },
  /** growthCenter：404×336 @(-11,6)，圆角 r2 */
  center: { x: -11, y: 6, width: 404, height: 336 },
  /** growthAttribute：右栏属性列顶边 (291,174)，宽 176 */
  attribute: { x: 291, y: 174 },
  /**
   * growthCost：分隔线 y=-8、消耗行 -26、余额行 -50，两端 x 203/379（中心 291、宽 176）
   * 名字段 80 宽从 leftX 起、数值段 90 宽贴 rightX 收口（旧值 120/140 让数值右缘越到 403，
   * 比右栏右缘多 24px，长数字直接画到面板外）。
   */
  cost: {
    centerX: 291, leftX: 203, rightX: 379, width: 176,
    labelWidth: 80, labelX: 203 - 291 + 80 / 2,
    valueWidth: 90, valueX: 379 - 291 - 90 / 2,
    lineY: -8, costY: -26, balanceY: -50, height: 18,
  },
  /** 提示行只给位置：框 / 金勾 / 文字几何全在 `lib/ShowLine.prefab`（#1689） */
  /** 稿 17 面板脚部只留主按钮，提示行随内容收起（默认隐藏，文案仍由 setShowline 写） */
  showline: { x: 0, y: -150 },
  /** growthUpgradeButton：稿 `.panel-foot .btn` 220×36 @(0,-203)、16 号字 */
  button: { x: 0, y: -203, width: 220, height: 36, fontSize: 16 },
};

/**
 * 四窗差异表（其余全部同源）
 *
 * `stage` 是「中栏展示物」：战魂/称号是动画槽位（尺寸不同），军衔/转生是徽记（圆形）。
 * `stageShape` 的 `x` / `y` 是空槽位的位置（槽位本身是空节点，展示物运行时挂进来）。
 * `costText` / `balanceText` 是右栏两行 kv 的名称：成长三窗是「消耗 / 绑定元宝」，
 * 转生窗是「消耗等级 / 当前等级」（转生不花元宝，代价是等级）。
 */
const KINDS = [
  {
    key: "soul",
    prefab: "WarSoulDialog",
    body: "WarSoulBody",
    title: "战魂",
    center: "soul_center",
    list: "soul_list",
    stage: "soul_animation_slot",
    stageShape: { kind: "rect", x: -11, y: 62, width: 300, height: 224, text: "战魂动画（帧）" },
    info: {
      name: { x: -11, y: -75 },
      desc: { x: -11, y: -100 },
      current: { x: -11, y: -153 },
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
    button: "soul_upgrade_button",
    buttonText: "升 级",
  },
  {
    key: "title",
    prefab: "TitleUpgradeDialog",
    body: "TitleUpgradeBody",
    title: "称号",
    center: "title_center",
    list: "title_list",
    stage: "title_animation_slot",
    stageShape: { kind: "rect", x: -11, y: 62, width: 300, height: 110, text: "称号名牌（帧）" },
    info: {
      name: { x: -11, y: -18 },
      desc: { x: -11, y: -43 },
      current: { x: -11, y: -96 },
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
    button: "title_upgrade_button",
    buttonText: "升 级",
  },
  {
    key: "rank",
    prefab: "RankUpgradeDialog",
    body: "RankUpgradeBody",
    title: "军衔",
    center: "rank_center",
    list: "rank_list",
    stage: "rank_badge_slot",
    stageShape: { kind: "circle", x: -11, y: 62, diameter: 150, text: "徽记" },
    info: {
      name: { x: -11, y: -38 },
      desc: { x: -11, y: -63 },
      current: { x: -11, y: -116 },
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
    button: "rank_upgrade_button",
    buttonText: "晋 升",
  },
  {
    key: "rebirth",
    prefab: "RebirthDialog",
    body: "RebirthBody",
    title: "转生",
    center: "rebirth_center",
    list: "rebirth_list",
    /** 转生窗左栏与右栏等宽 176（x=-312 贴左内沿 -400，右缘 -224 不压中栏 -213） */
    listGeom: { x: -312, width: 176 },
    /** 稿 29 没有中间那枚「扣等级」提示框，prefab 里留着供 isComplete，运行期不显示 */
    hideShowline: true,
    stage: "rebirth_badge_slot",
    stageShape: { kind: "circle", x: -11, y: 62, diameter: 150, text: "徽记" },
    info: {
      name: { x: -11, y: -38 },
      desc: { x: -11, y: -63 },
      current: { x: -11, y: -116 },
      sample: { name: "第一转 · 破境", desc: "需要 1000 级；转生后等级扣掉门槛重练。\n累计等级不变，原图与原装备照样可用。", current: "已转生 1 次 · 累计等级 1010" },
    },
    infoSlot: "rebirth_info_slot",
    attributeSlot: "rebirth_attribute_slot",
    divider: "rebirth_cost_divider",
    cost: "rebirth_cost",
    costText: "消耗等级",
    balance: "rebirth_balance",
    balanceText: "当前等级",
    showline: "rebirth_showline",
    button: "rebirth_button",
    buttonText: "转 生",
  },
];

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
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: k.title });
  // ① 中栏容器（glassPanel：先填边框色再内缩 1px 填底，= 旧工厂 createGrowthCenter 的 paintRoundedPanel）
  const center = addGlassPanel(b, root, {
    name: k.center,
    x: GEOM.center.x,
    y: GEOM.center.y,
    w: GEOM.center.width,
    h: GEOM.center.height,
    fill: T.surface.sunken,
    border: T.line[1],
    radius: T.radius.r2,
  });
  // ② 左列表滚动区（视口 + 顶对齐内容容器；间距 / 内边距与 createScrollView 同款）
  const listGeom = k.listGeom ?? GEOM.list;
  const scroll = b.group(k.list, root, { x: listGeom.x, y: GEOM.list.y, w: listGeom.width, h: GEOM.list.height });
  const content = b.group(`${k.list}_content`, scroll, {
    x: 0,
    y: GEOM.list.height / 2 - GEOM.list.padding,
    w: listGeom.width,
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
  addDivider(b, root, { name: k.divider, x: GEOM.cost.centerX, y: GEOM.cost.lineY, w: GEOM.cost.width, h: 1, color: T.line[1] });
  const costRow = b.group(k.cost, root, { x: GEOM.cost.centerX, y: GEOM.cost.costY, w: GEOM.cost.width, h: GEOM.cost.height });
  b.text(`${k.cost}_label`, costRow, { x: GEOM.cost.labelX, y: 0, w: GEOM.cost.labelWidth, h: GEOM.cost.height, text: k.costText, fontSize: 11, color: T.text[3], hAlign: 0 });
  const costValue = b.text(`${k.cost}_value`, costRow, { x: GEOM.cost.valueX, y: 0, w: GEOM.cost.valueWidth, h: GEOM.cost.height, text: "—", fontSize: 12, color: T.text[1], hAlign: 2 });
  const balanceRow = b.group(k.balance, root, { x: GEOM.cost.centerX, y: GEOM.cost.balanceY, w: GEOM.cost.width, h: GEOM.cost.height });
  b.text(`${k.balance}_label`, balanceRow, { x: GEOM.cost.labelX, y: 0, w: GEOM.cost.labelWidth, h: GEOM.cost.height, text: k.balanceText, fontSize: 11, color: T.text[3], hAlign: 0 });
  const balanceValue = b.text(`${k.balance}_value`, balanceRow, { x: GEOM.cost.valueX, y: 0, w: GEOM.cost.valueWidth, h: GEOM.cost.height, text: "0", fontSize: 12, color: T.text[1], hAlign: 2 });

  // ⑤ 按钮下提示行 = `lib/ShowLine.prefab` 实例（#1689）
  //   框 / 金勾 / 文字三件都在库件里（四个成长窗共用一份），文案由 Body.setShowline() 运行时写。
  const showline = b.instance(root, {
    rel: "ui/prefabs/lib/ShowLine.prefab",
    overrides: [
      { node: "ShowLine", path: ["_name"], value: k.showline },
      { node: "ShowLine", path: ["_lpos"], value: vec3(GEOM.showline.x, GEOM.showline.y, 0) },
      ...(k.hideShowline ? [{ node: "ShowLine", path: ["_active"], value: false }] : []),
    ],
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

  b.custom(scriptType(`ui/components/dialogs/${k.body}.ts.meta`), root, {
    center: { __id__: center },
    scroll: { __id__: scroll },
    content: { __id__: content },
    stageSlot: { __id__: stageSlot },
    infoSlot: { __id__: infoSlot },
    attributeSlot: { __id__: attributeSlot },
    showline: { __id__: showline },
    costValueNode: { __id__: costValue },
    balanceValueNode: { __id__: balanceValue },
    upgradeButtonNode: { __id__: button.node },
  });
  return b;
}

for (const kind of KINDS) {
  const b = buildKind(kind);
  const out = b.finish();
  console.log(`${kind.prefab}: ${out.nodes} 节点 / ${out.components} 组件`);
}
