/**
 * 经营弹窗契约（各弹窗本体 prefab 的节点名登记）
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2）。
 * 自动回收 / 自动使用 / 背包 / 仓库 / 商城 / 抽奖 / NPC 商店布局已内联进组件
 * （#1869 / #1871 / #1873 / #1875），本文件只剩各弹窗本体 prefab 的节点契约
 * （下一批迁进各自 Body 组件后整文件退役）。
 */

//#region 商城弹窗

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
 * 商城窗本体 prefab 的运行时契约（#1627 批 4d）
 *
 * 静态件（余额胶囊 / 页签容器 / 卡片区 / 空态提示 / 分页五件）在
 * `ui/prefabs/dialogs/MallDialog.prefab`，组件引用走 `MallBody` 的 @property；
 * 本契约是**单测断言 prefab 结构的单一真相**。弹窗布局已内联进 MallDialog（#1873）。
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

