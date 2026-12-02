#!/usr/bin/env node
/**
 * 传送弹窗三件内容件的**唯一构造**（#1791）
 *
 * `MapTeleportGroupTitle` / `MapTeleportGrid` / `MapTeleportCell` 三份 prefab，以及
 * `MapTeleportDialog.prefab` 里 content 下那几个节点，全部走这里 —— 与
 * `lib/skill-row-parts.cjs` 同一口径：同一块界面只写一份构造，两处引用就不会漂
 * （#1651 的教训：两处各写一遍，改一处另一处不跟着变）。
 *
 * ## 为什么网格只能留在 dialog 里当普通节点
 *
 * 嵌套实例的占位节点没有 `_children`（`appendPrefabInstance` 的实现约定，
 * `tools/audit-prefab-nesting.cjs` 按它校验）—— **实例不能当容器**。
 * 所以「网格实例里放格子实例」走不通：content 下的网格是普通节点，格子实例挂在它下面；
 * `MapTeleportGrid.prefab` 自己由 `addMapGrid()` 生成，与 dialog 里的网格节点同一份构造，
 * 它给运行时「数据里出现了 prefab 还没铺过的分组」兜底实例化用。
 *
 * ## 几何（`configs/layout/dialogs/world.ts` 的 mapTeleportDialogLayout）
 *
 * - 视口 580×430，分组标题行高 20（14 号字，金键色）
 * - 网格：格子 123×52、间距 20 / 12、每行 4 个（580 宽 = 4×123 + 3×20 + 余量）
 * - 格子 123×52 = 按钮 36 + 间距 2 + 等级行 14；按钮中心 y=+8、等级行中心 y=-19
 *
 * 这里只做**落盘需要的常量快照**（生成器是 `.cjs`，读不了 TS 的 configs）——
 * 改版式要同时改这里与 `configs/layout/dialogs/world.ts`，守点
 * `client/tools/test-shell-dialog-prefabs.cjs` 会核两边的数值。
 */
const { TOKENS } = require("./prefab-builder.cjs");

const T = TOKENS;

/** 三件内容件的几何与配色（见文件头的推导） */
const MAP_TELEPORT = {
  /** 内容视口（layout.content）：580×430 */
  view: { width: 580, height: 430 },
  /** 分组标题（layout.groupTitle）：整行宽、20 高、14 号、金键色 */
  title: { width: 580, height: 20, fontSize: 14, color: T.gold[4] },
  /** 网格（layout.grid）：整行宽、高度 0 = 按内容自适应（锚点顶对齐） */
  grid: { width: 580, height: 0, spacingX: 20, spacingY: 12 },
  /** 地图格（layout.cell）：123×52 = 按钮 36 + 间距 2 + 等级行 14 */
  cell: {
    width: 123,
    height: 52,
    levelHeight: 14,
    levelFontSize: 10,
    levelColor: T.text[3],
    lockedLevelColor: T.amber,
  },
  /** 格内按钮（layout.cell.button）：与格子同宽、36 高、14 号 */
  button: { width: 123, height: 36, fontSize: 14 },
};

/** 按钮中心相对格子中心（52-36)/2 = 8；等级行中心 (52-14)/2 = 19 → 负 */
const BUTTON_Y = (MAP_TELEPORT.cell.height - MAP_TELEPORT.button.height) / 2;
const LEVEL_Y = -(MAP_TELEPORT.cell.height - MAP_TELEPORT.cell.levelHeight) / 2;

/** 三份 prefab 的节点名（契约：`configs/layout/dialogs/world.ts` 的 mapTeleportDialogPrefab） */
const MAP_TELEPORT_NODES = {
  groupTitle: "map_group_title",
  /** 标题 prefab 里承载文字的子节点（运行时按这个名字取 Label 写文案） */
  groupTitleText: "map_group_title_text",
  grid: "map_grid",
  cell: "map_cell",
  button: "map_button",
  level: "map_level",
  buttonLocked: "map_button_locked",
  levelLocked: "map_level_locked",
};

/** 分组标题里那行字（`MapTeleportGroupTitle.prefab` 的根下就只有它） */
function addMapGroupTitleText(b, parentId, opt = {}) {
  return b.text(MAP_TELEPORT_NODES.groupTitleText, parentId, {
    x: 0,
    y: 0,
    w: MAP_TELEPORT.title.width,
    h: MAP_TELEPORT.title.height,
    // 样板文案：真实分组名由 MapTeleportBody.render() 写（实例化后两层 override 写不进去，
    // 见 tools/audit-text-label.cjs 的 ALLOW 注释）
    text: opt.text ?? "地图分类",
    fontSize: MAP_TELEPORT.title.fontSize,
    color: MAP_TELEPORT.title.color,
  });
}

/** 分组标题：整行文字（容器 + 一行 `TextLabel` 实例；文字是全项目唯一来源） */
function addMapGroupTitle(b, parentId, opt = {}) {
  const node = b.group(opt.name ?? MAP_TELEPORT_NODES.groupTitle, parentId, {
    x: opt.x ?? 0,
    y: opt.y ?? 0,
    w: MAP_TELEPORT.title.width,
    h: MAP_TELEPORT.title.height,
  });
  addMapGroupTitleText(b, node, opt);
  return node;
}

/** 网格：格子容器（GRID + 顶对齐 + 高度按内容自适应） */
function addMapGrid(b, parentId, opt = {}) {
  const node = b.group(opt.name ?? MAP_TELEPORT_NODES.grid, parentId, {
    x: opt.x ?? 0,
    y: opt.y ?? 0,
    w: MAP_TELEPORT.grid.width,
    h: MAP_TELEPORT.grid.height,
    anchor: [0.5, 1],
  });
  b.layout(node, {
    type: "grid",
    resizeMode: 1,
    spacingX: MAP_TELEPORT.grid.spacingX,
    spacingY: MAP_TELEPORT.grid.spacingY,
    cellWidth: MAP_TELEPORT.cell.width,
    cellHeight: MAP_TELEPORT.cell.height,
  });
  return node;
}

/**
 * 地图格：两态四件（常态 / 锁定态各一套按钮 + 等级行）
 *
 * 运行时只切 `active` —— 锁定态不是「代码压暗」，而是 prefab 里预置的 disabled 档按钮
 * 与警告色等级行（#1788）。两态文案写同一份，切回来不用补写。
 */
function addCellParts(b, cell, opt = {}) {
  const label = opt.label ?? "地图";
  const levelText = opt.levelText ?? "Lv.1";
  const button = b.toneButton(MAP_TELEPORT_NODES.button, cell, {
    x: 0,
    y: BUTTON_Y,
    w: MAP_TELEPORT.button.width,
    h: MAP_TELEPORT.button.height,
    text: label,
    fontSize: MAP_TELEPORT.button.fontSize,
    tone: "normal",
    index: 0,
  });
  const level = b.text(MAP_TELEPORT_NODES.level, cell, {
    x: 0,
    y: LEVEL_Y,
    w: MAP_TELEPORT.cell.width,
    h: MAP_TELEPORT.cell.levelHeight,
    text: levelText,
    fontSize: MAP_TELEPORT.cell.levelFontSize,
    color: MAP_TELEPORT.cell.levelColor,
    index: 1,
  });
  const buttonLocked = b.toneButton(MAP_TELEPORT_NODES.buttonLocked, cell, {
    x: 0,
    y: BUTTON_Y,
    w: MAP_TELEPORT.button.width,
    h: MAP_TELEPORT.button.height,
    text: label,
    fontSize: MAP_TELEPORT.button.fontSize,
    tone: "disabled",
    active: false,
    index: 2,
  });
  const levelLocked = b.text(MAP_TELEPORT_NODES.levelLocked, cell, {
    x: 0,
    y: LEVEL_Y,
    w: MAP_TELEPORT.cell.width,
    h: MAP_TELEPORT.cell.levelHeight,
    text: levelText,
    fontSize: MAP_TELEPORT.cell.levelFontSize,
    color: MAP_TELEPORT.cell.lockedLevelColor,
    active: false,
    index: 3,
  });
  // `b.toneButton()` 返回 `{ node }`（占位节点 id），`b.text()` 直接返回 id —— 统一成 id
  return { button: button.node, level, buttonLocked: buttonLocked.node, levelLocked };
}

module.exports = {
  MAP_TELEPORT,
  MAP_TELEPORT_NODES,
  BUTTON_Y,
  LEVEL_Y,
  addMapGroupTitle,
  addMapGroupTitleText,
  addMapGrid,
  addCellParts,
};
