#!/usr/bin/env node
/**
 * 抽奖弹窗 prefab 生成器（#1818 建，#1977 陈列改密排网格）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `LotteryItemCell.prefab`（56×94：Slot 品质框 + SpriteSlot 图标 + Badge 件数角标
 *   + 名称 / 概率两行文字；28 号稿 `.lot-cell` 的客户端版）；
 * - `LotteryDialog.prefab`（760×460：小结 + 余额胶囊 + 页签锚点 + 奖品网格滚动区
 *   + 空态 + 翻页行 + 页脚三件；#1989 起原窗不再切结果视图，#2031 起每页 20 条分页）；
 * - `LotteryResultDialog.prefab`（640×210：独立结果壳 + 一行最多 10 格 + 确定键）。
 *
 * 两个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供），根尺寸 = 弹窗尺寸、
 * 子节点坐标以弹窗中心为原点。没有 `editor_preview`：#1689 起 prefab 只留真实静态件，
 * 滚动框里放一枚 `LotteryItemCell` 实例当静态样板（运行时按数据重建）。
 *
 * 几何与配色的唯一来源是本文件的快照常量（#1875 起 lotteryDialogLayout 配置已删，
 * 快照升格为几何唯一真相；lotteryDialogPrefab 契约已迁 LotteryFrame（#1877）。
 *
 * 用法：node client/tools/gen-lottery-dialog-prefabs.cjs
 * （前置：三个 .prefab.meta 必须已存在 —— 格子 / 结果 prefab 的 uuid 在生成时现读）
 */
const { PrefabBuilder, scriptType, vec3, size, TOKENS, addNestedShell, prefabRef } = require("./lib/prefab-builder.cjs");
const { addScrollArea, mountInScrollArea, addSpriteSlot, addGlassPanel, addCircle } = require("./lib/lib-parts.cjs");

const T = TOKENS;

/** 弹窗尺寸（760×460，#1875 起配置已删，本文件即真相） */
const W = 760;
const H = 460;
/** 奖品格（28 号稿：56 宽贴着排 + 3px 间距；高 = 框 50 + 名称 18 + 概率 16 + 两段 5px 缝） */
const CELL = { width: 56, height: 94, slot: 50, gap: 5 };
/** 滚动网格（#2031 压缩 28px 高给翻页行；GRID 间距 3 = 设计稿 --gap-slot） */
const LIST = { width: 718, height: 214, x: 0, y: -20, spacing: 3 };
/** 翻页行（#2031：每页 20 条；ghost 上一页/下一页 + 页码居中「N/M页 · 共X件」） */
const PAGER = { y: -146, height: 28, buttonW: 64, prevX: -110, nextX: 110, indicatorW: 200 };
/** 独立结果弹窗（#1989）：640×210，一行 10 件 = 587px，内容视口 600 宽刚好铺下 */
const RESULT = { width: 640, height: 210, gridWidth: 600, gridHeight: CELL.height, gridY: 15, confirmY: -72 };

//#region LotteryItemCell（一格奖品 / 一份开奖结果）

/**
 * 一格奖品：Slot 底框 + 图标（SpriteSlot 实例，运行时换帧）+ 件数角标（Badge 纯文字档）
 * + 名称 / 概率两行文字
 *
 * 纵向几何（自顶向下）：框 50 → 缝 5 → 名称 18 → 缝 5 → 概率 16 = 94。
 * 角标贴框右下角（右缘内缩 1px、下缘与框底对齐），文字右对齐。
 */
function buildLotteryCell() {
  const b = new PrefabBuilder("LotteryItemCell");
  const root = b.node("LotteryItemCell", null, {});
  b.ui(root, CELL.width, CELL.height);
  // 框（lib/Slot.prefab 实例：实线古铜金框，50×50 贴顶）
  const slotY = CELL.height / 2 - CELL.slot / 2;
  const slot = b.instance(root, {
    rel: "ui/prefabs/lib/Slot.prefab",
    name: "lottery_cell_slot",
    overrides: [
      { node: "Slot", path: ["_lpos"], value: vec3(0, slotY, 0) },
    ],
  });
  // 图标槽（lib/SpriteSlot.prefab 实例：空 cc.Sprite，运行时按 good.icon 换帧；叠在框上）
  const icon = addSpriteSlot(b, root, { name: "lottery_cell_icon", x: 0, y: slotY, w: 40, h: 40 });
  // 件数角标（lib/Badge.prefab 纯文字档：右对齐贴框右下角；运行时 setText）
  const badge = b.instance(root, {
    rel: "ui/prefabs/lib/Badge.prefab",
    name: "lottery_cell_badge",
    overrides: [
      { node: "Badge", path: ["_lpos"], value: vec3(CELL.slot / 2 - 21, slotY - CELL.slot / 2 + 8, 0) },
      { comp: "Badge|cc.UITransform", path: ["_contentSize"], value: size(40, 16) },
    ],
  });
  // 两行文字（#1676：一律 TextLabel 实例；样式在 prefab，运行时只写 string）
  const name = b.text("lottery_cell_name", root, {
    x: 0, y: slotY - CELL.slot / 2 - CELL.gap - 9, w: CELL.width, h: 18,
    text: "奖品名", fontSize: 13, color: T.text[1], hAlign: 1, overflow: 2,
  });
  const chance = b.text("lottery_cell_chance", root, {
    x: 0, y: slotY - CELL.slot / 2 - CELL.gap - 18 - CELL.gap - 8, w: CELL.width, h: 16,
    text: "概率 0%", fontSize: 12, color: T.text[3], hAlign: 1, overflow: 2,
  });
  b.custom(scriptType("ui/components/dialogs/LotteryItemCell.ts.meta"), root, {
    iconNode: { __id__: icon },
    badgeNode: { __id__: badge },
    nameLabelNode: { __id__: name },
    chanceLabelNode: { __id__: chance },
  });
  return b;
}

//#endregion

//#region LotteryDialog（弹窗本体：静态骨架）

/**
 * 弹窗本体：小结 / 余额胶囊 / 页签锚点 / 奖品网格滚动区 / 空态 / 页脚四件
 *
 * 动态件不进 prefab：奖池页签条是 `TabBar.prefab` 实例（运行时挂到 `lottery_tabs_anchor`，
 * 个数随运营配置），奖品格运行时按数据重建到滚动区内容容器 —— 骨架对内容零假设。
 * 内容容器 Layout 是 GRID（3×3 间距，#1977：718 宽 + 56 格 + 3 缝 = 一行 12 格贴着排）。
 */
function buildLotteryDialog() {
  const b = new PrefabBuilder("LotteryDialog");
  const root = b.node("LotteryDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "抽奖" });
  // ① 顶部小结（奖池名 + 每抽消耗；开奖后由 LotteryDialog 换成「本次获得」）
  const summary = b.text("lottery_summary", root, { x: -110, y: 208, w: 460, h: 20, text: "抽奖", fontSize: 14, color: T.text[1], hAlign: 1 });
  // ② 绑定元宝余额胶囊（右上角，与商城同款结构：暗底胶囊 + 金点 + 数字）
  const balance = b.group("lottery_balance", root, { x: 294, y: 154, w: 180, h: 30 });
  addGlassPanel(b, balance, { name: "lottery_balance_plate", w: 180, h: 30, radius: 15, fill: T.surface.scrim, border: T.line[2] });
  addCircle(b, balance, { name: "lottery_balance_dot", x: -70, y: 0, w: 10, h: 10 });
  const balanceLabel = b.text("lottery_balance_label", balance, { x: 6, y: 0, w: 150, h: 30, text: "绑定元宝 0", fontSize: 12, color: T.gold[4], hAlign: 0 });
  // ③ 页签锚点（TabBar.prefab 运行时实例挂这里；摆位在 prefab，代码不挪）
  const tabsAnchor = b.group("lottery_tabs_anchor", root, { x: 0, y: 120, w: LIST.width, h: 28 });
  // ④ 奖品网格滚动区（`lib/ScrollArea.prefab` 实例；内容容器 Layout 覆写成 GRID 密排）
  const scroll = addScrollArea(b, root, {
    name: "lottery_list_scroll", x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height,
    layout: {
      _layoutType: 3, // GRID
      _resizeMode: 1, // CONTAINER：内容高度随格子行数长
      _startAxis: 0,  // HORIZONTAL：从左往右、满了换行
      _spacingX: LIST.spacing,
      _spacingY: LIST.spacing,
      _verticalDirection: 1,
      _horizontalDirection: 0,
    },
  });
  // 滚动框里放**一枚**真实格子 prefab 实例当静态样板（#1689）；格挂内容容器上，
  // 编辑器摆位 = 首格左上角（内容宽 718 → 首列中心 x = -331；顶行中心 y = 121 - 47）。
  // 运行时整批重建，样板随 clearChildren 一起走，GRID Layout 接管摆位。
  mountInScrollArea(b, scroll, () => {
    b.instance(scroll, {
      rel: "ui/prefabs/dialogs/LotteryItemCell.prefab",
      name: "lottery_cell_sample",
      overrides: [{ node: "LotteryItemCell", path: ["_lpos"], value: vec3(-LIST.width / 2 + CELL.width / 2, LIST.height / 2 - CELL.height / 2, 0) }],
    });
  });
  // ⑤ 空态（没有可用奖池时显示；prefab 里默认隐藏）
  const empty = b.text("lottery_empty_tip", root, { x: 0, y: LIST.y, w: 320, h: 20, text: "暂无可用奖池", fontSize: 12, color: T.text[3], active: false });
  // ⑤b 翻页行（#2031：每页 20 条；ghost 上一页/下一页 + 页码居中；页码文案运行时写）
  const prevPage = b.toneButton("lottery_prev_page_button", root, {
    x: PAGER.prevX, y: PAGER.y, w: PAGER.buttonW, h: PAGER.height, text: "上一页", fontSize: 12, tone: "ghost",
  });
  const pageIndicator = b.text("lottery_page_indicator", root, {
    x: 0, y: PAGER.y, w: PAGER.indicatorW, h: PAGER.height, text: "", fontSize: 12, color: T.text[3], hAlign: 1,
  });
  const nextPage = b.toneButton("lottery_next_page_button", root, {
    x: PAGER.nextX, y: PAGER.y, w: PAGER.buttonW, h: PAGER.height, text: "下一页", fontSize: 12, tone: "ghost",
  });
  // ⑥ 页脚：今日次数（左）+ 单抽 / 十连（gold 档）。#1989 起结果另开独立弹窗，原窗不再放返回键。
  const drawnToday = b.text("lottery_drawn_today", root, { x: -210, y: -190, w: 360, h: 16, text: "", fontSize: 12, color: T.text[3], hAlign: 0 });
  const drawOne = b.toneButton("lottery_draw_one_button", root, { x: 190, y: -190, w: 130, h: 40, text: "单 抽", fontSize: 14, tone: "gold" });
  const drawTen = b.toneButton("lottery_draw_ten_button", root, { x: 330, y: -190, w: 130, h: 40, text: "十 连", fontSize: 14, tone: "gold" });
  // ⑦ 本体组件：@property 全部指到上面的实体件；格子 prefab 是资源引用（Inspector 可点开）
  b.custom(scriptType("ui/components/dialogs/LotteryFrame.ts.meta"), root, {
    summaryLabelNode: { __id__: summary },
    balanceNode: { __id__: balance },
    balanceLabelNode: { __id__: balanceLabel },
    tabsAnchor: { __id__: tabsAnchor },
    scroll: { __id__: scroll },
    emptyTipNode: { __id__: empty },
    prevPageButtonNode: { __id__: prevPage.node },
    pageIndicatorNode: { __id__: pageIndicator },
    nextPageButtonNode: { __id__: nextPage.node },
    drawnTodayLabelNode: { __id__: drawnToday },
    drawOneButtonNode: { __id__: drawOne.node },
    drawTenButtonNode: { __id__: drawTen.node },
    cellPrefab: prefabRef("ui/prefabs/dialogs/LotteryItemCell.prefab"),
  });
  return b;
}

//#endregion

//#region LotteryResultDialog（独立结果弹窗，#1989）

/** 独立结果窗：壳 + 一行 GRID（56×94，10 件 = 587px）+ 确定键；概率在运行时传空串隐藏 */
function buildLotteryResultDialog() {
  const b = new PrefabBuilder("LotteryResultDialog");
  const root = b.node("LotteryResultDialog", null, {});
  b.ui(root, RESULT.width, RESULT.height);
  addNestedShell(b, root, { width: RESULT.width, height: RESULT.height, title: "本次获得" });
  const grid = b.group("lottery_result_grid", root, { x: 0, y: RESULT.gridY, w: RESULT.gridWidth, h: RESULT.gridHeight });
  b.layout(grid, {
    type: "grid", resizeMode: 0,
    cellWidth: CELL.width, cellHeight: CELL.height,
    spacingX: LIST.spacing, spacingY: LIST.spacing,
  });
  const confirm = b.toneButton("lottery_result_confirm_button", root, {
    x: 0, y: RESULT.confirmY, w: 130, h: 36, text: "确 定", fontSize: 14, tone: "gold",
  });
  b.custom(scriptType("ui/components/dialogs/LotteryResultFrame.ts.meta"), root, {
    grid: { __id__: grid },
    confirmButtonNode: { __id__: confirm.node },
    cellPrefab: prefabRef("ui/prefabs/dialogs/LotteryItemCell.prefab"),
  });
  return b;
}

//#endregion

const cell = buildLotteryCell().finish();
console.log("written", cell.path);
const dialog = buildLotteryDialog().finish();
console.log("written", dialog.path);
const result = buildLotteryResultDialog().finish();
console.log("written", result.path);
