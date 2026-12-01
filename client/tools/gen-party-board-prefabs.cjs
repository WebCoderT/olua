#!/usr/bin/env node
/**
 * 「队伍 + 公告板」prefab 生成器（#1617 批 4b）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `PartyDialog.prefab`（600×540：两页签 + 顶部小结 + 成员/候选滚动列表 + 底部三枚动作键）
 * - `AnnouncementBoardDialog.prefab`（720×500：左公告列表 + 右详情栏三件套 + 正文滚动区）
 *
 * 两个都是**壳内本体**（外壳由 `DialogFrame.prefab` 提供），所以根尺寸 = 弹窗尺寸、
 * 子节点坐标以弹窗中心为原点，第一子节点是 `editor_preview`（真外壳 + 数据区示意），
 * 运行时 `Body.onLoad` 整块隐藏。
 *
 * **两窗都没有 `DialogFoot`**（`partyDialogLayout` / `announcementBoardDialogLayout` 都不带
 * foot / footTexts）：队伍窗的「邀请 / 退出 / 解散」是本体里的三枚行内小键（`layout.footer`），
 * 公告板则压根没有页脚 —— 所以这里也不给 `shellPreview` 传 foot。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/social.ts` 的 partyDialogLayout、
 * `configs/layout/dialogs/system.ts` 的 announcementBoardDialogLayout、`tokens.ts` 配色、
 * `sizes.ts` 的小按钮档）。成员行 / 候选行 / 公告条目都是**数据驱动**的，prefab 里只在
 * `editor_preview` 画几行示意。
 *
 * 用法：node client/tools/gen-party-board-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS } = require("./lib/prefab-builder.cjs");
const { LIST_ROW_REL, listRowOverrides } = require("./lib/prefab-content.cjs");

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
  const H = 540;
  /** 页签（layout.tabs：96×32、y 179、两枚中心 -51 / 51） */
  const TAB = { width: 96, height: 32, y: 179, columns: [-51, 51], fontSize: 14 };
  /** 顶部小结（layout.summary：(0,215) 556×20、f12） */
  const SUMMARY = { width: 556, height: 20, x: 0, y: 215, fontSize: 12 };
  /** 列表视口（layout.list：556×360 中心 (0,-27)） */
  const LIST = { width: 556, height: 360, x: 0, y: -27 };
  /** 成员行（layout.row：552×56；行距 = createScrollView 缺省 3） */
  const ROW = { width: 552, height: 56, gap: 3 };
  /** 底部三枚小键（layout.footer + sizes.smallButtonSize / smallButtonFontSize） */
  const FOOT = {
    size: { width: 56.5, height: 24 },
    fontSize: 10,
    invite: { x: -150, y: -234, text: "邀 请" },
    leave: { x: 0, y: -234, text: "退出队伍" },
    disband: { x: 150, y: -234, text: "解散队伍" },
  };

  const root = b.node("PartyDialog", null, {});
  b.ui(root, W, H);

  // ① 外壳实例（两窗都无页脚 → 不传 foot）
  const preview = shellPreview(b, root, { width: W, height: H, title: "队 伍", eyebrow: "快捷键 · G" });

  // ② 三行成员示意（几何 = layout.row；贴列表顶部）
  const top = LIST.y + LIST.height / 2;
  const members = [
    { name: "铁头（我）", meta: "Lv 32 · 队长", leader: true },
    { name: "小满", meta: "Lv 28 · 在线" },
    { name: "夜行者", meta: "Lv 26 · 离线", offline: true },
  ];
  members.forEach((member, index) => {
    const cy = top - ROW.height / 2 - index * (ROW.height + ROW.gap);
    // 行本体 = `lib/ListRow.prefab` 嵌套实例（#1667）：底板 + 两列文字都在目标 prefab 里，
    // `reward` 留空（队伍行没有奖励列）。队长 / 离线的颜色差异走 override。
    b.instance(preview, {
      rel: LIST_ROW_REL,
      overrides: listRowOverrides({
        name: `preview_party_row_${index}`,
        x: 0,
        y: cy,
        w: ROW.width,
        h: ROW.height,
        nameText: member.name,
        metaText: member.meta,
        geom: {
          nameX: -100,
          nameWidth: 320,
          metaWidth: 320,
          nameFontSize: 13,
          textFontSize: 11,
        },
        colors: {
          nameColor: member.leader ? T.gold[4] : T.text[1],
          metaColor: member.offline ? T.text[4] : T.text[3],
        },
      }),
    });
    // 「转让 / 踢出」是 ListRow 之外的**动作区**（类注释：动作不进 prefab），而且嵌套实例的
    // 占位节点不能挂 children —— 两位兄弟键摆在绝对坐标上。队长对自己那行不画键。
    if (member.leader) return;
    b.toneButton(`preview_party_row_${index}_transfer`, preview, {
      x: 244,
      y: cy,
      w: FOOT.size.width,
      h: FOOT.size.height,
      text: "转 让",
      fontSize: FOOT.fontSize,
      tone: "normal",
    });
    b.toneButton(`preview_party_row_${index}_kick`, preview, {
      x: 184,
      y: cy,
      w: FOOT.size.width,
      h: FOOT.size.height,
      text: "踢 出",
      fontSize: FOOT.fontSize,
      tone: "normal",
    });
  });

  // ③ 两颗实体页签
  const tabMembers = b.tabItem("party_dialog_tab_members", root, {
    x: TAB.columns[0],
    y: TAB.y,
    w: TAB.width,
    h: TAB.height,
    text: "队 员",
    fontSize: TAB.fontSize,
    ...TAB_STYLE,
  });
  const tabInvite = b.tabItem("party_dialog_tab_invite", root, {
    x: TAB.columns[1],
    y: TAB.y,
    w: TAB.width,
    h: TAB.height,
    text: "邀 请",
    fontSize: TAB.fontSize,
    ...TAB_STYLE,
  });

  // ④ 顶部小结（实体 Label：文案运行时写）
  const summary = b.label("party_summary", root, {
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
    editorPreview: { __id__: preview },
    tabMembers: { __id__: tabMembers.item },
    tabInvite: { __id__: tabInvite.item },
    summary: { __id__: b.compIdOf(summary, "cc.Label") },
    scroll: { __id__: scroll },
    content: { __id__: content },
    footInvite: { __id__: footInvite.tone },
    footLeave: { __id__: footLeave.tone },
    footDisband: { __id__: footDisband.tone },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region AnnouncementBoardDialog（configs/layout/dialogs/system.ts 的 announcementBoardDialogLayout）

/**
 * 公告板本体（720×500，左列表 + 右详情）
 *
 * 右栏三件套（`GlassPanel` 外框 / 标题 / 元信息 / 1px 分隔线 / 正文滚动区）都是静态件；
 * 左栏条目是**数据驱动**的（`AnnouncementApi.mine` 的返回 + 本地已读记录），
 * 所以只有视口与内容容器进 prefab，条目本身在 `editor_preview` 里画三条示意。
 */
function buildAnnouncementBoard() {
  const b = new PrefabBuilder("AnnouncementBoardDialog");
  const W = 720;
  const H = 500;
  /** 左列表（layout.list：280×388 中心 (-202,11)） */
  const LIST = { width: 280, height: 388, x: -202, y: 11 };
  /** 条目（layout.list.itemSize 268×76 + itemGap 6；两行文字位置见 layout.list.itemTitle / itemMeta） */
  const ITEM = { width: 268, height: 76, gap: 6 };
  /** 右详情（layout.detail：外框 390×388 中心 (147,11)；标题 / 元信息 / 分隔线 / 正文） */
  const DETAIL = {
    x: 147,
    frame: { width: 390, height: 388 },
    title: { x: 147, y: 179, width: 354, height: 24 },
    meta: { x: 147, y: 154, width: 354, height: 16 },
    divider: { y: 136, width: 350 },
    scroll: { x: 147, y: -24, width: 354, height: 290 },
  };

  const root = b.node("AnnouncementBoardDialog", null, {});
  b.ui(root, W, H);

  // ① 外壳实例（无页脚）
  const preview = shellPreview(b, root, { width: W, height: H, title: "公告", eyebrow: "资讯" });

  // ② 左栏三条示意（条目底 + 选中金底 + 未读点 + 两行文字）
  const top = LIST.y + LIST.height / 2;
  const items = [
    { title: "【维护】11 月 30 日 06:00 全区停机维护公告", meta: "重要 · 11-29 18:00", unread: true, selected: true },
    { title: "【活动】双倍经验周末开启", meta: "活动 · 11-28 10:00", unread: true },
    { title: "【规则】关于外挂与线下交易的处罚说明", meta: "普通 · 11-20 09:00" },
  ];
  items.forEach((item, index) => {
    const cy = top - ITEM.height / 2 - index * (ITEM.height + ITEM.gap);
    const node = b.group(`preview_announcement_item_${index}`, preview, { x: LIST.x, y: cy, w: ITEM.width, h: ITEM.height });
    b.roundRect("item_plate", node, {
      w: ITEM.width,
      h: ITEM.height,
      fill: T.surface.sunken,
      stroke: T.line[1],
      lineWidth: 1,
      radius: T.radius.r2,
    });
    if (item.selected) {
      b.roundRect("item_selected", node, { w: ITEM.width, h: ITEM.height, fill: T.gold[1], radius: T.radius.r2 });
    }
    if (item.unread) {
      b.fillCircle("item_dot", node, { x: 118, y: 22, w: 8, h: 8, fill: T.ember[3] });
    }
    b.label("item_title", node, {
      x: 4,
      y: 14,
      w: 244,
      h: 36,
      text: item.title,
      fontSize: 13,
      color: item.unread ? T.gold[4] : T.text[4],
      hAlign: 0,
      lineHeight: 18,
      wrap: true,
    });
    b.label("item_meta", node, { x: 4, y: -22, w: 244, h: 16, text: item.meta, fontSize: 10, color: T.text[4], hAlign: 0 });
  });

  // ③ 右栏外框（GlassPanel：先填边框色、再内缩 1px 填底）
  b.glassPanel("announcement_detail_frame", root, {
    x: DETAIL.x,
    y: LIST.y,
    w: DETAIL.frame.width,
    h: DETAIL.frame.height,
    fill: T.surface.sunken,
    border: T.line[1],
    radius: T.radius.r2,
  });

  // ④ 标题 / 元信息 / 分隔线（分隔线是 FillRect：1px 描边实机不渲染）
  const title = b.label("announcement_detail_title", root, {
    x: DETAIL.title.x,
    y: DETAIL.title.y,
    w: DETAIL.title.width,
    h: DETAIL.title.height,
    text: "【维护】11 月 30 日 06:00 全区停机维护公告",
    fontSize: 16,
    color: T.gold[5],
  });
  const meta = b.label("announcement_detail_meta", root, {
    x: DETAIL.meta.x,
    y: DETAIL.meta.y,
    w: DETAIL.meta.width,
    h: DETAIL.meta.height,
    text: "重要 · 生效中：11-30 06:00 ~ 11-30 08:00",
    fontSize: 11,
    color: T.text[4],
  });
  b.fillRect("announcement_detail_title_divider", root, {
    x: DETAIL.x,
    y: DETAIL.divider.y,
    w: DETAIL.divider.width,
    h: 1,
    fill: T.line[1],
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
    editorPreview: { __id__: preview },
    list: { __id__: listScroll },
    listContent: { __id__: listContent },
    detailTitle: { __id__: b.compIdOf(title, "cc.Label") },
    detailMeta: { __id__: b.compIdOf(meta, "cc.Label") },
    bodyScroll: { __id__: bodyScroll },
    bodyContent: { __id__: bodyContent },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildPartyDialog(), buildAnnouncementBoard()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
