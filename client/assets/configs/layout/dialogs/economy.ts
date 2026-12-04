/**
 * 经营弹窗（商城 / 抽奖 / NPC 商店 / 弹窗契约）布局
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2），数值与注释原样保留。
 */
import { Size, Vec2 } from "cc";
import { T } from "../tokens";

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

