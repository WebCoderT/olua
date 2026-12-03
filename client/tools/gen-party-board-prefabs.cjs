#!/usr/bin/env node
/**
 * 「队伍 + 公告板」prefab 生成器（#1617 批 4b）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `PartyDialog.prefab`（600×540：两页签 + 顶部小结 + 成员/候选滚动列表 + 底部三枚动作键）
 * - `AnnouncementBoardDialog.prefab`（600×480：左公告列表 + 右详情栏三件套 + 正文滚动区）
 *
 * 两个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供），所以根尺寸 = 弹窗尺寸、
 * 子节点坐标以弹窗中心为原点。#1689 起没有 `editor_preview`：prefab 只留真实静态件。
 *
 * 两窗都**没有页脚**（#1673 起页脚整体退役）：队伍窗的「邀请 / 退出 / 解散」是本体里的
 * 三枚行内小键（`layout.footer`）。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/social.ts` 的 partyDialogLayout、
 * `configs/layout/dialogs/system.ts` 的 announcementBoardDialogLayout、`tokens.ts` 配色、
 * `sizes.ts` 的小按钮档）。成员行 / 候选行 / 公告条目都是**数据驱动**的：队伍窗的滚动框里
 * 只放一枚 `ListRow` 实例当静态样板，公告条目没有行 prefab，滚动框留空。
 *
 * 用法：node client/tools/gen-party-board-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS , addNestedShell} = require("./lib/prefab-builder.cjs");
const { addTabBar } = require("./lib/tab-bar-part.cjs");
const { LIST_ROW_REL, listRowOverrides } = require("./lib/prefab-content.cjs");
const { addGlassPanel, addDivider } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** 页签两态配色（`layout.tabs` 的五个字段，队伍窗沿用「金底深字 / 暗底亮字」） */
const TAB_STYLE = {
  activeFill: T.gold[4],
  activeText: T.surface[3],
  idleFill: T.surface[2],
  idleText: T.text[1],
  idleBorder: T.surface[3],
  radius: T.radius.r2,
};

//#region PartyDialog（configs/layout/dialogs/social.ts 的 partyDialogLayout）

/**
 * 队伍弹窗本体（600×540）
 *
 * 页签两枚（`party_dialog_tab_members` / `party_dialog_tab_invite`）、顶部小结一行、
 * 成员/候选列表一块、底部三枚动作键（`party_footer_invite` / `_leave` / `_disband`，
 * 摆位 = `layout.footer` 的三个点；显隐由运行时按身份切，位置不变 —— 与旧实现一致）。
 */
function buildPartyDialog() {
  const b = new PrefabBuilder("PartyDialog");
  const W = 600;
  const H = 460;
  /** 页签（layout.tabs：96×32、y 179、两枚中心 -51 / 51） */
  const TAB = { width: 96, height: 32, y: 158, columns: [-51, 51], fontSize: 14 };
  /** 顶部小结（layout.summary：(0,215) 556×20、f12） */
  const SUMMARY = { width: 558, height: 20, x: 0, y: 122, fontSize: 12 };
  /** 列表视口（layout.list：556×360 中心 (0,-27)） */
  const LIST = { width: 558, height: 320, x: 0, y: -51 };
  /** 成员行（layout.row：552×56；行距 = createScrollView 缺省 3） */
  const ROW = { width: 552, height: 56, gap: 3 };
  /** 底部三枚小键（layout.footer + sizes.smallButtonSize / smallButtonFontSize） */
  const FOOT = {
    size: { width: 56.5, height: 24 },
    fontSize: 10,
    invite: { x: -150, y: -206, text: "邀 请" },
    leave: { x: 0, y: -206, text: "退出队伍" },
    disband: { x: 150, y: -206, text: "解散队伍" },
  };

  const root = b.node("PartyDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "队 伍", eyebrow: "PARTY · T" });

  // ③ 页签条（#1681：一条 `TabBar.prefab` 实例装下两颗页签；款式统一取邮件窗基准）
  const tabBar = addTabBar(b, root, {
    name: "party_dialog_tabs",
    x: 0,
    y: TAB.y,
    itemWidth: TAB.width,
    itemHeight: TAB.height,
    gap: TAB.columns[1] - TAB.columns[0] - TAB.width,
    fontSize: TAB.fontSize,
  });

  // ④ 顶部小结（实体 Label：文案运行时写）
  const summary = b.text("party_summary", root, {
    x: SUMMARY.x,
    y: SUMMARY.y,
    w: SUMMARY.width,
    h: SUMMARY.height,
    text: "2 / 4 人 · 同图 2 人",
    fontSize: SUMMARY.fontSize,
    color: T.text[3],
  });

  // ⑤ 成员 / 候选列表（视口 + 顶对齐内容容器）
  const scroll = b.group("party_member_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const content = b.group("party_member_list_content", scroll, { x: 0, y: LIST.height / 2, w: LIST.width, h: 0, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", spacingY: ROW.gap, resizeMode: 1 });
  b.scrollView(scroll, content);
  // 滚动框里放**一枚**真实行 prefab 实例（#1689）：静态样板，运行时 prepareContent() 先清空
  b.instance(content, {
    rel: LIST_ROW_REL,
    overrides: listRowOverrides({
      name: "party_member_row_sample",
      x: 0,
      y: -ROW.height / 2,
      w: ROW.width,
      h: ROW.height,
      nameText: "成员名",
      metaText: "Lv 30 · 在线",
      geom: { nameX: -100, nameWidth: 320, metaWidth: 320, nameFontSize: 13, textFontSize: 11 },
      colors: { nameColor: T.text[1], metaColor: T.text[3] },
    }),
  });

  // ⑥ 底部三枚动作键（显隐随身份，位置恒定）
  const footInvite = b.toneButton("party_footer_invite", root, {
    x: FOOT.invite.x,
    y: FOOT.invite.y,
    w: FOOT.size.width,
    h: FOOT.size.height,
    text: FOOT.invite.text,
    fontSize: FOOT.fontSize,
    tone: "normal",
  });
  const footLeave = b.toneButton("party_footer_leave", root, {
    x: FOOT.leave.x,
    y: FOOT.leave.y,
    w: FOOT.size.width,
    h: FOOT.size.height,
    text: FOOT.leave.text,
    fontSize: FOOT.fontSize,
    tone: "normal",
  });
  const footDisband = b.toneButton("party_footer_disband", root, {
    x: FOOT.disband.x,
    y: FOOT.disband.y,
    w: FOOT.size.width,
    h: FOOT.size.height,
    text: FOOT.disband.text,
    fontSize: FOOT.fontSize,
    tone: "normal",
  });

  b.custom(scriptType("ui/components/dialogs/PartyBody.ts.meta"), root, {
    tabBarNode: { __id__: tabBar },
    summaryNode: { __id__: summary },
    scroll: { __id__: scroll },
    content: { __id__: content },
    footInviteNode: { __id__: footInvite.node },
    footLeaveNode: { __id__: footLeave.node },
    footDisbandNode: { __id__: footDisband.node },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region AnnouncementBoardDialog（configs/layout/dialogs/system.ts 的 announcementBoardDialogLayout）

/**
 * 公告板本体（600×480，左列表 + 右详情 —— 稿 10-announcement）
 *
 * 右栏三件套（`GlassPanel` 外框 / 标题 / 元信息 / 1px 分隔线 / 正文滚动区）都是静态件；
 * 左栏条目是**数据驱动**的（`AnnouncementApi.mine` 的返回 + 本地已读记录），
 * 所以只有视口与内容容器进 prefab，条目本身运行时生成。
 */
function buildAnnouncementBoard() {
  const b = new PrefabBuilder("AnnouncementBoardDialog");
  const W = 600;
  const H = 480;
  /** 左列表（layout.list：200×383 中心 (-179,-7)） */
  const LIST = { width: 200, height: 383, x: -179, y: -7 };
  /** 条目（layout.list.itemSize 196×60 + itemGap 6；两行文字位置见 layout.list.itemTitle / itemMeta） */
  const ITEM = { width: 196, height: 60, gap: 6 };
  /** 右详情（layout.detail：外框 344×383 中心 (107,-7)；标题 / 元信息 / 分隔线 / 正文） */
  const DETAIL = {
    x: 107,
    frame: { width: 344, height: 383 },
    title: { x: 107, y: 156, width: 310, height: 31 },
    meta: { x: 107, y: 126, width: 310, height: 17 },
    divider: { y: 107, width: 342 },
    scroll: { x: 107, y: -46, width: 342, height: 305 },
  };

  const root = b.node("AnnouncementBoardDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "公告", eyebrow: "NOTICE · N" });

  // ③ 右栏外框（lib/GlassPanel.prefab 实例：先填边框色、再内缩 1px 填底）
  addGlassPanel(b, root, {
    name: "announcement_detail_frame",
    x: DETAIL.x,
    y: LIST.y,
    w: DETAIL.frame.width,
    h: DETAIL.frame.height,
    fill: T.surface.sunken,
    border: T.line[1],
    radius: T.radius.r2,
  });

  // ④ 标题 / 元信息 / 分隔线（分隔线是 lib/Divider.prefab 实例）
  const title = b.text("announcement_detail_title", root, {
    x: DETAIL.title.x,
    y: DETAIL.title.y,
    w: DETAIL.title.width,
    h: DETAIL.title.height,
    text: "【维护】11 月 30 日 06:00 全区停机维护公告",
    fontSize: 16,
    color: T.gold[5],
  });
  const meta = b.text("announcement_detail_meta", root, {
    x: DETAIL.meta.x,
    y: DETAIL.meta.y,
    w: DETAIL.meta.width,
    h: DETAIL.meta.height,
    text: "重要 · 生效中：11-30 06:00 ~ 11-30 08:00",
    fontSize: 11,
    color: T.text[4],
  });
  addDivider(b, root, {
    name: "announcement_detail_title_divider",
    x: DETAIL.x,
    y: DETAIL.divider.y,
    w: DETAIL.divider.width,
    h: 1,
    color: T.line[1],
  });

  // ⑤ 左列表视口 / 正文视口（两块滚动区，行距 = layout.list.itemGap / 缺省 3）
  const listScroll = b.group("announcement_list", root, { x: LIST.x, y: LIST.y, w: LIST.width, h: LIST.height });
  const listContent = b.group("announcement_list_content", listScroll, { x: 0, y: LIST.height / 2, w: LIST.width, h: 0, anchor: [0.5, 1] });
  b.layout(listContent, { type: "vertical", spacingY: ITEM.gap, resizeMode: 1 });
  b.scrollView(listScroll, listContent);

  const bodyScroll = b.group("announcement_body_scroll", root, { x: DETAIL.scroll.x, y: DETAIL.scroll.y, w: DETAIL.scroll.width, h: DETAIL.scroll.height });
  const bodyContent = b.group("announcement_body_scroll_content", bodyScroll, {
    x: 0,
    y: DETAIL.scroll.height / 2,
    w: DETAIL.scroll.width,
    h: 0,
    anchor: [0.5, 1],
  });
  b.layout(bodyContent, { type: "vertical", spacingY: 3, resizeMode: 1 });
  b.scrollView(bodyScroll, bodyContent);

  b.custom(scriptType("ui/components/dialogs/AnnouncementBoardBody.ts.meta"), root, {
    list: { __id__: listScroll },
    listContent: { __id__: listContent },
    detailTitleNode: { __id__: title },
    detailMetaNode: { __id__: meta },
    bodyScroll: { __id__: bodyScroll },
    bodyContent: { __id__: bodyContent },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildPartyDialog(), buildAnnouncementBoard()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
