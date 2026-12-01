#!/usr/bin/env node
/**
 * 「壳内本体」两窗的 prefab 生成器（#1582 批 2b 之一）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `SettingsDialog.prefab`（设置：460×220，两行动作）
 * - `MapTeleportDialog.prefab`（大陆传送官：600×500，滚动区 + 分组标题 + 网格 + 地图格模板）
 *
 * 与批 2a（`gen-overlay-dialog-prefabs.cjs`，全屏遮罩三窗）的区别：这两个弹窗**有外壳** ——
 * 壳体由 `DialogFrame.prefab` 提供（`createDialog` / `BaseDialog.openFrame` 实例化它），
 * 本 prefab 只承载外壳**里面**的那一层。所以：
 * - 根尺寸 = 弹窗尺寸，子节点坐标以弹窗中心为原点（与旧代码 `dialog.addChild(...)` 同坐标系）；
 * - 根下只有**真实静态件**（设置窗两行动作 / 传送窗滚动区与三份模板）。#1689 起没有
 *   `editor_preview`：外壳由运行时 `createDialog` 建，prefab 里再摆一个壳就是第二份复制。
 *
 * 几何与配色的**唯一来源**是 configs（`configs/layout/dialogs/system.ts` 的
 * settingsDialogLayout、`world.ts` 的 mapTeleportDialogLayout、`tokens.ts` 的配色、
 * `sizes.ts` 的按钮三档），本文件只做落盘需要的常量快照。
 *
 * 用法：node client/tools/gen-shell-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS , addNestedShell} = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** 弹窗外壳缺省尺寸（configs/layout/dialogs/frame.ts 的 dialogFrame.size = 600×500） */
const PANEL_MD = { width: 600, height: 500 };

//#region SettingsDialog（configs/layout/dialogs/system.ts 的 settingsDialogLayout）
/**
 * 设置弹窗：两行动作（每行 = 玻璃底板 + 名称 + 说明 + 行内按钮）
 *
 * 行几何全部来自 layout.rows：行 400×52、中心 x=0、第一行 y=30、第二行 y=-38；
 * 名称列 236 宽左对齐（中心 x=-74）、说明列 248 宽左对齐（中心 x=-68）、按钮 100×32 中心 x=134。
 */
function buildSettings() {
  const b = new PrefabBuilder("SettingsDialog");
  const W = 460;
  const H = 220;
  /** ① 行（金键：常规主动作） */
  const ROWS = [
    {
      node: "settings_select_row",
      y: 30,
      name: "settings_select_name",
      desc: "settings_select_desc",
      button: "settings_select_button",
      nameText: "选择角色",
      descText: "返回选角界面，当前进度已自动保存",
      tone: "gold",
    },
    {
      node: "settings_logout_row",
      y: -38,
      name: "settings_logout_name",
      desc: "settings_logout_desc",
      button: "settings_logout_button",
      nameText: "退出登录",
      descText: "退出当前账号，返回登录页",
      tone: "danger",
    },
  ];

  const root = b.node("SettingsDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "设置", eyebrow: "SETTINGS · ESC" });
  // 外壳 = DialogFrame.prefab 的嵌套实例（底板 / 标题 / 眉题 / 关闭键 / 金线全来自目标 prefab），运行时整块隐藏
  const rows = {};
  for (const row of ROWS) {
    const rowNode = b.group(row.node, root, { x: 0, y: row.y, w: 400, h: 52 });
    // 行底板：HUD 常驻件同款玻璃底（半透明暖褐 + 一圈弱金线；直角，见 layout 调用处的 0）
    b.glassPanel(`${row.node}_plate`, rowNode, { w: 400, h: 52, radius: 0, fill: T.surface.glass, border: T.line[2] });
    const name = b.text(row.name, rowNode, { x: -74, y: 12, w: 236, h: 20, text: row.nameText, fontSize: 14, color: T.text[1], hAlign: 0 });
    const desc = b.text(row.desc, rowNode, { x: -68, y: -11, w: 248, h: 16, text: row.descText, fontSize: 11, color: T.text[3], hAlign: 0 });
    const button = b.toneButton(row.button, rowNode, { x: 134, y: 0, w: 100, h: 32, text: row.nameText, fontSize: 12, tone: row.tone });
    rows[row.node] = { name, desc, button };
  }

  // 根挂 Body 组件：@property 回填（Label 要的是**组件** id，节点 id 类型对不上）
  const select = rows.settings_select_row;
  const logout = rows.settings_logout_row;
  b.custom(scriptType("ui/components/dialogs/SettingsDialogBody.ts.meta"), root, {
    selectNameNode: { __id__: select.name },
    selectDescNode: { __id__: select.desc },
    selectButtonNode: { __id__: select.button.node },
    logoutNameNode: { __id__: logout.name },
    logoutDescNode: { __id__: logout.desc },
    logoutButtonNode: { __id__: logout.button.node },
  });
  return b;
}

//#endregion

//#region MapTeleportDialog（configs/layout/dialogs/world.ts 的 mapTeleportDialogLayout）
/**
 * 大陆传送官：内容全是滚动区里的「分组标题 + 地图格网格」，每格 = 地图按钮 + 下方等级行
 *
 * prefab 里只有三类**模板**（`map_templates` 整块 inactive），运行时按服务端快照克隆：
 * - `map_group_title`（580×20，f14，亮金，居中）
 * - `map_grid`（580×0 顶对齐，`Layout` GRID 20/12，缺省高度自适应）
 * - `map_cell`（123×52）= `map_button`（123×36，中键档，y=+8）+ `map_level`（123×14，f10，y=-19）
 *
 * 模板放进独立的 `map_templates`（inactive）而不是塞进滚动区内容里：内容容器的 `Layout`
 * 只排自己的子节点，模板混在里面会让「克隆出来插哪」变成时序问题；分开以后
 * 内容容器里永远是干净的分组标题 + 网格。
 */
function buildTeleport() {
  const b = new PrefabBuilder("MapTeleportDialog");
  const W = PANEL_MD.width;
  const H = PANEL_MD.height;
  /** 内容视口（layout.content）：580×430，左右各留 10、上下各留 35 */
  const VIEW = { width: 580, height: 430 };
  /** 分组标题（layout.groupTitle）与网格间距（layout.grid） */
  const GROUP_TITLE = { height: 20, fontSize: 14 };
  const GRID = { spacingX: 20, spacingY: 12 };
  /** 地图按钮格（layout.cell）：123×52 = 按钮 36 + 间距 2 + 等级行 14 */
  const CELL = { width: 123, height: 52, levelHeight: 14, levelFontSize: 10 };

  const root = b.node("MapTeleportDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "大陆传送官" });
  // ② 滚动区（Mask + ScrollView；内容顶对齐、纵向 Layout 自适应）
  const scroll = b.group("map_teleport_scroll", root, { x: 0, y: 0, w: VIEW.width, h: VIEW.height });
  const content = b.group("map_teleport_content", scroll, {
    x: 0,
    y: VIEW.height / 2,
    w: VIEW.width,
    h: VIEW.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 16 });
  b.scrollView(scroll, content);

  // ③ 三类模板（整块 inactive；克隆时由 Body 置 active）
  const templates = b.node("map_templates", root, { active: false });
  b.ui(templates, 0, 0);
  const groupTitle = b.text("map_group_title", templates, {
    x: 0,
    y: 0,
    w: VIEW.width,
    h: GROUP_TITLE.height,
    text: "主城",
    fontSize: GROUP_TITLE.fontSize,
    color: T.gold[4],
  });
  const grid = b.group("map_grid", templates, { x: 0, y: 0, w: VIEW.width, h: 0, anchor: [0.5, 1] });
  b.layout(grid, { type: "grid", resizeMode: 1, spacingX: GRID.spacingX, spacingY: GRID.spacingY, cellWidth: CELL.width, cellHeight: CELL.height });
  const cell = b.group("map_cell", templates, { x: 0, y: 0, w: CELL.width, h: CELL.height });
  b.toneButton("map_button", cell, {
    x: 0,
    y: (CELL.height - 36) / 2,
    w: CELL.width,
    h: 36,
    text: "主城",
    fontSize: 14,
    tone: "normal",
  });
  b.text("map_level", cell, {
    x: 0,
    y: -(CELL.height - CELL.levelHeight) / 2,
    w: CELL.width,
    h: CELL.levelHeight,
    text: "不限",
    fontSize: CELL.levelFontSize,
    color: T.text[3],
  });

  // 根挂 Body 组件：@property 回填（六项全是**节点**引用；按钮与等级行由 Body 按契约名字在克隆体里取）
  b.custom(scriptType("ui/components/dialogs/MapTeleportBody.ts.meta"), root, {
    scroll: { __id__: scroll },
    content: { __id__: content },
    groupTitleTemplate: { __id__: groupTitle },
    gridTemplate: { __id__: grid },
    cellTemplate: { __id__: cell },
  });
  return b;
}

//#endregion

console.log("written", buildSettings().finish().path);
console.log("written", buildTeleport().finish().path);

module.exports = { buildSettings, buildTeleport };
