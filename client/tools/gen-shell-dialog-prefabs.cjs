#!/usr/bin/env node
/**
 * 「壳内本体」两窗的 prefab 生成器（#1582 批 2b 之一）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `SettingsDialog.prefab`（设置：460×220，两行动作）
 * - `MapTeleportDialog.prefab`（大陆传送官：600×500，滚动区 + 分组标题 / 网格 / 地图格实例）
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
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, scriptType, TOKENS , addNestedShell} = require("./lib/prefab-builder.cjs");
// #1788：传送弹窗的内容要铺「当前库里真实有哪些图」—— 从配置快照读（与库同源）
const { readMapGroups } = require("./lib/config-seed.cjs");
// #1791：传送弹窗的标题 / 网格 / 格子三件内容件，构造与各自 prefab 共用一份
const { MAP_TELEPORT, addMapGrid } = require("./lib/map-teleport-parts.cjs");

const T = TOKENS;
/** 弹窗外壳缺省尺寸（configs/layout/dialogs/frame.ts 的 dialogFrame.size = 600×500） */
const PANEL_MD = { width: 600, height: 500 };

/**
 * 传送弹窗三件内容件的 prefab（#1791）
 *
 * `rel` 是相对 `client/assets` 的路径，`root` 是目标 prefab 的根节点名 —— 摆实例时
 * `_name` override 打到它身上（`appendPrefabInstance` 按根节点名找 localID）。
 * 三份由 `gen-map-teleport-prefabs.cjs` 生成；这里只引用，不改它们的内容。
 */
const TITLE_PREFAB = { rel: "ui/prefabs/dialogs/MapTeleportGroupTitle.prefab", root: "MapTeleportGroupTitle" };
/** 两份内容件根上的脚本组件类型（文案 / 数据 props 打在它们身上，实例根一层即可） */
const TITLE_COMP = scriptType("ui/components/dialogs/MapTeleportGroupTitle.ts.meta");
const CELL_COMP = scriptType("ui/components/dialogs/MapTeleportCell.ts.meta");
const GRID_PREFAB = { rel: "ui/prefabs/dialogs/MapTeleportGrid.prefab", root: "MapTeleportGrid" };
const CELL_PREFAB = { rel: "ui/prefabs/dialogs/MapTeleportCell.prefab", root: "MapTeleportCell" };

/**
 * 把 prefab 写成**资源引用**（`{__uuid__, __expectedType__}`，#1655 / #1791）
 *
 * 编辑器属性面板只有拿到这种形状才显示成「一个能点开 / 跳转的 prefab」；写字符串路径
 * 只是一个空槽。uuid 从目标 `.prefab.meta` **现读** —— 手抄一份迟早和 meta 漂开，
 * 而错 uuid 在编辑器里看不出来、运行时才变成空字段。
 */
function prefabRef(entry) {
  const metaPath = path.join(__dirname, "..", "assets", `${entry.rel}.meta`);
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  if (!meta.uuid) throw new Error(`${metaPath} 里没有 uuid —— prefab 的 meta 丢了？`);
  return { __uuid__: meta.uuid, __expectedType__: "cc.Prefab" };
}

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
 * ## 内容件是三份共用 prefab（#1791）
 *
 * - `MapTeleportGroupTitle.prefab` → content 里摆实例，名字 override 成 `map_group_title_<type>`
 * - `MapTeleportCell.prefab` → 网格下摆实例，名字 override 成 `map_cell_<mapId>`
 * - `MapTeleportGrid.prefab` → 网格**这一层只能当普通节点**（实例没有 `_children`，不能容纳
 *   格子）。它的构造与网格 prefab 共用 `lib/map-teleport-parts.cjs` 的 `addMapGrid()`，
 *   所以两边不会漂；prefab 那份给运行时「出现新分组」兜底实例化。
 *
 * 三份的 uuid 现读各自 `.prefab.meta` 写进 `MapTeleportBody` 的三个 `@property({type: Prefab})`
 * 字段（#1655 同款）：选中根节点，属性面板上就是三个能点开/跳转的 prefab 槽位。
 *
 * ## prefab 里放的是真实内容（#1788）
 *
 * 分组与地图来自 `server/data/config-sync.sql` 的 `maps` 表（`lib/config-seed.cjs` 现解析）——
 * 打开 prefab 就是一张能看的传送弹窗：3 个分组标题、3 个网格、8 个格子，数与排布都是真的。
 * 运营改完库重导快照后重跑本生成器（先跑 `gen-map-teleport-prefabs.cjs`），prefab 跟着更新。
 *
 * **文案是样板值**：分组名与地图名由 `MapTeleportBody.render()` 运行时写 —— 实例化后
 * 「宿主 → 实例 → TextLabel 实例」是两层 override，3.8.7 未验证（与 `SkillRow` 同款）。
 *
 * 每格两态（常态 / 锁定）各一套按钮与等级行，运行时只切 `active`：
 * - `map_button`（normal 档）+ `map_level`（次要文字色）
 * - `map_button_locked`（disabled 档）+ `map_level_locked`（警告色）
 */
function buildTeleport() {
  const b = new PrefabBuilder("MapTeleportDialog");
  const W = PANEL_MD.width;
  const H = PANEL_MD.height;
  /** 内容视口（layout.content）：580×430，左右各留 10、上下各留 35 */
  const VIEW = MAP_TELEPORT.view;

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

  // ③ 真实内容：按快照的分组与地图铺满（标题与格子是共用 prefab 的实例）
  for (const group of readMapGroups()) {
    if (!group.maps.length) continue;
    const titleName = `map_group_title_${group.type}`;
    b.instance(content, {
      rel: TITLE_PREFAB.rel,
      name: titleName,
      overrides: [
        { node: TITLE_PREFAB.root, path: ["_name"], value: titleName },
        // 文案走组件的 props（实例根一层）—— 实例内部的 TextLabel 是第二层，override 进不去
        { comp: `${TITLE_PREFAB.root}|${TITLE_COMP}`, path: ["title"], value: group.label },
      ],
    });
    const grid = addMapGrid(b, content, { name: `map_grid_${group.type}` });
    for (const map of group.maps) {
      const cellName = `map_cell_${map.id}`;
      b.instance(grid, {
        rel: CELL_PREFAB.rel,
        name: cellName,
        overrides: [
          { node: CELL_PREFAB.root, path: ["_name"], value: cellName },
          // 与服务端一致：0 = 不限等级（文案模板见 world.ts 的 texts.level / texts.unlimited）
          { comp: `${CELL_PREFAB.root}|${CELL_COMP}`, path: ["mapName"], value: map.label },
          { comp: `${CELL_PREFAB.root}|${CELL_COMP}`, path: ["levelText"], value: map.level > 0 ? `Lv.${map.level}` : "不限" },
        ],
      });
    }
  }

  // 根挂 Body 组件：窗口级容器 + 三份内容件 prefab（#1655：字段引用在 Inspector 里可见可跳）
  b.custom(scriptType("ui/components/dialogs/MapTeleportBody.ts.meta"), root, {
    scroll: { __id__: scroll },
    content: { __id__: content },
    groupTitlePrefab: prefabRef(TITLE_PREFAB),
    gridPrefab: prefabRef(GRID_PREFAB),
    cellPrefab: prefabRef(CELL_PREFAB),
  });
  return b;
}

//#endregion

console.log("written", buildSettings().finish().path);
console.log("written", buildTeleport().finish().path);

module.exports = { buildSettings, buildTeleport };
