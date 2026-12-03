#!/usr/bin/env node
/**
 * 「邮件窗 + 商城窗」prefab 生成器（#1627 批 4d）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `MailDialog.prefab`（600×450：小结 / 一键领取 / 公告入口 + 五枚频道页签（带未读角标）
 *   + 邮件滚动列表）
 * - `MallDialog.prefab`（850×540：绑定元宝胶囊 + 分类页签容器 + 卡片区 + 空态提示 + 分页五件）
 *
 * 两窗都**没有页脚**（#1673 起页脚整体退役）。
 *
 * 两窗都是**壳内本体**：根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点。#1689 起没有
 * `editor_preview`：prefab 只留真实静态件。外壳仍由 `GameUiHelper.createDialog` 运行时建
 * （`DialogFrame.prefab`），本 prefab 只管壳内。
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
 * 没进 prefab 的那三样运行时建：滚动框里不放任何手画副本（行 prefab 还没有，留空 content）。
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
const { PrefabBuilder, scriptType, TOKENS, color, addNestedShell } = require("./lib/prefab-builder.cjs");
const { addTabBar } = require("./lib/tab-bar-part.cjs");
const { addGlassPanel, addCircle } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** `text.onEmber`（金/朱底上的亮字，tokens.ts 里的第 92 行；TOKENS 快照未收，按值抄） */
const ON_EMBER = color(255, 246, 232);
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
  const H = 480;

  /** 小结（layout.summary） */
  const SUMMARY = { x: -160, y: 164, width: 240, height: 22, fontSize: 12 };
  /** 一键领取（layout.claimAll）/ 公告入口（layout.announcement） */
  const CLAIM = { x: 156, y: 164, width: 88, height: 28, fontSize: 12 };
  const ANNOUNCE = { x: 244, y: 164, width: 72, height: 28, fontSize: 12 };
  /**
   * 频道页签（layout.tabs）：宽 84 + gap 4 → 步长 88，五枚居中
   *
   * 两态配色取 `layout.tabs` 的五个字段（fill / activeFill / textColor / activeTextColor），
   * `TabItem` 自己画（旧代码是 `Graphics.roundRect + fill` 现画）。
   */
  const TAB = {
    y: 128,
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
  /** 邮件列表（layout.list：558×324 中心 -60；行距走 layout.row.gap = 6） */
  const LIST = { x: 0, y: -60, width: 558, height: 324, spacingY: 6 };
  const root = b.node("MailDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "消息", eyebrow: "MAIL · M" });

  // ③ 顶部小结 + 两枚抬头键（实体件；小结居中于靠左的 240 宽块，与 `createLabel` 缺省一致）
  //
  // 两颗键用 `TabItem`（两态底板）而不是 `ToneButton`：旧代码是 `Graphics.roundRect + fill`
  // 手拼的「整块填色 + 居中字」，`TabItem` 的 active / idle 两态正是这个画法（无亮带、无描边）；
  // `ToneButton` 会带上半亮带与 1px 边框，一换就与原稿不是同一颗键。
  const summary = b.text("mail_summary", root, {
    x: SUMMARY.x,
    y: SUMMARY.y,
    w: SUMMARY.width,
    h: SUMMARY.height,
    text: "未读 2 · 待领 1",
    fontSize: SUMMARY.fontSize,
    color: T.text[3],
  });
  // ① 一键领取（#1681：实底金按钮 —— ToneButton 的 solidGold 档，不再是借 TabItem 的 active 态）
  const claimAll = b.toneButton("mail_claim_all", root, {
    x: CLAIM.x,
    y: CLAIM.y,
    w: CLAIM.width,
    h: CLAIM.height,
    text: "一键领取",
    fontSize: CLAIM.fontSize,
    tone: "solidGold",
  });
  // ② 公告入口（实底灰 = solidStone；恒可用，Body 只接线不改态）
  const announcement = b.toneButton("mail_announcement", root, {
    x: ANNOUNCE.x,
    y: ANNOUNCE.y,
    w: ANNOUNCE.w ?? ANNOUNCE.width,
    h: ANNOUNCE.h ?? ANNOUNCE.height,
    text: "公 告",
    fontSize: ANNOUNCE.fontSize,
    tone: "solidStone",
  });

  // ③ 五枚频道页签 = `TabBar.prefab` 的嵌套实例（#1681）
  //
  // 条内 6 个槽位、未读红点全由 TabBar / TabItem / Dot 三份库 prefab 提供；这里只给
  // 「邮件窗自己的条级几何」——尺寸 / 间距 / 字号，逐值取自 mailDialogLayout.tabs，
  // 所以改配置仍然全窗生效。TAB 的几何是「步长」写法（step = 宽 + 间距），gap 由它反算。
  const tabBar = addTabBar(b, root, {
    name: "mail_tabs",
    x: 0,
    y: TAB.y,
    itemWidth: TAB.width,
    itemHeight: TAB.height,
    gap: TAB.step - TAB.width,
    fontSize: TAB.fontSize,
  });

  // ⑤ 邮件列表（视口 + 顶对齐内容容器；行运行时挂 content）
  const list = scrollList(b, root, "mail_list", LIST);

  b.custom(scriptType("ui/components/dialogs/MailBody.ts.meta"), root, {
    summaryNode: { __id__: summary },
    claimAll: { __id__: claimAll.node },
    announcement: { __id__: announcement.node },
    // #1681：五枚页签 + 十枚角标字段收成一枚 TabBar 实例（`TabStrip.setDot` 按 key 写）
    tabBarNode: { __id__: tabBar },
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
  const W = 600;
  const H = 480;

  /** 余额胶囊（layout.balance：200×30 @(289,195)，radius = 高一半） */
  const BALANCE = { x: 204, y: 170, width: 145, height: 28, fontSize: 12, dotX: -58, dot: 10, labelX: -40, labelWidth: 122 };
  /** 分类页签行（layout.tabs.position，仅作容器摆位；页签本身运行时建） */
  const TABS = { x: 0, y: 128, width: 558, height: 32 };
  /** 卡片区（layout.list：802×238 @(0,7)） */
  const LIST = { x: 0, y: -43, width: 558, height: 287 };
  /** 空态提示（layout.emptyTip：300×20 @(0,7)，默认隐藏） */
  const EMPTY = { x: 0, y: -43, width: 300, height: 20, fontSize: 12 };
  /** 分页五件（layout.pagination：四枚 ghost 键 64×24 + 页码，y −138，卡片区相对坐标） */
  const PAGER = {
    y: -170,
    width: 64,
    height: 24,
    fontSize: 12,
    columns: { first: -162, prev: -90, next: 90, last: 162 },
    indicator: { width: 100, height: 24 },
  };
  const root = b.node("MallDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "商城", eyebrow: "MALL · S" });

  // ① 绑定元宝胶囊（lib/GlassPanel.prefab 实例；金点与文字挂在它的 mountedChildren 上）
  const balance = addGlassPanel(b, root, {
    name: "mall_balance",
    x: BALANCE.x,
    y: BALANCE.y,
    w: BALANCE.width,
    h: BALANCE.height,
    radius: BALANCE.height / 2,
    border: T.line[2],
    fill: T.surface.scrim,
  });
  // 实例不能当容器：挂进 GlassPanel 的子节点走 mountedChildren（位置仍是相对胶囊中心）
  let bindGold;
  b.mountChildren(balance, () => {
    addCircle(b, balance, { name: "mall_balance_dot", x: BALANCE.dotX, y: 0, w: BALANCE.dot, h: BALANCE.dot, fill: T.gold[3] });
    bindGold = b.text("mall_bind_gold", balance, {
      x: BALANCE.labelX,
      y: 0,
      w: BALANCE.labelWidth,
      h: BALANCE.height,
      text: "绑定元宝 0",
      fontSize: BALANCE.fontSize,
      color: T.gold[4],
      hAlign: 0,
    });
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
  const pageIndicator = b.text("mall_page_indicator", list, {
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
  const emptyTip = b.text("mall_empty_tip", root, {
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
    bindGoldNode: { __id__: bindGold },
    tabsRoot: { __id__: tabsRoot },
    list: { __id__: list },
    emptyTipNode: { __id__: emptyTip },
    firstPageButtonNode: { __id__: firstPage.node },
    prevPageButtonNode: { __id__: prevPage.node },
    nextPageButtonNode: { __id__: nextPage.node },
    lastPageButtonNode: { __id__: lastPage.node },
    pageIndicatorNode: { __id__: pageIndicator },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildMailDialog(), buildMallDialog()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
