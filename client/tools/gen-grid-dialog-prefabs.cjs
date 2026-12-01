#!/usr/bin/env node
/**
 * 「网格 / 卡片 / 勾选清单」三窗的 prefab 生成器（#1599 批 3b）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `BagDialog.prefab`（600×540：四键 + 7×11 网格槽位 + 计数行 + 页脚）
 * - `FashionDialog.prefab`（600×500：当前穿戴行 + 四列卡片滚动区 + 页脚）
 * - `AutoRecycleDialog.prefab`（520×540：说明行 + 部位×等级段勾选清单 + 一键回收）
 *
 * 三个都是**壳内本体**（外壳 / 页脚由 `DialogFrame.prefab` / `DialogFoot.prefab` 提供），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点，第一子节点是 `editor_preview`
 * （真外壳 + 数据区示意，运行时 Body.onLoad 整块隐藏）。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/economy.ts` 的 bagDialogLayout /
 * autoRecycleDialogLayout、`character.ts` 的 fashionDialogLayout、`configs/layout/panels.ts` 的
 * bagGridLayout、`tokens.ts` 配色），本文件只做落盘需要的常量快照（与批 2b / 2c / 3a 同一口径）。
 *
 * 用法：node client/tools/gen-grid-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** 底部分区按钮字号（configs/layout/sizes.uiSize.middleButtonFontSize = T.fontSize.f14） */
const BUTTON_FONT = 14;

//#region BagDialog（economy.ts 的 bagDialogLayout + panels.ts 的 bagGridLayout）
/**
 * 背包：四键 + 7×11 网格槽位 + 计数行 + 页脚
 *
 * 网格**不是滚动区**（7 行 × 11 列正好一屏，来自 bagGridLayout），槽位摆 (0,0) ——
 * `BagGridView` 自己在构造函数里把位置设成 (0,6)，槽位不能重复同一个偏移。
 * `editor_preview` 画满 7 行 × 11 格示意，运行时由 BagGridView 全量铺。
 */
function buildBag() {
  const b = new PrefabBuilder("BagDialog");
  const W = 600;
  const H = 540;
  /** 网格槽位（bagGridLayout.position 由 BagGridView 自己设，槽位保持 0） */
  const GRID = { width: 570, height: 362, x: 0, y: 0 };
  /** 计数行（layout.countLine）与页脚（dialogFootLayout(600×540, 250)） */
  const COUNT = { y: 206, leftX: -160, rightX: 160, width: 250, height: 14, fontSize: 11 };
  const FOOT = { lineY: -246, textY: -262, leftX: -155, rightX: 155, width: 250, height: 14 };
  /** 格子（bagGridLayout.cellSize / rowSpacing）与按钮（layout.buttonSize / 四键中心） */
  const CELL = { size: 50, gap: 2, columns: 11, rows: 7 };
  const BUTTON = { width: 118, height: 36, y: -215, xs: [-198, -66, 66, 198] };

  const root = b.node("BagDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "背包",
    eyebrow: "快捷键 · B",
    // 本窗页脚是**根下的实体** `bag_foot`（`BagBody.foot` 是 @property 组件引用，运行时
    // `setFootTexts` 写文案）—— 预览里不再挂第二枚，否则编辑器里会看到两层页脚。
  });

  // 网格示意：7 行 × 11 列（与真实网格同尺寸，空格只有 1px 弱金线）
  // 网格节点自身位置 (0,6)（bagGridLayout.position），示意要按同一个中心摆
  const gridCenterY = 6;
  const top = gridCenterY + GRID.height / 2;
  for (let row = 0; row < CELL.rows; row += 1) {
    for (let col = 0; col < CELL.columns; col += 1) {
      const x = (col - (CELL.columns - 1) / 2) * (CELL.size + CELL.gap);
      const y = top - CELL.size / 2 - row * (CELL.size + CELL.gap);
      b.roundRect(`preview_cell_${row}_${col}`, preview, {
        x,
        y,
        w: CELL.size,
        h: CELL.size,
        fill: T.surface[1],
        stroke: T.line[1],
        lineWidth: 1,
        radius: T.radius.r1,
      });
    }
  }

  // ① 网格槽位（(0,0)；BagGridView 挂这里）
  const gridSlot = b.group("bag_grid_slot", root, { x: GRID.x, y: GRID.y, w: GRID.width, h: GRID.height });
  // ② 底部四键（档位与 05 稿一致：整理 ghost、两个自动金键、丢弃危险）
  const tidy = b.toneButton("bag_tidy_button", root, {
    x: BUTTON.xs[0],
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "一键整理",
    fontSize: BUTTON_FONT,
    tone: "ghost",
  });
  const autoRecycle = b.toneButton("bag_auto_recycle_button", root, {
    x: BUTTON.xs[1],
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "自动回收",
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
    tone: "gold",
  });
  const discard = b.toneButton("bag_discard_button", root, {
    x: BUTTON.xs[3],
    y: BUTTON.y,
    w: BUTTON.width,
    h: BUTTON.height,
    text: "丢弃",
    fontSize: BUTTON_FONT,
    tone: "danger",
  });
  // ③ 计数行两端
  const count = b.label("bag_count_label", root, {
    x: COUNT.leftX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "0 / 77 格",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 0,
  });
  const countHint = b.label("bag_count_hint", root, {
    x: COUNT.rightX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "拖到窗口外丢弃 · 右键穿戴 · 左键使用",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 2,
  });
  // ④ 页脚（实体：线 + 两端小字，几何烘进 prefab）
  const foot = b.group("bag_foot", root, { x: 0, y: 0, w: FOOT.width, h: FOOT.height });
  const rule = b.fillRect("Rule", foot, { x: 0, y: FOOT.lineY, w: FOOT.width, h: 1, fill: T.line[1] });
  const footLeft = b.label("Left", foot, {
    x: FOOT.leftX,
    y: FOOT.textY,
    w: FOOT.width,
    h: FOOT.height,
    text: "右键穿戴 · 左键使用/喝药 · 拖拽换位",
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });
  const footRight = b.label("Right", foot, {
    x: FOOT.rightX,
    y: FOOT.textY,
    w: FOOT.width,
    h: FOOT.height,
    text: "回收可得绑定元宝",
    fontSize: 11,
    color: T.text[4],
    hAlign: 2,
  });
  const footComp = b.custom(scriptType("ui/components/dialogs/DialogFoot.ts.meta"), foot, {
    rule: { __id__: rule },
    leftLabel: { __id__: b.compIdOf(footLeft, "cc.Label") },
    rightLabel: { __id__: b.compIdOf(footRight, "cc.Label") },
  });

  b.custom(scriptType("ui/components/dialogs/BagBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    gridSlot: { __id__: gridSlot },
    tidyButton: { __id__: tidy.tone },
    autoRecycleButton: { __id__: autoRecycle.tone },
    autoUseButton: { __id__: autoUse.tone },
    discardButton: { __id__: discard.tone },
    countLabel: { __id__: b.compIdOf(count, "cc.Label") },
    countHint: { __id__: b.compIdOf(countHint, "cc.Label") },
    foot: { __id__: footComp },
  });
  return b;
}

//#endregion

//#region FashionDialog（character.ts 的 fashionDialogLayout）
/**
 * 时装：当前穿戴行 + 四列卡片滚动区 + 页脚
 *
 * 卡片是数据驱动的（20 套，拥有 / 穿戴状态运行时算），`editor_preview` 画两行四列示意：
 * 卡片 = 圆角底板 + 图标 + 名称 + 状态角标（几何同 layout.card）。
 */
function buildFashion() {
  const b = new PrefabBuilder("FashionDialog");
  const W = 600;
  const H = 500;
  /** 当前穿戴行（layout.current）与列表（layout.list） */
  const CURRENT = { x: 0, y: 195, width: 540, height: 24, fontSize: 12 };
  const LIST = { width: 560, height: 330, x: 0, y: 8, spacing: 3 };
  /** 卡片（layout.card：132×152、列距 6、四列） */
  const CARD = { width: 132, height: 152, gap: 6, columns: 4, radius: 6 };

  const root = b.node("FashionDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "衣 柜",
    eyebrow: "时装",
    foot: { left: "点卡片即穿脱 · 未拥有的看得到穿不了", right: "时装只改外观，不影响属性", textWidth: 250 },
  });

  // 卡片示意：两行 × 四列（网格中心为原点、行号越大越负，与 createCard 同款）
  const top = LIST.y + LIST.height / 2;
  const stepX = CARD.width + CARD.gap;
  const stepY = CARD.height + CARD.gap;
  const names = ["布衣", "轻盔", "战袍", "夜行衣", "金缕衣", "道袍", "重铠", "锦袍"];
  const states = ["已穿戴", "点击穿上", "380 绑定元宝", "未开放"];
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < CARD.columns; col += 1) {
      const index = row * CARD.columns + col;
      const cardName = `preview_card_${row}_${col}`;
      const x = (col - (CARD.columns - 1) / 2) * stepX;
      const y = top - CARD.height / 2 - row * stepY;
      const card = b.group(cardName, preview, { x, y, w: CARD.width, h: CARD.height });
      b.roundRect(`${cardName}_plate`, card, {
        w: CARD.width,
        h: CARD.height,
        fill: row === 0 && col === 0 ? T.surface[2] : T.surface[1],
        stroke: row === 0 && col === 0 ? T.gold[3] : T.surface[3],
        lineWidth: row === 0 && col === 0 ? 2 : 1,
        radius: CARD.radius,
      });
      b.roundRect(`${cardName}_icon`, card, {
        x: 0,
        y: 36,
        w: 64,
        h: 64,
        fill: T.surface[3],
        stroke: T.line[2],
        lineWidth: 1,
        radius: T.radius.r1,
      });
      b.label(`${cardName}_name`, card, { x: 0, y: -20, w: 120, h: 20, text: names[index], fontSize: 13, color: T.text[1] });
      b.label(`${cardName}_state`, card, {
        x: 0,
        y: -50,
        w: 122,
        h: 18,
        text: states[index % states.length],
        fontSize: 10,
        color: index === 0 ? T.gold[3] : T.text[3],
      });
    }
  }

  // ① 当前穿戴行
  const current = b.label("fashion_current", root, {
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
    editorPreview: { __id__: preview },
    currentLabel: { __id__: b.compIdOf(current, "cc.Label") },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });
  return b;
}

//#endregion

//#region AutoRecycleDialog（economy.ts 的 autoRecycleDialogLayout）
/**
 * 自动回收：说明行 + 部位×等级段勾选清单 + 底部「一键回收」
 *
 * 清单是数据驱动的（部位来自装备槽配置、等级段来自 recycleLevelBands，一行三列），
 * `editor_preview` 画两节示意（节标题 + 三列勾选行）。底部「自动回收」开关是运行时
 * CheckRow（自带勾选态），不进 prefab —— 只留出它该占的横向位置（按钮在左、开关在右）。
 */
function buildAutoRecycle() {
  const b = new PrefabBuilder("AutoRecycleDialog");
  const W = 520;
  const H = 540;
  /** 说明行（layout.hint）与清单（layout.list） */
  const HINT = { x: 0, y: 226, width: 480, height: 16, fontSize: 11 };
  const LIST = { width: 480, height: 320, x: 0, y: 24, padding: 3, rowHeight: 24, rowSpacing: 3, columns: 3, columnGap: 6 };
  /** 节标题（layout.sectionTitle：26 高 / f13）与「一键回收」（160×36 @ -98,-206） */
  const SECTION = { height: 26, fontSize: 13 };
  const BUTTON = { x: -98, y: -206, width: 160, height: 36 };
  const cellWidth = (LIST.width - LIST.padding * 2 - LIST.columnGap * (LIST.columns - 1)) / LIST.columns;

  const root = b.node("AutoRecycleDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, { width: W, height: H, title: "自动回收", eyebrow: "自动 · 背包" });

  // 清单示意：两节（节标题 + 三列 × 三行勾选行），从内容容器顶边往下排
  const top = LIST.y + LIST.height / 2 - LIST.padding;
  let cursor = top;
  const sectionNames = ["武器", "衣服"];
  sectionNames.forEach((sectionName, sectionIndex) => {
    b.label(`preview_section_${sectionIndex}`, preview, {
      x: 0,
      y: cursor - SECTION.height / 2,
      w: LIST.width - LIST.padding * 2,
      h: SECTION.height,
      text: sectionName,
      fontSize: SECTION.fontSize,
      color: T.gold[3],
      hAlign: 0,
    });
    cursor -= SECTION.height;
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < LIST.columns; col += 1) {
        const cellName = `preview_band_${sectionIndex}_${row}_${col}`;
        const x = (col - (LIST.columns - 1) / 2) * (cellWidth + LIST.columnGap);
        const y = cursor - LIST.rowHeight / 2 - row * (LIST.rowHeight + LIST.rowSpacing);
        const cell = b.group(cellName, preview, { x, y, w: cellWidth, h: LIST.rowHeight });
        b.roundRect(`${cellName}_box`, cell, {
          x: -cellWidth / 2 + 8,
          y: 0,
          w: 14,
          h: 14,
          fill: sectionIndex === 0 && row === 0 && col === 0 ? T.gold[3] : T.surface[2],
          stroke: T.line[3],
          lineWidth: 1,
          radius: T.radius.r1,
        });
        b.label(`${cellName}_label`, cell, {
          x: 8,
          y: 0,
          w: cellWidth - 24,
          h: LIST.rowHeight,
          text: `${sectionIndex === 0 ? 1 : 16}-${sectionIndex === 0 ? row * 5 + 10 : row * 5 + 25}级`,
          fontSize: 12,
          color: T.text[1],
          hAlign: 0,
        });
      }
    }
    cursor -= 3 * (LIST.rowHeight + LIST.rowSpacing);
  });

  // ① 说明行
  const hint = b.label("auto_recycle_dialog_hint", root, {
    x: HINT.x,
    y: HINT.y,
    w: HINT.width,
    h: HINT.height,
    text: "按部位和等级区间勾选，打开「自动回收」后，背包放满时符合条件的装备会一次性回收成绑定元宝",
    fontSize: HINT.fontSize,
    color: T.text[4],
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
    editorPreview: { __id__: preview },
    hint: { __id__: b.compIdOf(hint, "cc.Label") },
    scroll: { __id__: scroll },
    content: { __id__: content },
    recycleButton: { __id__: recycle.tone },
  });
  return b;
}

//#endregion

for (const build of [buildBag, buildFashion, buildAutoRecycle]) {
  console.log("written", build().finish().path);
}

module.exports = { buildBag, buildFashion, buildAutoRecycle };
