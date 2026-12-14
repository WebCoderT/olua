#!/usr/bin/env node
/**
 * 重烘 rank-upgrade / title-upgrade / war-soul 三个弹窗本体 prefab（#2164）
 *
 * 为什么要重烘：改造前这三个 prefab 里只有空槽位，信息三行 / 属性八行 / 军衔徽记 /
 * 称号动画 / 战魂动画 / 左侧卡片全是运行时 `UiHelper.createLabel` 现拼的 —— 打开一次建
 * 几十个节点（背包同款卡顿），而且编辑器里看不到、改不了样式。现在把这些**固定结构**烘成
 * prefab 真实节点（TextLabel 实例 / Card 实例 / Sprite 空槽），运行时只写文本、只换帧，不建节点。
 *
 * 与「一次性整窗重建」配套的运行时改造：三个 Dialog 走整窗复用（BaseDialog +
 * retainDialogOnClose），卡片从 prefab 的 cardSample 批量克隆一次、切选中只改外观。
 *
 * 几何全部镜像 configs/growth（rankUpgradeDialogLayout / titleUpgradeDialogLayout /
 * warSoulDialogLayout），配色取自 lib/prefab-builder 的 TOKENS（= configs/tokens 的快照）。
 * 守点 test-growth-upgrade-prefabs.cjs 会逐条比对节点存在性与字段接线。
 *
 * ⚠️ 称号在编辑器里手调过视觉，最终对齐真相在 TitleUpgradeDialog.prefab；重烘 rank/soul 后
 * 必须跑 `patch-growth-dialog-align.cjs` 把称号的几何 / 文字 / 卡片样式原样补回去（守点
 * test-growth-upgrade-prefabs.cjs 的 F 段会核对），不要拿本生成器的旧基线覆盖手调效果。
 *
 * 用法：
 *   node client/tools/gen-growth-upgrade-prefabs.cjs            # 无参：重烘 rank + title
 *   node client/tools/gen-growth-upgrade-prefabs.cjs --only soul # 只烘战魂（不动手调过的 rank/title）
 *   node client/tools/gen-growth-upgrade-prefabs.cjs --only rank|title|soul
 */
const path = require("path");
const {
  PrefabBuilder, scriptType, TOKENS,
  addNestedShell,
} = require("./lib/prefab-builder.cjs");
const { addCircle, addSpriteSlot } = require("./lib/lib-parts.cjs");

const T = TOKENS;
const WHITE = T.text[1];
const OUT_DIR = "ui/prefabs/dialogs";

/** 属性八行（顺序与 configs/game-config 的 *AttributeLabels 一致） */
const ATTR_ROWS = [
  ["maxHp", "生命"],
  ["physicalAttack", "物攻"],
  ["magicAttack", "魔攻"],
  ["taoistAttack", "道攻"],
  ["physicalDefense", "物防"],
  ["magicDefense", "魔防"],
  ["taoistDefense", "道防"],
  ["hpRecover", "回血"],
];

/** 一条属性行：name / value 两个 TextLabel 实例（只显示选中目标自身属性，无对比列） */
function attrRow(b, parent, index, label) {
  const row = b.group(`attr_row_${index}`, parent, { w: 176, h: 18 });
  b.layout(row, { type: "horizontal", resizeMode: 0, align: true, spacingX: 0 });
  // 称号手调后的效果：名称固定 70 宽左对齐，数值 106 宽右对齐并 CLAMP（两列各自收口）
  b.text("name", row, { x: -53, w: 70, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: label, color: T.text[3], hAlign: 0, vAlign: 1, overflow: 1 });
  b.text("value", row, { x: 35, w: 106, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: "0", color: WHITE, hAlign: 2, vAlign: 1, overflow: 1 });
  return { row };
}

/** 信息三行（名称 / 描述 / 当前）：位置尺寸字号配色镜像 configs/growth.*.info */
function buildInfoRows(b, parent, spec) {
  const name = b.text("info_name", parent, {
    x: spec.name.position[0], y: spec.name.position[1], w: spec.name.size[0], h: spec.name.size[1],
    fontSize: spec.name.fontSize, text: "", color: spec.name.color, hAlign: 1, vAlign: 1,
  });
  const desc = b.text("info_desc", parent, {
    x: spec.description.position[0], y: spec.description.position[1], w: spec.description.width, h: spec.description.height,
    fontSize: spec.description.fontSize, lineHeight: spec.description.lineHeight, text: "",
    color: spec.description.color, hAlign: 1, vAlign: 1, wrap: true,
  });
  const current = b.text("info_current", parent, {
    x: spec.current.position[0], y: spec.current.position[1], w: spec.current.size[0], h: spec.current.size[1],
    fontSize: spec.current.fontSize, text: "", color: spec.current.color, hAlign: 1, vAlign: 1,
  });
  return { name, desc, current };
}

/** 属性区：标题 + 八行，纵向 Layout 顶对齐（镜像 createGrowthAttributeList） */
function buildAttributes(b, slotParent) {
  const column = b.group("attribute_list", slotParent, { w: 176, h: 0, anchor: [0.5, 1] });
  b.layout(column, { type: "vertical", resizeMode: 1, align: true, spacingY: 6 });
  const title = b.text("attribute_title", column, { x: 0, y: -13.86, w: 23.387375494861864, h: 27.719999999999995, fontSize: T.fontSize.f13, lineHeight: 22, text: "属性", color: T.gold[4], hAlign: 0, vAlign: 1 });
  const rows = ATTR_ROWS.map(([, label], i) => attrRow(b, column, i, label));
  return { title, rows };
}

/** 消耗 / 余额两行（数值是 TextLabel 实例，Body 引用） */
function buildCostBalance(b, prefix, parent, costY, balanceY, leftX, rightX, labelWidth, valueWidths, costText, balanceText) {
  // 行节点本身摆在 growthCost 指定的 y 与两端中点；子件用相对坐标。
  // 数值宽度按文案自适应（称号手调后的实测值），统一 90 宽会让「0」右侧留一大块空白。
  const centerX = (leftX + rightX) / 2;
  const labelX = leftX - centerX + labelWidth / 2;
  const row = (name, y, valueWidth, labelName, valueName, text, initial) => {
    const group = b.group(name, parent, { x: centerX, y, w: rightX - leftX, h: 20 });
    const valueX = rightX - centerX - valueWidth / 2;
    b.text(labelName, group, { x: labelX, y: 0, w: labelWidth, h: 22.68, fontSize: T.fontSize.f11, lineHeight: 18, text, color: T.text[3], hAlign: 0, vAlign: 1 });
    const value = b.text(valueName, group, { x: valueX, y: 0, w: valueWidth, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: initial, color: T.text[1], hAlign: 2, vAlign: 1 });
    return { group, value };
  };
  const cost = row(`${prefix}_cost`, costY, valueWidths.cost, `${prefix}_cost_label`, `${prefix}_cost_value`, costText, "100");
  const balance = row(`${prefix}_balance`, balanceY, valueWidths.balance, `${prefix}_balance_label`, `${prefix}_balance_value`, balanceText, "0");
  return { costValue: cost.value, balanceValue: balance.value };
}

/** 左侧列表骨架：Mask + ScrollView + 顶对齐 Layout 内容容器 + 一张卡片样例 */
function buildList(b, root, listName, contentName) {
  // 称号手调后的宽度：视口 / 内容容器 / 卡片都是 176（旧基线 154 会让左侧列表明显窄一截）
  const list = b.group(listName, root, { x: -293.144, y: 6, w: 176, h: 336 });
  const content = b.group(contentName, list, { x: 0, y: 165, w: 176, h: 150, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", resizeMode: 1, align: true, spacingY: 6 });
  // 卡片样例：以 lib/Card.prefab 实例烘一张（编辑器可见/可调）；运行时按它批量克隆。
  // 样式 override 与称号 card_sample 一致：名称框 / 金色名 / 状态右移 / 底板尺寸。
  const CARD_STYLE = [
    { localID: ["K9FWKj1987RCxfMaF1HOfm", "Q9XtHoOSo9ABrvaxl9vDaf"], path: ["_contentSize"], value: { __type__: "cc.Size", width: 4.089786498694408, height: 16.380000000000003 } },
    { localID: ["1IkhrP6Ep2dGN9zjGUkSzI", "Q9XtHoOSo9ABrvaxl9vDaf"], path: ["_contentSize"], value: { __type__: "cc.Size", width: 100, height: 18.900000000000002 } },
    { localID: ["yys01dINNRAh+kH+MBvZ8k", "Q9XtHoOSo9ABrvaxl9vDaf"], path: ["_contentSize"], value: { __type__: "cc.Size", width: 29.68396292221193, height: 16.380000000000003 } },
    { localID: ["xcRrHkHdb0jNklItK1xpSH"], path: ["_contentSize"], value: { __type__: "cc.Size", width: 176, height: 46 } },
    { localID: ["DQJr9LuuRSXUGkGMMemuyd"], path: ["_contentSize"], value: { __type__: "cc.Size", width: 176, height: 46 } },
    { localID: ["uFrVBO2BBiL0OJV1zL5tFc"], path: ["_contentSize"], value: { __type__: "cc.Size", width: 176, height: 46 } },
    { localID: ["yys01dINNRAh+kH+MBvZ8k", "GoyGkRcvtZg44PQthWv", "vt"], path: ["_lpos"], value: { __type__: "cc.Vec3", x: 64.961, y: 0, z: 0 } },
    { localID: ["1IkhrP6Ep2dGN9zjGUkSzI", "E62v5OrrFj1hln+43HCFhk"], path: ["_color"], value: { __type__: "cc.Color", r: 232, g: 200, b: 135, a: 255 } },
    { localID: ["1IkhrP6Ep2dGN9zjGUkSzI", "E62v5OrrFj1hln+43HCFhk"], path: ["_horizontalAlign"], value: 0 },
  ];
  const cardSample = b.instance(content, {
    rel: "ui/prefabs/lib/Card.prefab",
    name: "card_sample",
    overrides: [
      { node: "Card", path: ["_active"], value: false },
      ...CARD_STYLE,
    ],
  });
  b.scrollView(list, content, {});
  return { list, content, cardSample };
}

/** 中栏展示槽位：军衔徽记（圆 + 大字 + 段名）/ 称号名牌 Sprite / 战魂立绘 Sprite */
function buildStage(b, stageSlot, kind, animationName, animationSize) {
  if (kind === "rank") {
    // 圆盘走 lib/Circle.prefab 实例（不许再在生成器里手画 FillCircle）
    const plate = addCircle(b, stageSlot, { name: "badge_plate", x: 0, y: 0, w: 150, h: 150, fill: T.surface[2] });
    const glyph = b.text("badge_glyph", stageSlot, { x: 0, y: 8, w: 120, h: 52, fontSize: 40, text: "王", color: T.gold[4], hAlign: 1, vAlign: 1 });
    const tier = b.text("badge_tier", stageSlot, { x: 0, y: -38, w: 120, h: 16, fontSize: T.fontSize.f11, text: "", color: T.gold[2], hAlign: 1, vAlign: 1 });
    return { glyph, tier, plate };
  }
  // 名牌 / 立绘动画槽走 lib/SpriteSlot.prefab 实例（空 Sprite，运行时换帧）
  // 尺寸镜像各弹窗 layout.animation.size：称号名牌 300×110、战魂立绘 300×224。
  const animation = addSpriteSlot(b, stageSlot, { name: animationName, x: 0, y: 0, w: animationSize[0], h: animationSize[1] });
  return { animation };
}

/** 各弹窗的中栏动画槽尺寸（镜像 configs/growth.*.animation.size） */
const ANIM_SIZES = { rank: [0, 0], title: [300, 110], soul: [300, 224] };
/** 各弹窗信息三行的几何（镜像 configs/growth.*.info 的 position/size/fontSize） */
const INFO_SPECS = {
  rank: {
    name: { position: [-11, -38], size: [340, 26], fontSize: 20, color: T.gold[5] },
    description: { position: [-11, -63], width: 340, height: 34, lineHeight: 15, fontSize: 11, color: T.text[3] },
    current: { position: [-11, -116], size: [340, 18], fontSize: 11, color: T.gold[4] },
  },
  title: {
    name: { position: [-11, -18], size: [340, 26], fontSize: 20, color: T.gold[5] },
    description: { position: [-11, -43], width: 340, height: 34, lineHeight: 15, fontSize: 11, color: T.text[3] },
    current: { position: [-11, -96], size: [340, 18], fontSize: 11, color: T.gold[4] },
  },
  soul: {
    name: { position: [-11, -75], size: [340, 26], fontSize: 20, color: T.gold[5] },
    description: { position: [-11, -100], width: 340, height: 34, lineHeight: 15, fontSize: 11, color: T.text[3] },
    current: { position: [-11, -153], size: [340, 18], fontSize: 11, color: T.gold[4] },
  },
};
/** 各弹窗的标题 / 按钮文案 / 消耗行文案 */
const LABELS = {
  rank: { title: "军衔", button: "晋 升", cost: "晋升消耗" },
  title: { title: "称号", button: "升 级", cost: "升级消耗" },
  soul: { title: "战魂", button: "升 级", cost: "升级消耗" },
};

/** 一个成长弹窗的完整装配 */
function buildDialog(kind) {
  const rank = kind === "rank";
  const name = kind === "rank" ? "RankUpgradeDialog" : kind === "soul" ? "WarSoulDialog" : "TitleUpgradeDialog";
  const prefix = kind;
  const label = LABELS[kind];
  const b = new PrefabBuilder(name);

  // 根节点（UITransform + Body 组件在末尾挂，先建骨架）
  const root = b.group(name, null, { w: 800, h: 460 });

  // 编辑器可见真壳（DialogFrame 实例，首位）
  addNestedShell(b, root, { name: "dialog_frame", width: 800, height: 460, title: label.title });

  // 中栏底板（GlassPanel 实例）
  b.instance(root, {
    rel: "ui/prefabs/lib/GlassPanel.prefab",
    name: `${prefix}_center`,
    overrides: [
      { node: "GlassPanel", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 0, y: 6, z: 0 } },
      { comp: "GlassPanel|cc.UITransform", path: ["_contentSize"], value: { __type__: "cc.Size", width: 380, height: 336 } },
    ],
  });

  // 左侧列表
  const { list, content, cardSample } = buildList(b, root, `${prefix}_list`, `${prefix}_list_content`);

  // 中栏展示槽
  // 槽位本身是零尺寸挂点；展示物（圆盘 / 名牌 Sprite）的尺寸烘在子节点上，
  // 与战魂 / 转生窗的「空挂点」契约保持一致。
  const stageSlot = b.group(`${prefix}_${rank ? "badge" : "animation"}_slot`, root, { x: -11, y: 62, w: 0, h: 0 });
  const stage = buildStage(b, stageSlot, kind, `${prefix}_animation`, ANIM_SIZES[kind]);

  // 信息槽（三个文本用绝对坐标，槽在原点）
  const infoSlot = b.group(`${prefix}_info_slot`, root, { x: 0, y: 0, w: 340, h: 150 });
  const info = buildInfoRows(b, infoSlot, INFO_SPECS[kind]);

  // 属性槽
  const attributeSlot = b.group(`${prefix}_attribute_slot`, root, { x: 291, y: 174, w: 176, h: 0 });
  const attribute = buildAttributes(b, attributeSlot);

  // 消耗分隔线 + 两行 kv
  b.instance(root, {
    rel: "ui/prefabs/lib/Divider.prefab",
    name: `${prefix}_cost_divider`,
    overrides: [
      { node: "Divider", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 291, y: -47.558, z: 0 } },
      { comp: "Divider|cc.UITransform", path: ["_contentSize"], value: { __type__: "cc.Size", width: 176, height: 1 } },
    ],
  });
  const kv = buildCostBalance(
    b, prefix, root, -65.558, -89.558, 203, 379,
    39.57861722961591,
    { cost: 17.48654758833811, balance: 6.512479139466813 },
    label.cost, "绑定元宝",
  );

  // 提示行（ShowLine 实例；rank 用户曾手工删，重烘恢复但运行时保持可选）
  b.instance(root, {
    rel: "ui/prefabs/lib/ShowLine.prefab",
    name: `${prefix}_showline`,
    overrides: [{ node: "ShowLine", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 0, y: -150, z: 0 } }],
  });

  // 升级按钮（PrimaryButton 实例）
  const button = b.toneButton(`${prefix}_upgrade_button`, root, {
    x: 0, y: -203, w: 220, h: 36, fontSize: T.fontSize.f16, text: label.button,
  });

  // Body 组件：公共槽位 + 可视化节点引用
  // Cocos 序列化里 Node 引用必须是 `{ __id__ }`，不能裸写数字 id —— 否则编辑器 / 反序列化
  // 拿到的是整数而非节点（旧守点 test-growth-dialog-prefabs 会红）。
  const ref = (id) => ({ __id__: id });
  const props = {
    center: null, // GlassPanel 实例占位（下面按 name 回填）
    scroll: ref(list),
    content: ref(content),
    stageSlot: ref(stageSlot),
    infoSlot: ref(infoSlot),
    attributeSlot: ref(attributeSlot),
    infoNameNode: ref(info.name),
    infoDescNode: ref(info.desc),
    infoCurrentNode: ref(info.current),
    attributeTitleNode: ref(attribute.title),
    attributeRows: attribute.rows.map((r) => ref(r.row)),
    showline: null, // ShowLine 实例占位
    costValueNode: ref(kv.costValue),
    balanceValueNode: ref(kv.balanceValue),
    upgradeButtonNode: ref(button.node),
  };
  // center / showline 是实例占位节点，按名字在 objs 里找
  const findInstance = (n) => {
    const idx = b.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === n);
    if (idx < 1) throw new Error(`${name}: 找不到实例占位节点 ${n}`);
    return idx;
  };
  props.center = ref(findInstance(`${prefix}_center`));
  props.showline = ref(findInstance(`${prefix}_showline`));

  if (rank) {
    props.badgeGlyphNode = ref(stage.glyph);
    props.badgeTierNode = ref(stage.tier);
    props.cardSampleNode = ref(cardSample);
    b.component(scriptType("ui/components/dialogs/RankUpgradeBody.ts.meta"), root, props);
  } else if (kind === "soul") {
    props.animationNode = ref(stage.animation);
    props.cardSampleNode = ref(cardSample);
    b.component(scriptType("ui/components/dialogs/WarSoulBody.ts.meta"), root, props);
  } else {
    props.animationNode = ref(stage.animation);
    props.cardSampleNode = ref(cardSample);
    b.component(scriptType("ui/components/dialogs/TitleUpgradeBody.ts.meta"), root, props);
  }

  const out = b.finish(OUT_DIR);
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

// --only <kind>：只烘一个弹窗，避免重跑时覆盖用户在编辑器里手调过的其它 prefab。
// 无参时保持历史行为（rank + title）；soul 必须显式指定，防止误覆盖。
const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null;
if (only && !["rank", "title", "soul"].includes(only)) {
  throw new Error(`--only 只接受 rank|title|soul，收到：${only}`);
}
if (!only || only === "rank") buildDialog("rank");
if (!only || only === "title") buildDialog("title");
if (only === "soul") buildDialog("soul");
