#!/usr/bin/env node
/**
 * 抽奖弹窗 prefab 生成器（#1818）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `LotteryItemRow.prefab`（712×52：玻璃底板 + 图标槽 + 名称 / 件数 / 概率三列文字）；
 * - `LotteryDialog.prefab`（760×520：小结 + 余额胶囊 + 页签锚点 + 奖品滚动列表 + 空态 + 页脚四件）。
 *
 * 两个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供），根尺寸 = 弹窗尺寸、
 * 子节点坐标以弹窗中心为原点。没有 `editor_preview`：#1689 起 prefab 只留真实静态件，
 * 滚动框里放一枚 `LotteryItemRow` 实例当静态样板（运行时按数据重建）。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/economy.ts` 的
 * `lotteryDialogLayout` / `lotteryDialogPrefab`），本文件只做落盘需要的常量快照
 * （与 gen-simple-list-dialog-prefabs 同一口径）。
 *
 * 用法：node client/tools/gen-lottery-dialog-prefabs.cjs
 * （前置：两个 .prefab.meta 必须已存在 —— 行 prefab 的 uuid 在生成弹窗时现读）
 */
const { PrefabBuilder, scriptType, vec3, TOKENS, addNestedShell, prefabRef } = require("./lib/prefab-builder.cjs");
const { addGlassPanel, addScrollArea, mountInScrollArea, addSpriteSlot, addCircle } = require("./lib/lib-parts.cjs");

const T = TOKENS;

/** 弹窗尺寸（economy.ts 的 lotteryDialogLayout.size） */
const W = 760;
const H = 520;
/** 奖品行（economy.ts 的 lotteryDialogPrefab.row：行宽 = 列表宽 712，高 52） */
const ROW = { width: 712, height: 52, spacing: 4 };
/** 滚动列表（economy.ts 的 lotteryDialogLayout.list） */
const LIST = { width: ROW.width, height: 300, x: 0, y: 10, spacing: ROW.spacing };

//#region LotteryItemRow（一行奖品 / 一份开奖结果）

/**
 * 一行奖品：底板 + 图标（SpriteSlot 实例，运行时换帧）+ 名称 / 件数 / 概率三列文字
 *
 * 列几何（列缘从行左右内缩 8px 推导，与 #477 bbox 口径一致）：
 * - 图标 40×40 贴左（中心 x = -356 + 8 + 20 = -328）；
 * - 名称左对齐，从 -300 到 138（宽 438，SHRINK 兜长名 —— 装备名带前后缀可能很长）；
 * - 件数右对齐（宽 70，中心 x = 173），概率右对齐（宽 130，中心 x = 281）。
 */
function buildLotteryRow() {
  const b = new PrefabBuilder("LotteryItemRow");
  const root = b.node("LotteryItemRow", null, {});
  b.ui(root, ROW.width, ROW.height);
  // 行底板（玻璃板：暗底 + 细金线；与列表底色拉开一档）
  addGlassPanel(b, root, { name: "lottery_row_plate", w: ROW.width, h: ROW.height, radius: T.radius.r2, fill: T.surface[2], border: T.line[1] });
  // 图标槽（lib/SpriteSlot.prefab 实例：空 cc.Sprite，运行时按 good.icon 换帧）
  const icon = addSpriteSlot(b, root, { name: "lottery_row_icon", x: -328, y: 0, w: 40, h: 40 });
  // 三列文字（#1676：一律 TextLabel 实例；样式在 prefab，运行时只写 string）
  const name = b.text("lottery_row_name", root, { x: -81, y: 0, w: 438, h: 20, text: "奖品名", fontSize: 13, color: T.text[1], hAlign: 0, overflow: 2 });
  const count = b.text("lottery_row_count", root, { x: 173, y: 0, w: 70, h: 20, text: "x1", fontSize: 12, color: T.text[2], hAlign: 2 });
  const chance = b.text("lottery_row_chance", root, { x: 281, y: 0, w: 130, h: 20, text: "概率 0%", fontSize: 12, color: T.text[3], hAlign: 2 });
  b.custom(scriptType("ui/components/dialogs/LotteryItemRow.ts.meta"), root, {
    iconNode: { __id__: icon },
    nameLabelNode: { __id__: name },
    countLabelNode: { __id__: count },
    chanceLabelNode: { __id__: chance },
  });
  return b;
}

//#endregion

//#region LotteryDialog（弹窗本体：静态骨架）

/**
 * 弹窗本体：小结 / 余额胶囊 / 页签锚点 / 滚动列表 / 空态 / 页脚四件
 *
 * 动态件不进 prefab：奖池页签条是 `TabBar.prefab` 实例（运行时挂到 `lottery_tabs_anchor`，
 * 个数随运营配置），奖品行运行时按数据重建到滚动区内容容器 —— 骨架对内容零假设。
 */
function buildLotteryDialog() {
  const b = new PrefabBuilder("LotteryDialog");
  const root = b.node("LotteryDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "抽奖", eyebrow: "快捷键 · Y" });
  // ① 顶部小结（奖池名 + 每抽消耗；开奖后由 LotteryDialog 换成「本次获得」）
  const summary = b.text("lottery_summary", root, { x: -110, y: 208, w: 460, h: 20, text: "抽奖", fontSize: 14, color: T.text[1], hAlign: 1 });
  // ② 绑定元宝余额胶囊（右上角，与商城同款结构：暗底胶囊 + 金点 + 数字）
  const balance = b.group("lottery_balance", root, { x: 294, y: 208, w: 180, h: 30 });
  addGlassPanel(b, balance, { name: "lottery_balance_plate", w: 180, h: 30, radius: 15, fill: T.surface.scrim, border: T.line[2] });
  addCircle(b, balance, { name: "lottery_balance_dot", x: -70, y: 0, w: 10, h: 10 });
  const balanceLabel = b.text("lottery_balance_label", balance, { x: 6, y: 0, w: 150, h: 30, text: "绑定元宝 0", fontSize: 12, color: T.gold[4], hAlign: 0 });
  // ③ 页签锚点（TabBar.prefab 运行时实例挂这里；摆位在 prefab，代码不挪）
  const tabsAnchor = b.group("lottery_tabs_anchor", root, { x: 0, y: 168, w: LIST.width, h: 28 });
  // ④ 奖品滚动区（`lib/ScrollArea.prefab` 实例；行间距走实例 override 打到内部的 Layout）
  const scroll = addScrollArea(b, root, { name: "lottery_list_scroll", x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height, spacingY: LIST.spacing });
  // 滚动框里放**一枚**真实行 prefab 实例当静态样板（#1689）；行挂内容容器上，
  // 首行中心 = 行高一半往下（52 高 → -26）。运行时整批重建，样板随 clearChildren 一起走。
  mountInScrollArea(b, scroll, () => {
    b.instance(scroll, {
      rel: "ui/prefabs/dialogs/LotteryItemRow.prefab",
      name: "lottery_row_sample",
      overrides: [{ node: "LotteryItemRow", path: ["_lpos"], value: vec3(0, -ROW.height / 2, 0) }],
    });
  });
  // ⑤ 空态（没有可用奖池时显示；prefab 里默认隐藏）
  const empty = b.text("lottery_empty_tip", root, { x: 0, y: LIST.y, w: 320, h: 20, text: "暂无可用奖池", fontSize: 12, color: T.text[3], active: false });
  // ⑥ 页脚：今日次数（左）+ 单抽 / 十连（gold 档）；返回键（ghost 档）prefab 里默认隐藏，
  //    开奖后亮出、两颗抽奖键藏起 —— 同一位置只亮一颗
  const drawnToday = b.text("lottery_drawn_today", root, { x: -210, y: -196, w: 360, h: 16, text: "", fontSize: 12, color: T.text[3], hAlign: 0 });
  const drawOne = b.toneButton("lottery_draw_one_button", root, { x: 190, y: -196, w: 130, h: 40, text: "单 抽", fontSize: 14, tone: "gold" });
  const drawTen = b.toneButton("lottery_draw_ten_button", root, { x: 330, y: -196, w: 130, h: 40, text: "十 连", fontSize: 14, tone: "gold" });
  const back = b.toneButton("lottery_back_button", root, { x: 330, y: -196, w: 130, h: 40, text: "返 回", fontSize: 14, tone: "ghost", active: false });
  // ⑦ 本体组件：@property 全部指到上面的实体件；行 prefab 是资源引用（Inspector 可点开）
  b.custom(scriptType("ui/components/dialogs/LotteryFrame.ts.meta"), root, {
    summaryLabelNode: { __id__: summary },
    balanceLabelNode: { __id__: balanceLabel },
    tabsAnchor: { __id__: tabsAnchor },
    scroll: { __id__: scroll },
    emptyTipNode: { __id__: empty },
    drawnTodayLabelNode: { __id__: drawnToday },
    drawOneButtonNode: { __id__: drawOne.node },
    drawTenButtonNode: { __id__: drawTen.node },
    backButtonNode: { __id__: back.node },
    rowPrefab: prefabRef("ui/prefabs/dialogs/LotteryItemRow.prefab"),
  });
  return b;
}

//#endregion

const row = buildLotteryRow().finish();
console.log("written", row.path);
const dialog = buildLotteryDialog().finish();
console.log("written", dialog.path);
