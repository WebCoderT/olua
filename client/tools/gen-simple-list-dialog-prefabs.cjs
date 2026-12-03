#!/usr/bin/env node
/**
 * 「单列表 / 勾选清单」四窗的 prefab 生成器（#1593 批 3a）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `SkillListDialog.prefab`（380×440：技能点行 + 技能滚动列表 + 页脚）
 * - `SkillShortcutSettingDialog.prefab`（370×140：副标题 + 五张键位卡）
 * - `AutoUseDialog.prefab`（520×480：说明行 + 三列勾选清单 + 空态）
 * - `WarehouseDialog.prefab`（600×540：计数行 + 28×11 格滚动网格 + 一键整理）
 *
 * 四个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供；页脚 #1673 已整体退役），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点。#1689 起没有 `editor_preview`：
 * prefab 只留真实静态件，技能列表的滚动框里放一枚 `SkillRow` 实例当静态样板。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/character.ts` 的
 * skillListDialogLayout / skillShortcutSettingDialogLayout、`economy.ts` 的
 * warehouseDialogLayout / autoUseDialogLayout、`tokens.ts` 配色、`sizes.ts` 按钮三档），
 * 本文件只做落盘需要的常量快照（与批 2b / 2c 同一口径）。
 *
 * 用法：node client/tools/gen-simple-list-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, vec3, TOKENS, addNestedShell } = require("./lib/prefab-builder.cjs");
const { SKILL_ROW } = require("./lib/skill-row-parts.cjs");
const { addScrollArea, mountInScrollArea, addDivider, addGlassPanel } = require("./lib/lib-parts.cjs");
const fs = require("fs");
const path = require("path");

const T = TOKENS;

/**
 * 技能行 prefab 的资源引用（#1655）
 *
 * 本体 prefab 的 `SkillListBody.rowPrefab` 要写成 `{__uuid__, __expectedType__}` 这种**资源引用**，
 * 编辑器属性面板才会显示成「一个能点开/跳转的 prefab」（`TabStrip.tabItemPrefab` 同款）。
 * uuid 从 `SkillRow.prefab.meta` **现读**：手抄一份迟早会和 meta 漂开，而错 uuid 在编辑器里
 * 只是一个空槽、运行时才 `rowPrefab 为空`。
 */
const SKILL_ROW_PREFAB_REF = (() => {
  const metaPath = path.join(__dirname, "..", "assets/ui/prefabs/dialogs/SkillRow.prefab.meta");
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  if (!meta.uuid) throw new Error(`${metaPath} 里没有 uuid —— SkillRow.prefab 的 meta 丢了？`);
  return { __uuid__: meta.uuid, __expectedType__: "cc.Prefab" };
})();

//#region SkillListDialog（configs/layout/dialogs/character.ts 的 skillListDialogLayout）
/**
 * 技能列表：技能点行（左标签 + 右数值 + 行底分隔线）+ 技能滚动列表
 *
 * 点行几何来自 layout.points（行中心 y=165、分隔线 y=147）；列表 340×322 中心 (0,-22)。
 * 技能行是数据驱动的（数量与内容来自 role.skills），但**行的结构是真 prefab**
 * （`SkillRow.prefab`，与预览行共用同一份构造）—— 不再是 roundRect 画的示意（#1651）。
 */
function buildSkillList() {
  const b = new PrefabBuilder("SkillListDialog");
  // 稿 07：`.sk` 520×380（技能点行 123 / 分隔线 106 / 列表 478×264 @(0,-39)）
  const W = 520;
  const H = 380;
  /** 技能滚动区（layout.list） */
  const LIST = { width: 478, height: 264, x: 0, y: -39 };
  /** 技能行之间的间距（= 滚动区 Layout 的 spacingY，`createScrollView` 缺省 3） */
  const ROW_SPACING = 3;

  const root = b.node("SkillListDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "技能", eyebrow: "快捷键 · K" });
  // ① 技能点行（左标签 + 右数值）
  const points = b.group("skill_points", root, { x: 0, y: 123, w: 478, h: 22 });
  b.text("skill_points_caption", points, { x: -179, y: 0, w: 120, h: 22, text: "技能点", fontSize: 12, color: T.text[3], hAlign: 0 });
  const value = b.text("skill_points_value", points, { x: 179, y: 0, w: 120, h: 22, text: "0", fontSize: 16, color: T.gold[4], hAlign: 2 });
  // ② 行底分隔线（通栏 = 列表宽）
  addDivider(b, root, { name: "skill_points_rule", x: 0, y: 106, w: 478, h: 1, color: T.line[1] });
  // ③ 技能滚动区（`lib/ScrollArea.prefab` 的实例；#1795）
  //    视口与内容容器只有那一份，行间距走实例 override 打到内部的 Layout
  const scroll = addScrollArea(b, root, { name: "skill_list_scroll", x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height, spacingY: ROW_SPACING });
  // 滚动框里放**一枚**真实行 prefab 实例（#1689）：静态样板，运行时按数据重建。
  // 行挂在滚动区的**内容容器**上（两段 localID），挂实例根不参与 Layout 也不跟着滚。
  mountInScrollArea(b, scroll, () => {
    b.instance(scroll, {
      rel: "ui/prefabs/dialogs/SkillRow.prefab",
      name: "skill_row_sample",
      overrides: [
        // 内容容器顶对齐：首行中心 = 行高一半往下（60 高 → -30）
        { node: "SkillRow", path: ["_lpos"], value: vec3(0, -SKILL_ROW.previewHeight / 2, 0) },
      ],
    });
  });

  b.custom(scriptType("ui/components/dialogs/SkillListBody.ts.meta"), root, {
    pointsValueNode: { __id__: value },
    scroll: { __id__: scroll },
    // #1655：技能行的引用挂在本体上（Inspector 里可见、点开就是 SkillRow.prefab）
    rowPrefab: SKILL_ROW_PREFAB_REF,
  });
  return b;
}

//#endregion

//#region SkillShortcutSettingDialog（character.ts 的 skillShortcutSettingDialogLayout）
/**
 * 快捷键设置：副标题 + 五张键位卡（56×52，间距 10，行中心 -23）
 *
 * 键位数量来自 `configs/role.initialShortcutKeys`（1..5，开局归一成五条），所以卡片是实体节点；
 * Body 仍保留「不够就克隆最后一张」的兜底。卡底板 = GlassPanel（1px 内缩边 + 直角），
 * 选中态改 fill / border 后 repaint（与旧 paintCard 两块填充同值）。
 */
function buildShortcutSetting() {
  const b = new PrefabBuilder("SkillShortcutSettingDialog");
  const W = 370;
  const H = 140;
  /** 键位卡行（layout.optionsRow） */
  const ROW = { width: 328, height: 52, y: -23, spacing: 10, key: { width: 56, height: 52 } };

  const root = b.node("SkillShortcutSettingDialog", null, {});
  b.ui(root, W, H);
  // ⓪ 编辑时可见的完整外壳（#1717）：一枚真的 DialogFrame 嵌套实例，几何 / 标题 / 眉题走 override
  addNestedShell(b, root, { width: W, height: H, title: "技能快捷键" });
  // ① 副标题
  const hint = b.text("skill_shortcut_setting_dialog_hint", root, {
    x: 0,
    y: 15,
    w: ROW.width,
    h: 16,
    text: "选择一个键位，立即生效并关闭",
    fontSize: 11,
    color: T.text[3],
  });
  // ② 五张键位卡（横向 Layout；卡片 = 底板 + 数字 + 技能名）
  const options = b.group("shortcut_key_options", root, { x: 0, y: ROW.y, w: ROW.width, h: ROW.height });
  b.layout(options, { type: "horizontal", resizeMode: 1, spacingX: ROW.spacing });
  const cards = [];
  for (let i = 1; i <= 5; i += 1) {
    const name = `shortcut_key_option_${i}`;
    const card = b.group(name, options, { x: 0, y: 0, w: ROW.key.width, h: ROW.key.height });
    addGlassPanel(b, card, { name: `${name}_plate`, w: ROW.key.width, h: ROW.key.height, radius: 0, fill: T.surface[3], border: T.line[2] });
    b.text(`${name}_num`, card, { x: 0, y: 8, w: ROW.key.width, h: 20, text: `${i}`, fontSize: 16, color: T.text[1] });
    b.text(`${name}_skill`, card, { x: 0, y: -14, w: ROW.key.width - 6, h: 14, text: "空", fontSize: 10, color: T.text[3] });
    cards.push(card);
  }

  b.custom(scriptType("ui/components/dialogs/SkillShortcutSettingBody.ts.meta"), root, {
    hintNode: { __id__: hint },
    options: { __id__: options },
    cards: cards.map((id) => ({ __id__: id })),
  });
  return b;
}

//#endregion

//#region AutoUseDialog（economy.ts 的 autoUseDialogLayout）
/**
 * 自动使用：说明行 + 三列勾选清单（滚动）+ 空态
 *
 * 勾选行是数据驱动的（可使用物品 = 药品 / 货币 / 卷轴，数量由物品总表决定），
 * prefab 里只留滚动视口，格子运行时铺。
 */
function buildAutoUse() {
  const b = new PrefabBuilder("AutoUseDialog");
  const W = 520;
  const H = 420;
  const LIST = { width: 478, height: 276, x: 0, y: -49, padding: 3, rowHeight: 24, rowSpacing: 3, columns: 3, columnGap: 6 };
  const cellWidth = (LIST.width - LIST.padding * 2 - LIST.columnGap * (LIST.columns - 1)) / LIST.columns;

  const root = b.node("AutoUseDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "自动使用", eyebrow: "AUTO · U" });
  // ① 说明行
  const hint = b.text("auto_use_dialog_hint", root, {
    x: 0,
    y: 110,
    w: 478,
    h: 16,
    text: "勾选后：背包里只要有就自动使用（药品血蓝不满才喝）",
    fontSize: 11,
    color: T.text[4],
  });
  // ② 滚动清单（视口 + 顶对齐内容容器；间距 3 / 内距 3，与 createScrollView(rowSpacing, padding) 同款）
  const scroll = b.group("auto_use_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("auto_use_list_content", scroll, {
    x: 0,
    y: LIST.height / 2 - LIST.padding,
    w: LIST.width,
    h: LIST.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: LIST.rowSpacing });
  b.scrollView(scroll, content);
  // ③ 空态（没有可勾选物品时显示；prefab 里默认隐藏）
  const empty = b.text("auto_use_dialog_empty", root, {
    x: 0,
    y: LIST.y,
    w: 400,
    h: 20,
    text: "暂无可自动使用的物品",
    fontSize: 12,
    color: T.text[3],
    active: false,
  });

  b.custom(scriptType("ui/components/dialogs/AutoUseBody.ts.meta"), root, {
    hintNode: { __id__: hint },
    scroll: { __id__: scroll },
    content: { __id__: content },
    emptyTip: { __id__: empty },
  });
  return b;
}

//#endregion

//#region WarehouseDialog（economy.ts 的 warehouseDialogLayout）
/**
 * 仓库：计数行 + 28×11 格滚动网格 + 一键整理
 *
 * 网格是数据驱动的（`WarehouseGridView` 建 28 行 × 11 列），prefab 里只留滚动视口。
 */
function buildWarehouse() {
  const b = new PrefabBuilder("WarehouseDialog");
  const W = 600;
  const H = 460;
  const LIST = { width: 576, height: 321, x: 0, y: -15, padding: 3, rowSpacing: 3 };
  /** 计数行（layout.countLine） */
  const COUNT = { y: 206, leftX: -160, rightX: 160, width: 250, height: 14, fontSize: 11 };
  /** 格子（warehouseGridLayout.cellSize / rowSpacing） */
  const CELL = { size: 50, gap: 2, columns: 11 };

  const root = b.node("WarehouseDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "仓库", eyebrow: "WAREHOUSE · W" });
  // ① 滚动网格（视口 + 顶对齐内容容器；网格在运行时挂到 content 上，才随 ScrollView 滚动）
  const scroll = b.group("warehouse_dialog_scroll", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("warehouse_dialog_scroll_content", scroll, {
    x: 0,
    y: LIST.height / 2 - LIST.padding,
    w: LIST.width,
    h: LIST.height,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: LIST.rowSpacing });
  b.scrollView(scroll, content);
  // ② 底部唯一按钮「一键整理」（ghost 档，118×36，居中 y=-215）
  const tidy = b.toneButton("warehouse_dialog_tidy_button", root, { x: 0, y: -203, w: 118, h: 36, text: "一键整理", fontSize: 12, tone: "ghost" });
  // ③ 计数行两端
  const count = b.text("warehouse_count_label", root, {
    x: COUNT.leftX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "已用 0 / 308 格",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 0,
  });
  const countHint = b.text("warehouse_count_hint", root, {
    x: COUNT.rightX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "右键取出到背包 · 双开背包后右键背包物品存入",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 2,
  });
  b.custom(scriptType("ui/components/dialogs/WarehouseBody.ts.meta"), root, {
    scroll: { __id__: scroll },
    content: { __id__: content },
    tidyButtonNode: { __id__: tidy.node },
    countLabelNode: { __id__: count },
    countHintNode: { __id__: countHint },
  });
  return b;
}

//#endregion

for (const build of [buildSkillList, buildShortcutSetting, buildAutoUse, buildWarehouse]) {
  console.log("written", build().finish().path);
}

module.exports = { buildSkillList, buildShortcutSetting, buildAutoUse, buildWarehouse };
