#!/usr/bin/env node
/**
 * 传送弹窗三件内容件的 prefab 生成器（#1791）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `MapTeleportGroupTitle.prefab` —— 分组标题（容器 + 一行 `TextLabel` 实例）
 * - `MapTeleportGrid.prefab` —— 网格容器（GRID Layout，无子节点）
 * - `MapTeleportCell.prefab` —— 地图格（两态四件：常态 / 锁定态各一套按钮与等级行）
 *
 * 三份都是**共用件**：`MapTeleportDialog.prefab` 的 content 里摆它们的真实例
 * （标题 ×分组数、格子 ×地图数），网格因为要当格子的父容器只能留在 dialog 里当普通节点
 * —— 实例没有 `_children`，不能当容器（见 `lib/map-teleport-parts.cjs` 的文件头）。
 * `MapTeleportBody` 上三条 `@property({type: Prefab})` 字段引用这三份，运行时
 * 「数据里出现了 prefab 还没铺过的分组 / 地图」时用它们现实例化。
 *
 * 节点树不在这里写：三件都走 `lib/map-teleport-parts.cjs`（与 dialog 里的网格节点同一份构造）。
 *
 * 文案是**样板值**（"地图分类" / "地图" / "Lv.1"）：真实文案由 `MapTeleportBody.render()`
 * 写 —— 实例化后「宿主 → 实例 → TextLabel 实例」是两层 override，3.8.7 未验证
 * （`tools/audit-text-label.cjs` 的 ALLOW 注释记着），与 `SkillRow` 同款处理。
 *
 * 生成器**不写 `.meta`**：三份 `.prefab.meta` 是手写的（uuid 就写死在文件里，dialog 生成器
 * 从 meta 现读，见 `gen-shell-dialog-prefabs.cjs` 的 PREFAB_REF）。新建 prefab 时才需要补，
 * 重跑本脚本不会动 meta。
 *
 * 用法：node client/tools/gen-map-teleport-prefabs.cjs
 */
const { PrefabBuilder, scriptType } = require("./lib/prefab-builder.cjs");
const { MAP_TELEPORT, addCellParts, addMapGroupTitleText } = require("./lib/map-teleport-parts.cjs");

/** 分组标题：整行宽 × 20 高，子节点是一行 TextLabel */
function buildGroupTitle() {
  const b = new PrefabBuilder("MapTeleportGroupTitle");
  const root = b.node("MapTeleportGroupTitle", null, {});
  b.ui(root, MAP_TELEPORT.title.width, MAP_TELEPORT.title.height);
  const label = addMapGroupTitleText(b, root, {});
  // 文案收成 props（实例化后宿主改不到内部 TextLabel 的 _string），见组件注释
  b.custom(scriptType("ui/components/dialogs/MapTeleportGroupTitle.ts.meta"), root, {
    label: { __id__: label },
    title: "地图分类",
  });
  return b.finish();
}

/** 网格容器：GRID + 顶对齐，无子节点（格子由宿主摆进来） */
function buildGrid() {
  const b = new PrefabBuilder("MapTeleportGrid");
  const root = b.node("MapTeleportGrid", null, {});
  b.ui(root, MAP_TELEPORT.grid.width, MAP_TELEPORT.grid.height, [0.5, 1]);
  b.layout(root, {
    type: "grid",
    resizeMode: 1,
    spacingX: MAP_TELEPORT.grid.spacingX,
    spacingY: MAP_TELEPORT.grid.spacingY,
    cellWidth: MAP_TELEPORT.cell.width,
    cellHeight: MAP_TELEPORT.cell.height,
  });
  return b.finish();
}

/** 地图格：两态四件（样板文案） */
function buildCell() {
  const b = new PrefabBuilder("MapTeleportCell");
  const root = b.node("MapTeleportCell", null, {});
  b.ui(root, MAP_TELEPORT.cell.width, MAP_TELEPORT.cell.height);
  const parts = addCellParts(b, root, { label: "地图", levelText: "Lv.1" });
  // 两态四件 + 数据 props 都挂到根组件上：弹窗只 override mapName / levelText / locked
  b.custom(scriptType("ui/components/dialogs/MapTeleportCell.ts.meta"), root, {
    button: { __id__: parts.button },
    buttonLocked: { __id__: parts.buttonLocked },
    level: { __id__: parts.level },
    levelLocked: { __id__: parts.levelLocked },
    mapName: "地图",
    levelText: "Lv.1",
    locked: false,
  });
  return b.finish();
}

const outputs = [buildGroupTitle(), buildGrid(), buildCell()];
for (const out of outputs) console.log(`${out.name ?? ""} ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
