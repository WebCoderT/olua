/**
 * 成长线弹窗布局（战魂 / 称号 / 军衔 / 转生升级四窗 + 称号 / 元神总览两窗）
 *
 * 三栏同源（左列表 + 中展示 + 右属性列），growthCardList / growthCenter / growthAttribute /
 * growthCost / growthUpgradeButton 一处改四窗同变；总览两窗另有一套
 * wardrobe* 助手。#1887 起（#1889）自 configs/layout/dialogs/growth.ts 整体迁入业务配置域 ——
 * 六个组件共享同一份几何，按用量内联只会复制六份，统一住这里。
 *
 * prefab 节点契约在各自 Body 组件（WarSoulBody / TitleUpgradeBody / RankUpgradeBody /
 * RebirthBody / GrowthWardrobeBody 的 `xxxPrefab` 导出）；生成器镜像常量在
 * gen-growth-dialog-prefabs.cjs / gen-wardrobe-attr-achievement-prefabs.cjs。
 *
 * ⚠️ 三态按钮（升级 / 已满 / 锁定、佩戴 / 已佩戴 / 隐藏、生效 / 生效中）的静态文案
 * 已烘进各弹窗 prefab 的常驻按钮节点（gen-growth-button-states.cjs 生成），运行时只切
 * active。这里只保留几何（size / fontSize / position）作生成期快照；文案字段已移除，
 * 唯一例外是 warSoulDialogLayout.upgradeButton 的 text/maxedText/lockedText —— WarSoulDialog
 * 不在本次迁移的独占文件范围，仍读该快照，待其窗口单独迁移后一并删除。
 */
import { Size, Vec2 } from "cc";
import { T } from "./tokens";

const growthCardList = (name: string, extra?: { borderWidth: number }) => ({
  name,
  position: Vec2.ZERO.clone().set(-302, 6),
  size: Size.ZERO.clone().set(154, 336),
  /** 卡片尺寸与行距（稿 .gitem 46 高、.glist gap 6；宽 = 154 − 右 4 内缩） */
  cardSize: Size.ZERO.clone().set(150, 46),
  gap: 6,
  radius: T.radius.r2,
  /** 阶号圆徽（稿 .step：26 圆、字号 11） */
  stepSize: 26,
  stepFontSize: T["font\u0053ize"].f11,
  cardFontSize: T["font\u0053ize"].f13,
  stateFontSize: T["font\u0053ize"].f11,
  /** 卡片底 / 边：常态 `rgba(0,0,0,.24)` + line-1，选中金淡底 + 金边 */
  fill: T.surface.input,
  fillSelected: T.line[1],
  borderColor: T.line[1],
  borderSelected: T.gold[3],
  /** 卡片文字颜色：选中 / 已激活 / 未激活 */
  selectedColor: T.gold[4],
  activeColor: T.jade,
  lockedColor: T.text[4],
  /** 圆徽：环 / 底 / 字（选中 = 金底深字） */
  stepRing: T.line[2],
  stepFill: T.surface[3],
  stepText: T.text[3],
  stepFillSelected: T.gold[3],
  stepTextSelected: T.text.onGold,
  ...extra,
});

/** 中栏容器（稿 `.gcenter`：line-1 边框 + 深底 + 圆角 r2，撑满三栏高度） */

const growthCenter = {
  position: Vec2.ZERO.clone().set(-11, 6),
  size: Size.ZERO.clone().set(404, 336),
  fill: T.surface.sunken,
  border: T.line[1],
  radius: T.radius.r2,
};


const growthAttribute = {
  /** 属性列顶边贴内容区顶（稿 .gside 的 padding-top 8）：纵向容器锚点顶对齐，位置即顶边 */
  position: Vec2.ZERO.clone().set(291, 174),
  width: 176,
  ["spacin\u0067"]: 6,
  ["font\u0053ize"]: T["font\u0053ize"].f12,
  titleFontSize: T["font\u0053ize"].f13,
  titleColor: T.gold[4],
  rowNameColor: T.text[3],
  rowDiffColor: T.jade,
};

/**
 * 右栏底部「消耗 / 余额」两行（稿 `.gcost`：分隔线 + 两行 kv + 块级按钮）
 * 行两侧对齐：名称贴右栏左缘、数值贴右栏右缘。
 */

const growthCost = {
  line: { y: -8, width: 176, color: T.line[1] },
  costY: -26,
  balanceY: -50,
  leftX: 203,
  rightX: 379,
  /** 名字段从 leftX 起、数值段贴 rightX 收口；旧值 120/140 会让长数字越过面板右缘 */
  labelWidth: 80,
  valueWidth: 90,
  ["font\u0053ize"]: T["font\u0053ize"].f11,
  valueFontSize: T["font\u0053ize"].f12,
  nameColor: T.text[3],
  valueColor: T.text[1],
};

/** 升级/晋升按钮（稿 `.gbtn.btn--block`：通栏 224×46、16 号字） */

const growthUpgradeButton = {
  size: Size.ZERO.clone().set(220, 36),
  ["font\u0053ize"]: T["font\u0053ize"].f16,
  position: Vec2.ZERO.clone().set(0, -203),
};

/** 中栏名称下的描述文字块高度：固定 2 行（稿 `.gdesc` line-height 1.8），1 行也按 2 行占位保证纵向节奏 */

const growthDescHeight = 34;

/** 战魂弹窗布局 */

export const warSoulDialogLayout = {
  name: "war_soul_dialog",
  title: "战魂",
  size: Size.ZERO.clone().set(800, 460),
  /** 左：等级卡片竖向滚动列表（卡片按等级从上到下，状态用颜色区分） */
  list: growthCardList("soul_list"),
  /** 中：三栏容器底（边框 + 深底），垫在动画与文字之下 */
  center: growthCenter,
  /** 中：战魂动画（帧率取各等级配置 configs/soul 的 animationFrameRate；按槽位等比缩放） */
  animation: { position: Vec2.ZERO.clone().set(-11, 62), size: Size.ZERO.clone().set(300, 224) },
  /**
   * 中：名称 / 描述 / 当前战魂 / 外显勾选框（子件坐标以弹窗中心为原点）
   * 纵向节奏按稿 `.gcenter`（flex 居中、gap 12）：整组在 392 高的中栏里上下留白相等（中栏绝对范围 225 ~ -167，中心 29），
   * 自顶向下 = 动画 224 → 12 → 名称 26 → 12 → 描述 34 → 10 → 当前 18 → 12 → 外显 22。
   */
  info: {
    name: { position: Vec2.ZERO.clone().set(-11, -75), size: Size.ZERO.clone().set(340, 26), ["font\u0053ize"]: T["font\u0053ize"].f20, color: T.gold[5] },
    /** 描述是换行文本，定高 2 行、position 是**文字块中心**（1 行时也在块内居中） */
    description: { position: Vec2.ZERO.clone().set(-11, -100), width: 340, height: growthDescHeight, ["lineHeigh\u0074"]: 15, ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[3] },
    /** 中栏信息行整组贴中栏底部（外显勾选框已废弃 #1406：外显改由元神总览的佩戴槽统一管理） */
    current: { position: Vec2.ZERO.clone().set(-11, -153), size: Size.ZERO.clone().set(340, 18), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.gold[4] },
  },
  /** 右：属性列表（含下一级增量） */
  attribute: growthAttribute,
  /** 右：消耗 / 余额两行 */
  cost: growthCost,
  /** 右：绑定元宝余额 */
  bindGold: { ["font\u0053ize"]: T["font\u0053ize"].f11 },
  /** 右：升级按钮；WarSoulDialog 不在本批独占范围，仍读 text/maxedText/lockedText 快照 */
  upgradeButton: { ...growthUpgradeButton, text: "升 级", maxedText: "已满级", lockedText: "不可续升", tone: "gold" },
};

//#endregion

//#region 称号升级弹窗

/**
 * 称号升级弹窗布局（三栏结构与战魂弹窗一致，几何坐标直接沿用；入口在角色信息弹窗的「称号」按钮）
 * 差异：称号解锁后**常显**头顶，没有「外显」勾选框
 */

export const titleUpgradeDialogLayout = {
  name: "title_upgrade_dialog",
  title: "称号",
  size: Size.ZERO.clone().set(800, 460),
  /** 左：等级卡片竖向滚动列表（卡片按等级从上到下，状态用颜色区分；34 个称号与战魂 37 个同容器尺寸） */
  list: growthCardList("title_list"),
  /** 中：三栏容器底 */
  center: growthCenter,
  /** 中：称号动画（名牌帧原始宽 156~245，弹窗内按 RAW 原尺寸展示，槽位只做居中） */
  animation: { position: Vec2.ZERO.clone().set(-11, 62), size: Size.ZERO.clone().set(300, 110) },
  /** 中：名称 / 描述 / 当前称号（比战魂少一行——没有外显勾选框；整组在中栏内垂直居中） */
  info: {
    name: { position: Vec2.ZERO.clone().set(-11, -18), size: Size.ZERO.clone().set(340, 26), ["font\u0053ize"]: T["font\u0053ize"].f20, color: T.gold[5] },
    description: { position: Vec2.ZERO.clone().set(-11, -43), width: 340, height: growthDescHeight, ["lineHeigh\u0074"]: 15, ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[3] },
    current: { position: Vec2.ZERO.clone().set(-11, -96), size: Size.ZERO.clone().set(340, 18), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.gold[4] },
  },
  /** 右：属性列表（含下一级增量） */
  attribute: growthAttribute,
  /** 右：消耗 / 余额两行 */
  cost: growthCost,
  bindGold: { ["font\u0053ize"]: T["font\u0053ize"].f11 },
  /** 右：升级按钮；三态文案已烘进 TitleUpgradeDialog.prefab，运行时只切 active */
  upgradeButton: { ...growthUpgradeButton, tone: "gold" },
  /** 按钮下提示行文案 */
};

//#endregion

//#region 军衔进阶弹窗

/**
 * 军衔进阶弹窗布局（三栏结构与称号/战魂弹窗一致，几何坐标直接沿用；入口在角色信息弹窗的「军衔」按钮）
 * 差异：军衔**没有素材动画**，中间那栏是一枚「军衔徽记」（文字牌，几何/配色烘在
 * RankUpgradeDialog.prefab，运行时只由 RankUpgradeBody.setBadge 写两行文字）；
 * 阶数是三条成长线里最多的（100 阶 = 10 大段 × 10 阶），左列表仍用同一套卡片滚动列表。
 */

export const rankUpgradeDialogLayout = {
  name: "rank_upgrade_dialog",
  title: "军衔",
  size: Size.ZERO.clone().set(800, 460),
  /** 左：阶数卡片竖向滚动列表（100 阶从上到下，状态用颜色区分） */
  list: growthCardList("rank_list", { borderWidth: 2 }),
  /** 中：三栏容器底 */
  center: growthCenter,
  /**
   * 中：军衔徽记（稿 `.emblem`：150 圆、金环 + 深底，环内一枚大字 + 段名小字；
   * 军衔没有素材动画，徽记就是它的外观）
   */
  badge: {
    position: Vec2.ZERO.clone().set(-11, 62),
    size: Size.ZERO.clone().set(150, 150),
    fill: T.surface[2],
    borderColor: T.gold[2],
    borderWidth: 2,
    /** 环内大字（军衔名的末字） */
    glyph: { position: Vec2.ZERO.clone().set(0, 8), size: Size.ZERO.clone().set(120, 52), ["font\u0053ize"]: T["font\u0053ize"].f40, color: T.gold[4] },
    /** 段名（如「王爵」，金环内下方的小字） */
    tier: { position: Vec2.ZERO.clone().set(0, -38), size: Size.ZERO.clone().set(120, 16), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.gold[2] },
    /** 稿 `.emblem::after` 的虚线外环（金环外一圈小点，圆点数 / 半径 / 点径 / 点色） */
    ring: { dots: 36, radius: 83, dotSize: 3, color: T.line[2] },
  },
  /** 中：名称 / 描述 / 当前军衔（整组在中栏内垂直居中：徽记 150 → 12 → 名称 → 12 → 描述 → 10 → 当前） */
  info: {
    name: { position: Vec2.ZERO.clone().set(-11, -38), size: Size.ZERO.clone().set(340, 26), ["font\u0053ize"]: T["font\u0053ize"].f20, color: T.gold[5] },
    description: { position: Vec2.ZERO.clone().set(-11, -63), width: 340, height: growthDescHeight, ["lineHeigh\u0074"]: 15, ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[3] },
    current: { position: Vec2.ZERO.clone().set(-11, -116), size: Size.ZERO.clone().set(340, 18), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.gold[4] },
  },
  /** 右：属性列表（含下一阶增量） */
  attribute: growthAttribute,
  /** 右：消耗 / 余额两行 */
  cost: growthCost,
  bindGold: { ["font\u0053ize"]: T["font\u0053ize"].f11 },
  /** 右：晋升按钮；三态文案已烘进 RankUpgradeDialog.prefab，运行时只切 active */
  upgradeButton: { ...growthUpgradeButton, tone: "gold" },
};

//#endregion

//#region 转生弹窗（#1787）

/**
 * 转生弹窗布局（三栏结构与称号 / 军衔 / 战魂三窗同源，几何直接沿用）
 *
 * 入口两个：管理端把 NPC 的点击功能配成 `rebirth`（`configs/npcClicks` 路由到本窗），
 * 以及角色信息弹窗的「转 生」按钮（#1781）。
 *
 * 与另三窗的差异（都在「这一行是什么」上）：
 * - 左列表一行 = **一转**（`rebirths.times`），不是等级号 / 阶数；
 * - 中栏是**转生徽记**（转生没有素材动画，与军衔同为文字牌，几何烘在 RebirthDialog.prefab，
 *   运行时只由 RebirthBody.setBadge 写两行文字）；
 * - 右栏「属性」是**倍率与门槛**：转生不改具体属性数值，只乘等级曲线那一份；
 * - 消耗区两行是「消耗等级 / 当前等级」—— 转生不花绑定元宝，代价是等级（与经验清零）。
 */
export const rebirthDialogLayout = {
  name: "rebirth_dialog",
  title: "转生",
  size: Size.ZERO.clone().set(800, 460),
  /**
   * 左：转数卡片竖向滚动列表（第 1..N 转从上到下，转过的档位亮起）
   *
   * 左栏与右栏（growthAttribute.width = 176）等宽：视口 176，卡片 172（左右各 2px 余量，
   * 选中金边不贴 Mask）；x=-312 让左缘贴弹窗内沿 -400、右缘 -224 与中栏左缘 -213 留 11px。
   */
  list: { ...growthCardList("rebirth_list"), position: Vec2.ZERO.clone().set(-302, 6), size: Size.ZERO.clone().set(176, 336), cardSize: Size.ZERO.clone().set(176, 46) },
  /** 中：三栏容器底 */
  center: growthCenter,
  /**
   * 中：转生徽记（与军衔徽记同一套几何：150 圆、金环 + 深底、环内大字 + 转数小字）
   * 徽记大字固定「转」，下面的小字是「第 N 转」——转生没有名字可拆字，别按末字取。
   */
  badge: {
    position: Vec2.ZERO.clone().set(-11, 62),
    size: Size.ZERO.clone().set(150, 150),
    fill: T.surface[2],
    borderColor: T.gold[2],
    borderWidth: 2,
    glyph: { position: Vec2.ZERO.clone().set(0, 8), size: Size.ZERO.clone().set(120, 52), ["font\u0053ize"]: T["font\u0053ize"].f40, color: T.gold[4] },
    tier: { position: Vec2.ZERO.clone().set(0, -38), size: Size.ZERO.clone().set(120, 16), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.gold[2] },
    ring: { dots: 36, radius: 83, dotSize: 3, color: T.line[2] },
  },
  /** 中：名称 / 描述（这一转的条件与倍率）/ 当前状态（已转几次 · 累计等级） */
  info: {
    name: { position: Vec2.ZERO.clone().set(-11, -38), size: Size.ZERO.clone().set(340, 26), ["font\u0053ize"]: T["font\u0053ize"].f20, color: T.gold[5] },
    description: { position: Vec2.ZERO.clone().set(-11, -63), width: 340, height: growthDescHeight, ["lineHeigh\u0074"]: 15, ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[3] },
    current: { position: Vec2.ZERO.clone().set(-11, -116), size: Size.ZERO.clone().set(340, 18), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.gold[4] },
  },
  /** 右：该转的倍率 / 门槛（带下一转增量） */
  attribute: growthAttribute,
  /** 右：消耗等级 / 当前等级两行 */
  cost: growthCost,
  bindGold: { ["font\u0053ize"]: T["font\u0053ize"].f11 },
  /** 右：转生按钮；三态文案已烘进 RebirthDialog.prefab，运行时只切 active */
  upgradeButton: { ...growthUpgradeButton, tone: "gold" },
};

//#endregion

//#region 成长线总览弹窗（称号总览 / 元神总览，#1406 双槽位）

/**
 * 总览左列表卡片（#2178 复检：与手调称号升级弹窗统一 176 宽 / 46 高 / 26 圆徽）
 *
 * 差异只在右侧徽标：佩戴中金底 pill / 生效中 jade 边 pill / 已获得圆点。
 * 列表位置在页签之下（tabs 在上、列表撑满余下）。
 */

const wardrobeCardList = (name: string) => ({
  name,
  /** 列表区在页签之下：336 高的左栏减去页签行 24 + 上下留白 12 → 300 高、中心 y=6 */
  position: Vec2.ZERO.clone().set(-302, 6),
  size: Size.ZERO.clone().set(176, 336),
  cardSize: Size.ZERO.clone().set(176, 46),
  gap: 6,
  radius: T.radius.r2,
  stepSize: 26,
  stepFontSize: T["font\u0053ize"].f11,
  cardFontSize: T["font\u0053ize"].f13,
  /** 徽标 pill：与手调升级卡的状态字段同档 f11，52×16 圆角 pill */
  pillFontSize: T["font\u0053ize"].f11,
  pillSize: Size.ZERO.clone().set(52, 16),
  /** 已获得圆点（稿 .dot：5 圆金点） */
  dotSize: 5,
  fill: T.surface.input,
  fillSelected: T.line[1],
  borderColor: T.line[1],
  borderSelected: T.gold[3],
  selectedColor: T.gold[4],
  lockedColor: T.text[4],
  /** 「不佩戴」空卡名称（稿 .witem.none .nm：text-3） */
  noneColor: T.text[3],
  stepRing: T.line[2],
  stepFill: T.surface[3],
  stepText: T.text[3],
  stepFillSelected: T.gold[3],
  stepTextSelected: T.text.onGold,
  /** 佩戴 pill：金底深字（稿 .wear） */
  wearPillFill: T.gold[3],
  wearPillText: T.text.onGold,
  /** 生效 pill：jade 字 + jade 细边（稿 .eff：rgba(111,191,142,.55) 边收敛到 T.jade） */
  effPillBorder: T.jade,
  effPillText: T.jade,
  dotColor: T.gold[3],
});

/** 左列表顶部页签（稿 .wleft .tabs：左对齐两颗 105×24，全部 / 已获得） */

const wardrobeTabs = {
  y: 180,
  size: Size.ZERO.clone().set(72, 24),
  /** 左栏统一 176：两颗 72×24、gap6，左对齐（中心 x = −379+36 / +72+6） */
  columns: [-343, -265],
  radius: T.radius.r2,
  activeFill: T.gold[3],
  activeText: T.text.onGold,
  idleFill: T.surface.input,
  idleText: T.text[3],
  idleBorder: T.line[1],
  ["font\u0053ize"]: T["font\u0053ize"].f11,
};

/** 总览中栏信息行（名称 / 描述 / 来源行；来源行 = 金勾图标 + 组合文案，见 texts.label_wardrobe_source_*） */

const wardrobeInfo = {
  name: { position: Vec2.ZERO.clone().set(-11, -12), size: Size.ZERO.clone().set(340, 24), ["font\u0053ize"]: T["font\u0053ize"].f16, color: T.gold[4] },
  /** 描述换行文本：position.y 是文字块**上边缘**（同升级弹窗口径），定高 2 行 */
  description: { position: Vec2.ZERO.clone().set(-11, -36), width: 340, height: growthDescHeight, ["lineHeigh\u0074"]: 15, ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[3] },
  /** 来源行（稿 .wsrc：金勾图标 + f11 text-4），中心坐标 */
  source: { position: Vec2.ZERO.clone().set(-11, -89), size: Size.ZERO.clone().set(340, 18), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[4], iconColor: T.gold[3], iconSize: 14 },
};

/**
 * 右栏属性对比（稿 .wside h4「属性（较生效中档）」+ 差值三色）：
 * 增量按方向三色（稿 .diff.up jade / .diff.down ember-4 / .diff.flat text-4），
 * 与升级弹窗「恒绿增量」不同 —— 回看低阶是负差值，要能显示降。
 */

const wardrobeAttribute = {
  ...growthAttribute,
  diffUp: T.jade,
  diffDown: T.ember[4],
  diffFlat: T.text[4],
};

/** 右栏动作区（稿 .wact：顶部 1px 分隔线 + 并排两颗按钮 109×38） */

const wardrobeActions = {
  /** 动作区顶部分隔线（稿 .wact border-top；leftX/rightX 与升级弹窗消耗区同列，中心 310） */
  divider: { y: -63, width: 176, color: T.line[1], leftX: 203, rightX: 379 },
  /** 双按钮进脚部（稿 25 `.panel-foot`：两颗 220×36 @(−113/113, −203)） */
  /** 双按钮三态文案已烘进 Title/SoulWardrobeDialog.prefab，运行时只切 active */
  wear: { position: Vec2.ZERO.clone().set(-113, -203), size: Size.ZERO.clone().set(220, 36), ["font\u0053ize"]: T["font\u0053ize"].f14 },
  effective: { position: Vec2.ZERO.clone().set(113, -203), size: Size.ZERO.clone().set(220, 36), ["font\u0053ize"]: T["font\u0053ize"].f14 },
};

/**
 * 称号总览弹窗布局（入口 = 底部快捷导航栏「称号」按钮，#1381/#1387 预留的回调位）
 *
 * 三栏结构与升级弹窗同族（880×540，几何坐标沿用），差异：
 * 左列表列**全部**称号（含页签筛选 + 「不佩戴」空卡），右栏是属性对比 + 佩戴/生效双按钮；
 * 升级仍走称号升级弹窗，本窗只切槽位不扣费。
 */

export const titleWardrobeLayout = {
  name: "title_wardrobe_dialog",
  title: "称号总览",
  size: Size.ZERO.clone().set(800, 460),
  tabs: wardrobeTabs,
  list: wardrobeCardList("title_wardrobe_list"),
  center: growthCenter,
  /** 名牌帧原始宽窄不一，按素材原始尺寸展示（与称号升级弹窗同口径）；槽位 = 稿 .plate 中心 */
  animation: { position: Vec2.ZERO.clone().set(-11, 62), size: Size.ZERO.clone().set(300, 110) },
  info: wardrobeInfo,
  attribute: wardrobeAttribute,
  actions: wardrobeActions,
  /** 「不佩戴」空卡（稿 .witem.none：圆徽「空」+ 隐藏说明；佩戴后名牌隐藏、属性仍按生效档） */
  noneCard: { stepText: "空", label: "不佩戴（隐藏名牌）" },
};

/** 元神总览弹窗布局（与称号总览同构；预览动画 224 高、文案按灵体口径） */

export const soulWardrobeLayout: typeof titleWardrobeLayout = {
  name: "soul_wardrobe_dialog",
  title: "元神总览",
  size: Size.ZERO.clone().set(800, 460),
  tabs: wardrobeTabs,
  list: wardrobeCardList("soul_wardrobe_list"),
  center: growthCenter,
  /** 灵体帧图集整格方图按槽位等比缩放（与战魂升级弹窗同口径）；槽位 = 稿 emblem 中心 */
  animation: { position: Vec2.ZERO.clone().set(-11, 62), size: Size.ZERO.clone().set(300, 224) },
  info: {
    ...wardrobeInfo,
    /** 动画更高（224 高、底边 −50），信息行整体下移（同战魂升级弹窗的纵向节奏） */
    name: { position: Vec2.ZERO.clone().set(-11, -74), size: Size.ZERO.clone().set(340, 24), ["font\u0053ize"]: T["font\u0053ize"].f16, color: T.gold[4] },
    description: { position: Vec2.ZERO.clone().set(-11, -98), width: 340, height: growthDescHeight, ["lineHeigh\u0074"]: 15, ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[3] },
    source: { position: Vec2.ZERO.clone().set(-11, -151), size: Size.ZERO.clone().set(340, 18), ["font\u0053ize"]: T["font\u0053ize"].f11, color: T.text[4], iconColor: T.gold[3], iconSize: 14 },
  },
  attribute: wardrobeAttribute,
  // 「隐藏灵体」文案已烘进 SoulWardrobeDialog.prefab
  actions: wardrobeActions,
  noneCard: { stepText: "空", label: "不佩戴（隐藏灵体）" },
};

//#endregion

//#region 大陆传送官弹窗

/** 弹窗尺寸为 dialogFrame.size（600×500） */

//#endregion

//#endregion
