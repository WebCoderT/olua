#!/usr/bin/env node
/**
 * 传送弹窗三件内容件的**唯一构造**（#1791 → #1793）
 *
 * `MapTeleportGroupTitle` / `MapTeleportGrid` / `MapTeleportCell` 三份 prefab，以及
 * `MapTeleportDialog.prefab` 里 content 下那几个节点，全部走这里 —— 与
 * `lib/skill-row-parts.cjs` 同一口径：同一块界面只写一份构造，两处引用就不会漂
 * （#1651 的教训：两处各写一遍，改一处另一处不跟着变）。
 *
 * ## 两段：prefab 本体 + 宿主里的实例
 *
 * - `addMapGroupTitle` / `addMapGrid` / `addCellParts` 造 **prefab 本体**
 *   （`gen-map-teleport-prefabs.cjs` 用）；
 * - `addMapGroupBlock` 造 **dialog 里的内容**：标题实例 + 网格实例 + 挂在网格实例上的
 *   格子实例。三份 prefab 的路径 / 根节点名 / 根组件类型只登记在 `MAP_TELEPORT_PARTS`。
 *
 * ## 网格也是实例（#1793）
 *
 * 早先网格只能当普通节点，理由是「实例没有 `_children`，当不了格子的父容器」。这只对
 * **序列化**成立：引擎的 `cc.PrefabInstance` 本来就带 `mountedChildren`，
 * `applyMountedChildren()` 展开时会把它们 addChild 回实例根（`prefab/utils.ts`）。
 * 所以网格照样是 `MapTeleportGrid.prefab` 的真实例，格子在编辑器里照样看得见 ——
 * 而版式（朝向 / 行配置 / 间距 / 单元格）只有那一份定义：改一次三组同时变。
 *
 * ## 几何快照（#1865 起配置已删，prefab 为准；本文件是生成器的落盘快照）
 *
 * - 视口 580×430，分组标题行高 20（14 号字，金键色）
 * - 网格：格子 123×52、间距 20 / 12、每行 4 个（580 宽 = 4×123 + 3×20 + 余量）
 * - 格子 123×52 = 按钮 36 + 间距 2 + 等级行 14；按钮中心 y=+8、等级行中心 y=-19
 *
 * 这里只做**落盘需要的常量快照**（生成器是 `.cjs`，读不了 TS 的 configs）——
 * 改版式直接改 prefab 与生成器快照，守点
 * `client/tools/test-shell-dialog-prefabs.cjs` 会核两边的数值。
 */
const { TOKENS, scriptType, prefabFileIds, nestedCompFileId } = require("./prefab-builder.cjs");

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
    /** 当前图角标（稿 35：按钮内右侧小字） */
    badgeFontSize: 10,
    badgeColor: T.gold[4],
    badgeWidth: 40,
    badgeHeight: 14,
    badgeRightInset: 6,
  },
  /** 格内按钮（layout.cell.button）：与格子同宽、36 高、14 号 */
  button: { width: 123, height: 36, fontSize: 14 },
};

/** 按钮中心相对格子中心（52-36)/2 = 8；等级行中心 (52-14)/2 = 19 → 负 */
const BUTTON_Y = (MAP_TELEPORT.cell.height - MAP_TELEPORT.button.height) / 2;
const LEVEL_Y = -(MAP_TELEPORT.cell.height - MAP_TELEPORT.cell.levelHeight) / 2;

/** 三份 prefab 的节点名（契约：MapTeleportBody.ts 的 mapTeleportDialogPrefab，#1865 内联） */
/** 网格 prefab 自带的样板格子名（编辑器里一眼能看到真实一格；弹窗里承担第 1 张图） */
const MAP_TELEPORT_SAMPLE = "map_cell_sample";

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
  buttonCurrent: "map_button_current",
  badgeCurrent: "map_current_badge",
};

/**
 * 三份内容件：路径 / 根节点名 / 根组件（**唯一登记处**，生成器与守点都读这里）
 *
 * 根组件是「这枚 prefab 的行为」——`MapTeleportCell.setData()` / `MapTeleportGroupTitle.setTitle()`
 * / `MapTeleportGrid.setCells()`。宿主只按名字拿到实例、把数据交给组件，不碰内部节点。
 */
const MAP_TELEPORT_PARTS = {
  title: {
    rel: "ui/features/map-teleport/MapTeleportGroupTitle.prefab",
    root: "MapTeleportGroupTitle",
    comp: "ui/features/map-teleport/MapTeleportGroupTitle.ts",
  },
  grid: {
    rel: "ui/features/map-teleport/MapTeleportGrid.prefab",
    root: "MapTeleportGrid",
    comp: "ui/features/map-teleport/MapTeleportGrid.ts",
  },
  cell: {
    rel: "ui/features/map-teleport/MapTeleportCell.prefab",
    root: "MapTeleportCell",
    comp: "ui/features/map-teleport/MapTeleportCell.ts",
  },
};

/** 等级行文案（与服务端同口径：0 = 不限等级；模板见 texts.ts 的 map_teleport_* keys（#1865 迁入）） */
const levelTextOf = (level) => (level > 0 ? `Lv.${level}` : "不限");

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
  // 第三态：当前所在地图（稿 35：金键 + 键内「当前」角标，点了只提示不传送）
  const buttonCurrent = b.toneButton(MAP_TELEPORT_NODES.buttonCurrent, cell, {
    x: 0,
    y: BUTTON_Y,
    w: MAP_TELEPORT.button.width,
    h: MAP_TELEPORT.button.height,
    text: label,
    fontSize: MAP_TELEPORT.button.fontSize,
    tone: "gold",
    active: false,
    index: 4,
  });
  const badgeCurrent = b.text(MAP_TELEPORT_NODES.badgeCurrent, cell, {
    x: MAP_TELEPORT.button.width / 2 - MAP_TELEPORT.cell.badgeRightInset - MAP_TELEPORT.cell.badgeWidth / 2,
    y: BUTTON_Y,
    w: MAP_TELEPORT.cell.badgeWidth,
    h: MAP_TELEPORT.cell.badgeHeight,
    text: "当前",
    fontSize: MAP_TELEPORT.cell.badgeFontSize,
    color: MAP_TELEPORT.cell.badgeColor,
    active: false,
    index: 5,
  });
  // `b.toneButton()` 返回 `{ node }`（占位节点 id），`b.text()` 直接返回 id —— 统一成 id
  return {
    button: button.node,
    level,
    buttonLocked: buttonLocked.node,
    levelLocked,
    buttonCurrent: buttonCurrent.node,
    badgeCurrent,
  };
}

//#region 宿主里的实例（dialog 内容区 = 标题实例 + 网格实例 + 挂在网格上的格子实例）

/**
 * 标题实例：名字写在**占位节点**上（`appendPrefabInstance` 的 `name`），文案走组件 props
 *
 * 别把 `_name` 写成 propertyOverride —— 编辑器保存时会把它当非法路径丢掉，连带清空
 * 占位节点的 `_name`，于是「运行时按名取节点」全线失效（#1795 踩过）。
 */
function addMapGroupTitleInstance(b, parentId, group) {
  const name = `${MAP_TELEPORT_NODES.groupTitle}_${group.type}`;
  const part = MAP_TELEPORT_PARTS.title;
  return b.instance(parentId, {
    rel: part.rel,
    name,
    overrides: [{ comp: `${part.root}|${scriptType(`${part.comp}.meta`)}`, path: ["title"], value: group.label }],
  });
}

/** 格子实例：名字在占位节点上 + 两个文案 prop（两态/显隐归 `MapTeleportCell`，运行时切） */
function addMapCellInstance(b, parentId, map) {
  const name = `${MAP_TELEPORT_NODES.cell}_${map.id}`;
  const part = MAP_TELEPORT_PARTS.cell;
  return b.instance(parentId, {
    rel: part.rel,
    name,
    overrides: [
      { comp: `${part.root}|${scriptType(`${part.comp}.meta`)}`, path: ["mapName"], value: map.label },
      { comp: `${part.root}|${scriptType(`${part.comp}.meta`)}`, path: ["levelText"], value: levelTextOf(map.level) },
    ],
  });
}

/**
 * 一个分组在内容区的实物：标题实例 + 网格实例（格子挂在网格实例的 `mountedChildren` 上）
 *
 * 网格是**实例**，所以它的朝向 / 行配置 / 间距 / 单元格只有 `MapTeleportGrid.prefab` 一份；
 * 内容仍然是真的（格子在编辑器里看得见），但容器不再是每个分组各写一遍的普通节点。
 */
function addMapGroupBlock(b, parentId, group) {
  addMapGroupTitleInstance(b, parentId, group);
  const name = `${MAP_TELEPORT_NODES.grid}_${group.type}`;
  const part = MAP_TELEPORT_PARTS.grid;
  // 网格 prefab 自带一颗样板格子（`MapTeleportGrid.prefab` 里的 `map_cell_sample`）：
  // 它承担本组**第 1 张图**，所以这里只额外挂 slice(1) —— 整组格数正好等于快照里的图数，
  // 不多出一格。样板在 prefab 里是「地图 / Lv.1」的样板值，这里按第一张图覆盖掉。
  // 样板是**嵌套实例**（MapTeleportCell 实例），引擎 `generateTargetMap()` 对它按
  // `[PrefabInstance.fileId][节点fileId]` 开子图 —— localID 必须 `[slots, nodes]`；
  // 旧写法 `[实例根 fileId, slots]` 逐段下标取空 → 覆盖静默跳过，首格永远显示样板文案（#1925）。
  const targets = prefabFileIds(part.rel);
  const sampleSlot = targets.slots[MAP_TELEPORT_SAMPLE];
  const [first, ...rest] = group.maps;
  const overrides = [];
  if (first) {
    if (!sampleSlot) {
      throw new Error(`${part.rel} 里找不到样板格子 ${MAP_TELEPORT_SAMPLE} 的位子（重跑 gen-map-teleport-prefabs.cjs）`);
    }
    // 两段 localID（#1927）：第一段 = 样板格 PrefabInstance.fileId，第二段 = **cell 资产里
    // MapTeleportCell 组件自己的 compPrefab fileId** —— mapName/levelText 是组件属性，
    // 打到 cell 根节点上没有这两个键（#1927 之前烘成节点 fileId → 静默跳过，首格停在样板文案）。
    const cellComp = nestedCompFileId(MAP_TELEPORT_PARTS.cell.rel, scriptType("ui/features/map-teleport/MapTeleportCell.ts.meta"));
    const localID = [sampleSlot, cellComp];
    overrides.push({ localID, path: ["mapName"], value: first.label });
    overrides.push({ localID, path: ["levelText"], value: levelTextOf(first.level) });
  }
  const grid = b.instance(parentId, { rel: part.rel, name, overrides });
  b.mountChildren(grid, () => {
    for (const map of rest) addMapCellInstance(b, grid, map);
  });
  return grid;
}

//#endregion

module.exports = {
  MAP_TELEPORT,
  MAP_TELEPORT_SAMPLE,
  MAP_TELEPORT_NODES,
  MAP_TELEPORT_PARTS,
  BUTTON_Y,
  LEVEL_Y,
  levelTextOf,
  addMapGroupTitle,
  addMapGroupTitleText,
  addMapGrid,
  addCellParts,
  addMapGroupTitleInstance,
  addMapCellInstance,
  addMapGroupBlock,
};
