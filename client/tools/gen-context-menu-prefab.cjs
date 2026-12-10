#!/usr/bin/env node
/**
 * 背包物品通用右键菜单 prefab 生成器（#2058 建，#2061 改为行式 + 按行数算高）
 *
 * 生成 `ui/prefabs/dialogs/ContextMenuDialog.prefab`：10 行骨架（MenuRow 实例）
 * + 标题（物品名）/ 数量（×N）/ 底部提示，底板是 `Panel` 零件（渐变 + 1px 细线 + 圆角，
 * **不用 GlassPanel**：玻璃高光与设计稿 38 号 `.ctx-menu` 不是一回事）。
 *
 * ## 为什么烘 10 行
 *
 * 菜单项是「候选全集 10 项、每次只渲染可用项」（见 configs/context-menu.ts）。
 * 骨架烘一份，`ContextMenuBody.apply` 按实际项数隐藏其余行、按 `contextMenuHeight()`
 * 收高度 —— 行少时菜单就矮，不留空白。行坐标公式与 Body 的 `relayout` 同一套；
 * 改几何只改 configs/context-menu.ts，本文件从这里的 G 常量算，守点会比对两者一致。
 *
 * 用法：node client/tools/gen-context-menu-prefab.cjs
 */
const { PrefabBuilder, scriptType, TOKENS } = require("./lib/prefab-builder.cjs");
const { addMenuRow, addPanel } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** 与 configs/context-menu.ts 的 CONTEXT_MENU_GEOMETRY 同值（test-context-menu.cjs 会比对） */
const G = {
  width: 176,
  rowInset: 8,
  rowHeight: 32,
  padY: 8,
  headHeight: 32,
  helpHeight: 28,
  helpGap: 8,
};
const ROWS = 10;
const ROW_W = G.width - G.rowInset * 2;
const HEIGHT = G.padY * 2 + G.headHeight + ROWS * G.rowHeight + G.helpGap + G.helpHeight;

/** 行初始文案（与 configs/context-menu.ts 的 CONTEXT_MENU_LABELS 同值；运行时 Body 会覆盖） */
const ROW_META = [
  { icon: "用", label: "使用", hint: "一次一件" },
  { icon: "批", label: "批量使用", hint: "整格用完" },
  { icon: "穿", label: "穿戴", hint: "替换旧装" },
  { icon: "卸", label: "卸下", hint: "" },
  { icon: "卖", label: "卖出", hint: "找商店" },
  { icon: "弃", label: "丢弃", hint: "需确认" },
  { icon: "拆", label: "拆分", hint: "" },
  { icon: "锁", label: "锁定", hint: "" },
  { icon: "售", label: "寄售", hint: "" },
  { icon: "易", label: "交易", hint: "" },
];

const HEAD_W = G.width - G.rowInset * 2;
const COUNT_W = 44;

const b = new PrefabBuilder("ContextMenuDialog");
const root = b.node("ContextMenuDialog", null, {});
b.ui(root, G.width, HEIGHT);

// 底板：Panel 零件（渐变 + 细线 + 圆角）。关掉铆钉与内高光 —— 那是弹窗/地图板的装饰，
// 菜单要的是设计稿 .ctx-menu 那种干净细框
const panel = addPanel(b, root, {
  name: "ctx_panel",
  x: 0,
  y: 0,
  w: G.width,
  h: HEIGHT,
  plate: {
    showRivet: false,
    innerHighlightColor: T.overlay.transparent,
    radius: T.radius.r2,
    borderWidth: 1,
    borderColor: T.line[3],
  },
});

// 标题：物品名（左）+ 数量（右）；单件时数量由 Body 隐藏
const headY = HEIGHT / 2 - G.padY - G.headHeight / 2;
const title = b.text("ctx_title", root, {
  x: -HEAD_W / 2 + (HEAD_W - COUNT_W) / 2,
  y: headY,
  w: HEAD_W - COUNT_W,
  h: 20,
  text: "物品名称",
  fontSize: 13,
  color: T.gold[4],
  bold: true,
  hAlign: 0, // LEFT
});
const count = b.text("ctx_count", root, {
  x: HEAD_W / 2 - COUNT_W / 2,
  y: headY,
  w: COUNT_W,
  h: 18,
  text: "×1",
  fontSize: 11,
  color: T.text[3],
  hAlign: 2, // RIGHT
});

// 10 行骨架：MenuRow 实例（透明行 + 悬停染色 + 单字图标 + 右侧小字）
const rowNodes = [];
for (let i = 0; i < ROWS; i += 1) {
  const y = HEIGHT / 2 - G.padY - G.headHeight - G.rowHeight / 2 - i * G.rowHeight;
  const meta = ROW_META[i];
  rowNodes.push(
    addMenuRow(b, root, {
      name: `ctx_row_${i + 1}`,
      x: 0,
      y,
      w: ROW_W,
      h: G.rowHeight,
      icon: meta.icon,
      label: meta.label,
      hint: meta.hint,
    }),
  );
}

// 底部提示（点外部 / ESC 关闭）
const help = b.text("ctx_help", root, {
  x: 0,
  y: -HEIGHT / 2 + G.padY + G.helpHeight / 2,
  w: HEAD_W,
  h: 20,
  text: "点菜单外或按 ESC 关闭",
  fontSize: 10,
  color: T.text[4],
  hAlign: 0,
  vAlign: 1,
});

// 根挂 Body：底板 / 标题 / 数量 / 10 行 / 提示
b.custom(scriptType("ui/components/dialogs/ContextMenuBody.ts.meta"), root, {
  panelNode: { __id__: panel },
  titleNode: { __id__: title },
  countNode: { __id__: count },
  itemNodes: rowNodes.map((id) => ({ __id__: id })),
  helpNode: { __id__: help },
});
console.log("written", b.finish().path);
