#!/usr/bin/env node
/**
 * 「任务两窗」prefab 生成器（#1613 批 4a）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `QuestDialog.prefab`（600×540：两页签「进行中 / 可接」+ 任务滚动列表 + 页脚）
 * - `QuestDetailDialog.prefab`（480×560：任务卡滚动列表）
 *
 * 两个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供；页脚 #1673 已整体退役），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点。#1689 起没有 `editor_preview`。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/system.ts` 的
 * questDialogLayout / questDetailDialogLayout、`tokens.ts` 配色），本文件只做落盘需要的
 * 常量快照 —— 与批 2b / 2c / 3a~3d 同一口径，改版面只改 configs 再重跑本脚本。
 *
 * 任务行与详情卡都是**数据驱动**的（数量与内容来自 `QuestStore`）：任务窗滚动框里放一枚
 * `ListRow` 实例当静态样板，详情卡没有 prefab，详情窗滚动框留空。
 *
 * 用法：node client/tools/gen-quest-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS , addNestedShell} = require("./lib/prefab-builder.cjs");
const { addTabBar } = require("./lib/tab-bar-part.cjs");
const { LIST_ROW_REL, listRowOverrides } = require("./lib/prefab-content.cjs");

const T = TOKENS;
/** 玉色（可交付行 / 进度条填充；`tokens.ts` 的 jade 族，本生成器只用到两个档） */
const JADE = { __type__: "cc.Color", r: 111, g: 191, b: 142, a: 255 };
const JADE_FILL = { __type__: "cc.Color", r: 111, g: 191, b: 142, a: 26 };
const JADE_BORDER = { __type__: "cc.Color", r: 111, g: 191, b: 142, a: 115 };
const BLACK_45 = { __type__: "cc.Color", r: 0, g: 0, b: 0, a: 115 };
const BLACK_30 = { __type__: "cc.Color", r: 0, g: 0, b: 0, a: 77 };

//#region QuestDialog（configs/layout/dialogs/system.ts 的 questDialogLayout）

/**
 * 任务弹窗本体（600×540）
 *
 * 页签是两颗**实体 `TabItem`**（摆位 = layout.tabs.columns / y，尺寸 = layout.tabs.size），
 * 列表体是 Mask + ScrollView + 顶对齐纵向 Layout 的内容容器（口径 = `UiHelper.createScrollView`：
 * 间距缺省 3、内容容器 y = 视口半高）。
 */
function buildQuestDialog() {
  const b = new PrefabBuilder("QuestDialog");
  const W = 600;
  const H = 540;
  /** 列表视口（layout.list：556×396 中心 (0,-17)） */
  const LIST = { width: 556, height: 396, x: 0, y: -17 };
  /** 任务行（layout.row：552×64，行距 = createScrollView 缺省 3） */
  const ROW = {
    width: 552,
    height: 64,
    gap: 3,
    name: { x: -110, y: 12, width: 300, height: 20 },
    meta: { x: -110, y: -12, width: 300, height: 18 },
    reward: { x: 121, width: 130, height: 34 },
    action: { x: 230, width: 64, height: 24 },
  };
  /** 页签（layout.tabs：96×32、y 209、两枚中心 -51 / 51） */
  const TAB = { width: 96, height: 32, y: 209, columns: [-51, 51], fontSize: 14 };

  const root = b.node("QuestDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "任 务", eyebrow: "QUEST · Q" });

  // ② 页签条（#1681：一条 `TabBar.prefab` 实例装下两颗页签；款式统一取邮件窗基准）
  const tabBar = addTabBar(b, root, {
    name: "quest_dialog_tabs",
    x: 0,
    y: TAB.y,
    itemWidth: TAB.width,
    itemHeight: TAB.height,
    gap: TAB.columns[1] - TAB.columns[0] - TAB.width,
    fontSize: TAB.fontSize,
  });

  // ③ 任务列表（视口 + 顶对齐内容容器）
  const scroll = b.group("quest_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("quest_list_content", scroll, {
    x: 0,
    y: LIST.height / 2,
    w: LIST.width,
    h: 0,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", spacingY: ROW.gap, resizeMode: 1 });
  b.scrollView(scroll, content);
  // 滚动框里放**一枚**真实行 prefab 实例（#1689）：静态样板，运行时 clearChildren 后按数据重建
  b.instance(content, {
    rel: LIST_ROW_REL,
    overrides: listRowOverrides({
      name: "quest_row_sample",
      x: 0,
      y: -ROW.height / 2,
      w: ROW.width,
      h: ROW.height,
      nameText: "任务名",
      metaText: "进度 0/1",
      rewardText: "0 经验",
      ready: false,
      geom: {
        nameX: ROW.name.x,
        nameY: ROW.name.y,
        metaY: ROW.meta.y,
        nameWidth: ROW.name.width,
        metaWidth: ROW.meta.width,
        rewardX: ROW.reward.x,
        rewardWidth: ROW.reward.width,
        rewardHeight: ROW.reward.height,
        nameFontSize: 14,
        textFontSize: 11,
        rewardFontSize: 10,
        radius: T.radius.r2,
      },
    }),
  });

  // ④ 本体组件（@property 引用全部落在同一份 prefab 里，运行时由 Game 注入的 prefab 实例化）
  b.custom(scriptType("ui/components/dialogs/QuestBody.ts.meta"), root, {
    tabBarNode: { __id__: tabBar },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region QuestDetailDialog（configs/layout/dialogs/system.ts 的 questDetailDialogLayout）

/**
 * 任务详情弹窗本体（480×560，外壳由 `DialogFrame.prefab` 提供）
 *
 * 只有一块列表体（444×420 中心 (0,-10)）。详情卡高度按描述行数算（组件里现算），
 * 所以 prefab 里两张示意卡是**固定高度**的样本，运行时一律由代码重建到 content 里。
 */
function buildQuestDetailDialog() {
  const b = new PrefabBuilder("QuestDetailDialog");
  const W = 480;
  const H = 560;
  /** 列表视口（layout.list：444×420 中心 (0,-10)） */
  const LIST = { width: 444, height: 420, x: 0, y: -10 };
  /** 详情卡（layout.card：宽 440、内距 14、段距与字号见 configs） */
  const CARD = {
    width: 440,
    paddingX: 14,
    padTop: 12,
    padBottom: 10,
    nameWidth: 250,
    nameHeight: 20,
    descFontSize: 11,
    descLineHeight: 19,
    descGapTop: 6,
    descGapBottom: 8,
    objHeight: 20,
    barHeight: 6,
    chipHeight: 20,
    chipGap: 6,
    chipMarginTop: 8,
    goGapTop: 8,
    goHeight: 24,
    goButtonWidth: 64,
    gap: 3,
  };
  const root = b.node("QuestDetailDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "任 务 详 情", eyebrow: "QUEST · D" });

  // ③ 任务卡列表（视口 + 顶对齐内容容器）
  const scroll = b.group("quest_detail_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("quest_detail_list_content", scroll, {
    x: 0,
    y: LIST.height / 2,
    w: LIST.width,
    h: 0,
    anchor: [0.5, 1],
  });
  b.layout(content, { type: "vertical", spacingY: CARD.gap, resizeMode: 1 });
  b.scrollView(scroll, content);

  // ④ 本体组件（本窗无页脚：只有外壳实例 + 列表）
  b.custom(scriptType("ui/components/dialogs/QuestDetailBody.ts.meta"), root, {
    scroll: { __id__: scroll },
    content: { __id__: content },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildQuestDialog(), buildQuestDetailDialog()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
