#!/usr/bin/env node
/**
 * 「任务两窗」prefab 生成器（#1613 批 4a）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `QuestDialog.prefab`（600×540：两页签「进行中 / 可接」+ 任务滚动列表 + 页脚）
 * - `QuestDetailDialog.prefab`（480×560：任务卡滚动列表，**无页脚**）
 *
 * 两个都是**壳内本体**（外壳 / 页脚由 `DialogFrame.prefab` / `DialogFoot.prefab` 提供），
 * 所以根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点，第一子节点是 `editor_preview`
 * （真外壳 + 数据区示意，运行时 `Body.onLoad` 整块隐藏）。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/system.ts` 的
 * questDialogLayout / questDetailDialogLayout、`tokens.ts` 配色），本文件只做落盘需要的
 * 常量快照 —— 与批 2b / 2c / 3a~3d 同一口径，改版面只改 configs 再重跑本脚本。
 *
 * 任务行与详情卡都是**数据驱动**的（数量与内容来自 `QuestStore`），prefab 里只在
 * `editor_preview` 区画几张示意，运行时隐藏。
 *
 * 用法：node client/tools/gen-quest-dialog-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS } = require("./lib/prefab-builder.cjs");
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

  // ① 外壳 + 列表示意（第一子节点，运行时整块隐藏）
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "任 务",
    eyebrow: "冒险",
    foot: { left: "左侧任务追踪整块可点打开本窗", right: "交付奖励由服务端结算", textWidth: 250 },
  });
  const top = LIST.y + LIST.height / 2;
  const previewRows = [
    { name: "烈焰试炼", meta: "进度 2/10", reward: "1200 经验\n80 绑元", action: "交 付", tone: "primary", ready: true },
    { name: "村长的委托", meta: "进度 1/5", reward: "600 经验", action: "", tone: "ghost", ready: false },
    { name: "收集狼皮", meta: "击杀 · 灰狼 ×8", reward: "300 经验", action: "接 取", tone: "ghost", ready: false },
  ];
  previewRows.forEach((row, index) => {
    const cy = top - ROW.height / 2 - index * (ROW.height + ROW.gap);
    // 行本体 = `lib/ListRow.prefab` 的嵌套实例（#1667）：底板 / 三列文字 / ready 态全在
    // 目标 prefab 里，这里只覆盖行数据与**来自 configs** 的列几何。
    // 改 `ListRow.prefab` 的圆角或字号，这份预览跟着变 —— 这就是引用与复制的区别。
    b.instance(preview, {
      rel: LIST_ROW_REL,
      overrides: listRowOverrides({
        name: `preview_quest_row_${index}`,
        x: 0,
        y: cy,
        w: ROW.width,
        h: ROW.height,
        nameText: row.name,
        metaText: row.meta,
        rewardText: row.reward,
        ready: row.ready,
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
    // 动作区（交付 / 接取键、「进行中」角标）**不进 ListRow**（类注释：动作按数据动态挂），
    // 而且嵌套实例的占位节点不能挂 children —— 所以它们是实例的**兄弟**，摆在绝对坐标上。
    if (row.action) {
      b.toneButton(`preview_quest_row_${index}_action`, preview, {
        x: ROW.action.x,
        y: cy,
        w: ROW.action.width,
        h: ROW.action.height,
        text: row.action,
        fontSize: 11,
        tone: row.tone,
      });
    } else {
      // 「进行中」灰角标（稿 .badge--muted：fill 与 border 同色 = 一块均匀淡染）
      b.roundRect(`preview_quest_row_${index}_badge`, preview, {
        x: ROW.action.x,
        y: cy,
        w: 46,
        h: 18,
        fill: T.surface[3],
        radius: 2,
      });
      b.label(`preview_quest_row_${index}_badge_text`, preview, {
        x: ROW.action.x,
        y: cy,
        w: 46,
        h: 18,
        text: "进行中",
        fontSize: 10,
        color: T.text[3],
      });
    }
  });

  // ② 两颗实体页签（prefab 路径由 Body.tabOf 取；旧路径仍走 tab-kit）
  const tabActive = b.tabItem("quest_dialog_tab_active", root, {
    x: TAB.columns[0],
    y: TAB.y,
    w: TAB.width,
    h: TAB.height,
    text: "进行中",
    fontSize: TAB.fontSize,
    activeFill: T.gold[4],
    activeText: T.surface[3],
    idleFill: T.surface[2],
    idleText: T.text[1],
    idleBorder: T.surface[3],
    radius: T.radius.r2,
  });
  const tabAvailable = b.tabItem("quest_dialog_tab_available", root, {
    x: TAB.columns[1],
    y: TAB.y,
    w: TAB.width,
    h: TAB.height,
    text: "可 接",
    fontSize: TAB.fontSize,
    activeFill: T.gold[4],
    activeText: T.surface[3],
    idleFill: T.surface[2],
    idleText: T.text[1],
    idleBorder: T.surface[3],
    radius: T.radius.r2,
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

  // ④ 本体组件（@property 引用全部落在同一份 prefab 里，运行时由 Game 注入的 prefab 实例化）
  b.custom(scriptType("ui/components/dialogs/QuestBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    tabActive: { __id__: tabActive.item },
    tabAvailable: { __id__: tabAvailable.item },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region QuestDetailDialog（configs/layout/dialogs/system.ts 的 questDetailDialogLayout）

/**
 * 任务详情弹窗本体（480×560，页脚由 `DialogFoot.prefab` 提供）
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
  /** 示意卡：描述按两行算（与组件同一套公式） */
  const DESC_LINES = 2;
  const descHeight = DESC_LINES * CARD.descLineHeight;
  const cardHeight =
    CARD.padTop +
    CARD.nameHeight +
    CARD.descGapTop +
    descHeight +
    CARD.descGapBottom +
    CARD.objHeight +
    (CARD.chipMarginTop + CARD.chipHeight) +
    CARD.goGapTop +
    1 +
    CARD.goGapTop +
    CARD.goHeight +
    CARD.padBottom;

  const root = b.node("QuestDetailDialog", null, {});
  b.ui(root, W, H);

  // ① 外壳实例（本窗有页脚：`questDetailDialogLayout.foot` = dialogFootLayout(480×560, 210)）
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "任 务 详 情",
    eyebrow: "任务",
    foot: { left: "「放弃」两步确认 · 3 秒未确认复位", right: "交付奖励由服务端结算", textWidth: 210 },
  });

  // ② 两张示意卡（几何公式与 QuestDetailDialog.createCard 一致）
  const top = LIST.y + LIST.height / 2;
  const cards = [
    { name: "烈焰试炼", badge: "可交付", ready: true, desc: "村长要你去村口看看那团不灭的火。带上足够的补给，回来时把见闻讲给他听。", obj: "击杀 火焰兽", num: "10 / 10", chips: ["1200 经验", "80 绑元"], go: "交付 村长 · 新手村" },
    { name: "村长的委托", badge: "进行中", ready: false, desc: "村长要你替他去一趟药铺。", obj: "拾取 草药", num: "1 / 5", chips: ["600 经验"], go: "交付 村长 · 新手村" },
  ];
  cards.forEach((card, index) => {
    const cy = top - cardHeight / 2 - index * (cardHeight + CARD.gap);
    const node = b.group(`preview_quest_card_${index}`, preview, { x: 0, y: cy, w: CARD.width, h: cardHeight });
    b.roundRect("card_plate", node, {
      w: CARD.width,
      h: cardHeight,
      fill: card.ready ? JADE_FILL : T.surface[1],
      stroke: card.ready ? JADE_BORDER : T.surface[3],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    const cardTop = cardHeight / 2;
    const left = -CARD.width / 2 + CARD.paddingX;
    const headY = cardTop - CARD.padTop - CARD.nameHeight / 2;
    b.label("card_name", node, {
      x: left + CARD.nameWidth / 2,
      y: headY,
      w: CARD.nameWidth,
      h: CARD.nameHeight,
      text: card.name,
      fontSize: 14,
      color: T.gold[5],
      hAlign: 0,
    });
    // 状态角标（跟名称后面：字数×字号 + 16 内距，与组件同一口径）
    const badgeWidth = card.badge.length * 10 + 16;
    b.roundRect("card_badge", node, {
      x: left + CARD.nameWidth + 10 + badgeWidth / 2,
      y: headY,
      w: badgeWidth,
      h: 18,
      fill: card.ready ? JADE_FILL : T.surface[3],
      radius: 2,
    });
    b.label("card_badge_text", node, {
      x: left + CARD.nameWidth + 10 + badgeWidth / 2,
      y: headY,
      w: badgeWidth,
      h: 18,
      text: card.badge,
      fontSize: 10,
      color: card.ready ? JADE : T.text[3],
    });
    b.toneButton("card_abandon", node, {
      x: CARD.width / 2 - CARD.paddingX - 32,
      y: headY,
      w: 64,
      h: 20,
      text: "放 弃",
      fontSize: 10,
      tone: "danger",
    });
    const textWidth = CARD.width - CARD.paddingX * 2;
    const descY = headY - CARD.nameHeight / 2 - CARD.descGapTop - descHeight / 2;
    b.label("card_desc", node, {
      x: left + textWidth / 2,
      y: descY,
      w: textWidth,
      h: descHeight,
      text: card.desc,
      fontSize: CARD.descFontSize,
      color: T.text[2],
      hAlign: 0,
      lineHeight: CARD.descLineHeight,
      wrap: true,
    });
    // 目标行：左侧「目标」+ 值 + 中间进度条 + 右侧进度数
    const objY = descY - descHeight / 2 - CARD.descGapBottom - CARD.objHeight / 2;
    b.label("card_obj_label", node, {
      x: left + 18,
      y: objY,
      w: 36,
      h: CARD.objHeight,
      text: "目标",
      fontSize: CARD.descFontSize,
      color: T.text[3],
      hAlign: 0,
    });
    const objValueWidth = card.obj.length * CARD.descFontSize + 8;
    b.label("card_obj_value", node, {
      x: left + 40 + objValueWidth / 2,
      y: objY,
      w: objValueWidth,
      h: CARD.objHeight,
      text: card.obj,
      fontSize: CARD.descFontSize,
      color: T.text[2],
      hAlign: 0,
    });
    const barLeft = left + 44 + objValueWidth + 8;
    const barRight = CARD.width / 2 - CARD.paddingX - 44;
    const barWidth = Math.max(24, barRight - barLeft);
    b.roundRect("card_bar", node, {
      x: (barLeft + barRight) / 2,
      y: objY,
      w: barWidth,
      h: CARD.barHeight,
      fill: card.ready ? JADE : T.gold[3],
      radius: CARD.barHeight / 2,
    });
    b.label("card_obj_num", node, {
      x: CARD.width / 2 - CARD.paddingX - 18,
      y: objY,
      w: 40,
      h: CARD.objHeight,
      text: card.num,
      fontSize: CARD.descFontSize,
      color: T.text[2],
      hAlign: 2,
    });
    // 奖励 chip 行
    const chipY = objY - CARD.objHeight / 2 - CARD.chipMarginTop - CARD.chipHeight / 2;
    let chipX = left;
    card.chips.forEach((text, chipIndex) => {
      const chipWidth = text.length * 10 + 18;
      b.roundRect(`card_chip_${chipIndex}`, node, {
        x: chipX + chipWidth / 2,
        y: chipY,
        w: chipWidth,
        h: CARD.chipHeight,
        fill: BLACK_30,
        stroke: T.line[1],
        lineWidth: 1,
        radius: 2,
      });
      b.label(`card_chip_text_${chipIndex}`, node, {
        x: chipX + chipWidth / 2,
        y: chipY,
        w: chipWidth,
        h: CARD.chipHeight,
        text,
        fontSize: 10,
        color: T.gold[4],
      });
      chipX += chipWidth + CARD.chipGap;
    });
    // 交付 NPC 行（上 1px 分隔：Graphics 的 1px 描边实机不渲染，用 FillRect）
    const dividerY = cardTop - cardHeight + CARD.padBottom + CARD.goHeight + CARD.goGapTop + 0.5;
    b.fillRect("card_divider", node, { x: 0, y: dividerY, w: CARD.width - CARD.paddingX * 2, h: 1, fill: T.line[1] });
    const goY = dividerY - CARD.goGapTop - CARD.goHeight / 2;
    b.label("card_go", node, {
      x: left + (textWidth - CARD.goButtonWidth - 10) / 2,
      y: goY,
      w: textWidth - CARD.goButtonWidth - 10,
      h: CARD.goHeight,
      text: card.go,
      fontSize: 11,
      color: T.text[3],
      hAlign: 0,
    });
    b.toneButton("card_go_button", node, {
      x: CARD.width / 2 - CARD.paddingX - CARD.goButtonWidth / 2,
      y: goY,
      w: CARD.goButtonWidth,
      h: CARD.goHeight,
      text: "前 往",
      fontSize: 11,
      tone: card.ready ? "primary" : "ghost",
    });
  });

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
    editorPreview: { __id__: preview },
    scroll: { __id__: scroll },
    content: { __id__: content },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildQuestDialog(), buildQuestDetailDialog()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
