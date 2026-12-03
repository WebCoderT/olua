/**
 * 物品与经营弹窗（背包 / 商城 / 物品详情 / 悬停详情）布局
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2），数值与注释原样保留。
 */
import { Size, Vec2 } from "cc";
import { T } from "../tokens";

export const bagDialogLayout = {
  name: "bag_dialog",
  title: "背包",
  /**
   * 弹窗尺寸 600×460（稿 05-bag 实测：面板 660..1260 × 270..810 → 600×460）
   *
   * 竖向四段照稿累加：头部 55（标题中心距顶 25、44×1 金线）+ 计数行 18 + 间距 8 +
   * 网格 303（6×48 + 5×3）+ 页脚带 53（三枚 100×36 键）。稿的格子是 **11×6 = 66**。
   */
  size: new Size(600, 460),
  /**
   * 格子计数行（稿 05-bag 的 `.meta-line` 558×18：左「容量 已用 / 总数 格」，右操作提示，
   * `justify-content:space-between`、`font-size:11`、色 text-4）
   *
   * 两端标签各 280 宽、中心 ±140 —— 左端左对齐所以首字落在 **-280**、右端右对齐所以末字落在
   * **+280**（= 面板半宽 300 内缩 20，与稿的 681 / 1239 两点一致；稿里右端提示 278.66 宽，
   * 正好从面板中线铺到右内缘）。勿再改回「宽 250 中心 -240」：左缘会算到 -365，整行飘到面板外。
   */
  countLine: {
    y: 166,
    leftX: -140,
    rightX: 140,
    width: 280,
    height: 18,
    fontSize: T.fontSize.f11,
    color: T.text[4],
  },
  /**
   * 底部三个操作按钮（稿 05-bag 的 `.panel-foot`：一键回收 / 一键整理 / 自动使用）
   *
   * 稿的档位：**一键回收 = gold（主）· 一键整理 = ghost · 自动使用 = ghost**。
   * 页脚带（稿 `.panel-foot`：53 高、`border-top:1px line-1`、`background:rgba(0,0,0,.2)`、
   * 底角随面板圆角）几何也在这里；三枚 100×36 + 间距 6：中心 −106 / 0 / 106，中心 y = −203.
   *
   * #1837 起删掉「丢弃」键：丢弃改「按住物品拖出面板、松手弹确认框」
   * （判定在 `BagGridView.onCellTouchEnd` → `isOutsideDropArea`）。
   */
  foot: {
    /** 页脚带高（稿 53） */
    height: 53,
    /** 页脚带上沿（= 底边 + 高）相对弹窗中心的 y —— 顶部 1px 分隔线也画在这里 */
    topY: -177,
    /** 带底色（稿 rgba(0,0,0,.2) 压在面板上） */
    fill: T.overlay.footBand,
    /** 带顶部的 1px 分隔线（稿 border-top，line-1） */
    ruleColor: T.line[1],
  },
  buttonSize: new Size(100, 36),
  tidyButton: { name: "bag_tidy_button", position: new Vec2(0, -203) },
  /**
   * 「一键回收」：稿写的是**面板内两步确认**（点一次 → 变「确认回收」3 秒 → 再点执行）。
   * 客户端当前实现是打开 AutoRecycleDialog（勾选部位×等级段 + 弹窗内一键回收，
   * 也就是稿 32 的「自动辅助 → 自动回收」）；文案仍按稿取 `label_bag_recycle`。
   */
  autoRecycleButton: { name: "bag_auto_recycle_button", position: new Vec2(-106, -203) },
  /** 「自动使用」：开关自动使用弹窗（勾选后背包里有就自动用，见 AutoUseDialog） */
  autoUseButton: { name: "bag_auto_use_button", position: new Vec2(106, -203) },
};

/**
 * 仓库弹窗布局（#1410）
 *
 * 骨架照抄背包弹窗（「布局和背包一样」）：同宽同高 600×540、同款计数行；
 * 底部只有一颗「一键整理」（居中），没有自动回收 / 自动使用 / 丢弃。
 * 打开方式是点城镇的仓库管理员 NPC（npcClicks 按 id 绑定），没有快捷键。
 */
export const warehouseDialogLayout = {
  name: "warehouse_dialog",
  title: "仓库",
  size: new Size(600, 460),
  /**
   * 计数行（稿 31-warehouse 的 `.count-line`：580 宽、左「已用 / 总数 格」、右操作提示）
   *
   * 与背包不同：稿这里比背包宽 20（580 vs 558）、文字端点贴到 ±288（背包是 ±279），
   * 竖向中心也低 4（+169 vs +165）；字号与色档相同（f11 / text-4）。
   */
  countLine: {
    y: 169,
    leftX: -144,
    rightX: 144,
    width: 288,
    height: 18,
    fontSize: T.fontSize.f11,
    color: T.text[4],
  },
  buttonSize: bagDialogLayout.buttonSize,
  /** 底部唯一按钮：一键整理（稿 `.panel-foot .btn` 118×36 **金档**，居中 y = −203） */
  tidyButton: { name: "warehouse_tidy_button", position: new Vec2(0, -203) },
  /** 页脚带（与背包同款：53 高、顶边 1px 分隔线、rgba(0,0,0,.2) 底、底角随面板圆角） */
  foot: bagDialogLayout.foot,
  /** 网格可视区（28 行内容套滚动视图；尺寸比网格可视内容各多 6px —— 四边留 3px 边框余量，#1104 同款坑） */
  grid: {
    name: "warehouse_scroll",
    /** 视口 586×331 装在 (0,−13.5)：网格 580 宽 + 左右各 3px 遮罩余量，上沿比稿多 3px（#1104 防首行贴裁剪线） */
    position: new Vec2(0, -13.5),
    size: new Size(586, 331),
  },
};

//#endregion

//#region 自动回收弹窗

/**
 * 自动回收弹窗布局（组件见 ui/components/dialogs/AutoRecycleDialog；#1278，#1289 重做）
 *
 * 面板走标准弹窗框（createDialog），520×540：说明行 → 部位×等级段清单（滚动）→ 底部一排
 * 「一键回收」按钮 + 「自动回收」开关。
 * 清单按部位分节：节标题 = 部位名（装备槽配置的 label），节内 = 等级段勾选行
 * （1-10级、11-15级……，段规则见 configs/equipments.recycleLevelBands）；
 * 非装备物品不再进清单（#1289：药品 / 卷轴不进自动回收）。
 *
 * #1304：清单从单列改成**一行三列**（面板 420 → 520 腾出列宽，见 panel CheckRow.appendCheckGrid）。
 */
export const autoRecycleDialogLayout = {
  name: "auto_recycle_dialog",
  title: "自动回收",
  size: new Size(520, 460),
  /** 顶部说明行（勾选语义一句话） */
  hint: { y: 130, fontSize: T.fontSize.f11, color: T.text[4], width: 478, height: 16 },
  /** 部位×等级段滚动清单（#1104 坑：滚动区四边留 3px，防首行贴上裁剪线） */
  list: {
    name: "auto_recycle_list",
    position: new Vec2(0, -23),
    size: new Size(478, 265),
    padding: 3,
    rowHeight: 24,
    rowSpacing: 3,
    fontSize: T.fontSize.f12,
    color: T.text[1],
    nameWidth: 240,
    /** 一行几列（#1304）与列间距 */
    columns: 3,
    columnGap: 6,
  },
  /** 部位节标题行（标题 = 部位名，勾选行都归在它下面） */
  sectionTitle: { height: 26, fontSize: T.fontSize.f13, color: T.gold[3] },
  /** 「一键回收」按钮：按当前勾选清单立即执行（两步确认保留；与开关同一排，按钮在左） */
  recycleButton: { name: "auto_recycle_now_button", position: new Vec2(-40, -207), confirmTimeout: 3000 },
  /** 「自动回收」开关：开启后持续扫描背包，回收勾选的部位 × 等级段（按钮在左、开关在右） */
  autoToggle: { name: "auto_recycle_toggle_row", position: new Vec2(120, -207), width: 140, height: 36, fontSize: T.fontSize.f12, color: T.text[1] },
};

//#endregion

//#region 自动使用弹窗

/**
 * 自动使用弹窗布局（组件见 ui/components/dialogs/AutoUseDialog；#1278）
 *
 * 520×480：说明行 → 可使用物品勾选清单（滚动；药品 / 货币道具 / 升级卷轴逐项，
 * 装备不进清单 —— 自动穿戴是角色信息弹窗里的独立开关）。
 *
 * #1304：清单从单列改成**一行三列**（面板 420 → 520 腾出列宽，见 panel CheckRow.appendCheckGrid）。
 */
export const autoUseDialogLayout = {
  name: "auto_use_dialog",
  title: "自动使用",
  size: new Size(520, 420),
  hint: { y: 110, fontSize: T.fontSize.f11, color: T.text[4], width: 478, height: 16 },
  list: {
    name: "auto_use_list",
    position: new Vec2(0, -49),
    size: new Size(478, 276),
    padding: 3,
    rowHeight: 24,
    rowSpacing: 3,
    fontSize: T.fontSize.f12,
    color: T.text[1],
    nameWidth: 240,
    /** 一行几列（#1304）与列间距 */
    columns: 3,
    columnGap: 6,
  },
  emptyTip: { position: new Vec2(0, -49), size: new Size(400, 20), fontSize: T.fontSize.f12, color: T.text[3] },
};

//#endregion

//#region 背包 / 自动回收两窗 prefab 节点契约（#1599 批 3b）

/**
 * 背包弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/BagDialog.prefab`（`BagBody` 的 @property 承载引用），
 * 这里登记**固定节点名**；格子网格是数据驱动的（7 行 × 11 列来自 bagGridLayout），不在契约里。
 */
export const bagDialogPrefab = {
  name: "BagDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 7×11 格子示意（运行时 Body.onLoad 整块隐藏） */
    /** 网格挂载槽位（(0,0)；BagGridView 自己带 (0,6) 的行列偏移，槽位不能重复） */
    gridSlot: "bag_grid_slot",
    tidyButton: "bag_tidy_button",
    autoRecycleButton: "bag_auto_recycle_button",
    autoUseButton: "bag_auto_use_button",
    countLabel: "bag_count_label",
    countHint: "bag_count_hint",
  },
};

/**
 * 自动回收弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/AutoRecycleDialog.prefab`（`AutoRecycleBody` 承载引用）；
 * 部位 × 等级段的勾选清单是数据驱动的，底部「自动回收」开关是运行时 CheckRow，都不在契约里。
 */
export const autoRecycleDialogPrefab = {
  name: "AutoRecycleDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 勾选清单示意（运行时 Body.onLoad 整块隐藏） */
    hint: "auto_recycle_dialog_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "auto_recycle_list",
    content: "auto_recycle_list_content",
    recycleButton: "auto_recycle_now_button",
  },
};

//#endregion

//#region 背包两窗 prefab 节点契约（#1593 批 3a）

/**
 * 自动使用弹窗**本体** prefab 的节点契约
 *
 * 结构在 `ui/prefabs/dialogs/AutoUseDialog.prefab`（`AutoUseBody` 的 @property 承载引用），
 * 这里登记**固定节点名**；勾选行是数据驱动的（`appendCheckGrid`），不在契约里。
 */
export const autoUseDialogPrefab = {
  name: "AutoUseDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 勾选网格示意（运行时 Body.onLoad 整块隐藏） */
    hint: "auto_use_dialog_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "auto_use_list",
    content: "auto_use_list_content",
    /** 空态（没有可勾选物品时显示） */
    empty: "auto_use_dialog_empty",
  },
};

/**
 * 仓库弹窗**本体** prefab 的节点契约
 */
export const warehouseDialogPrefab = {
  name: "WarehouseDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 网格示意（运行时 Body.onLoad 整块隐藏） */
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout；格子网格挂这里） */
    list: "warehouse_dialog_scroll",
    content: "warehouse_dialog_scroll_content",
    tidyButton: "warehouse_dialog_tidy_button",
    countLabel: "warehouse_count_label",
    countHint: "warehouse_count_hint",
  },
};

//#endregion

//#region 商城弹窗

/**
 * 商城弹窗布局（组件见 ui/components/dialogs/MallDialog；08-mall 稿）
 *
 * 面板走标准弹窗框（createDialog：眉题 MALL · M / 标题「商城」/ 矢量 ×），850×540。
 * 纵向节奏（自顶向下）：余额胶囊 → 分类页签 → 3 列商品卡（两页行）→ 分页翻页控件。
 */

export const mallDialogLayout = {
  name: "mall_dialog",
  title: "商城",
  size: new Size(600, 480),
  /** 绑定元宝余额胶囊（稿 .balance：金点 + 文字，右上角） */
  balance: { position: new Vec2(204, 170), size: new Size(145, 28), fontSize: T.fontSize.f12, color: T.gold[4], dot: 10, /** 金点/文字块在胶囊内的 x 与宽（#1115 批次 3 收编组件内联） */ dotX: -58, labelX: -40, labelWidth: 122 },
  /**
   * 分类页签（#758：一排横排按钮，居中均分；挂在弹窗上、卡片区外 —— 换分类时页签不重建）
   *
   * 分类个数不定（运营随时增删），页签从中心向两侧均分（index − (n−1)/2) × (宽 + gap)；
   * 总宽超过 `maxWidth` 时按个数压缩单页签宽度，**最窄不低于 `minWidth`** —— 文字由 SHRINK 兜。
   * 选中页签 = 金描边金字，未选中 = 灰描边 + 压暗（refreshTabs 重描）。
   */
  tabs: {
    position: new Vec2(0, 128),
    size: new Size(96, 32),
    /** 页签宽度上限（= 配置宽度）与下限：分类多到排不下时先压到这个宽度，再窄名字就认不出了 */
    maxWidth: 558,
    minWidth: 40,
    fontSize: T.fontSize.f12,
    gap: 4,
    inactiveOpacity: 140,
  },
  /** 商品卡片区（分页显示，每页只建 columns × rowsPerPage 张卡片；区中心即卡片坐标原点） */
  list: { name: "mall_list", position: new Vec2(0, -43), size: new Size(558, 287) },
  /** 分类下没有商品时的空提示（居中，与页签/卡片同层） */
  emptyTip: { name: "mall_empty_tip", position: new Vec2(0, -43), size: new Size(300, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /**
   * 商品卡片（一行 columns 张均分列表宽；单卡 260×114 = 稿 .gcard）
   *
   * 卡内自上而下：顶行（46 图标 + 名称/类别两行）→ 限购/库存行 → 购买行（价格左、购买按钮右），
   * 几何全部由布局推导（padding → 顶行 → stats → buy 行贴底），界面里不写死像素。
   */
  card: {
    columns: 3,
    gapX: 10,
    gapY: 10,
    height: 138,
    padding: 12,
    /** 顶行左侧图标（稿 .fig：46×46 圆角小图，装备/物品图标按快照取图） */
    iconSize: new Size(46, 46),
    /** 图标右缘到文字块左缘的间距（#1115 批次 3 收编组件内联的 10） */
    textGap: 10,
    /** 名称（本体一行，前缀色，超长缩字）与类别行（前缀+后缀 / 药品，灰小字） */
    name: { fontSize: T.fontSize.f13, lineHeight: 18, plainColor: T.text[1] },
    kind: { fontSize: T.fontSize.f10, lineHeight: 13, kindColor: T.text[4] },
    /** 限购 / 库存行（#846：今日 2/3 · 剩 5；无限制时不占位） */
    stats: { fontSize: T.fontSize.f10, lineHeight: 13, color: T.text[3], /** 限购行的偏移与文本框（#1115 批次 3 收编组件内联） */ offset: new Vec2(60, -6), size: new Size(120, 13) },
    /** 购买行：价格（金，左对齐块）+ 购买按钮（金键，右贴边） */
    price: { fontSize: T.fontSize.f12, color: T.gold[4], blockWidth: 120 },
    buyButton: { size: new Size(56, 24), fontSize: T.fontSize.f12 },
    /** 置灰态（等级不足 / 售罄 / 买满）：整卡压暗到该不透明度 */
    lockedOpacity: 160,
  },
  /**
   * 分页：每页行数（每页件数 = columns × rowsPerPage）+ 翻页条（稿 .pager：ghost 键 + 页码胶囊）
   *
   * 翻页条是卡片区的子节点（坐标以卡片区中心为原点，卡片区挪位翻页条跟着走）：
   * 五件一排居中 —— 首页 / 上一页 / 页码 / 下一页 / 末页，相邻间距 8。
   */
  pagination: {
    rowsPerPage: 2,
    buttonSize: new Size(64, 24),
    gap: 8,
    /** 页码（第 X / Y 页） */
    pageIndicator: { name: "mall_page_indicator", position: new Vec2(0, -170), size: new Size(100, 24), fontSize: T.fontSize.f12, color: T.text[3] },
    /** 四个翻页按钮（首 / 上 / 下 / 末） */
    firstButton: { name: "mall_first_page_button", position: new Vec2(-162, -170) },
    prevButton: { name: "mall_prev_page_button", position: new Vec2(-90, -170) },
    nextButton: { name: "mall_next_page_button", position: new Vec2(90, -170) },
    lastButton: { name: "mall_last_page_button", position: new Vec2(162, -170) },
  },
};

/**
 * 商城窗本体 prefab 的运行时契约（#1627 批 4d）
 *
 * 静态件（余额胶囊 / 页签容器 / 卡片区 / 空态提示 / 分页五件）在
 * `ui/prefabs/dialogs/MallDialog.prefab`，组件引用走 `MallBody` 的 @property；
 * 本契约是**单测断言 prefab 结构的单一真相**。
 *
 * ⚠️ 分类页签与商品卡片**不在** prefab 里（分类数由运营配、卡片每页整批重建），
 * 所以这里只有两个容器键（`tabsRoot` / `list`），没有具体页签或卡片节点。
 */
export const mallDialogPrefab = {
  name: "MallDialog",
  nodes: {
    bindGold: "mall_bind_gold",
    tabsRoot: "mall_tabs",
    list: "mall_list",
    emptyTip: "mall_empty_tip",
    firstPageButton: "mall_first_page_button",
    prevPageButton: "mall_prev_page_button",
    nextPageButton: "mall_next_page_button",
    lastPageButton: "mall_last_page_button",
    pageIndicator: "mall_page_indicator",
  },
};

//#endregion

//#region 抽奖弹窗（#1818）

/**
 * 抽奖弹窗布局（760×520）
 *
 * 奖池 = 运营在管理端配的多份 `lottery_pools` 行（启用且有奖品才下发），
 * 奖品 = `lottery_items` 行（权重概率服务端算好 `chancePct`，客户端零决策只陈列）。
 * 本布局同时是 prefab 生成器（`tools/gen-lottery-dialog-prefabs.cjs`）的几何唯一来源。
 *
 * 动态件不进 prefab（与商城 / 排行榜同口径）：
 * - 奖池页签条走 `TabBar.prefab`（个数由运营配，运行时 `TabStrip.setup`）;
 * - 奖品行 / 结果行走 `LotteryItemRow.prefab`（个数随奖池物品数变化，运行时按数据重建）。
 */
export const lotteryDialogLayout = {
  name: "lottery_dialog",
  title: "抽奖",
  size: new Size(760, 460),
  /** 顶部小结：奖池名 + 每抽消耗（开奖后换成「本次获得」） */
  summary: { position: new Vec2(-110, 154), size: new Size(460, 20), fontSize: T.fontSize.f14, color: T.text[1], hAlign: 1 },
  /** 绑定元宝余额胶囊（右上角，与商城同款结构：金点 + 文字） */
  balance: { position: new Vec2(294, 154), size: new Size(180, 30), fontSize: T.fontSize.f12, color: T.gold[4], dot: 10, dotX: -70, labelX: 6, labelWidth: 150 },
  /** 奖池页签条（TabBar.prefab，条根摆到本位置；条内按 setup 居中均分） */
  tabs: { position: new Vec2(0, 120), itemWidth: 120, itemHeight: 28, fontSize: T.fontSize.f12, gap: 8 },
  /** 奖品滚动列表（视口 + 顶对齐内容容器都烘在 prefab；行往 content 下挂） */
  list: { name: "lottery_list", position: new Vec2(0, -29), size: new Size(718, 242), rowSpacing: 4, padding: 4 },
  /** 没有可用奖池时的空提示（居中，prefab 里默认隐藏） */
  emptyTip: { name: "lottery_empty_tip", position: new Vec2(0, -29), size: new Size(320, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /**
   * 页脚：今日次数（左）+ 单抽 / 十连（右，gold 档）；开奖后两颗抽奖键隐藏、
   * 同位置的「返回」键亮出（回到奖池陈列）
   */
  footer: {
    drawnToday: { name: "lottery_drawn_today", position: new Vec2(-210, -177), size: new Size(360, 16), fontSize: T.fontSize.f12, color: T.text[3], hAlign: 0 },
    drawOne: { position: new Vec2(190, -177), size: new Size(130, 40), fontSize: T.fontSize.f14 },
    drawTen: { position: new Vec2(330, -177), size: new Size(130, 40), fontSize: T.fontSize.f14 },
    back: { position: new Vec2(330, -177), size: new Size(130, 40), fontSize: T.fontSize.f14 },
  },
};

//#endregion

//#region NPC 商店弹窗

/**
 * NPC 商店弹窗布局（组件见 ui/components/dialogs/NpcShopDialog；#1820 设计稿）
 *
 * NPC 向玩家售卖物品的弹窗（与商城的分页卡片不同：货单通常是一小份清单，走滚动列表）。
 * 面板走标准弹窗框（createDialog：眉题 NPC SHOP / 标题「商店」），600×480。
 * 纵向节奏：余额胶囊（右上）→ 商品滚动列表 → 空态提示。
 *
 * **设计稿边界**（#1820）：prefab / Body / 弹窗骨架与数据接口（setBalance / setGoods）
 * 在本刀落地；真实货单数据（npc_shops 表）、购买接口、npcClicks feature 路由接入
 * 留给后续 issue —— 打开后默认空态。
 */
export const npcShopDialogLayout = {
  name: "npc_shop_dialog",
  title: "商店",
  size: new Size(600, 460),
  /** 绑定元宝余额胶囊（几何与商城同款：金点 + 文字，右上角，右缘距面板 12） */
  balance: { position: new Vec2(188, 156), size: new Size(200, 30), fontSize: T.fontSize.f12, color: T.gold[4], dot: 10, dotX: -84, labelX: 10, labelWidth: 166 },
  /** 商品滚动列表（556×290：宽 = 面板 − 2×22 边距；顶 151 与胶囊底 171 间距 20） */
  list: { name: "npc_shop_list", position: new Vec2(0, -21), size: new Size(558, 318), rowGap: 6 },
  /** 空态提示（货单为空 / 还没接数据源时显示，默认隐藏） */
  emptyTip: { name: "npc_shop_empty_tip", position: new Vec2(0, -21), size: new Size(300, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /**
   * 商品卡（`NpcShopCard.prefab`，130×112；卡内坐标以卡中心为原点，#1825 卡片化）
   *
   * 竖排三行：图标（悬停出物品详情，#1825 与背包格同一套详情零件）→ 名称 → 价格（金色）。
   * 点击整卡购买（不设购买按钮 —— 卡面三行就是全部，与背包「点格子即操作」同口径）。
   * 一行 4 卡：4×130 + 3×12 = 556，与列表等宽。
   */
  card: {
    columns: 4,
    size: new Size(130, 112),
    /** 图标（悬停锚点）：卡内居中偏上，顶缘距卡顶 10 */
    icon: { size: new Size(56, 56), y: 18 },
    /** 名称（居中）：图标底 -10 → 名顶 -16 */
    name: { y: -24, width: 114, height: 16, fontSize: T.fontSize.f13, color: T.text[1] },
    /** 价格（金色，居中）：名底 -32 → 价顶 -35 */
    price: { y: -42, width: 114, height: 14, fontSize: T.fontSize.f12, color: T.gold[4] },
    /** 编辑器样板卡文案（运行时按货单重建，示意值；取快照 drugs 表 drug_hp_1 真实名） */
    sample: { name: "金创药（小）", price: "50" },
  },
  /** 卡片行容器（`NpcShopCardRow.prefab`：纯布局横排，4 卡 556×112；运行时每 4 卡一枚） */
  cardRow: { name: "npc_shop_card_row", size: new Size(556, 112), gap: 12 },
};

/**
 * 抽奖窗本体 prefab 的运行时契约（单测断言 prefab 结构的单一真相，mallDialogPrefab 同款）
 *
 * 静态件（小结 / 余额胶囊 / 滚动列表 / 空态 / 页脚四件）在
 * `ui/prefabs/dialogs/LotteryDialog.prefab`，组件引用走 `LotteryFrame` 的 @property；
 * 奖品行是独立 prefab `LotteryItemRow.prefab`（由 `LotteryFrame.rowPrefab` 引用），
 * 行内节点名在 `row.nodes`。
 */
export const lotteryDialogPrefab = {
  name: "LotteryDialog",
  nodes: {
    summary: "lottery_summary",
    balance: "lottery_balance_label",
    tabsAnchor: "lottery_tabs_anchor",
    scroll: "lottery_list_scroll",
    emptyTip: "lottery_empty_tip",
    drawnToday: "lottery_drawn_today",
    drawOneButton: "lottery_draw_one_button",
    drawTenButton: "lottery_draw_ten_button",
    backButton: "lottery_back_button",
  },
  row: {
    name: "LotteryItemRow",
    nodes: {
      icon: "lottery_row_icon",
      name: "lottery_row_name",
      count: "lottery_row_count",
      chance: "lottery_row_chance",
    },
  },
};

//#endregion

/**
 * NPC 商店窗本体 prefab 的运行时契约（#1820 设计稿，#1825 卡片化）
 *
 * 静态件（余额胶囊 / 滚动列表 / 空态提示）在 `ui/prefabs/dialogs/NpcShopDialog.prefab`，
 * 组件引用走 `NpcShopBody` 的 @property；本契约是**单测断言 prefab 结构的单一真相**。
 *
 * ⚠️ 卡片不在本体里（张数随货单变），滚动框里只有**一枚** `NpcShopCardRow.prefab` 实例
 * 当编辑器样板（#1667）—— 卡槽清单由 `NpcShopDialog.setGoods` 运行时按货单填 / 隐藏。
 */
export const npcShopDialogPrefab = {
  name: "NpcShopDialog",
  nodes: {
    bindGold: "npc_shop_bind_gold",
    list: "npc_shop_list",
    content: "npc_shop_list_content",
    emptyTip: "npc_shop_empty_tip",
  },
};

/**
 * 商品卡 prefab 的运行时契约（#1825 卡片化）
 *
 * 卡结构在 `ui/prefabs/dialogs/NpcShopCard.prefab`（`NpcShopCard` 组件承载引用）：
 * 玻璃底板 + 图标槽 + 名称 + 价格；图标 / 名称 / 价格 / 悬停详情 / 购买回调由
 * `setData` 运行时填。卡行容器（`NpcShopCardRow.prefab`）是纯布局件，没有组件。
 */
export const npcShopCardPrefab = {
  name: "NpcShopCard",
  nodes: {
    iconSlot: "npc_shop_card_icon",
    name: "npc_shop_card_name",
    price: "npc_shop_card_price",
  },
};

//#endregion

//#region 技能列表弹窗

/** 技能列表弹窗布局 */

export const goodDetailLayout = {
  name: "good_detail",
  size: new Size(240, 200),
  /** 内容区：纵向网格排版的内边距与行间距（头部 / 基础信息 / 回收价 / 标签 / 介绍依次排） */
  padding: 10,
  rowSpacing: 8,
  /** 头部行间距（图标与名称行） */
  headerSpacing: 10,
  /** 基础信息行（等级与部位）：字号与配色（灰字，弱于正文） */
  info: { fontSize: T.fontSize.f12, size: new Size(220, 18), color: T.text[3] },
  /** 回收价行：字号与配色（金色，与绑定元宝呼应） */
  recycle: { fontSize: T.fontSize.f12, size: new Size(220, 18), color: T.amber },
  /**
   * 绑定标记行（「已绑定 · 不可交易」，#789）
   *
   * 只在**这件物品确实绑定**时出现：颜色取琥珀色（与标签行同调但更醒目），排版占一行。
   * 不绑定时不占位 —— 多数掉落物没绑定，留一行空位会让详情弹窗白白变高。
   */
  bound: { fontSize: T.fontSize.f12, size: new Size(220, 18), color: T.gold[4] },
  /**
   * 掉落溯源段（谁掉的 / 哪个怪 / 什么时间，#789；只有装备带溯源）
   *
   * 三行弱灰字，排在回收价下方：颜色比正文淡（它是背景信息，不是玩家要拿它做决策的数据）。
   * 行高 15 与字号 11 配套，三行合计约 45 像素，弹窗仍在一块可见区内。
   */
  origin: { fontSize: T.fontSize.f11, lineHeight: 15, size: new Size(220, 15), color: T.text[4] },
  /** 介绍文本 */
  description: { fontSize: T.fontSize.f12, size: new Size(220, 50), lineHeight: 16 },
  /**
   * 「按住 Ctrl 与身上穿戴对比」段（悬停背包装备、按住左 Ctrl 时出现在属性列表下方）
   * 逐项行的排版沿用上面的属性行（图标 + 属性名 50 + 值区），这里只管配色与提示行
   */
  compare: {
    /** 段标题（「对比 · 身上穿戴」）配色（金色，与回收价行同调） */
    titleColor: T.gold[4],
    /** 差值着色：变强绿 / 变弱红 / 持平灰（绿与战魂弹窗的增量色一致） */
    gainColor: T.jade,
    lossColor: T.ember[4],
    sameColor: T.text[3],
    /** 未按 Ctrl 时的发现提示行（灰字，弱于正文） */
    hintColor: T.text[4],
    hintFontSize: 11,
  },
  /** 标题（装备为三段着色，其他物品单行可换行） */
  title: { fontSize: T.fontSize.f14, size: new Size(170, 40), lineHeight: 20 },
  /** 装备标签行（占名称下方一整行；标签按字数给宽，避免被截断） */
  tag: {
    rowSize: new Size(220, 18),
    /** 标签文字颜色（与白色正文区分，突出标签） */
    color: T.gold[4],
    fontSize: T.fontSize.f11,
    /** 标签之间的横向间距 */
    spacing: 6,
    /** 单条标签的最小宽度与左右留白 */
    minWidth: 24,
    paddingX: 8,
  },
  /**
   * 摆放（鼠标悬停在物品上时弹窗的位置，规则见 ui/utils/layout/ScreenLayout.getPopupPosition）
   * 弹窗锚点恒为 0.5/0.5（内容排版交给自身 Layout），位置按「物品中心 + 这些间距」算：
   * 竖直与物品同高居中、水平放物品靠屏幕中间那一侧，最后整块夹进可见区
   */
  placement: {
    /** 弹窗边缘与物品格边缘的间距（不遮住物品本身） */
    gap: 8,
    /** 弹窗到可见区边缘的最小留白（窗口比设计分辨率小时不会被裁掉） */
    screenMargin: 8,
  },
};

//#endregion

//#region 悬停详情弹窗（鼠标悬停在状态图标/技能图标上时显示，见 ui/core/HoverTipManager）

/** 悬停详情弹窗布局（宽度固定，高度由内容自适应；坐标为屏幕中心系） */

export const hoverTipLayout = {
  name: "hover_tip",
  /** 初始尺寸（高度只是占位，Layout 会按内容自适应） */
  size: new Size(240, 40),
  /** 内容区内边距与行间距 */
  padding: 10,
  rowSpacing: 6,
  /** 弹窗与锚点图标的间距（上下两侧通用） */
  anchorGap: 6,
  /** 弹窗距屏幕边缘的最小边距（夹在屏内用） */
  screenMargin: 8,
  /** 标题（名称行，可带图标） */
  title: { fontSize: T.fontSize.f14, iconSize: new Size(28, 28) },
  /** 信息行（「名称：值」单行） */
  row: { fontSize: T.fontSize.f12, size: new Size(220, 16) },
  /** 描述（自动换行，高度按内容自适应） */
  description: { fontSize: T.fontSize.f12, lineHeight: 16, size: new Size(220, 0) },
};

/**
 * 悬停详情 prefab 的运行时契约（#1582 批 2b）
 *
 * 结构在 `ui/prefabs/dialogs/HoverTipDialog.prefab`（`HoverTipBody` 的 @property 承载引用）。
 * 这个弹窗**没有外壳**（自己挂 `VectorPlate` + 纵向 `Layout`，高度随内容自适应），
 * 所以它没有 `editor_preview` —— 面板本身就是真面板，再 mock 一层就叠两层了。
 */
export const hoverTipDialogPrefab = {
  name: "HoverTipDialog",
  nodes: {
    /** 标题行（可选图标 + 加粗标题） */
    header: "hover_tip_header",
    icon: "hover_tip_icon",
    title: "hover_tip_title",
    /** 模板区（整块 inactive）：信息行与描述各一份，运行时按数据克隆 */
    templates: "hover_tip_templates",
    row: "hover_tip_row",
    description: "hover_tip_description",
  },
};

//#endregion

//#region 公告（玩家侧展示，见 ui/components/dialogs/Announcement*）

/**
 * 游戏内公告板（左列表 + 右详情）
 *
 * 为什么分两栏而不是把正文摊在列表里：一条公告正文可以到两千字，逐条摊开后
 * 「到底有哪几条公告」这件事就被淹掉了。左栏固定行高只给「标题 + 级别 · 时间窗」（快速扫），
 * 右栏展示选中那条的完整正文。
 */
