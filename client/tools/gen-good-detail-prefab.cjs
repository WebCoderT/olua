#!/usr/bin/env node
/**
 * 生成 ui/prefabs/dialogs/GoodDetailDialog.prefab —— 物品详情弹窗本体（一次性结构源）
 *
 * 可视化优先：所有「必要标签」都作为真实 TextLabel 节点烘进 prefab，编辑器里改完即生效。
 * - 根节点 GoodDetailDialog：UITransform + Graphics + VectorPlate(底板) + GoodDetailBody
 * - good_detail_background：装备品质背景动画空槽（Sprite）
 * - good_detail_image：物品图标（Sprite）；其子节点 good_detail_border = 装备品质边框空槽
 *   （Sprite CUSTOM/trim，56×56 居中包在 40×40 图标外，与 Slot.prefab / createGood 同口径；默认 inactive）
 * - good_detail_content：GRID Layout（单列纵向 / CONTAINER / padding 10 / spacingY 8）
 *   - header：图标 + 三段/单行标题
 *   - good_detail_info / _recycle / _bound：等级 / 回收价 / 绑定（标签写死，值留运行时填）
 *   - good_detail_origin_role / _monster / _time：掉落者 / 怪物 / 掉落于（标签写死）
 *   - good_detail_tag_row：3 条标签槽（文本运行时填）
 *   - good_detail_description：介绍（文本运行时填）
 *   - good_detail_content_body：8 条属性行（物理攻击…每秒回血，标签写死）
 *   - good_detail_compare_hint：按住 Ctrl 提示（写死）
 *   - good_detail_compare_section：段标题 + 8 条对比属性行 + 战斗力行（标签写死）
 *
 * 运行时 GoodDetailBody 只做三件事：填数值文本 / 填动态品质色与差值色 / 按数据显隐行。
 * 模板整块 inactive 的旧做法已废弃 —— 现在 prefab 打开就能看到完整弹窗，可直接改样式。
 */
const path = require("path");
const { PrefabBuilder, scriptType, color, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
const WHITE = color(255, 255, 255, 255);
const b = new PrefabBuilder("GoodDetailDialog");

const ATTR_ROWS = [
  ["physicalAttack", "物理攻击", "6-10"],
  ["magicAttack", "魔法攻击", "6-10"],
  ["taoistAttack", "道术攻击", "70-100"],
  ["maxHp", "最大血量", "244"],
  ["physicalDefense", "物理防御", "18-13"],
  ["magicDefense", "魔法防御", "16-11"],
  ["taoistDefense", "道术防御", "11-7"],
  ["hpRecover", "每秒回血", "1"],
];

/** 一条「圆点 + 写死标签 + 运行时值」的属性行 */
function attrRow(parent, name, label, sample) {
  const row = b.group(name, parent, { w: 220, h: 20 });
  b.layout(row, { type: "horizontal", resizeMode: 0, spacingX: 10, align: true });
  b.fillCircle("dot", row, { w: 10, h: 10, fill: T.gold[3] });
  b.text("name", row, { w: 60, h: 20, fontSize: 12, text: label, color: WHITE, hAlign: 0, vAlign: 1 });
  const value = b.text("value", row, { w: 140, h: 20, fontSize: 12, text: sample, color: WHITE, hAlign: 0, vAlign: 1 });
  return { row, value };
}

/** 一条「写死前缀 + 运行时值（+ 可选写死后缀）」的信息行 */
function infoRow(parent, name, label, sample, suffix, labelWidth, valueWidth) {
  const row = b.group(name, parent, { w: 220, h: 18 });
  b.layout(row, { type: "horizontal", resizeMode: 0, spacingX: 4, align: true });
  b.text("label", row, { w: labelWidth, h: 18, fontSize: 12, text: label, color: T.text[3], hAlign: 0, vAlign: 1 });
  const value = b.text("value", row, { w: valueWidth, h: 18, fontSize: 12, text: sample, color: WHITE, hAlign: 0, vAlign: 1 });
  if (suffix) b.text("suffix", row, { w: 60, h: 18, fontSize: 12, text: suffix, color: T.amber, hAlign: 0, vAlign: 1 });
  return { row, value };
}

// ── 根：矢量底板 + Body ─────────────────────────────────────────────────
const root = b.group("GoodDetailDialog", null, { w: 240, h: 200 });
b.graphics(root);
b.component(scriptType("ui/components/common/VectorPlate.ts.meta"), root, {});

// 背景必须排在 content 之前（先添加的兄弟渲染在下层）
const background = b.group("good_detail_background", root, { w: 240, h: 200, active: false });
b.component("cc.Sprite", background, {
  _customMaterial: null,
  _srcBlendFactor: 2,
  _dstBlendFactor: 4,
  _color: WHITE,
  _spriteFrame: null,
  _type: 0,
  _fillType: 0,
  _sizeMode: 0,
  _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
  _fillStart: 0,
  _fillRange: 0,
  _isTrimmedMode: true,
  _useGrayscale: false,
  _atlas: null,
  _materials: [],
});

// 内容排版容器：GRID / CONTAINER / padding 10 / spacingY 8（与旧代码一致）
const content = b.group("good_detail_content", root, { w: 240, h: 200 });
const contentLayoutId = b.layout(content, { type: "grid", resizeMode: 1, spacingY: 8, cellWidth: 0, cellHeight: 0 });
Object.assign(b.objs[contentLayoutId], {
  _isAlign: true,
  _paddingLeft: 10,
  _paddingRight: 10,
  _paddingTop: 10,
  _paddingBottom: 10,
  _verticalDirection: 1,
  _horizontalDirection: 0,
});

// ── header（图标 + 标题） ───────────────────────────────────────────────
const header = b.group("header", content, { w: 220, h: 40 });
b.layout(header, { type: "horizontal", resizeMode: 0, spacingX: 10, align: true });
const icon = b.group("good_detail_image", header, { w: 40, h: 40 });
b.component("cc.Sprite", icon, {
  _customMaterial: null,
  _srcBlendFactor: 2,
  _dstBlendFactor: 4,
  _color: WHITE,
  _spriteFrame: null,
  _type: 0,
  _fillType: 0,
  _sizeMode: 1,
  _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
  _fillStart: 0,
  _fillRange: 0,
  _isTrimmedMode: false,
  _useGrayscale: false,
  _atlas: null,
  _materials: [],
});
// 装备边框空槽：挂图标下、56×56 居中（比图标大 16 → 四周各溢出 8，光效框压住图标边缘），
// 与 Slot.prefab 的 equipment_border / createGood 的动态边框完全同口径。默认 inactive，
// 非装备 / 没配边框就保持隐藏；有装备时 applyEquipmentBorderTo 负责装帧 + 循环播放。
const border = b.group("good_detail_border", icon, { w: 56, h: 56, active: false });
b.component("cc.Sprite", border, {
  _customMaterial: null,
  _srcBlendFactor: 2,
  _dstBlendFactor: 4,
  _color: WHITE,
  _spriteFrame: null,
  _type: 0,
  _fillType: 0,
  _sizeMode: 1,
  _fillCenter: { __type__: "cc.Vec2", x: 0, y: 0 },
  _fillStart: 0,
  _fillRange: 0,
  _isTrimmedMode: true,
  _useGrayscale: false,
  _atlas: null,
  _materials: [],
});
const titleEquip = b.group("good_detail_title_equip", header, { w: 170, h: 40 });
b.layout(titleEquip, { type: "horizontal", resizeMode: 0, spacingX: 2, align: true });
const tPrefix = b.text("good_detail_title_prefix", titleEquip, { w: 10, h: 40, fontSize: 14, overflow: 0, bold: true, color: WHITE, hAlign: 0, vAlign: 1, text: "普通的" });
const tName = b.text("good_detail_title_name", titleEquip, { w: 10, h: 40, fontSize: 14, overflow: 0, bold: true, color: WHITE, hAlign: 0, vAlign: 1, text: "玄冰寒魄饰品" });
const tSuffix = b.text("good_detail_title_suffix", titleEquip, { w: 10, h: 40, fontSize: 14, overflow: 0, bold: true, color: WHITE, hAlign: 0, vAlign: 1, text: "·道士天尊" });
const titlePlain = b.text("good_detail_title_plain", header, { w: 170, h: 40, fontSize: 14, lineHeight: 20, overflow: 3, wrap: true, bold: true, color: WHITE, hAlign: 0, vAlign: 0, text: "金创药(小)" });

// ── 固定行（标签写死，值运行时填） ──────────────────────────────────────
const info = infoRow(content, "good_detail_info", "等级", "20 · 饰品", null, 34, 170);
// 职业行：紧跟等级下方；标签「职业」写死，值运行时按装备名后缀填（全职业装备整行隐藏）
const occupation = infoRow(content, "good_detail_occupation", "职业", "战士", null, 34, 170);
const recycle = infoRow(content, "good_detail_recycle", "回收价", "920", "绑定元宝", 40, 100);
const bound = b.text("good_detail_bound", content, { w: 220, h: 18, fontSize: 12, text: "已绑定 · 不可交易", color: T.gold[4], hAlign: 0, vAlign: 1 });
const originRole = infoRow(content, "good_detail_origin_role", "掉落者", "张三", null, 40, 170);
const originMonster = infoRow(content, "good_detail_origin_monster", "怪物", "红蛇", null, 40, 170);
const originTime = infoRow(content, "good_detail_origin_time", "掉落于", "12月14日 01:37", null, 44, 166);

// 标签行：3 条槽，均写死节点；宽度由横向 Layout + TextLabel 的 RESIZE_WIDTH 自适应，运行时只填文本与显隐
const tagRow = b.group("good_detail_tag_row", content, { w: 220, h: 18 });
b.layout(tagRow, { type: "horizontal", resizeMode: 0, spacingX: 6, align: true });
const tag0 = b.text("good_detail_tag_0", tagRow, { w: 60, h: 18, fontSize: 11, overflow: 4, text: "玄冰寒魄", color: T.gold[4], hAlign: 0, vAlign: 1 });
const tag1 = b.text("good_detail_tag_1", tagRow, { w: 60, h: 18, fontSize: 11, overflow: 4, text: "", color: T.gold[4], hAlign: 0, vAlign: 1 });
const tag2 = b.text("good_detail_tag_2", tagRow, { w: 60, h: 18, fontSize: 11, overflow: 4, text: "", color: T.gold[4], hAlign: 0, vAlign: 1 });

const description = b.text("good_detail_description", content, {
  w: 220, h: 50, fontSize: 12, lineHeight: 16, overflow: 3, wrap: true,
  text: "玄冰寒魄套装 · 饰品", color: WHITE, hAlign: 0, vAlign: 0,
});

// ── 属性列表（8 条固定行，按槽位显隐） ──────────────────────────────────
const contentBody = b.group("good_detail_content_body", content, { w: 220, h: 20 });
b.layout(contentBody, { type: "vertical", resizeMode: 1, spacingY: 3, align: true });
const attr = {};
for (const [key, label, sample] of ATTR_ROWS) {
  attr[key] = attrRow(contentBody, `attr_${key}`, label, sample);
}

// ── 对比段 ──────────────────────────────────────────────────────────────
const compareHint = b.text("good_detail_compare_hint", content, {
  w: 220, h: 16, fontSize: 11, text: "按住 Ctrl 与身上装备对比", color: T.text[4], hAlign: 0, vAlign: 1,
});
const compareSection = b.group("good_detail_compare_section", content, { w: 220, h: 20 });
b.layout(compareSection, { type: "vertical", resizeMode: 1, spacingY: 3, align: true });
const compareTitle = b.text("good_detail_compare_title", compareSection, { w: 220, h: 18, fontSize: 12, text: "对比 · 身上穿戴", color: T.gold[4], hAlign: 0, vAlign: 1 });
const compare = {};
for (const [key, label] of ATTR_ROWS) {
  compare[key] = attrRow(compareSection, `compare_${key}`, label, "10-17 → 6-10（+4-7）");
}
const combat = b.group("compare_combat", compareSection, { w: 220, h: 20 });
b.layout(combat, { type: "horizontal", resizeMode: 0, spacingX: 10, align: true });
b.fillCircle("dot", combat, { w: 10, h: 10, fill: T.gold[3] });
b.text("label", combat, { w: 60, h: 20, fontSize: 12, text: "战斗力", color: WHITE, hAlign: 0, vAlign: 1 });
const combatValue = b.text("value", combat, { w: 140, h: 20, fontSize: 12, text: "980 → 592（-388）", color: WHITE, hAlign: 0, vAlign: 1 });

// ── Body 组件（@property 节点引用，顺序与 GoodDetailBody.ts 一致） ────────
const refs = {
  backgroundNode: background,
  contentNode: content,
  iconNode: icon,
  borderNode: border,
  titleEquipNode: titleEquip,
  titlePrefixNode: tPrefix,
  titleNameNode: tName,
  titleSuffixNode: tSuffix,
  titlePlainNode: titlePlain,
  infoNode: info.row,
  infoValueNode: info.value,
  occupationNode: occupation.row,
  occupationValueNode: occupation.value,
  recycleNode: recycle.row,
  recycleValueNode: recycle.value,
  boundNode: bound,
  originRoleNode: originRole.row,
  originRoleValueNode: originRole.value,
  originMonsterNode: originMonster.row,
  originMonsterValueNode: originMonster.value,
  originTimeNode: originTime.row,
  originTimeValueNode: originTime.value,
  tagRowNode: tagRow,
  tag0Node: tag0,
  tag1Node: tag1,
  tag2Node: tag2,
  descriptionNode: description,
  contentBodyNode: contentBody,
  compareHintNode: compareHint,
  compareSectionNode: compareSection,
  compareTitleNode: compareTitle,
  combatNode: combat,
  combatValueNode: combatValue,
};
for (const [key] of ATTR_ROWS) refs[`attr_${key}Node`] = attr[key].row;
for (const [key] of ATTR_ROWS) refs[`compare_${key}Node`] = compare[key].row;
const componentProps = {};
for (const [key, node] of Object.entries(refs)) componentProps[key] = { __id__: node };
b.component(scriptType("ui/components/dialogs/GoodDetailBody.ts.meta"), root, componentProps);

const out = b.finish("ui/prefabs/dialogs");
console.log("生成", out.path, `objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
