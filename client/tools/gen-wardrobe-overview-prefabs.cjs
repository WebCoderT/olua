#!/usr/bin/env node
/**
 * 重烘三份总览本体 prefab（#2178，按称号升级弹窗的做法静态化）
 *
 * - TitleWardrobeDialog.prefab / SoulWardrobeDialog.prefab：#2178 从共用的一 WardrobeOverviewDialog
 *   拆成两份独立 prefab —— 两窗中栏几何不同（名牌 300×110 / 立绘 300×224、信息行位置不同），
 *   共用一份就必然有运行时 setPosition。拆开后两套几何都烘死在各自 prefab，编辑器所见即所得。
 * - RebirthDialog.prefab：同一套静态化（徽记 / 信息三行 / 属性三行 / 卡片样例进 prefab）。
 *
 * 每窗都含：外壳实例、中栏底板、左列表（TabBar + scroll + 卡片样例 + 两张预览卡）、
 * 中栏展示槽（名牌 / 立绘 SpriteSlot / 徽记圆+两行字）、信息三行、属性区（标题 + 固定行，
 * **无 diff 列** —— 与升级弹窗统一：只显示选中档自身数值）、动作区、提示行、按钮。
 *
 * 几何镜像 configs/growth 的 titleWardrobeLayout / soulWardrobeLayout / rebirthDialogLayout；
 * 配色取 lib/prefab-builder 的 TOKENS。样式只在 prefab，TS 只填数据。
 *
 * 用法：node client/tools/gen-wardrobe-overview-prefabs.cjs [--only title|soul|rebirth]
 */
const path = require("path");
const {
  PrefabBuilder, scriptType, TOKENS,
  addNestedShell, prefabFileIds,
} = require("./lib/prefab-builder.cjs");
const { addCircle, addSpriteSlot } = require("./lib/lib-parts.cjs");
const { addTabsAnchor } = require("./lib/tab-bar-part.cjs");

const T = TOKENS;
const WHITE = T.text[1];
const OUT_DIR = "ui/prefabs/dialogs";

/** 属性八行（顺序与 configs/game-config 的 title/soul *AttributeLabels 一致） */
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

/** 一条属性行：name / value 两列，右对齐 CLAMP（#2178 与升级弹窗完全一致，无 diff）
 *  y 直接烘进 prefab，和称号升级弹窗手调后的 attr_row_* 对齐；Layout 只在运行时兜底。 */
function attrRow(b, parent, index, label) {
  const row = b.group(`attr_row_${index}`, parent, { x: 0, y: -42.72 - index * 24, w: 176, h: 18 });
  b.layout(row, { type: "horizontal", resizeMode: 0, align: true, spacingX: 0 });
  b.text("name", row, { x: -53, w: 70, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: label, color: T.text[3], hAlign: 0, vAlign: 1, overflow: 1 });
  b.text("value", row, { x: 35, w: 106, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: "0", color: WHITE, hAlign: 2, vAlign: 1, overflow: 1 });
  return row;
}

/** 属性区：标题 + 固定行数，纵向 Layout 顶对齐 */
function buildAttributes(b, slotParent, rows) {
  const column = b.group("attribute_list", slotParent, { w: 176, h: 0, anchor: [0.5, 1] });
  b.layout(column, { type: "vertical", resizeMode: 1, align: true, spacingY: 6 });
  const title = b.text("attribute_title", column, { x: 0, y: -13.86, w: 23.387375494861864, h: 27.719999999999995, fontSize: T.fontSize.f13, lineHeight: 22, text: "属性", color: T.gold[4], hAlign: 0, vAlign: 1 });
  const rowNodes = rows.map(([, label], i) => attrRow(b, column, i, label));
  return { title, rows: rowNodes };
}

/** 信息三行（名称 / 描述 / 来源或当前，位置镜像各布局的 info）
 *  字号/颜色跟各窗 layout 走：转生名称是 f20/gold5、当前行 gold4，不能套总览的 f16/text4。 */
function buildInfoRows(b, parent, spec, thirdText) {
  const s = spec.styles ?? {};
  const name = b.text("info_name", parent, {
    x: spec.name[0], y: spec.name[1], w: spec.size[0], h: spec.size[1],
    fontSize: s.nameFontSize ?? T.fontSize.f16, text: "", color: s.nameColor ?? T.gold[4], hAlign: 1, vAlign: 1,
  });
  const desc = b.text("info_desc", parent, {
    x: spec.desc[0], y: spec.desc[1], w: spec.size[0], h: s.descHeight ?? 34,
    fontSize: s.descFontSize ?? T.fontSize.f11, lineHeight: s.descLineHeight ?? 15, text: "", color: s.descColor ?? T.text[3], hAlign: 1, vAlign: 1, wrap: true,
  });
  const current = b.text("info_current", parent, {
    x: spec.third[0], y: spec.third[1], w: spec.size[0], h: s.currentHeight ?? 18,
    fontSize: s.currentFontSize ?? T.fontSize.f11, text: thirdText, color: s.currentColor ?? T.text[4], hAlign: 1, vAlign: 1,
  });
  return { name, desc, current };
}

/** 左侧列表：三窗统一 176 宽；TabBar（可选）+ Mask/ScrollView + 顶对齐 Layout
 *  + 一张隐藏 card_sample（运行时克隆源）+ 两张可见预览卡（编辑器里看得见列表效果，运行时清掉）。
 *  预览卡位置镜像手调 TitleUpgradeDialog：sample -23 / preview1 -75 / preview2 -127。 */
function buildList(b, root, prefix, cardKind, withTabBar) {
  let tabBar = null;
  if (withTabBar) {
    tabBar = addTabsAnchor(b, root, {
      name: `${prefix}_list_tabs`,
      x: -304,
      y: 180,
      itemWidth: 72,
      itemHeight: 24,
      gap: 6,
      fontSize: T.fontSize.f11,
      texts: ["全部", "已获得"],
    });
  }
  const listWidth = 176;
  const list = b.group(`${prefix}_list`, root, { x: -302, y: 6, w: listWidth, h: 336 });
  const content = b.group(`${prefix}_list_content`, list, { x: 0, y: 165, w: listWidth, h: 150, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", resizeMode: 1, align: true, spacingY: 6 });

  const rel = cardKind === "Card" ? "ui/prefabs/lib/Card.prefab" : "ui/prefabs/lib/WardrobeCard.prefab";
  const vec3 = (y) => ({ __type__: "cc.Vec3", x: 0, y, z: 0 });
  const cardOverrides = (name, y, active, text) => {
    const ov = [
      { node: cardKind, path: ["_name"], value: name },
      { node: cardKind, path: ["_lpos"], value: vec3(y) },
      { node: cardKind, path: ["_active"], value: active },
    ];
    if (cardKind === "Card") {
      // Card.prefab 的三个文字是二级嵌套 TextLabel 实例，节点名不在 target.nodes 里，
      // 用生成器里既有的 localID（与 gen-growth-upgrade-prefabs 的 CARD_STYLE 同源）。
      ov.push({ localID: ["K9FWKj1987RCxfMaF1HOfm", "E62v5OrrFj1hln+43HCFhk"], path: ["_string"], value: text.step });
      ov.push({ localID: ["1IkhrP6Ep2dGN9zjGUkSzI", "E62v5OrrFj1hln+43HCFhk"], path: ["_string"], value: text.name });
      ov.push({ localID: ["yys01dINNRAh+kH+MBvZ8k", "E62v5OrrFj1hln+43HCFhk"], path: ["_string"], value: text.state });
    } else {
      // WardrobeCard 的文字是二级嵌套 TextLabel 实例：`_string` 在 cc.Label 组件上。
      // localID 必须两段 —— 第一段 = 卡片内嵌套实例的 PrefabInstance.fileId（slots），
      // 第二段 = TextLabel 内 cc.Label 的 compPrefab fileId（comps）。只写节点 fileId
      // 会落在节点上被 Cocos 静默跳过（#1927 / audit-prefab-overrides）。
      const cardIds = prefabFileIds("ui/prefabs/lib/WardrobeCard.prefab");
      const labelIds = prefabFileIds("ui/prefabs/lib/TextLabel.prefab");
      const labelFileId = labelIds.comps["TextLabel|cc.Label"];
      const textLocalID = (nodeName) => [cardIds.slots[nodeName], labelFileId];
      ov.push({ localID: textLocalID("step_label"), path: ["_string"], value: text.step });
      ov.push({ localID: textLocalID("name"), path: ["_string"], value: text.name });
      ov.push({ node: "wear_pill", path: ["_active"], value: text.badge === "wear" });
      ov.push({ node: "effective_pill", path: ["_active"], value: text.badge === "effective" });
      ov.push({ node: "dot", path: ["_active"], value: text.badge === "dot" });
    }
    return ov;
  };
  const cardSample = b.instance(content, {
    rel, name: "card_sample",
    overrides: cardOverrides("card_sample", -23, false, { step: "1", name: "", state: "已获得", badge: "dot" }),
  });
  b.instance(content, {
    rel, name: "card_preview_1",
    overrides: cardOverrides("card_preview_1", -75, true, { step: "1", name: "初出茅庐", state: "已获得", badge: "dot" }),
  });
  b.instance(content, {
    rel, name: "card_preview_2",
    overrides: cardOverrides("card_preview_2", -127, true, { step: "2", name: "小有名气", state: "未获得", badge: "none" }),
  });
  b.scrollView(list, content, {});
  return { tabBar, list, content, cardSample };
}

/** 各窗的节点前缀 / 标题 / 中栏展示 / 信息几何 */
const KINDS = {
  title: {
    prefix: "title_wardrobe", name: "TitleWardrobeDialog", title: "称号总览",
    bodyMeta: "ui/components/dialogs/TitleWardrobeBody.ts.meta", tabBar: true, showline: "佩戴只管外显，属性按生效档计算",
    info: { name: [-11, -12], desc: [-11, -36], third: [-11, -89], size: [340, 24] },
    sprite: { name: "title_wardrobe_animation", size: [300, 110] },
    cardClass: "WardrobeCard", attrRows: ATTR_ROWS, buttons: true,
  },
  soul: {
    prefix: "soul_wardrobe", name: "SoulWardrobeDialog", title: "元神总览",
    bodyMeta: "ui/components/dialogs/SoulWardrobeBody.ts.meta", tabBar: true, showline: "佩戴只管头顶灵体，属性按生效档计算",
    info: { name: [-11, -74], desc: [-11, -98], third: [-11, -151], size: [340, 24] },
    sprite: { name: "soul_wardrobe_animation", size: [300, 224], sizeMode: 3 },
    cardClass: "WardrobeCard", attrRows: ATTR_ROWS, buttons: true,
  },
  rebirth: {
    prefix: "rebirth", name: "RebirthDialog", title: "转生",
    bodyMeta: "ui/components/dialogs/RebirthBody.ts.meta", tabBar: false, showline: "转生后等级扣掉门槛重练，累计等级与已加点数不变",
    info: {
      name: [-11, -38], desc: [-11, -63], third: [-11, -116], size: [340, 26],
      styles: {
        nameFontSize: T.fontSize.f20, nameColor: T.gold[5],
        descFontSize: T.fontSize.f11, descColor: T.text[3], descHeight: 34, descLineHeight: 15,
        currentFontSize: T.fontSize.f11, currentColor: T.gold[4], currentHeight: 18,
      },
    },
    sprite: null, cardClass: "Card",
    attrRows: [
      ["label_rebirth_attr_need", "所需等级"],
      ["label_rebirth_attr_total", "累计等级"],
      ["label_rebirth_attr_after", "转生后等级"],
    ],
    buttons: false,
  },
};

function buildDialog(kind) {
  const spec = KINDS[kind];
  const p = spec.prefix;
  const b = new PrefabBuilder(spec.name);
  const root = b.group(spec.name, null, { w: 800, h: 460 });
  addNestedShell(b, root, { name: "dialog_frame", width: 800, height: 460, title: spec.title });

  // 中栏底板
  b.instance(root, {
    rel: "ui/prefabs/lib/GlassPanel.prefab",
    name: `${p}_center`,
    overrides: [
      { node: "GlassPanel", path: ["_lpos"], value: { __type__: "cc.Vec3", x: -11, y: 6, z: 0 } },
      { comp: "GlassPanel|cc.UITransform", path: ["_contentSize"], value: { __type__: "cc.Size", width: 404, height: 336 } },
    ],
  });

  // 左列表 + 卡片样例
  const list = buildList(b, root, p, spec.cardClass, !!spec.tabBar);

  // 中栏展示槽
  const stageSlot = b.group(`${p}_${spec.sprite ? "animation" : "badge"}_slot`, root, { x: -11, y: 62, w: 0, h: 0 });
  let animation = null, badgeGlyph = null, badgeTier = null;
  if (spec.sprite) {
    animation = addSpriteSlot(b, stageSlot, { name: spec.sprite.name, x: 0, y: 0, w: spec.sprite.size[0], h: spec.sprite.size[1], sizeMode: spec.sprite.sizeMode ?? 0 });
  } else {
    addCircle(b, stageSlot, { name: "badge_plate", x: 0, y: 0, w: 150, h: 150, fill: T.surface[2] });
    badgeGlyph = b.text("badge_glyph", stageSlot, { x: 0, y: 8, w: 120, h: 52, fontSize: T.fontSize.f40, text: "转", color: T.gold[4], hAlign: 1, vAlign: 1 });
    badgeTier = b.text("badge_tier", stageSlot, { x: 0, y: -38, w: 120, h: 16, fontSize: T.fontSize.f11, text: "", color: T.gold[2], hAlign: 1, vAlign: 1 });
  }

  // 信息槽（绝对坐标）+ 属性槽
  const infoSlot = b.group(`${p}_info_slot`, root, { x: 0, y: 0, w: 340, h: 150 });
  const info = buildInfoRows(b, infoSlot, spec.info, "");
  const attributeSlot = b.group(`${p}_attribute_slot`, root, { x: 291, y: 174, w: 176, h: 0 });
  const attribute = buildAttributes(b, attributeSlot, spec.attrRows);

  // 动作区分隔线（转生在上方 -8，其余在下方 -63）
  const dividerY = spec.buttons ? -63 : -41;
  b.instance(root, {
    rel: "ui/prefabs/lib/Divider.prefab",
    name: `${p}_${spec.buttons ? "action" : "cost"}_divider`,
    overrides: [
      { node: "Divider", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 291, y: dividerY, z: 0 } },
      { comp: "Divider|cc.UITransform", path: ["_contentSize"], value: { __type__: "cc.Size", width: 176, height: 1 } },
    ],
  });

  // 提示行
  const showline = b.instance(root, {
    rel: "ui/prefabs/lib/ShowLine.prefab",
    name: `${p}_showline`,
    overrides: [
      { node: "ShowLine", path: ["_lpos"], value: { __type__: "cc.Vec3", x: 0, y: -150, z: 0 } },
      // 稿 29 转生没有这枚提示框：保留实例供 isComplete，但静态隐藏（TS 不写 visible）
      ...(kind === "rebirth" ? [{ node: "ShowLine", path: ["_active"], value: false }] : []),
    ],
  });

  // Body 组件引用
  const ref = (id) => ({ __id__: id });
  const findInstance = (n) => {
    const idx = b.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === n);
    if (idx < 1) throw new Error(`${spec.name}: 找不到实例占位节点 ${n}`);
    return idx;
  };
  const props = {
    center: ref(findInstance(`${p}_center`)),
    scroll: ref(list.list),
    content: ref(list.content),
    stageSlot: ref(stageSlot),
    infoSlot: ref(infoSlot),
    attributeSlot: ref(attributeSlot),
    infoNameNode: ref(info.name),
    infoDescNode: ref(info.desc),
    infoCurrentNode: ref(info.current),
    attributeTitleNode: ref(attribute.title),
    attributeRows: attribute.rows.map((r) => ref(r)),
    showline: ref(showline),
  };

  if (spec.buttons) {
    const wear = b.toneButton(`${p}_wear_button`, root, { x: -113, y: -203, w: 220, h: 36, fontSize: T.fontSize.f14, text: "佩戴外显" });
    const effective = b.toneButton(`${p}_effective_button`, root, { x: 113, y: -203, w: 220, h: 36, fontSize: T.fontSize.f14, text: "属性生效" });
    props.tabBarNode = ref(list.tabBar);
    props.wearButtonNode = ref(wear.node);
    props.effectiveButtonNode = ref(effective.node);
    props.animationNode = ref(animation);
    props.cardSampleNode = ref(list.cardSample);
  } else {
    // 转生：消耗等级 / 当前等级两行（与手调称号升级同 y / 行高 / 列宽）+ 转生按钮
    const cost = b.group(`${p}_cost`, root, { x: 291, y: -65.558, w: 176, h: 20 });
    b.text(`${p}_cost_label`, cost, { x: -48, y: 0, w: 39.57861722961591, h: 22.68, fontSize: T.fontSize.f11, lineHeight: 18, text: "消耗等级", color: T.text[3], hAlign: 0, vAlign: 1 });
    const costValue = b.text(`${p}_cost_value`, cost, { x: 43, y: 0, w: 45, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: "—", color: WHITE, hAlign: 2, vAlign: 1 });
    const balance = b.group(`${p}_balance`, root, { x: 291, y: -89.558, w: 176, h: 20 });
    b.text(`${p}_balance_label`, balance, { x: -48, y: 0, w: 39.57861722961591, h: 22.68, fontSize: T.fontSize.f11, lineHeight: 18, text: "当前等级", color: T.text[3], hAlign: 0, vAlign: 1 });
    const balanceValue = b.text(`${p}_balance_value`, balance, { x: 43, y: 0, w: 30, h: 22.68, fontSize: T.fontSize.f12, lineHeight: 18, text: "0", color: WHITE, hAlign: 2, vAlign: 1 });
    const button = b.toneButton(`${p}_button`, root, { x: 0, y: -203, w: 220, h: 36, fontSize: T.fontSize.f16, text: "转 生" });
    props.badgeGlyphNode = ref(badgeGlyph);
    props.badgeTierNode = ref(badgeTier);
    props.cardSampleNode = ref(list.cardSample);
    props.costValueNode = ref(costValue);
    props.balanceValueNode = ref(balanceValue);
    props.upgradeButtonNode = ref(button.node);
  }

  b.component(scriptType(spec.bodyMeta), root, props);
  const out = b.finish(OUT_DIR);
  console.log(`生成 ${out.path} objects=${out.objects} nodes=${out.nodes} comps=${out.components}`);
}

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null;
if (only && !KINDS[only]) throw new Error(`--only 只接受 title|soul|rebirth，收到：${only}`);
if (!only || only === "title") buildDialog("title");
if (!only || only === "soul") buildDialog("soul");
if (!only || only === "rebirth") buildDialog("rebirth");
