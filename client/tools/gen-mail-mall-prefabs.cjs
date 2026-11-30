#!/usr/bin/env node
/**
 * 「邮件窗 + 商城窗」prefab 生成器（#1627 批 4d）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `MailDialog.prefab`（600×450：小结 / 一键领取 / 公告入口 + 五枚频道页签（带未读角标）
 *   + 邮件滚动列表）
 * - `MallDialog.prefab`（850×540：绑定元宝胶囊 + 分类页签容器 + 卡片区 + 空态提示 + 分页五件）
 *
 * **两窗都带页脚**（`mailDialogLayout.foot = dialogFootLayout(600×450, 250)`、
 * `mallDialogLayout.foot = dialogFootLayout(850×540)`），所以 `shellPreview` 都传 foot，
 * prefab 里也该有 `preview_foot_rule / _left / _right` —— 与 4c（社交 / 帮会，无页脚）
 * 的反向断言正好相反，守点按窗各自钉住。
 *
 * 两窗都是**壳内本体**：根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点、第一子节点是
 * `editor_preview`（真外壳 + 内容示意），运行时 `Body.onLoad` 整块隐藏。外壳仍由
 * `GameUiHelper.createDialog` 运行时建（`DialogFrame.prefab`），本 prefab 只管壳内。
 *
 * ## 什么进了 prefab、什么没进
 *
 * | 进了 | 理由 |
 * | --- | --- |
 * | 小结 / 两枚抬头键 / 五枚频道页签 + 角标 / 邮件列表视口 | 数量固定，全由 configs 定 |
 * | 余额胶囊 / 分页五件 / 空态提示 / 卡片区容器 / 页签容器 | 数量固定或纯容器 |
 *
 * | 没进 | 理由 |
 * | --- | --- |
 * | 邮件行 | 行数随数据变（`MailStore.visible()`），一行五件全部由 `createRow` 现建 |
 * | 商城分类页签 | 分类数由运营在管理端增删（`getMallCategories()`） |
 * | 商品卡片 | 每页整批销毁重建（分页的意义），任何时刻只有一页的节点 |
 *
 * 没进 prefab 的那三样在 `editor_preview` 里各画几件示意，编辑器打开就是完整界面。
 *
 * ## 角标必须换载体
 *
 * 旧 `MailDialog.createDot` 是 `graphics.circle + fill` 现画的 —— 代码 Graphics 现画的
 * 东西烘进 prefab 必然消失（引擎坑，见 `FillCircle` / `RoundRect` 一族的存在理由）。
 * 所以角标 = `FillCircle` + Label，显隐与数字走 `MailBody.setDot()`。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/mail.ts` 的 mailDialogLayout、
 * `dialogs/economy.ts` 的 mallDialogLayout、`tokens.ts` 配色），生成器里不另调数值。
 *
 * 用法：node client/tools/gen-mail-mall-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS, color } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** `text.onEmber`（金/朱底上的亮字，tokens.ts 里的第 92 行；TOKENS 快照未收，按值抄） */
const ON_EMBER = color(255, 246, 232);
/** 页脚两端文案（`configs/mail.ts` 的 mailFootTexts、`configs/texts.ts` 的 mall_foot_*） */
const MAIL_FOOT = { left: "点行即标已读 · 未领附件就删除会二次提醒", right: "一键领取只作用于当前频道" };
const MALL_FOOT = { left: "购买直接扣绑定元宝 · 服务端权威扣款", right: "等级 / 售罄 / 买满 自动置灰" };
/** 滚动区行距（`GameUiHelper.createScrollView` 缺省 3；邮件行距走 `layout.row.gap` = 6） */
const GAP = 3;

/**
 * 一块滚动列表：视口（Mask + ScrollView）+ 顶对齐内容容器
 *
 * 内容容器 y = 视口半高（`createScrollView` 的 padding 缺省 0），锚点 (0.5, 1)，
 * 行高在 Layout 里现量 —— 与旧工厂逐字一致。
 *
 * @param geo.spacingY 行距（缺省 3；邮件列表给 `layout.row.gap`）
 */
function scrollList(b, parent, name, geo) {
  const scroll = b.group(name, parent, { x: geo.x, y: geo.y, w: geo.width, h: geo.height });
  const content = b.group(`${name}_content`, scroll, { x: 0, y: geo.height / 2, w: geo.width, h: 0, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", spacingY: geo.spacingY ?? GAP, resizeMode: 1 });
  b.scrollView(scroll, content);
  return { scroll, content };
}

//#region MailDialog（configs/layout/dialogs/mail.ts 的 mailDialogLayout）

/**
 * 邮件窗本体（600×450）
 *
 * 纵向五段（layout 注释）：小结行（169）→ 频道页签（135）→ 列表（中心 -22，268 高）
 * → 页脚线（-201）。页签五枚按 `mailChannels` 顺序横排：84 宽 + 4 间距 → 总宽 436，
 * 居中后 x = −176 / −88 / 0 / 88 / 176。
 */
function buildMailDialog() {
  const b = new PrefabBuilder("MailDialog");
  const W = 600;
  const H = 450;

  /** 小结（layout.summary） */
  const SUMMARY = { x: -160, y: 169, width: 240, height: 22, fontSize: 12 };
  /** 一键领取（layout.claimAll）/ 公告入口（layout.announcement） */
  const CLAIM = { x: 156, y: 169, width: 88, height: 28, fontSize: 12 };
  const ANNOUNCE = { x: 244, y: 169, width: 72, height: 28, fontSize: 12 };
  /**
   * 频道页签（layout.tabs）：宽 84 + gap 4 → 步长 88，五枚居中
   *
   * 两态配色取 `layout.tabs` 的五个字段（fill / activeFill / textColor / activeTextColor），
   * `TabItem` 自己画（旧代码是 `Graphics.roundRect + fill` 现画）。
   */
  const TAB = {
    y: 135,
    width: 84,
    height: 26,
    step: 88,
    columns: [-176, -88, 0, 88, 176],
    keys: ["all", "system", "reward", "social", "combat"],
    texts: ["全 部", "系 统", "奖 励", "社 交", "战 斗"],
    /** 编辑器示意：前两枚挂角标，后三枚隐藏（运行时 setDot 全权控制） */
    demoDots: ["2", "1", null, null, null],
    fontSize: 12,
  };
  /** 未读角标（layout.tabs.dot*）：r=8 的朱红圆 + 10 号亮字，偏移 (14,10) 贴页签右上 */
  const DOT = { radius: 8, offsetX: 14, offsetY: 10, fontSize: 10 };
  /** 邮件列表（layout.list：556×268 中心 -22；行距走 layout.row.gap = 6） */
  const LIST = { x: 0, y: -22, width: 556, height: 268, spacingY: 6 };
  /**
   * 邮件行示意（layout.row：552×62、间距 6、未读点 + 标题/摘要 + 来源时间 + 两枚键）
   *
   * 行是数据驱动的（`MailStore.visible()`），prefab 里只在 editor_preview 画三行 ——
   * 顶行中心 81 = 列表顶 112 − 行高一半 31。
   */
  const ROW = {
    width: 552,
    height: 62,
    centers: [81, 13, -55],
    flag: { x: -260, size: 7 },
    title: { x: -82, y: 14, width: 330, height: 20, fontSize: 13 },
    desc: { x: -82, y: -8, width: 330, height: 16, fontSize: 11 },
    meta: { x: 140, y: 8.5, width: 100, height: 17, fontSize: 10 },
    action: { x: 232, y: 12, width: 64, height: 22 },
    remove: { x: 232, y: -14, width: 64, height: 20 },
  };
  /** 三行示意内容（未读 / 未读 / 已读：底色与描边跟着分） */
  const DEMO = [
    { title: "系统维护公告", desc: "今晚 23:00 起停服维护约 30 分钟", kind: "系统", time: "11-30 14:22", read: false, claim: "领 取" },
    { title: "成就达成：初入江湖", desc: "绑定元宝 ×200 · 金创药 ×3", kind: "成就", time: "11-30 09:05", read: false, claim: "领 取" },
    { title: "好友 小满 的留言", desc: "晚上一起打沃玛教主？", kind: "社交", time: "11-29 21:40", read: true, claim: "已领" },
  ];

  const root = b.node("MailDialog", null, {});
  b.ui(root, W, H);

  // ① 外壳示意（本窗有页脚 → 传 foot，textWidth 取 dialogFootLayout 的第二参数 250）
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "消 息",
    eyebrow: "信 箱",
    foot: { textWidth: 250, left: MAIL_FOOT.left, right: MAIL_FOOT.right },
  });

  // ② 三行邮件示意（只画在 preview 里：真列表视口是空容器，会透出底下的示意）
  DEMO.forEach((row, index) => {
    const cy = ROW.centers[index];
    const name = `preview_row_${index}`;
    const plate = b.roundRect(name, preview, {
      x: 0,
      y: cy,
      w: ROW.width,
      h: ROW.height,
      fill: row.read ? T.surface[2] : T.surface[3],
      stroke: row.read ? T.line[1] : T.line[3],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    b.fillCircle("preview_row_flag", plate, {
      x: row.read ? ROW.flag.x : ROW.flag.x,
      y: 0,
      w: ROW.flag.size,
      h: ROW.flag.size,
      fill: row.read ? T.line[1] : T.gold[4],
    });
    b.label("preview_row_title", plate, {
      x: ROW.title.x,
      y: ROW.title.y,
      w: ROW.title.width,
      h: ROW.title.height,
      text: row.title,
      fontSize: ROW.title.fontSize,
      color: row.read ? T.text[2] : T.gold[5],
      hAlign: 0,
    });
    b.label("preview_row_desc", plate, {
      x: ROW.desc.x,
      y: ROW.desc.y,
      w: ROW.desc.width,
      h: ROW.desc.height,
      text: row.desc,
      fontSize: ROW.desc.fontSize,
      color: T.text[3],
      hAlign: 0,
    });
    b.label("preview_row_meta_kind", plate, {
      x: ROW.meta.x,
      y: ROW.meta.y,
      w: ROW.meta.width,
      h: ROW.meta.height,
      text: row.kind,
      fontSize: ROW.meta.fontSize,
      color: T.text[4],
      hAlign: 2,
    });
    b.label("preview_row_meta_time", plate, {
      x: ROW.meta.x,
      y: -ROW.meta.y,
      w: ROW.meta.width,
      h: ROW.meta.height,
      text: row.time,
      fontSize: ROW.meta.fontSize,
      color: T.text[4],
      hAlign: 2,
    });
    const action = b.roundRect("preview_row_action", plate, {
      x: ROW.action.x,
      y: ROW.action.y,
      w: ROW.action.width,
      h: ROW.action.height,
      fill: row.read ? T.surface[4] : color(53, 112, 79),
      lineWidth: 0,
      radius: T.radius.r1,
    });
    b.label("preview_row_action_label", action, {
      x: 0,
      y: 0,
      w: ROW.action.width,
      h: ROW.action.height,
      text: row.claim,
      fontSize: 10,
      color: row.read ? T.text[4] : ON_EMBER,
    });
    const remove = b.roundRect("preview_row_remove", plate, {
      x: ROW.remove.x,
      y: ROW.remove.y,
      w: ROW.remove.width,
      h: ROW.remove.height,
      fill: T.surface[3],
      lineWidth: 0,
      radius: T.radius.r1,
    });
    b.label("preview_row_remove_label", remove, {
      x: 0,
      y: 0,
      w: ROW.remove.width,
      h: ROW.remove.height,
      text: "删 除",
      fontSize: 10,
      color: T.text[2],
    });
  });

  // ③ 顶部小结 + 两枚抬头键（实体件；小结居中于靠左的 240 宽块，与 `createLabel` 缺省一致）
  //
  // 两颗键用 `TabItem`（两态底板）而不是 `ToneButton`：旧代码是 `Graphics.roundRect + fill`
  // 手拼的「整块填色 + 居中字」，`TabItem` 的 active / idle 两态正是这个画法（无亮带、无描边）；
  // `ToneButton` 会带上半亮带与 1px 边框，一换就与原稿不是同一颗键。
  const summary = b.label("mail_summary", root, {
    x: SUMMARY.x,
    y: SUMMARY.y,
    w: SUMMARY.width,
    h: SUMMARY.height,
    text: "未读 2 · 待领 1",
    fontSize: SUMMARY.fontSize,
    color: T.text[3],
  });
  const claimAll = b.tabItem("mail_claim_all", root, {
    x: CLAIM.x,
    y: CLAIM.y,
    w: CLAIM.width,
    h: CLAIM.height,
    text: "一键领取",
    fontSize: CLAIM.fontSize,
    // 可点 = 实心金底深字（layout.claimAll.fill / textColor）；置灰 = 暗底灰字（disabledFill / disabledTextColor）
    activeFill: T.gold[2],
    activeText: T.text.onGold,
    idleFill: T.surface[4],
    idleText: T.text[4],
    // 原件没有边框：idle 态的「内缩 1px 边框」与底同色，看起来就是纯色块
    idleBorder: T.surface[4],
    radius: T.radius.r2,
  });
  const announcement = b.tabItem("mail_announcement", root, {
    x: ANNOUNCE.x,
    y: ANNOUNCE.y,
    w: ANNOUNCE.width,
    h: ANNOUNCE.height,
    text: "公 告",
    fontSize: ANNOUNCE.fontSize,
    // 恒可用（公告入口一直在）：两态同色同字，Body 不用碰它
    activeFill: T.surface[3],
    activeText: T.text[2],
    idleFill: T.surface[3],
    idleText: T.text[2],
    idleBorder: T.surface[3],
    radius: T.radius.r2,
  });

  // ④ 五枚频道页签（实体 TabItem；未读角标是它的子节点，偏移贴右上）
  const tabs = TAB.keys.map((key, index) => {
    const item = b.tabItem(`mail_tab_${key}`, root, {
      x: TAB.columns[index],
      y: TAB.y,
      w: TAB.width,
      h: TAB.height,
      text: TAB.texts[index],
      fontSize: TAB.fontSize,
      activeFill: T.gold[3],
      activeText: T.text.onGold,
      idleFill: T.surface[2],
      idleText: T.text[3],
      idleBorder: T.line[1],
      radius: T.radius.r2,
    });
    const demo = TAB.demoDots[index];
    const dot = b.fillCircle(`mail_tab_dot_${key}`, item.node, {
      x: DOT.offsetX,
      y: DOT.offsetY,
      w: DOT.radius * 2,
      h: DOT.radius * 2,
      fill: T.ember[2],
      active: demo !== null,
    });
    const dotLabel = b.label(`mail_tab_dot_label_${key}`, dot, {
      x: 0,
      y: 0,
      w: DOT.radius * 2,
      h: DOT.radius * 2,
      text: demo ?? "",
      fontSize: DOT.fontSize,
      color: ON_EMBER,
    });
    return { ...item, dot, dotLabel: b.compIdOf(dotLabel, "cc.Label") };
  });

  // ⑤ 邮件列表（视口 + 顶对齐内容容器；行运行时挂 content）
  const list = scrollList(b, root, "mail_list", LIST);

  b.custom(scriptType("ui/components/dialogs/MailBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    summary: { __id__: b.compIdOf(summary, "cc.Label") },
    claimAll: { __id__: claimAll.item },
    announcement: { __id__: announcement.item },
    tabAll: { __id__: tabs[0].item },
    tabSystem: { __id__: tabs[1].item },
    tabReward: { __id__: tabs[2].item },
    tabSocial: { __id__: tabs[3].item },
    tabCombat: { __id__: tabs[4].item },
    dotAll: { __id__: tabs[0].dot },
    dotSystem: { __id__: tabs[1].dot },
    dotReward: { __id__: tabs[2].dot },
    dotSocial: { __id__: tabs[3].dot },
    dotCombat: { __id__: tabs[4].dot },
    dotLabelAll: { __id__: tabs[0].dotLabel },
    dotLabelSystem: { __id__: tabs[1].dotLabel },
    dotLabelReward: { __id__: tabs[2].dotLabel },
    dotLabelSocial: { __id__: tabs[3].dotLabel },
    dotLabelCombat: { __id__: tabs[4].dotLabel },
    list: { __id__: list.scroll },
    listContent: { __id__: list.content },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region MallDialog（configs/layout/dialogs/economy.ts 的 mallDialogLayout）

/**
 * 商城窗本体（850×540）
 *
 * 纵向（layout 注释）：余额胶囊（195）→ 分类页签行（154）→ 卡片区（中心 7，238 高）
 * → 分页五件（卡片区坐标 y −138）→ 页脚线（−246）。
 *
 * **分类页签与商品卡片都不进 prefab**：分类数由运营配、卡片每页整批重建 ——
 * 容器留实体节点（`mall_tabs` / `mall_list`），内容仍由 `MallDialog` 运行时建。
 * 分页五件数量固定，进 prefab，且保持「卡片区的子节点」这一层（旧代码就是
 * `area.addChild`，坐标是卡片区的相对坐标）。
 */
function buildMallDialog() {
  const b = new PrefabBuilder("MallDialog");
  const W = 850;
  const H = 540;

  /** 余额胶囊（layout.balance：200×30 @(289,195)，radius = 高一半） */
  const BALANCE = { x: 289, y: 195, width: 200, height: 30, fontSize: 12, dotX: -84, dot: 10, labelX: 10, labelWidth: 166 };
  /** 分类页签行（layout.tabs.position，仅作容器摆位；页签本身运行时建） */
  const TABS = { x: 0, y: 154, width: 802, height: 28 };
  /** 卡片区（layout.list：802×238 @(0,7)） */
  const LIST = { x: 0, y: 7, width: 802, height: 238 };
  /** 空态提示（layout.emptyTip：300×20 @(0,7)，默认隐藏） */
  const EMPTY = { x: 0, y: 7, width: 300, height: 20, fontSize: 12 };
  /** 分页五件（layout.pagination：四枚 ghost 键 64×24 + 页码，y −138，卡片区相对坐标） */
  const PAGER = {
    y: -138,
    width: 64,
    height: 24,
    fontSize: 12,
    columns: { first: -162, prev: -90, next: 90, last: 162 },
    indicator: { width: 100, height: 24 },
  };
  /**
   * 示意图签（editor_preview 里三枚，88×28 居中横排；分类数不定所以只是示意）
   *
   * 真页签由 `MallDialog.buildTabs` 建到 `mall_tabs` 容器里（宽按个数压缩）。
   */
  const DEMO_TABS = { texts: ["装 备", "药 品", "材 料"], x: [-96, 0, 96], width: 88, height: 28, fontSize: 12 };
  /**
   * 示意卡片（3 列：卡宽 = (802 − 2×10)/3 ≈ 260.67，取 260；卡高 114、行距 10）
   *
   * 顶行中心 = 卡片区半高 119 − 卡高一半 57 = 62（卡片区相对坐标）。
   * 卡内几何照 `createCard` 的推导：padding 12 → 图标 46 → 文字块 → 价格/按钮贴底。
   */
  const CARD = {
    width: 260,
    height: 114,
    gapX: 270,
    columns: [-270, 0, 270],
    padding: 12,
    icon: 46,
    iconX: -95,
    iconY: 22,
    textX: 28,
    textWidth: 180,
    nameY: 36,
    kindY: 20.5,
    priceX: -58,
    buyX: 90,
    buyY: -33,
    buyWidth: 56,
    buyHeight: 24,
  };
  const DEMO_CARDS = [
    { name: "炼狱战刃", kind: "锋锐 · 之力", price: "1,200" },
    { name: "金创药（小）", kind: "药品", price: "50" },
    { name: "黑铁矿石", kind: "材 料", price: "80" },
  ];

  const root = b.node("MallDialog", null, {});
  b.ui(root, W, H);

  // ① 外壳示意（有页脚 → 传 foot，textWidth 取 dialogFootLayout 缺省 300）
  const preview = shellPreview(b, root, {
    width: W,
    height: H,
    title: "商 城",
    eyebrow: "快捷键 · M",
    foot: { textWidth: 300, left: MALL_FOOT.left, right: MALL_FOOT.right },
  });

  // ② 三枚分类页签示意 + 三张商品卡片示意（真件是空容器，编辑器里靠它们看版式）
  DEMO_TABS.texts.forEach((text, index) => {
    b.toneButton(`preview_tab_${index}`, preview, {
      x: DEMO_TABS.x[index],
      y: TABS.y,
      w: DEMO_TABS.width,
      h: DEMO_TABS.height,
      text,
      fontSize: DEMO_TABS.fontSize,
      tone: index === 0 ? "gold" : "ghost",
    });
  });
  DEMO_CARDS.forEach((card, index) => {
    const cy = LIST.y + 62;
    const plate = b.group(`preview_card_${index}`, preview, { x: CARD.columns[index], y: cy, w: CARD.width, h: CARD.height });
    b.roundRect("card_plate", plate, {
      x: 0,
      y: 0,
      w: CARD.width,
      h: CARD.height,
      fill: T.surface[3],
      stroke: T.line[2],
      lineWidth: 1,
      radius: T.radius.r3,
    });
    b.roundRect("card_icon", plate, {
      x: CARD.iconX,
      y: CARD.iconY,
      w: CARD.icon,
      h: CARD.icon,
      fill: T.surface.input,
      stroke: T.line[1],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    b.label("card_name", plate, {
      x: CARD.textX,
      y: CARD.nameY,
      w: CARD.textWidth,
      h: 18,
      text: card.name,
      fontSize: 13,
      color: T.gold[4],
      hAlign: 0,
    });
    b.label("card_kind", plate, {
      x: CARD.textX,
      y: CARD.kindY,
      w: CARD.textWidth,
      h: 13,
      text: card.kind,
      fontSize: 10,
      color: T.text[4],
      hAlign: 0,
    });
    b.label("card_price", plate, {
      x: CARD.priceX,
      y: CARD.buyY,
      w: 120,
      h: CARD.buyHeight,
      text: card.price,
      fontSize: 12,
      color: T.gold[4],
      hAlign: 0,
    });
    b.toneButton("card_buy", plate, {
      x: CARD.buyX,
      y: CARD.buyY,
      w: CARD.buyWidth,
      h: CARD.buyHeight,
      text: "购 买",
      fontSize: 12,
      tone: "gold",
    });
  });

  // ③ 绑定元宝胶囊（GlassPanel：金点 + 文字；旧工厂 createGlassPlate(size, r=高一半, border=line[2], fill=scrim)）
  const balance = b.glassPanel("mall_balance", root, {
    x: BALANCE.x,
    y: BALANCE.y,
    w: BALANCE.width,
    h: BALANCE.height,
    radius: BALANCE.height / 2,
    border: T.line[2],
    fill: T.surface.scrim,
  });
  b.fillCircle("mall_balance_dot", balance, { x: BALANCE.dotX, y: 0, w: BALANCE.dot, h: BALANCE.dot, fill: T.gold[3] });
  const bindGold = b.label("mall_bind_gold", balance, {
    x: BALANCE.labelX,
    y: 0,
    w: BALANCE.labelWidth,
    h: BALANCE.height,
    text: "绑定元宝 0",
    fontSize: BALANCE.fontSize,
    color: T.gold[4],
    hAlign: 0,
  });

  // ④ 分类页签容器（纯容器：页签数量随运营配置变，运行时建到它下面）
  const tabsRoot = b.group("mall_tabs", root, { x: 0, y: 0, w: 0, h: 0 });

  // ⑤ 卡片区（纯容器；卡片与分页五件都挂在它下面 —— 与旧代码 area 同层同坐标）
  const list = b.group("mall_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const firstPage = b.toneButton("mall_first_page_button", list, {
    x: PAGER.columns.first,
    y: PAGER.y,
    w: PAGER.width,
    h: PAGER.height,
    text: "首 页",
    fontSize: PAGER.fontSize,
    tone: "ghost",
  });
  const prevPage = b.toneButton("mall_prev_page_button", list, {
    x: PAGER.columns.prev,
    y: PAGER.y,
    w: PAGER.width,
    h: PAGER.height,
    text: "上一页",
    fontSize: PAGER.fontSize,
    tone: "ghost",
  });
  const pageIndicator = b.label("mall_page_indicator", list, {
    x: 0,
    y: PAGER.y,
    w: PAGER.indicator.width,
    h: PAGER.indicator.height,
    text: "第 1 / 1 页",
    fontSize: PAGER.fontSize,
    color: T.text[3],
  });
  const nextPage = b.toneButton("mall_next_page_button", list, {
    x: PAGER.columns.next,
    y: PAGER.y,
    w: PAGER.width,
    h: PAGER.height,
    text: "下一页",
    fontSize: PAGER.fontSize,
    tone: "ghost",
  });
  const lastPage = b.toneButton("mall_last_page_button", list, {
    x: PAGER.columns.last,
    y: PAGER.y,
    w: PAGER.width,
    h: PAGER.height,
    text: "末 页",
    fontSize: PAGER.fontSize,
    tone: "ghost",
  });

  // ⑥ 空态提示（默认隐藏：renderPage 按当前页是否有货切）
  const emptyTip = b.label("mall_empty_tip", root, {
    x: EMPTY.x,
    y: EMPTY.y,
    w: EMPTY.width,
    h: EMPTY.height,
    text: "暂无商品，请稍后再来",
    fontSize: EMPTY.fontSize,
    color: T.text[3],
    active: false,
  });

  b.custom(scriptType("ui/components/dialogs/MallBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    bindGold: { __id__: b.compIdOf(bindGold, "cc.Label") },
    tabsRoot: { __id__: tabsRoot },
    list: { __id__: list },
    emptyTip: { __id__: b.compIdOf(emptyTip, "cc.Label") },
    firstPageButton: { __id__: firstPage.tone },
    prevPageButton: { __id__: prevPage.tone },
    nextPageButton: { __id__: nextPage.tone },
    lastPageButton: { __id__: lastPage.tone },
    pageIndicator: { __id__: b.compIdOf(pageIndicator, "cc.Label") },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildMailDialog(), buildMallDialog()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
