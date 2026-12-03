/**
 * 角色线弹窗（角色信息 / 时装 / 技能列表 / 属性分配 / 技能快捷键）布局
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2），数值与注释原样保留。
 */
import { Size, Vec2 } from "cc";
import { T } from "../tokens";

export const roleInfoDialogLayout = {
  name: "role_info_dialog",
  title: "角色信息",
  eyebrow: "快捷键 · C",
  /** 弹窗尺寸 660×520（06-role-info 稿） */
  size: new Size(660, 520),
  // 立绘区（稿 .preview）已整体移除（#1231）：不裁剪、不盖框、不要背景板，
  // 内观（role_in_show：衣服 + 武器）作为原点包装节点直接挂在弹窗上原样全显；
  // #1089 的层级修复保留（内观最先挂，装备槽等兄弟画在它之上）。
  /**
   * 入口按钮的公共外观（稿 `.entries .btn`：76 宽、f12、ghost 档）
   * 宽度取 84（= 稿的列宽），四颗按钮等距排成一列（间距 40 一档），靠右缘留 3
   */
  entryButton: { size: new Size(84, 32), fontSize: T.fontSize.f12 },
  /**
   * 前三个入口（最右一列，从上到下 = 属性 / 社交 / 时装；第四个是转生，见下）
   *
   * #1512 按用户要求去掉军衔 / 称号 / 战魂三格（升级弹窗本身保留，NPC 入口见 configs/npcClicks）。
   * 三个按钮 32 高 + 8 间距 → 总高 112，中心落在 40 / 0 / -40。
   * 横坐标 285 → 占 x 243~327（面板半宽 330）；属性列右缘 244，**间距 1**，改列宽时两处一起看。
   */
  attrButton: { name: "role_attr_button", position: new Vec2(285, 40), text: "属 性" },
  socialButton: { name: "role_social_button", position: new Vec2(285, 0), text: "社 交" },
  fashionButton: { name: "role_fashion_button", position: new Vec2(285, -40), text: "时 装" },
  /**
   * 第四个入口：转生（#1781）
   *
   * 接在「时 装」下面一格（同一个 x，间距仍是 40 一档）：前三颗的位置不动，
   * 免得为了「四颗对称」把已经落盘的三个节点整体上移。四颗 32 高、中心 40 / 0 / -40 / -80，
   * 最低一颗下沿 -96，离底部三格（-150 一带）还有余量。
   * 文案取 configs/texts 的 `rebirth_entry_button`（与前三颗同为 ghost 档的 ToneButton）。
   */
  rebirthButton: { name: "role_rebirth_button", position: new Vec2(285, -80), text: "转 生" },
  /**
   * 「自动穿戴」开关行（#1278）：衣服槽正下方
   *
   * 底部三格（衣服 / 其他1 / 其他2）在 equipmentSlotLayout.groups.bottom（-126, -150）横排，
   * 槽 50 高 → 组底 -175；开关行高 20，中心 -192。
   * 行宽取组宽 170（与三格对齐）。勾上后自动换上背包里更好的装备（AutoBagService 触发）。
   */
  autoWearRow: { name: "auto_wear_row", position: new Vec2(-126, -192), width: 170, height: 20, fontSize: T.fontSize.f11, hintWidth: 240, hintColor: T.text[4] },
  /**
   * 贵族 / 充值进度 / 转生信息区（#1803 数据口径；#1810 静态件全进 prefab）
   *
   * 落在属性列表下方（属性底 ≈ y47）、右装备槽右侧（x≥86）、底部三格上方（顶 -125）：
   * 中心 (165, -84)、158×150：上沿 -9 落在属性列表底 -1 之下，横向 x∈[86,244] 与底部三格（x∈[-211,-41]）不重叠。
   * 这份几何由 `gen-role-info-prefab.cjs` 抄进 `RoleInfoDialog.prefab`（Circle / TextLabel / RoundPlate / RatioBar 实例）；
   * 运行时 `RoleInfoBody` 只按 @property 拿节点写文案 / 传 ratio，不改任何样式。
   * 所有文字都读服务端快照与角色快照：档位来自 `nobles` 段（陈列），充值额度与转生来自角色（服务端权威），客户端零判定。
   */
  nobleInfo: {
    name: "noble_info",
    position: new Vec2(165, -84),
    size: new Size(158, 150),
    badge: { name: "noble_badge", position: new Vec2(0, 52), size: new Size(42, 42), glyph: "noble_badge_glyph", fontSize: T.fontSize.f16 },
    tier: { name: "noble_tier_label", position: new Vec2(0, 25), size: new Size(158, 20), fontSize: T.fontSize.f12 },
    progress: { bg: "noble_progress_bg", fill: "noble_progress_fill", position: new Vec2(0, 2), size: new Size(140, 8) },
    progressText: { name: "noble_progress_label", position: new Vec2(0, -18), size: new Size(158, 18), fontSize: T.fontSize.f10 },
    rebirth: { name: "noble_rebirth_label", position: new Vec2(0, -44), size: new Size(158, 18), fontSize: T.fontSize.f10 },
  },
};

/**
 * 角色信息弹窗**本体** prefab 的运行时契约（#1517）
 *
 * 与 `dialogFramePrefab` 同一套做法：prefab 里的固定节点名登记在这里，
 * 是单测断言 prefab 结构的单一真相（改层级 / 重命名节点要同步这里，否则守点红）。
 *
 * 组件引用（13 个装备槽分组、属性列表、三个入口）**不走名字查找**，而是 prefab 序列化的
 * @property；这里只登记 RoleInfoBody 填数据时不得不按名字找的那几处，以及两处纯结构标记。
 */
export const roleInfoDialogPrefab = {
  nodes: {
    /** 内观容器（RoleInShowView 挂进来；prefab 里自带一块只在编辑器可见的占位） */
    inShowSlot: "in_show_slot",
    /** 仅编辑器可见的预览块（真底板/标题/眉题/关闭键/占位；运行时整块隐藏） */
    /** 属性列表的分组标题（文案见 texts.label_attributes_base） */
    attributeTitle: "role_basic_attributes",
    /** 属性行内的名称与数值（行节点名 = BattleAttributes 的 key，值是运行时快照） */
    attributeName: "name",
    attributeValue: "value",
  },
};

/**
 * 时装弹窗（#377，衣柜）
 *
 * 弹窗尺寸取 dialogFrame.size（600×500）；卡片 4 列网格、竖向滚动。
 * 卡片 = 外观图标 + 名称 + 状态角标（已穿戴/点击穿上），点卡片即穿脱。
 * 「当前穿戴」一行放在列表上方，脱掉入口也在这里（点已穿戴的卡片也会脱）。
 */

export const fashionDialogLayout = {
  name: "fashion_dialog",
  title: "衣 柜",
  eyebrow: "时装",
  /** 弹窗尺寸 600×460（18-fashion 稿） */
  size: new Size(600, 460),
  /** 顶部「当前穿戴」提示（稿 `.fcur`：头条一个绿点 + 一句，f12；头部下沿 205 − 半行高 10 = 195） */
  current: { position: new Vec2(0, 160), fontSize: T.fontSize.f12, size: new Size(558, 24) },
  /** 列表（卡片区，四列；稿 `.fgrid` 362 高，中心 -34） */
  list: { name: "fashion_list", position: new Vec2(0, -34), size: new Size(558, 362) },
  /** 单张卡片（相对列表内容左上角逐格排布；稿 `.fcard` 152 高，四列宽 132.5） */
  card: {
    size: new Size(132, 152),
    /** 卡片间距（横 / 纵） */
    gap: new Vec2(T.spacing.sp3, T.spacing.sp3),
    /** 一行几列 */
    columns: 4,
    /** 外观图标（尺寸与在卡片内的位置） */
    iconSize: new Size(64, 64),
    iconPosition: new Vec2(0, 36),
    /** 名称（字号与在卡片内的位置、尺寸） */
    labelFontSize: T.fontSize.f13,
    labelPosition: new Vec2(0, -20),
    labelSize: new Size(120, 20),
    /** 状态角标（已穿戴 / 可穿戴） */
    stateFontSize: T.fontSize.f10,
    statePosition: new Vec2(0, -50),
    /** 状态字文本框（#1115 批次 3 收编组件内联） */
    stateSize: new Size(122, 18),
    /** 卡片底色（Graphics 自绘，不依赖底图） */
    fill: T.surface[2],
    /** 已穿戴卡片的描边色 */
    activeBorder: T.gold[3],
    /** 普通卡片描边色 */
    border: T.gold[1],
    /** 未穿戴卡片的角标颜色 */
    stateColor: T.text[3],
    /** 可购买卡片的价格角标色（与绑定元宝同色系） */
    buyColor: T.gold[4],
    /** 未拥有卡片的底色 / 描边 / 图标与名称置灰色（#596：没有的看得到、穿不了） */
    lockedFill: T.surface[1],
    lockedBorder: T.surface[3],
    lockedTint: T.text[4],
  },
  /** 卡片上的状态文案（#596：未拥有的按获取渠道分流 —— 可购买的显示价格，其余置灰） */
  stateText: {
    equipped: "已穿戴",
    wearable: "点击穿上",
    unsupported: "无外观",
    /** 未拥有但可购买（upgrade 渠道且 sellPrice > 0），{price} = 售价 */
    buyable: "{price} 绑定元宝",
    /** 未开放获取渠道（grant / unavailable / 0 价 upgrade） */
    locked: "未开放",
  },
  /** 顶部提示文案（{label} 替换为时装名） */
  currentText: { worn: "当前穿戴：{label}", none: "当前没有穿时装" },
};

//#endregion

//#region 时装弹窗 prefab 节点契约（#1599 批 3b）

/**
 * 时装弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/FashionDialog.prefab`（`FashionBody` 的 @property 承载引用），
 * 这里登记**固定节点名**；卡片是数据驱动的（20 套时装 + 拥有 / 穿戴状态），不在契约里。
 */
export const fashionDialogPrefab = {
  name: "FashionDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 两行四列卡片示意（运行时 Body.onLoad 整块隐藏） */
    /** 顶部「当前穿戴」行（穿脱后只改这一处文案） */
    currentLabel: "fashion_current",
    /** 卡片滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "fashion_list",
    content: "fashion_list_content",
  },
};

//#endregion

//#region 背包弹窗

/**
 * 弹窗尺寸为 dialogFrame.size（600×500）
 * 底部按钮的文案统一见 configs/texts（label_bag_tidy / label_bag_recycle / label_bag_discard…），这里只放几何与超时
 */

export const skillListDialogLayout = {
  name: "skill_list_dialog",
  title: "技能",
  eyebrow: "快捷键 · K",
  /** 弹窗尺寸 380×440（07-skill 稿） */
  size: new Size(380, 440),
  /**
   * 剩余技能点（#828，稿 07-skill 的 `.pt-line`）：一行两端 = 左标签「技能点」+ 右数值，
   * 行底一条通栏 1px 分隔线，下面紧接技能列表。
   *
   * 几何按面板 440 高算：头部下沿 175 − 上内距 2 − 半行高 8 → 行中心 165，
   * 分隔线 147，列表顶 139（间距 8）。
   * 升级成功后就地改这一行的数字，不重开弹窗（重开会把滚动位置弹回顶部）。
   */
  points: {
    name: "skill_points",
    y: 165,
    height: 20,
    /** 左标签（左对齐）与右数值（右对齐）：各自 120 宽，内缘距面板边 20 */
    label: { x: -110, width: 120, fontSize: T.fontSize.f12, color: T.text[3] },
    value: { x: 110, width: 120, fontSize: T.fontSize.f16, color: T.gold[4] },
    /** 行底分隔线（通栏 = 内容宽 340） */
    rule: { y: 147, color: T.line[1] },
  },
  /** 技能滚动列表（子件坐标以弹窗中心为原点） */
  list: { name: "skill_list", position: new Vec2(0, -22), size: new Size(340, 322) },
  /**
   * 技能行：图标 + （名称 / 说明）两行文字 + 升级按钮（#828）。
   *
   * 说明必须**换行**：说明列 223.5 宽 × 10 号字一行只放得下 ~20 字，而 `configs/skill-data.ts`
   * 里的说明普遍 40~73 字 —— 单行 CLAMP 会把后半句直接切掉（#481，真机上看就是「说到一半」）。
   * 行高按估算行数自适应（`TextLayout.wrappedHeight`），最多 `maxLines` 行（实测最长 73 字 → 4 行）。
   */
  row: {
    /** 行宽 = 图标 + 间距 + 说明列 + 间距 + 升级按钮（340 = 40 + 10 + 198 + 10 + 56 + 右内距 26） */
    width: 340,
    iconSize: 40,
    gap: 10,
    /** 图标行内左内距（07 稿：图标左缘距行左缘 8） */
    iconInsetLeft: 8,
    /** 行右内距（07 稿：升级按钮右缘距行右缘 12） */
    insetRight: 12,
    desc: {
      /** 说明列宽（= 稿 .mid 的 198） */
      width: 198,
      /** 名称行与说明之间的间距 */
      gap: 3,
      nameHeight: 20,
      nameFontSize: 12,
      fontSize: T.fontSize.f10,
      lineHeight: 14,
      maxLines: 4,
      /** 行上下内边距（行高 = 名称 + 间距 + 说明高度 + 2×padding，且不小于图标边长） */
      paddingY: 3,
    },
    /**
     * 升级按钮（#828）：贴行右缘、与图标同一水平线
     *
     * 尺寸用公共小按钮（56.5 × 24，九宫格不会被压变形）；标注「升级」，
     * **不显示花费** —— `当前等级` 这条公式只在服务端，写到这里就是第二个真相。
     */
    upgrade: { width: 56.5, height: 24, gap: 10, label: "升级" },
    /** 名称行右端的快捷键标注（07 稿 `.key`：右对齐、f10、暗字；没绑键位时不画） */
    shortcut: { width: 90, fontSize: T.fontSize.f10 },
  },
};

//#endregion

//#region 属性弹窗（#833 加点；22-attributes 稿改为总览＋加点合一）

/**
 * 属性弹窗布局（22-attributes 稿：420×460，panel--rivet）
 *
 * 替换 06 稿时代的 320×300 加点小弹窗：角色信息「属性」入口改开本窗。
 * 三段自上而下（一屏看完）：剩余属性点 → 战斗属性总览（两列 10 项）→ 四维加点。
 * 战斗属性数值全部来自服务端 roleUpdate 下发的
 * `BattleAttributes`（装备/称号/战魂/军衔加成已汇总），客户端零计算、只展示。
 *
 * 洗点条已移除（#1113）：客户端不再提供洗点入口（服务端接口保留）；
 * 洗点区腾出后弹窗 580 → 460 收拢，底栏说明贴住加点行。
 *
 * 四行加点固定（力量 / 敏捷 / 体质 / 精神），不用 ScrollView。行内从左到右：
 * 名称、已分配点数、作用说明、「+」按钮。说明列故意只写「物理攻击」这类短语
 * 而不是百分比：系数在服务端（`growth_scalars.attrPointRatio`，运营随时能改），
 * 界面上写死「每点 +0.5%」就是第二个真相 —— 改配置那天它会开始骗人。
 *
 * y 坐标按 22 稿逐段折算（中心原点、向上为正；头部下沿距顶 44 由 createDialog 统一画）。
 */

export const attrAllocateDialogLayout = {
  /** 段标题共用几何（#1115 批次 3 收编组件内联）：贴内容左缘（points 宽 388 → x = −194 + 60）+ 文本框 */
  sectionTitle: { x: -134, size: new Size(120, 18) },
  name: "attr_allocate_dialog",
  title: "属性",
  eyebrow: "角色",
  size: new Size(420, 460),
  /** 剩余点数行（稿 .pt-row）：左灰标签 + 右金色数值，加完就地改数字，不重开弹窗 */
  points: {
    name: "attr_points",
    y: 211,
    width: 388,
    height: 18,
    label: { x: -119, width: 150, fontSize: T.fontSize.f13, color: T.text[3] },
    value: { name: "attr_points_value", x: 144, width: 100, fontSize: T.fontSize.f16, color: T.gold[4] },
    /** 行下沿细分隔线（稿 .pt-row 的 border-bottom） */
    dividerY: 194,
  },
  /** 战斗属性总览（稿 .attr-grid）：两列 × 5 行，行序见 keys；maxMp / combat 不在 BattleAttributes 显示名表里，文案键见 texts */
  overview: {
    title: { name: "attr_overview_title", y: 186, fontSize: T.fontSize.f13, color: T.gold[4] },
    dividerY: 176,
    /** 行序 = 稿序：三攻 → 三防 → 血 / 回血 / 法力 / 战力 */
    keys: [
      "physicalAttack",
      "magicAttack",
      "taoistAttack",
      "physicalDefense",
      "magicDefense",
      "taoistDefense",
      "maxHp",
      "hpRecover",
      "maxMp",
      "combat",
    ] as const,
    row: { width: 186, height: 18, pitch: 24, firstY: 158, colX: [-101, 101], labelWidth: 50, fontSize: T.fontSize.f12 },
  },
  /** 四维加点（稿 .attr-rows）：整幅容器（中心锚点），子件按 firstY − index×(行高+gap) 摆 */
  list: {
    name: "attr_rows",
    size: new Size(388, 190),
    title: { name: "attr_alloc_title", y: 22, fontSize: T.fontSize.f13, color: T.gold[4] },
    dividerY: 12,
    firstY: -9,
    gap: 9,
  },
  row: {
    width: 388,
    height: 34,
    /** 名称列（左对齐）：力量 / 敏捷 / 体质 / 精神 */
    nameWidth: 52,
    nameFontSize: T.fontSize.f13,
    /** 已分配点数（居中，等宽一格，避免数字位数变化时整行跳） */
    valueWidth: 58,
    valueFontSize: T.fontSize.f13,
    /** 作用说明（左对齐、小字） */
    descWidth: 200,
    descFontSize: T.fontSize.f10,
    /** 「+」按钮：贴行右缘 */
    add: { width: 30, height: 24, label: "+" },
  },
};

//#endregion


//#region 技能快捷键设置弹窗

/** 技能快捷键设置弹窗布局（尺寸按「快捷键格数」留足：每格 56.5 宽 + 间距 10） */

export const skillShortcutSettingDialogLayout = {
  name: "skill_shortcut_setting_dialog",
  title: "设置快捷键",
  eyebrow: "技能 · 键位",
  /** 弹窗尺寸 370×140（07-skill 稿的 .key-dlg，四角带 bracket 角标） */
  size: new Size(370, 140),
  /** 副标题（稿 .key-hint）：标题下方一行灰字，居中 */
  hint: { y: 15, width: 328, height: 16, fontSize: T.fontSize.f11, color: T.text[3] },
  /**
   * 键位卡片行（稿 .keys）：5 张 56×52 卡片，间距 10（中心距 66），行中心 −23。
   * 卡片上「数字」大、「技能名」小；选中键位 = 金框金字（稿 .keybtn.on）。
   */
  optionsRow: {
    name: "shortcut_key_options",
    spacing: 10,
    y: -23,
    width: 328,
    height: 52,
    keySize: new Size(56, 52),
    number: { fontSize: T.fontSize.f16, offsetY: 8, color: T.text[1] },
    label: { fontSize: T.fontSize.f10, offsetY: -14, color: T.text[3] },
    selected: { border: T.gold[2], number: T.gold[5], label: T.gold[4] },
  },
};

//#endregion

//#region 技能详情弹窗（#1711）

/**
 * 技能详情弹窗布局（07-skill 稿的扩展窗）
 *
 * 620×560：比技能列表大一圈，因为要把后台「技能配置」里的字段尽量摊开 ——
 * 基础信息 / 成长数值 / 战斗特效 / 特效槽位四段都在一个滚动区里，下面留技能点与升级。
 *
 * 数值全部来自服务端快照；这里只放**几何与分段方式**，没有一个字段是「出厂配置」。
 * 详情行是数据驱动的（段数随后台配的特效槽位 / 系数档数变），不烘进 prefab。
 */
export const skillDetailDialogLayout = {
  name: "skill_detail_dialog",
  title: "技能详情",
  eyebrow: "技能 · 详情",
  size: new Size(620, 560),
  /**
   * #1718 悬停图标开详情时的落点：挪到技能列表右侧，不盖住图标 —— 指针停在图标上，
   * `MOUSE_LEAVE` 才会按「移出即关」触发（若压在图标上，开窗当场就 leave，会闪一下就关）。
   * 列表中心 x=0 / 宽 380 → 右缘 190；间隔 20 + 本窗半宽 310 = 520（设计分辨率 1920×1080，
   * 右缘 830 仍在 ±960 内）。点名称 / 说明打开的窗保持居中，不走这个偏移。
   */
  hoverPosition: new Vec2(520, 0),
  /** 头部三件：图标 + 技能名 + 熟练等级（头部下沿距顶 44 → 内容从 y=236 起） */
  icon: { name: "skill_detail_icon", position: new Vec2(-258, 195), size: new Size(64, 64) },
  titleLabel: { name: "skill_detail_title", position: new Vec2(-82, 205), size: new Size(380, 26), fontSize: T.fontSize.f16, color: T.text[1] },
  level: { name: "skill_detail_level", position: new Vec2(-82, 178), size: new Size(380, 20), fontSize: T.fontSize.f12, color: T.gold[4] },
  /** 详情滚动区（视口 + 顶对齐内容容器，行数据运行时铺） */
  list: { name: "skill_detail_scroll", position: new Vec2(0, -10), size: new Size(576, 370) },
  /** 底部：左「剩余技能点」+ 右升级按钮（与技能列表的「升级」同一条服务端链路） */
  points: { name: "skill_detail_points", position: new Vec2(-150, -232), size: new Size(240, 24), fontSize: T.fontSize.f12, color: T.text[3] },
  upgrade: { name: "skill_detail_upgrade_button", position: new Vec2(160, -232), size: new Size(120, 36), label: "升级" },
  /**
   * 动态行几何：左列字段名 + 右列值，段标题独占整行。
   * 行高给两段文字留 20，段间额外 gap；说明文字按 descWidth 换行最多 descMaxLines 行。
   */
  row: {
    width: 552,
    labelWidth: 132,
    valueWidth: 408,
    height: 22,
    gap: 4,
    fontSize: T.fontSize.f11,
    sectionFontSize: T.fontSize.f12,
    /** 字段列 / 值列 / 段标题 / 描述正文配色（运行时建行用，颜色不写在组件里） */
    labelColor: T.text[3],
    valueColor: T.text[1],
    sectionColor: T.gold[4],
    descColor: T.text[2],
    sectionGap: 12,
    descWidth: 552,
    descLineHeight: 16,
    descMaxLines: 12,
  },
};

/** 技能详情弹窗**本体** prefab 的运行时契约（#1711） */
export const skillDetailDialogPrefab = {
  name: "SkillDetailDialog",
  nodes: {
    icon: "skill_detail_icon",
    title: "skill_detail_title",
    level: "skill_detail_level",
    scroll: "skill_detail_scroll",
    content: "skill_detail_content",
    points: "skill_detail_points",
    upgradeButton: "skill_detail_upgrade_button",
  },
};

//#endregion

//#region 技能弹窗 prefab 节点契约（#1593 批 3a）

/**
 * 技能列表弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/SkillListDialog.prefab`（`SkillListBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。
 * 技能行是数据驱动的（`role.skills`），不在契约里。
 */
export const skillListDialogPrefab = {
  name: "SkillListDialog",
  nodes: {
    /** 技能点行（左标签 + 右数值）与行底分隔线 */
    points: "skill_points",
    pointsCaption: "skill_points_caption",
    pointsValue: "skill_points_value",
    pointsRule: "skill_points_rule",
    /**
     * 技能滚动区（`lib/ScrollArea.prefab` 的实例，#1795）
     *
     * 视口与内容容器只在那一份 prefab 里定义；本体不再登记 `content` 节点名 ——
     * 内容容器在实例内部，`SkillListBody.listContent` 从 `ScrollArea.content` 现取。
     */
    list: "skill_list_scroll",
  },
};

/**
 * 技能快捷键设置弹窗**本体** prefab 的节点契约
 *
 * 键位卡固定五张（`initialShortcutKeys` 1..5），节点名 = `shortcut_key_option_<键位数字>`，
 * 卡内两件 = `<卡名>_num`（数字）/ `<卡名>_skill`（绑定技能名）。
 */
export const skillShortcutSettingDialogPrefab = {
  name: "SkillShortcutSettingDialog",
  nodes: {
    /** 仅编辑器可见的外壳（运行时 Body.onLoad 整块隐藏） */
    hint: "skill_shortcut_setting_dialog_hint",
    /** 键位卡行（横向 Layout） */
    options: "shortcut_key_options",
  },
  /** 五张键位卡的命名：`${prefix}${键位数字}`，卡内两件 = `<卡名>${numSuffix}` / `<卡名>${skillSuffix}` */
  cards: { prefix: "shortcut_key_option_", numSuffix: "_num", skillSuffix: "_skill" },
};

/**
 * 属性弹窗**本体** prefab 的节点契约（#1607 批 3d）
 *
 * 结构在 `ui/prefabs/dialogs/AttrAllocateDialog.prefab`（`AttrAllocateBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。
 * 总览 10 行与四维 4 行都是数据驱动的（`ATTR_POINT_KEYS` + 角色快照），只登记两个空容器。
 */
export const attrAllocateDialogPrefab = {
  name: "AttrAllocateDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 两段行示意（运行时 Body.onLoad 整块隐藏） */
    /** 剩余点数行（左标签 + 右数值）与行底分隔线 */
    points: "attr_points",
    pointsCaption: "attr_points_label",
    pointsValue: "attr_points_value",
    pointsRule: "attr_points_divider",
    /** 战斗属性总览：段标题 + 分隔线 + 两列容器（10 行挂这里） */
    overviewTitle: "attr_overview_title",
    overviewRule: "attr_overview_divider",
    overview: "attr_overview",
    /** 四维加点：段标题 + 分隔线 + 行容器（4 行挂这里） */
    allocTitle: "attr_alloc_title",
    allocRule: "attr_alloc_divider",
    rows: "attr_rows",
  },
};

//#endregion

//#region 设置弹窗（稿 21-settings）

/**
 * 设置弹窗布局（底部导航「设置」入口 / ESC 打开；稿 21-settings）
 *
 * 两行动作（选择角色 / 退出登录）：行是玻璃底板 + 左侧「名称 + 说明小字」+ 右侧行内按钮。
 * 标题 / 眉题 / 关闭键 / 标题栏拖拽柄全部由 createDialog 按 dialogFrame 统一画（眉题「系统」）。
 * 头部下沿（短金线中心）距顶 44 —— 本窗 220 高时即 y=66；两行从金线下方 10px 起排。
 */
