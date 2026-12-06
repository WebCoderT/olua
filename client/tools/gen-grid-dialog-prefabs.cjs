#!/usr/bin/env node
/**
 * 「网格 / 卡片 / 勾选清单」三窗的 prefab 生成器（#1599 批 3b）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `BagDialog.prefab`（600×540：四键 + 7×11 网格槽位 + 计数行 + 页脚）
 * - `FashionDialog.prefab`（600×500：当前穿戴行 + 四列卡片滚动区 + 页脚）
 * - `AutoRecycleDialog.prefab`（520×540：说明行 + 部位×等级段勾选清单 + 一键回收）
 *
 * 三个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供；页脚 #1673 已整体退役），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点。#1689 起没有 `editor_preview`：
 * prefab 只留真实静态件，格子 / 卡片 / 勾选行都是运行时铺。
 *
 * 几何与配色：prefab 为视觉真相源（#1869 起 bagDialogLayout、#1871 起 autoRecycleDialogLayout
 * 配置已删）；其余取 FashionDialog.ts 内联 layout（#1891）、`configs/role.ts` 的 bagGridLayout（#1897 自 panels.ts 迁入）、
 * bagGridLayout、`tokens.ts` 配色，本文件只做落盘需要的常量快照（与批 2b / 2c / 3a 同一口径）。
 *
 * 用法：node client/tools/gen-grid-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, color, TOKENS , addNestedShell} = require("./lib/prefab-builder.cjs");
const { addDivider, addGlassPanel, addInputField } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** 底部分区按钮字号（configs/sizes.uiSize.middleButtonFontSize（#1909 迁入） = T.fontSize.f14） */
const BUTTON_FONT = 14;

//#region BagDialog（prefab 为准，#1869 起 bagDialogLayout 已删；configs/role.ts 的 bagGridLayout，#1897）
/**
 * 背包：四键 + 7×11 网格槽位 + 计数行 + 页脚
 *
 * 网格**不是滚动区**（7 行 × 11 列正好一屏，来自 bagGridLayout），槽位摆 (0,0) ——
 * `BagGridView` 自己在构造函数里把位置设成 (0,6)，槽位不能重复同一个偏移。
 * 格子由 BagGridView 运行时全量铺（`Slot.prefab` 是单格组件），prefab 里不放示意格。
 */
function buildBag() {
  const b = new PrefabBuilder("BagDialog");
  const W = 600;
  const H = 460;
  /** 网格槽位（bagGridLayout.position 由 BagGridView 自己设，槽位保持 0） */
  const GRID = { width: 558, height: 303, x: 0, y: 0 };
  /**
   * 计数行（layout.countLine，稿 `.meta-line` 558×18）
   * 两端各 280 宽、中心 ±140：左端左对齐 → 首字在 -280，右端右对齐 → 末字在 +280
   */
  const COUNT = { y: 166, leftX: -140, rightX: 140, width: 280, height: 18, fontSize: 11 };
  /** 格子（bagGridLayout.cellSize / rowSpacing）与按钮（layout.buttonSize / 三键中心） */
  const CELL = { size: 48, gap: 3, columns: 11, rows: 6 };
  const BUTTON = { width: 100, height: 36, y: -203, xs: [-106, 0, 106] };
  /** 页脚带（layout.foot：稿 `.panel-foot` 53 高，顶边 1px 分隔线 + 20% 黑底） */
  const FOOT = { height: 53, topY: -177, y: -203.5, ruleColor: T.line[1], fill: T.overlay.footBand };

  const root = b.node("BagDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "背包" });
  // ① 页脚带：20% 黑底（底角随面板圆角）+ 顶边 1px 分隔线 —— 必须垫在按钮之下
  addGlassPanel(b, root, {
    name: "bag_foot_band",
    x: 0,
    y: FOOT.y,
    w: W,
    h: FOOT.height,
    fill: FOOT.fill,
    // 描边留全透明：GlassPanel 是「先铺边框色再内缩 1px 铺底色」，半透明边色会被叠加成两层
    // （内圈 0.2 压 0.2 ≈ 0.36，比稿深一档）；透明边让外圈直接透出面板自己的金线。
    border: color(0, 0, 0, 0),
    radius: T.radius.r3,
  });
  addDivider(b, root, { name: "bag_foot_rule", x: 0, y: FOOT.topY, w: W, h: 1, color: FOOT.ruleColor });
  // ② 网格槽位（(0,0)；BagGridView 挂这里）
  const gridSlot = b.group("bag_grid_slot", root, { x: GRID.x, y: GRID.y, w: GRID.width, h: GRID.height });
  // ③ 底部三键（档位照 05 稿：一键回收 = gold、一键整理 = ghost、自动使用 = ghost）
  const tidy = b.toneButton("bag_tidy_button", root, {
    x: BUTTON.xs[1],
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "一键整理",
    fontSize: BUTTON_FONT,
    tone: "ghost",
  });
  const autoRecycle = b.toneButton("bag_auto_recycle_button", root, {
    x: BUTTON.xs[0],
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "一键回收",
    fontSize: BUTTON_FONT,
    tone: "gold",
  });
  const autoUse = b.toneButton("bag_auto_use_button", root, {
    x: BUTTON.xs[2],
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "自动使用",
    fontSize: BUTTON_FONT,
    tone: "ghost",
  });
  // ④ 计数行两端
  const count = b.text("bag_count_label", root, {
    x: COUNT.leftX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "容量 0 / 66 格",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 0,
  });
  const countHint = b.text("bag_count_hint", root, {
    x: COUNT.rightX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "拖出背包到地图即丢弃（需确认） · 右键穿戴 · 左键使用",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 2,
  });
  b.custom(scriptType("ui/components/dialogs/BagBody.ts.meta"), root, {
    gridSlot: { __id__: gridSlot },
    tidyButtonNode: { __id__: tidy.node },
    autoRecycleButtonNode: { __id__: autoRecycle.node },
    autoUseButtonNode: { __id__: autoUse.node },
    countLabelNode: { __id__: count },
    countHintNode: { __id__: countHint },
  });
  return b;
}

//#endregion

//#region FashionDialog（FashionDialog.ts 内联 layout 的镜像常量，#1891）
/**
 * 时装：当前穿戴行 + 四列卡片滚动区 + 页脚
 *
 * 卡片是数据驱动的（20 套，拥有 / 穿戴状态运行时算），prefab 里不放示意卡。
 */
function buildFashion() {
  const b = new PrefabBuilder("FashionDialog");
  const W = 600;
  const H = 460;
  /** 当前穿戴行（layout.current）与列表（layout.list） */
  const CURRENT = { x: 0, y: 160, width: 558, height: 24, fontSize: 12 };
  const LIST = { width: 558, height: 362, x: 0, y: -34, spacing: 3 };
  /** 卡片（layout.card：132×152、列距 6、四列） */
  const CARD = { width: 132, height: 152, gap: 6, columns: 4, radius: 6 };

  const root = b.node("FashionDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "衣 柜" });
  // ① 当前穿戴行
  const current = b.text("fashion_current", root, {
    x: CURRENT.x,
    y: CURRENT.y,
    w: CURRENT.width,
    h: CURRENT.height,
    text: "当前穿戴：布衣",
    fontSize: CURRENT.fontSize,
    color: T.text[1],
  });
  // ② 卡片滚动区（视口 + 顶对齐内容容器；createScrollView 缺省间距 3 / 内距 0）
  const scroll = b.group("fashion_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("fashion_list_content", scroll, {
    x: 0,
    y: LIST.height / 2,
    w: LIST.width,
    h: LIST.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: LIST.spacing });
  b.scrollView(scroll, content);

  b.custom(scriptType("ui/components/dialogs/FashionBody.ts.meta"), root, {
    currentLabelNode: { __id__: current },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });
  return b;
}

//#endregion

//#region AutoRecycleDialog（#1871 起配置已删，快照常量即几何真相）
/**
 * 自动回收：说明行 + 部位×等级段勾选清单 + 底部「一键回收」
 *
 * 清单是数据驱动的（部位来自装备槽配置、等级段来自 recycleLevelBands，一行三列）。
 * 底部「自动回收」开关是运行时
 * CheckRow（自带勾选态），不进 prefab —— 只留出它该占的横向位置（按钮在左、开关在右）。
 */
function buildAutoRecycle() {
  const b = new PrefabBuilder("AutoRecycleDialog");
  const W = 520;
  const H = 460;
  /** 说明行与清单（几何真相，prefab 落盘用） */
  const HINT = { x: 0, y: 142, width: 478, height: 16, fontSize: 11 };
  /** 等级区间快捷行（#2021：起始/结束两个输入框 + 连字符 + 「勾选区间」按钮，整体居中） */
  const RANGE = {
    y: 110,
    height: 32,
    inputW: 90,
    startX: -133,
    dashX: -70,
    dashW: 20,
    endX: -7,
    buttonW: 120,
    buttonX: 118,
  };
  const LIST = { width: 478, height: 236, x: 0, y: -30, padding: 3, rowHeight: 24, rowSpacing: 3, columns: 3, columnGap: 6 };
  /** 节标题（26 高 / f13）与「一键回收」（160×36，按钮在左、右侧留给运行时开关） */
  const SECTION = { height: 26, fontSize: 13 };
  const BUTTON = { x: -40, y: -207, width: 160, height: 36 };
  const cellWidth = (LIST.width - LIST.padding * 2 - LIST.columnGap * (LIST.columns - 1)) / LIST.columns;

  const root = b.node("AutoRecycleDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "自动回收" });
  // ① 说明行
  const hint = b.text("auto_recycle_dialog_hint", root, {
    x: HINT.x,
    y: HINT.y,
    w: HINT.width,
    h: HINT.height,
    text: "按部位和等级区间勾选，打开「自动回收」后，背包放满时符合条件的装备会一次性回收成绑定元宝",
    fontSize: HINT.fontSize,
    color: T.text[4],
  });
  // ①b 等级区间快捷行（#2021：两个输入框 + 连字符 + 「勾选区间」按钮；静态件烘进 prefab）
  const startInput = addInputField(b, root, {
    name: "auto_recycle_range_start_input",
    x: RANGE.startX,
    y: RANGE.y,
    w: RANGE.inputW,
    h: RANGE.height,
    placeholder: "起始等级",
  });
  b.text("auto_recycle_range_dash", root, {
    x: RANGE.dashX,
    y: RANGE.y,
    w: RANGE.dashW,
    h: RANGE.height,
    text: "-",
    fontSize: BUTTON_FONT,
    color: T.text[1],
  });
  const endInput = addInputField(b, root, {
    name: "auto_recycle_range_end_input",
    x: RANGE.endX,
    y: RANGE.y,
    w: RANGE.inputW,
    h: RANGE.height,
    placeholder: "结束等级",
  });
  const rangeButton = b.toneButton("auto_recycle_range_button", root, {
    x: RANGE.buttonX,
    y: RANGE.y,
    w: RANGE.buttonW,
    h: RANGE.height,
    text: "勾选区间",
    fontSize: BUTTON_FONT,
    tone: "gold",
  });
  // ② 清单滚动区（视口 + 顶对齐内容容器；间距 3 / 内距 3 = createScrollView(rowSpacing, padding)）
  const scroll = b.group("auto_recycle_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("auto_recycle_list_content", scroll, {
    x: 0,
    y: LIST.height / 2 - LIST.padding,
    w: LIST.width,
    h: LIST.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: LIST.rowSpacing });
  b.scrollView(scroll, content);
  // ③ 底部「一键回收」（金键；右侧留给运行时 CheckRow 开关）
  const recycle = b.toneButton("auto_recycle_now_button", root, {
    x: BUTTON.x,
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "一键回收",
    fontSize: BUTTON_FONT,
    tone: "gold",
  });

  b.custom(scriptType("ui/components/dialogs/AutoRecycleBody.ts.meta"), root, {
    hintNode: { __id__: hint },
    scroll: { __id__: scroll },
    content: { __id__: content },
    recycleButtonNode: { __id__: recycle.node },
    rangeStartInputNode: { __id__: startInput },
    rangeEndInputNode: { __id__: endInput },
    rangeButtonNode: { __id__: rangeButton.node },
  });
  return b;
}

//#endregion

for (const build of [buildBag, buildFashion, buildAutoRecycle]) {
  console.log("written", build().finish().path);
}

module.exports = { buildBag, buildFashion, buildAutoRecycle };
