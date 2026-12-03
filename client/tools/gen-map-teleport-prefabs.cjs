#!/usr/bin/env node
/**
 * 传送弹窗三件内容件的 prefab 生成器（#1791 → #1793）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `MapTeleportGroupTitle.prefab` —— 分组标题（容器 + 一行 `TextLabel` 实例 + 根组件）
 * - `MapTeleportGrid.prefab` —— 网格容器（GRID Layout + 根组件，持有格子模板引用）
 * - `MapTeleportCell.prefab` —— 地图格（两态四件：常态 / 锁定态各一套按钮与等级行 + 根组件）
 *
 * 三份都是**共用件**：`MapTeleportDialog.prefab` 的 content 里摆它们的真实例
 * （标题 ×分组数、网格 ×分组数），格子实例挂在**网格实例的 `mountedChildren`** 上
 * —— 这样网格的版式（朝向 / 行配置 / 间距 / 单元格）只有本文件生成的这一份，
 * 改一次三组同时变（#1793；实例能挂子节点的机制见 `lib/prefab-builder.cjs` 的
 * `mountChildren()`）。
 *
 * 每份的「行为」在根组件里（`setTitle` / `setCells` / `setData`），宿主只把数据交过去。
 * 节点树不在这里写：三件都走 `lib/map-teleport-parts.cjs`（与 dialog 里的实例同一份登记）。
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
const { PrefabBuilder, scriptType, prefabRef } = require("./lib/prefab-builder.cjs");
const {
  MAP_TELEPORT,
  MAP_TELEPORT_PARTS,
  MAP_TELEPORT_SAMPLE,
  addCellParts,
  addMapGroupTitleText,
} = require("./lib/map-teleport-parts.cjs");

/** 分组标题：整行宽 × 20 高，子节点是一行 TextLabel */
function buildGroupTitle() {
  const b = new PrefabBuilder("MapTeleportGroupTitle");
  const root = b.node("MapTeleportGroupTitle", null, {});
  b.ui(root, MAP_TELEPORT.title.width, MAP_TELEPORT.title.height);
  const label = addMapGroupTitleText(b, root, {});
  // 文案收成 props（实例化后宿主改不到内部 TextLabel 的 _string），见组件注释
  b.custom(scriptType(`${MAP_TELEPORT_PARTS.title.comp}.meta`), root, {
    label: { __id__: label },
    title: "地图分类",
  });
  return b.finish();
}

/** 网格容器：GRID + 顶对齐，根组件持有格子模板（`setCells` 补格子时用） */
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
  // 自带一颗**真实**的样板格子（用户口径：单开网格 prefab 也要看到效果）。
  // 弹窗里这颗就是 `children[0]`、承担第 1 张图（生成器只挂 slice(1)），运行时 `setCells`
  // 从下标 0 起按序填文案，所以不会多出一格、也不会重复。单独打开本 prefab 时它是样板。
  b.instance(root, { rel: MAP_TELEPORT_PARTS.cell.rel, name: MAP_TELEPORT_SAMPLE });
  // 格子模板挂在这里而不是弹窗上：网格自己管「摆好的实例不够时怎么补」
  b.custom(scriptType(`${MAP_TELEPORT_PARTS.grid.comp}.meta`), root, {
    cellPrefab: prefabRef(MAP_TELEPORT_PARTS.cell.rel),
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
  b.custom(scriptType(`${MAP_TELEPORT_PARTS.cell.comp}.meta`), root, {
    button: { __id__: parts.button },
    buttonLocked: { __id__: parts.buttonLocked },
    buttonCurrent: { __id__: parts.buttonCurrent },
    badgeCurrent: { __id__: parts.badgeCurrent },
    level: { __id__: parts.level },
    levelLocked: { __id__: parts.levelLocked },
    mapName: "地图",
    levelText: "Lv.1",
    locked: false,
  });
  return b.finish();
}

// 顺序有意义：网格里要摆一枚 `MapTeleportCell` 实例，读它的 meta 与节点 fileId
const outputs = [buildGroupTitle(), buildCell(), buildGrid()];
for (const out of outputs) console.log(`${out.name ?? ""} ${out.nodes} 节点 / ${out.components} 组件 → ${out.path}`);
