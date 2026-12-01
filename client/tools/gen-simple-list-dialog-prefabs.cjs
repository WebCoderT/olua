#!/usr/bin/env node
/**
 * 「单列表 / 勾选清单」四窗的 prefab 生成器（#1593 批 3a）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `SkillListDialog.prefab`（380×440：技能点行 + 技能滚动列表 + 页脚）
 * - `SkillShortcutSettingDialog.prefab`（370×140：副标题 + 五张键位卡）
 * - `AutoUseDialog.prefab`（520×480：说明行 + 三列勾选清单 + 空态）
 * - `WarehouseDialog.prefab`（600×540：计数行 + 28×11 格滚动网格 + 一键整理 + 页脚）
 *
 * 四个都是**壳内本体**（外壳 / 页脚由 `DialogFrame.prefab` / `DialogFoot.prefab` 提供），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点，第一子节点是 `editor_preview`
 * （真外壳 + 数据区示意，运行时 Body.onLoad 整块隐藏）。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/character.ts` 的
 * skillListDialogLayout / skillShortcutSettingDialogLayout、`economy.ts` 的
 * warehouseDialogLayout / autoUseDialogLayout、`tokens.ts` 配色、`sizes.ts` 按钮三档），
 * 本文件只做落盘需要的常量快照（与批 2b / 2c 同一口径）。
 *
 * 用法：node client/tools/gen-simple-list-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, vec3, TOKENS } = require("./lib/prefab-builder.cjs");
const { SKILL_ROW } = require("./lib/skill-row-parts.cjs");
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
  const W = 380;
  const H = 440;
  /** 技能滚动区（layout.list） */
  const LIST = { width: 340, height: 322, x: 0, y: -22 };
  /** 技能行之间的间距（= 滚动区 Layout 的 spacingY，`createScrollView` 缺省 3） */
  const ROW_SPACING = 3;

  const root = b.node("SkillListDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "技能",
    eyebrow: "快捷键 · K",
    foot: { left: "悬停看详情 · 点图标设置快捷键", right: "升级消耗技能点", textWidth: 160 },
    // 壳子用 `DialogFrame.prefab` 的嵌套实例（#1659）：编辑器里看到的是真骨架，
    // 改 DialogFrame 这里跟着变；只覆盖尺寸 / 标题 / 眉题
    shellInstance: true,
  });

  // 技能行：三行**真实**的 SkillRow（与 `SkillRow.prefab` 共用 `lib/skill-row-parts.cjs` 的构造）
  // 改前这里画的是 roundRect 假示意、而且带底板 —— 真实运行时的行没有底板，
  // 预览与真实本来就不一致（#1651）。现在打开 prefab 看到的就是运行时那三行的样子。
  // 三行 = `SkillRow.prefab` 的**嵌套实例**（#1659）：只覆盖位置与名字，
  // 行结构 / 文案 / 置灰全在目标 prefab 里 —— 改 `SkillRow.prefab` 三行预览跟着变，
  // 不再靠「两边共用同一个构造脚本」保证同构（那种同构要靠人记得重跑另一个生成器）。
  const top = LIST.y + LIST.height / 2;
  for (let i = 0; i < 3; i += 1) {
    const cy = top - SKILL_ROW.previewHeight / 2 - i * (SKILL_ROW.previewHeight + ROW_SPACING);
    b.instance(preview, {
      rel: "ui/prefabs/dialogs/SkillRow.prefab",
      overrides: [
        { node: "SkillRow", path: ["_name"], value: `preview_skill_row_${i}` },
        { node: "SkillRow", path: ["_lpos"], value: vec3(0, cy, 0) },
      ],
    });
  }

  // ① 技能点行（左标签 + 右数值）
  const points = b.group("skill_points", root, { x: 0, y: 165, w: 340, h: 20 });
  b.label("skill_points_caption", points, { x: -110, y: 0, w: 120, h: 20, text: "技能点", fontSize: 12, color: T.text[3], hAlign: 0 });
  const value = b.label("skill_points_value", points, { x: 110, y: 0, w: 120, h: 20, text: "0", fontSize: 16, color: T.gold[4], hAlign: 2 });
  // ② 行底分隔线（通栏 = 列表宽）
  b.fillRect("skill_points_rule", root, { x: 0, y: 147, w: 340, h: 1, fill: T.line[1] });
  // ③ 技能滚动区（视口 + 顶对齐内容容器；默认间距 3，与 createScrollView 同款）
  const scroll = b.group("skill_list_scroll", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("skill_list_content", scroll, { x: 0, y: LIST.height / 2, w: LIST.width, h: LIST.height, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", resizeMode: 1, spacingY: 3 });
  b.scrollView(scroll, content);

  b.custom(scriptType("ui/components/dialogs/SkillListBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    pointsValue: { __id__: b.compIdOf(value, "cc.Label") },
    scroll: { __id__: scroll },
    listContent: { __id__: content },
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
  const preview = shellPreview(b, root, { width: W, height: H, title: "设置快捷键", eyebrow: "技能 · 键位" });

  // ① 副标题
  const hint = b.label("skill_shortcut_setting_dialog_hint", root, {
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
    b.glassPanel(`${name}_plate`, card, { w: ROW.key.width, h: ROW.key.height, radius: 0, fill: T.surface[3], border: T.line[2] });
    b.label(`${name}_num`, card, { x: 0, y: 8, w: ROW.key.width, h: 20, text: `${i}`, fontSize: 16, color: T.text[1] });
    b.label(`${name}_skill`, card, { x: 0, y: -14, w: ROW.key.width - 6, h: 14, text: "空", fontSize: 10, color: T.text[3] });
    cards.push(card);
  }

  b.custom(scriptType("ui/components/dialogs/SkillShortcutSettingBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    hint: { __id__: b.compIdOf(hint, "cc.Label") },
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
 * editor_preview 画 4 行 × 3 列示意（154×24 一格，列距 6、行距 3）。
 */
function buildAutoUse() {
  const b = new PrefabBuilder("AutoUseDialog");
  const W = 520;
  const H = 480;
  const LIST = { width: 480, height: 330, x: 0, y: 28, padding: 3, rowHeight: 24, rowSpacing: 3, columns: 3, columnGap: 6 };
  const cellWidth = (LIST.width - LIST.padding * 2 - LIST.columnGap * (LIST.columns - 1)) / LIST.columns;

  const root = b.node("AutoUseDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, { width: W, height: H, title: "自动使用", eyebrow: "自动 · 背包" });

  // 勾选网格示意（4 行 × 3 列）：勾选框 + 物品名
  const top = LIST.y + LIST.height / 2 - LIST.padding;
  const names = ["金创药（小）", "魔法药（小）", "回城卷", "金币袋", "经验卷轴", "太阳水", "祝福油", "随机传送卷", "修复油", "金创药（大）", "魔法药（大）", "行会令牌"];
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < LIST.columns; col += 1) {
      const index = row * LIST.columns + col;
      const x = (col - (LIST.columns - 1) / 2) * (cellWidth + LIST.columnGap);
      const y = top - LIST.rowHeight / 2 - row * (LIST.rowHeight + LIST.rowSpacing);
      const cellName = `preview_check_${row}_${col}`;
      const cell = b.group(cellName, preview, { x, y, w: cellWidth, h: LIST.rowHeight });
      b.roundRect(`${cellName}_box`, cell, {
        x: -cellWidth / 2 + 8,
        y: 0,
        w: 14,
        h: 14,
        fill: row === 0 && col === 0 ? T.gold[3] : T.surface[2],
        stroke: T.line[3],
        lineWidth: 1,
        radius: T.radius.r1,
      });
      b.label(`${cellName}_label`, cell, { x: 8, y: 0, w: cellWidth - 24, h: LIST.rowHeight, text: names[index] ?? "物品", fontSize: 12, color: T.text[1], hAlign: 0 });
    }
  }

  // ① 说明行
  const hint = b.label("auto_use_dialog_hint", root, {
    x: 0,
    y: 196,
    w: 480,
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
  const empty = b.label("auto_use_dialog_empty", root, {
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
    editorPreview: { __id__: preview },
    hint: { __id__: b.compIdOf(hint, "cc.Label") },
    scroll: { __id__: scroll },
    content: { __id__: content },
    emptyTip: { __id__: empty },
  });
  return b;
}

//#endregion

//#region WarehouseDialog（economy.ts 的 warehouseDialogLayout）
/**
 * 仓库：计数行 + 28×11 格滚动网格 + 一键整理 + 页脚
 *
 * 网格是数据驱动的（`WarehouseGridView` 建 28 行 × 11 列），editor_preview 画满 7 行 × 11 列
 * （正好填满可视区，看得出「继续往下滚」）。页脚在本窗是**实体**（lineY=-246、textY=-262，
 * 与 dialogFootLayout(600×540, 250) 同值）—— 本窗的页脚本来就由代码手工建，不走 openFrame 的 foot。
 */
function buildWarehouse() {
  const b = new PrefabBuilder("WarehouseDialog");
  const W = 600;
  const H = 540;
  const LIST = { width: 576, height: 368, x: 0, y: 6, padding: 3, rowSpacing: 3 };
  /** 计数行（layout.countLine）与页脚（dialogFootLayout(600×540, 250)） */
  const COUNT = { y: 206, leftX: -160, rightX: 160, width: 250, height: 14, fontSize: 11 };
  // 两端 x = ∓(W/2 - padDialog(20) - textWidth/2) = ∓155（与 dialogFootLayout 同式）
  const FOOT = { lineY: -246, textY: -262, leftX: -155, rightX: 155, width: 250, height: 14 };
  /** 格子（warehouseGridLayout.cellSize / rowSpacing） */
  const CELL = { size: 50, gap: 2, columns: 11 };

  const root = b.node("WarehouseDialog", null, {});
  b.ui(root, W, H);
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "仓库",
    eyebrow: "仓库管理员",
    foot: { left: "28 × 11 = 308 格 · 向下滚动查看", right: "绑定与掉落溯源跟着物品走", textWidth: FOOT.width },
  });

  // 网格示意：7 行 × 11 列（正好填满视口），空格只有 1px 弱金线
  const top = LIST.y + LIST.height / 2 - LIST.padding;
  for (let row = 0; row < 7; row += 1) {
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
  const tidy = b.toneButton("warehouse_dialog_tidy_button", root, { x: 0, y: -215, w: 118, h: 36, text: "一键整理", fontSize: 12, tone: "ghost" });
  // ③ 计数行两端
  const count = b.label("warehouse_count_label", root, {
    x: COUNT.leftX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "已用 0 / 308 格",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 0,
  });
  const countHint = b.label("warehouse_count_hint", root, {
    x: COUNT.rightX,
    y: COUNT.y,
    w: COUNT.width,
    h: COUNT.height,
    text: "右键取出到背包 · 双开背包后右键背包物品存入",
    fontSize: COUNT.fontSize,
    color: T.text[4],
    hAlign: 2,
  });
  // ④ 页脚（实体：线 + 两端小字，几何烘进 prefab）
  const foot = b.group("warehouse_foot", root, { x: 0, y: 0, w: FOOT.width, h: FOOT.height });
  const rule = b.fillRect("Rule", foot, { x: 0, y: FOOT.lineY, w: FOOT.width, h: 1, fill: T.line[1] });
  const footLeft = b.label("Left", foot, {
    x: FOOT.leftX,
    y: FOOT.textY,
    w: FOOT.width,
    h: FOOT.height,
    text: "28 × 11 = 308 格 · 向下滚动查看",
    fontSize: 11,
    color: T.text[4],
    hAlign: 0,
  });
  const footRight = b.label("Right", foot, {
    x: FOOT.rightX,
    y: FOOT.textY,
    w: FOOT.width,
    h: FOOT.height,
    text: "绑定与掉落溯源跟着物品走",
    fontSize: 11,
    color: T.text[4],
    hAlign: 2,
  });
  const footComp = b.custom(scriptType("ui/components/dialogs/DialogFoot.ts.meta"), foot, {
    rule: { __id__: rule },
    leftLabel: { __id__: b.compIdOf(footLeft, "cc.Label") },
    rightLabel: { __id__: b.compIdOf(footRight, "cc.Label") },
  });

  b.custom(scriptType("ui/components/dialogs/WarehouseBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    scroll: { __id__: scroll },
    content: { __id__: content },
    tidyButton: { __id__: tidy.tone },
    countLabel: { __id__: b.compIdOf(count, "cc.Label") },
    countHint: { __id__: b.compIdOf(countHint, "cc.Label") },
    foot: { __id__: footComp },
  });
  return b;
}

//#endregion

for (const build of [buildSkillList, buildShortcutSetting, buildAutoUse, buildWarehouse]) {
  console.log("written", build().finish().path);
}

module.exports = { buildSkillList, buildShortcutSetting, buildAutoUse, buildWarehouse };
