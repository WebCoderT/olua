/**
 * 角色线弹窗（角色信息（含内联属性加点） / 时装 / 技能列表 / 技能详情）布局
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2）。属性分配弹窗已随 06 稿退役（#1851）：
 * 加点内联进角色信息右栏，见 roleInfoDialogLayout.alloc。
 */
import { Size, Vec2 } from "cc";
import { T } from "../tokens";

export const roleInfoDialogLayout = {
  name: "role_info_dialog",
  title: "角色信息",
  eyebrow: "快捷键 · C",
  /** 弹窗尺寸 760×570（稿 06-role-info：内观 320×442 @(-197,8) / 装备两列 @7,67 / 属性栏 @264） */
  size: new Size(760, 570),
  // 立绘区（稿 .preview）已整体移除（#1231）：不裁剪、不盖框、不要背景板，
  // 内观（role_in_show：衣服 + 武器）作为原点包装节点直接挂在弹窗上原样全显；
  // #1089 的层级修复保留（内观最先挂，装备槽等兄弟画在它之上）。
  /**
   * 属性加点内联段（#1851，稿 .ri-add：贴右栏底部；几何与生成器 gen-role-info-prefab.cjs
   * 的 ALLOC 快照同源）。分隔线 + 段头（属性加点 / 可用点数 / 洗点）在 prefab；
   * 四行是数据驱动的（力量 / 敏捷 / 体质 / 精神），运行时挂进 rows 容器。
   *
   * 「属 性」入口按钮已随稿删除（#1851）：加点就在本弹窗右栏，独立的属性弹窗
   * （AttrAllocateDialog）整体退役，NPC「属性」功能改开本弹窗（configs/npcClicks）。
   */
  alloc: {
    /** 分隔线（稿 .ri-add > .divider；186 = 右栏列宽，T.line[1]） */
    divider: { name: "role_alloc_divider", x: 264, y: -129, width: 186 },
    /** 段头：属性加点（金，左对齐）/ 可用点数（jade，运行时写数字）/ 洗点按钮（danger，右贴列缘） */
    title: { name: "role_alloc_title", x: 171, y: -153, width: 64, height: 18, fontSize: T.fontSize.f13 },
    points: { name: "role_alloc_points", x: 237, y: -153, width: 62, height: 16, fontSize: T.fontSize.f12 },
    reset: { name: "role_alloc_reset", x: 328, y: -153, size: new Size(58, 24), fontSize: T.fontSize.f12 },
    /** 四行容器（顶锚 + 纵向 Layout，spacing 8；行 186×24 运行时挂） */
    rows: { name: "role_alloc_rows", x: 264, y: -141, width: 186, height: 120, gap: 8 },
    /** 单行（稿 .arow：名称 / 作用说明 / 已分配点数 / 「＋」） */
    row: {
      width: 186,
      height: 24,
      /** 名称列（左对齐）：力量 / 敏捷 / 体质 / 精神 */
      nameWidth: 34,
      nameFontSize: T.fontSize.f13,
      /** 作用说明（左对齐、小字）：物理攻击 / 暴击率 / 生命上限 / 物防 / 法攻 / 法力 */
      descWidth: 76,
      descFontSize: T.fontSize.f10,
      /** 已分配点数（右对齐，固定一格） */
      valueWidth: 28,
      valueFontSize: T.fontSize.f13,
      /** 「＋」按钮：贴行右缘 */
      add: { size: new Size(24, 20), fontSize: T.fontSize.f12 },
    },
  },
};

/**
 * 角色信息弹窗**本体** prefab 的运行时契约（#1517）
 *
 * 与 `dialogFramePrefab` 同一套做法：prefab 里的固定节点名登记在这里，
 * 是单测断言 prefab 结构的单一真相（改层级 / 重命名节点要同步这里，否则守点红）。
 *
 * 组件引用（13 个装备槽分组、属性列表、属性加点段）**不走名字查找**，而是 prefab 序列化的
 * @property；这里只登记 RoleInfoBody 填数据时不得不按名字找的那几处。
 */
export const roleInfoDialogPrefab = {
  nodes: {
    /** 内观容器（RoleInShowView 挂进来；prefab 里自带一块只在编辑器可见的占位） */
    inShowSlot: "in_show_slot",
    /** 属性列表的分组标题（文案见 texts.label_attributes_base） */
    attributeTitle: "role_basic_attributes",
    /** 属性行内的名称与数值（行节点名 = 运行时快照的 key，值是运行时快照） */
    attributeName: "name",
    attributeValue: "value",
    /** 属性加点段的段头标题与可用点数（#1851） */
    allocTitle: "role_alloc_title",
    allocPoints: "role_alloc_points",
    /** 加点四行的容器（行是数据驱动的，运行时挂） */
    allocRows: "role_alloc_rows",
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
  /** 弹窗尺寸 520×380（稿 07-skill：`.sk`） */
  size: new Size(520, 380),
  /**
   * 剩余技能点（#828，稿 07-skill 的 `.pt-line`）：一行两端 = 左标签「技能点」+ 右数值，
   * 行底一条通栏 1px 分隔线，下面紧接技能列表。
   *
   * 几何按稿 07 折算：技能点行中心 123、分隔线 106、列表 478×264 中心 (0,-39)。
   * 升级成功后就地改这一行的数字，不重开弹窗（重开会把滚动位置弹回顶部）。
   */
  points: {
    name: "skill_points",
    y: 123,
    height: 22,
    /** 左标签（左对齐）与右数值（右对齐）：各自 120 宽，内缘贴内容区边 11 */
    label: { x: -179, width: 120, fontSize: T.fontSize.f12, color: T.text[3] },
    value: { x: 179, width: 120, fontSize: T.fontSize.f16, color: T.gold[4] },
    /** 行底分隔线（通栏 = 内容宽 478） */
    rule: { y: 106, color: T.line[1] },
  },
  /** 技能滚动列表（子件坐标以弹窗中心为原点） */
  list: { name: "skill_list", position: new Vec2(0, -39), size: new Size(478, 264) },
  /**
   * 技能行：图标 + （名称 / 说明）两行文字 + 升级按钮（#828）。
   *
   * 说明必须**换行**：说明列 223.5 宽 × 10 号字一行只放得下 ~20 字，而 `configs/skill-data.ts`
   * 里的说明普遍 40~73 字 —— 单行 CLAMP 会把后半句直接切掉（#481，真机上看就是「说到一半」）。
   * 行高按估算行数自适应（`TextLayout.wrappedHeight`），最多 `maxLines` 行（实测最长 73 字 → 4 行）。
   */
  row: {
    /** 行宽 478 = 图标 38 + 间距 + 说明列 340 + 升级按钮（右内距 11，稿 `.row`） */
    width: 478,
    iconSize: 38,
    gap: 10,
    /** 图标行内左内距（稿：图标左缘距行左缘 11） */
    iconInsetLeft: 11,
    /** 行右内距（稿：升级按钮右缘距行右缘 11） */
    insetRight: 11,
    desc: {
      /** 说明列宽（名称行要扣掉右侧快捷键列 90，见 SkillRow.apply） */
      width: 340,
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
    upgrade: { width: 56, height: 24, gap: 10, label: "升 级" },
    /** 名称行右端的快捷键标注（07 稿 `.key`：右对齐、f10、暗字；没绑键位时不画） */
    shortcut: { width: 90, fontSize: T.fontSize.f10 },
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
  size: new Size(600, 520),
  /**
   * #1718 悬停图标开详情时的落点：挪到技能列表右侧，不盖住图标 —— 指针停在图标上，
   * `MOUSE_LEAVE` 才会按「移出即关」触发（若压在图标上，开窗当场就 leave，会闪一下就关）。
   * 列表中心 x=0 / 宽 520 → 右缘 260；间隔 20 + 本窗半宽 300 = 580（设计分辨率 1920×1080，
   * 右缘 880 仍在 ±960 内）。点名称 / 说明打开的窗保持居中，不走这个偏移。
   */
  hoverPosition: new Vec2(580, 0),
  /** 头部三件：图标 + 技能名 + 熟练等级（稿 `.sd-head` 558×56 中心 y 176，分隔线 y 140） */
  icon: { name: "skill_detail_icon", position: new Vec2(-251, 176), size: new Size(56, 56) },
  titleLabel: { name: "skill_detail_title", position: new Vec2(-18, 186), size: new Size(380, 31), fontSize: T.fontSize.f16, color: T.text[1] },
  level: { name: "skill_detail_level", position: new Vec2(-18, 160), size: new Size(380, 17), fontSize: T.fontSize.f12, color: T.gold[4] },
  /** 详情滚动区（分隔线 140 → 脚部上沿 -206） */
  list: { name: "skill_detail_scroll", position: new Vec2(0, -33), size: new Size(558, 346) },
  /** 底部：稿 `.panel-foot` 53 高（升级钮在左 76×36、剩余技能点在其右），脚中心 y −232 */
  points: { name: "skill_detail_points", position: new Vec2(47, -232), size: new Size(240, 24), fontSize: T.fontSize.f12, color: T.text[3] },
  upgrade: { name: "skill_detail_upgrade_button", position: new Vec2(-45, -232), size: new Size(76, 36), label: "升 级" },
  /**
   * 动态行几何：左列字段名 + 右列值，段标题独占整行。
   * 行高给两段文字留 20，段间额外 gap；说明文字按 descWidth 换行最多 descMaxLines 行。
   */
  row: {
    width: 558,
    labelWidth: 132,
    valueWidth: 426,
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
    descWidth: 558,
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

//#endregion

//#region 设置弹窗（稿 21-settings）

/**
 * 设置弹窗布局（底部导航「设置」入口 / ESC 打开；稿 21-settings）
 *
 * 两行动作（选择角色 / 退出登录）：行是玻璃底板 + 左侧「名称 + 说明小字」+ 右侧行内按钮。
 * 标题 / 眉题 / 关闭键 / 标题栏拖拽柄全部由 createDialog 按 dialogFrame 统一画（眉题「系统」）。
 * 头部下沿（短金线中心）距顶 44 —— 本窗 220 高时即 y=66；两行从金线下方 10px 起排。
 */
