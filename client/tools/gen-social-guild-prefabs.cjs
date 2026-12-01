#!/usr/bin/env node
/**
 * 「社交窗 + 帮会页」prefab 生成器（#1620 批 4c）
 *
 * 生成 `ui/prefabs/dialogs/` 下的：
 * - `SocialDialog.prefab`（600×560：五枚页签 + 五块页容器；好友 / 敌人 / 附近 / 黑名单四页的
 *   段落标题、滚动视口、输入槽、底部小键都是实体节点）
 * - `GuildPanel.prefab`（内嵌页，不是弹窗；未加入 / 已加入两形态，默认只亮未加入）
 *
 * **两窗都没有 `DialogFoot`**：`socialDialogLayout` / `guildDialogLayout` 都不带 foot / footTexts ——
 * 社交窗底部的「输入角色名 + 按钮」是本体的实体节点（`layout.addRow`），帮会页底部的
 * 「退出 / 解散」也是本体节点（`layout.member.singleButtonPosition`）。所以 `shellPreview`
 * 一律**不传** foot，prefab 里也不该出现 `preview_foot_*`（守点用反向断言钉住）。
 *
 * `SocialDialog` 是**壳内本体**：根尺寸 = 弹窗尺寸、子节点坐标以弹窗中心为原点、第一子节点是
 * `editor_preview`（真外壳 + 帮会页示意），运行时 `Body.onLoad` 整块隐藏。
 *
 * `GuildPanel` 是**内嵌页**：它自己没有外壳，根尺寸也取 `socialDialogLayout.size`，
 * 这样 `guildDialogLayout` 那套「弹窗坐标」可以原样用（编辑器里打开就是它在社交窗里的位置），
 * 不需要 `editor_preview`（两形态本身互为模板）。
 *
 * 几何与配色的唯一来源是 configs（`configs/layout/dialogs/social.ts` 的 socialDialogLayout /
 * guildDialogLayout、`tokens.ts` 配色、`sizes.ts` 的按钮档）。行是**数据驱动**的，
 * prefab 里只在 `editor_preview` 画几行示意。
 *
 * 用法：node client/tools/gen-social-guild-prefabs.cjs
 */
const { PrefabBuilder, scriptType, shellPreview, TOKENS } = require("./lib/prefab-builder.cjs");

const T = TOKENS;
/** 页签两态配色（`socialDialogLayout.tabs` 的五个字段：金底深字 / 暗底亮字） */
const TAB_STYLE = {
  activeFill: T.gold[4],
  activeText: T.surface[3],
  idleFill: T.surface[2],
  idleText: T.text[1],
  idleBorder: T.surface[3],
  radius: T.radius.r2,
};
/** 小键档（`sizes.smallButtonSize` 56.5×24 + `smallButtonFontSize` f10） */
const SMALL = { width: 56.5, height: 24, fontSize: 10 };
/** 中键档（`sizes.middleButtonSize` 123×36 + `middleButtonFontSize` f14） */
const MIDDLE = { width: 123, height: 36, fontSize: 14 };
/** 滚动区行距（`GameUiHelper.createScrollView` 缺省 3） */
const GAP = 3;

/**
 * 一块滚动列表：视口（Mask + ScrollView）+ 顶对齐内容容器（纵向 Layout）
 *
 * 内容容器 y = 视口半高（`createScrollView` 的 padding 缺省 0），锚点 (0.5, 1)，
 * 行高在 Layout 里现量 —— 与旧工厂逐字一致。
 */
function scrollList(b, parent, name, geo) {
  const scroll = b.group(name, parent, { x: geo.x, y: geo.y, w: geo.width, h: geo.height });
  const content = b.group(`${name}_content`, scroll, { x: 0, y: geo.height / 2, w: geo.width, h: 0, anchor: [0.5, 1] });
  b.layout(content, { type: "vertical", spacingY: GAP, resizeMode: 1 });
  b.scrollView(scroll, content);
  return { scroll, content };
}

//#region SocialDialog（configs/layout/dialogs/social.ts 的 socialDialogLayout）

/**
 * 社交窗本体（600×560，五页签 + 五块页容器）
 *
 * 页签五枚实体 `TabItem`（`layout.tabs`：y 219、96×32、columns −204/−102/0/102/204），
 * 页容器只有一块 active（默认「帮会」）：帮会页是空容器，内容由 `GuildPanel.prefab` 填；
 * 其余四页的段落标题 / 滚动视口 / 输入槽 / 底部小键都是实体节点，行仍运行时生成。
 */
function buildSocialDialog() {
  const b = new PrefabBuilder("SocialDialog");
  const W = 600;
  const H = 560;
  /** 页签（layout.tabs） */
  const TAB = { size: { width: 96, height: 32 }, y: 219, columns: [-204, -102, 0, 102, 204], fontSize: 14 };
  /** 段落标题（layout.titleColor = gold[4] / titleFontSize = 12） */
  const TITLE = { fontSize: 12, color: T.gold[4] };
  /** 好友页三段（layout.friends） */
  const FRIENDS = {
    incoming: { x: 0, y: 150, width: 556, height: 96 },
    friend: { x: 0, y: 18, width: 556, height: 148 },
    outgoing: { x: 0, y: -110, width: 556, height: 96 },
    incomingTitle: { x: 0, y: 200, width: 560, height: 20 },
    friendTitle: { x: 0, y: 96, width: 560, height: 20 },
    outgoingTitle: { x: 0, y: -60, width: 560, height: 20 },
  };
  /** 敌人 / 附近 / 黑名单三页（layout.enemies / nearby / blocks） */
  const PAGE = { title: { x: 0, y: 200, width: 560, height: 20 }, list: { x: 0, y: 40, width: 556, height: 312 } };
  /** 底部「按名加人」一行（layout.addRow） */
  const ADD = { input: { x: -70, y: -226, width: 400, height: 30 }, button: { x: 195, y: -226 } };
  /** 帮会页示意（guildDialogLayout：提示 / 建帮行 / 列表首三行）—— 真页在 GuildPanel.prefab */
  const GUILD = {
    hint: { x: 0, y: 148, width: 560, height: 22 },
    name: { x: -60, y: 110, width: 360, height: 34 },
    create: { x: 195, y: 110 },
    listTop: 64,
    row: { width: 556, height: 48, radius: 6 },
  };

  const root = b.node("SocialDialog", null, {});
  b.ui(root, W, H);

  // ① 外壳实例（社交窗没有页脚 → 不传 foot）
  const preview = shellPreview(b, root, { width: W, height: H, title: "社 交", eyebrow: "好友 · 帮会" });

  // ② 帮会页示意：一句提示 + 建帮行 + 三行帮会（默认页是「帮会」，空着就看不见界面）
  b.label("preview_guild_hint", preview, {
    x: GUILD.hint.x,
    y: GUILD.hint.y,
    w: GUILD.hint.width,
    h: GUILD.hint.height,
    text: "你还没有加入帮会：可以自己创建一个，或申请加入下面任意一个",
    fontSize: 14,
    color: T.text[1],
  });
  b.roundRect("preview_guild_name_plate", preview, {
    x: GUILD.name.x,
    y: GUILD.name.y,
    w: GUILD.name.width,
    h: GUILD.name.height,
    fill: T.surface.input,
    stroke: T.line[2],
    lineWidth: 1,
    radius: T.radius.r2,
  });
  b.label("preview_guild_name_text", preview, {
    x: GUILD.name.x,
    y: GUILD.name.y,
    w: GUILD.name.width - 20,
    h: 18,
    text: "输入帮会名（2~12 字）",
    fontSize: 14,
    color: T.text[4],
    hAlign: 0,
  });
  b.toneButton("preview_guild_create", preview, {
    x: GUILD.create.x,
    y: GUILD.create.y,
    w: MIDDLE.width,
    h: MIDDLE.height,
    text: "创建帮会",
    fontSize: MIDDLE.fontSize,
    tone: "normal",
  });
  const guildRows = [
    { name: "铁血盟", leader: "帮主 铁头", count: "12 人" },
    { name: "青云阁", leader: "帮主 小满", count: "7 人" },
    { name: "夜行人", leader: "帮主 夜行者", count: "3 人" },
  ];
  guildRows.forEach((row, index) => {
    const cy = GUILD.listTop - GUILD.row.height / 2 - index * (GUILD.row.height + GAP);
    const node = b.group(`preview_guild_row_${index}`, preview, { x: 0, y: cy, w: GUILD.row.width, h: GUILD.row.height });
    b.roundRect("row_plate", node, {
      w: GUILD.row.width,
      h: GUILD.row.height,
      fill: T.surface[1],
      stroke: T.surface[3],
      lineWidth: 1,
      radius: GUILD.row.radius,
    });
    b.label("row_name", node, { x: -180, y: 0, w: 100, h: 20, text: row.name, fontSize: 14, color: T.text[1], hAlign: 0 });
    b.label("row_leader", node, { x: -40, y: 0, w: 170, h: 18, text: row.leader, fontSize: 11, color: T.text[3], hAlign: 0 });
    b.label("row_count", node, { x: 90, y: 0, w: 90, h: 18, text: row.count, fontSize: 11, color: T.text[3], hAlign: 0 });
    b.toneButton("row_apply", node, { x: 210, y: 0, w: SMALL.width, h: SMALL.height, text: "申请", fontSize: SMALL.fontSize, tone: "normal" });
  });

  // ③ 五枚实体页签
  const tabNames = ["guild", "friends", "enemies", "nearby", "blocks"];
  const tabTexts = ["帮 会", "好 友", "敌 人", "附 近", "黑名单"];
  const tabs = tabNames.map((key, index) =>
    b.tabItem(`social_dialog_tab_${key}`, root, {
      x: TAB.columns[index],
      y: TAB.y,
      w: TAB.size.width,
      h: TAB.size.height,
      text: tabTexts[index],
      fontSize: TAB.fontSize,
      ...TAB_STYLE,
    }),
  );

  // ④ 五块页容器（只有「帮会」亮着：默认页就是它，其余四块互为模版）
  const pageOf = (key, active) => b.group(`social_page_${key}`, root, { x: 0, y: 0, w: W, h: H, active });

  const pageGuild = pageOf("guild", true);
  const pageFriends = pageOf("friends", false);
  const pageEnemies = pageOf("enemies", false);
  const pageNearby = pageOf("nearby", false);
  const pageBlocks = pageOf("blocks", false);

  // ⑤ 好友页：三段「标题 + 列表」+ 按名加好友
  const incomingTitle = b.label("social_incoming_title", pageFriends, {
    x: FRIENDS.incomingTitle.x,
    y: FRIENDS.incomingTitle.y,
    w: FRIENDS.incomingTitle.width,
    h: FRIENDS.incomingTitle.height,
    text: "别人加我（0）",
    fontSize: TITLE.fontSize,
    color: TITLE.color,
  });
  const incoming = scrollList(b, pageFriends, "social_incoming_list", FRIENDS.incoming);
  const friendTitle = b.label("social_friend_title", pageFriends, {
    x: FRIENDS.friendTitle.x,
    y: FRIENDS.friendTitle.y,
    w: FRIENDS.friendTitle.width,
    h: FRIENDS.friendTitle.height,
    text: "我的好友（0）",
    fontSize: TITLE.fontSize,
    color: TITLE.color,
  });
  const friend = scrollList(b, pageFriends, "social_friend_list", FRIENDS.friend);
  const outgoingTitle = b.label("social_outgoing_title", pageFriends, {
    x: FRIENDS.outgoingTitle.x,
    y: FRIENDS.outgoingTitle.y,
    w: FRIENDS.outgoingTitle.width,
    h: FRIENDS.outgoingTitle.height,
    text: "我发出的申请（0）",
    fontSize: TITLE.fontSize,
    color: TITLE.color,
  });
  const outgoing = scrollList(b, pageFriends, "social_outgoing_list", FRIENDS.outgoing);
  const friendInputSlot = b.group("social_add_friend_input_slot", pageFriends, { x: ADD.input.x, y: ADD.input.y, w: ADD.input.width, h: ADD.input.height });
  const friendAddButton = b.toneButton("social_add_friend", pageFriends, {
    x: ADD.button.x,
    y: ADD.button.y,
    w: SMALL.width,
    h: SMALL.height,
    text: "加好友",
    fontSize: SMALL.fontSize,
    tone: "normal",
  });

  // ⑥ 敌人页
  const enemyTitle = b.label("social_enemy_title", pageEnemies, {
    x: PAGE.title.x,
    y: PAGE.title.y,
    w: PAGE.title.width,
    h: PAGE.title.height,
    text: "我标的敌人（0）",
    fontSize: TITLE.fontSize,
    color: TITLE.color,
  });
  const enemy = scrollList(b, pageEnemies, "social_enemy_list", PAGE.list);
  const enemyInputSlot = b.group("social_add_enemy_input_slot", pageEnemies, { x: ADD.input.x, y: ADD.input.y, w: ADD.input.width, h: ADD.input.height });
  const enemyAddButton = b.toneButton("social_add_enemy", pageEnemies, {
    x: ADD.button.x,
    y: ADD.button.y,
    w: SMALL.width,
    h: SMALL.height,
    text: "标敌人",
    fontSize: SMALL.fontSize,
    tone: "normal",
  });

  // ⑦ 附近页（没有底部输入行：加人是点行内按钮）
  const nearbyHint = b.label("social_nearby_hint", pageNearby, {
    x: PAGE.title.x,
    y: PAGE.title.y,
    w: PAGE.title.width,
    h: PAGE.title.height,
    text: "附近的人（0；同图可见，只显示此刻看得见的人）",
    fontSize: TITLE.fontSize,
    color: TITLE.color,
  });
  const nearby = scrollList(b, pageNearby, "social_nearby_list", PAGE.list);

  // ⑧ 黑名单页
  const blockTitle = b.label("social_block_title", pageBlocks, {
    x: PAGE.title.x,
    y: PAGE.title.y,
    w: PAGE.title.width,
    h: PAGE.title.height,
    text: "黑名单（0）",
    fontSize: TITLE.fontSize,
    color: TITLE.color,
  });
  const block = scrollList(b, pageBlocks, "social_block_list", PAGE.list);
  const blockInputSlot = b.group("social_add_block_input_slot", pageBlocks, { x: ADD.input.x, y: ADD.input.y, w: ADD.input.width, h: ADD.input.height });
  const blockAddButton = b.toneButton("social_add_block", pageBlocks, {
    x: ADD.button.x,
    y: ADD.button.y,
    w: SMALL.width,
    h: SMALL.height,
    text: "拉黑",
    fontSize: SMALL.fontSize,
    tone: "normal",
  });

  b.custom(scriptType("ui/components/dialogs/SocialBody.ts.meta"), root, {
    editorPreview: { __id__: preview },
    tabGuild: { __id__: tabs[0].item },
    tabFriends: { __id__: tabs[1].item },
    tabEnemies: { __id__: tabs[2].item },
    tabNearby: { __id__: tabs[3].item },
    tabBlocks: { __id__: tabs[4].item },
    pageGuild: { __id__: pageGuild },
    pageFriends: { __id__: pageFriends },
    pageEnemies: { __id__: pageEnemies },
    pageNearby: { __id__: pageNearby },
    pageBlocks: { __id__: pageBlocks },
    incomingTitle: { __id__: b.compIdOf(incomingTitle, "cc.Label") },
    incomingList: { __id__: incoming.scroll },
    incomingContent: { __id__: incoming.content },
    friendTitle: { __id__: b.compIdOf(friendTitle, "cc.Label") },
    friendList: { __id__: friend.scroll },
    friendContent: { __id__: friend.content },
    outgoingTitle: { __id__: b.compIdOf(outgoingTitle, "cc.Label") },
    outgoingList: { __id__: outgoing.scroll },
    outgoingContent: { __id__: outgoing.content },
    enemyTitle: { __id__: b.compIdOf(enemyTitle, "cc.Label") },
    enemyList: { __id__: enemy.scroll },
    enemyContent: { __id__: enemy.content },
    nearbyHint: { __id__: b.compIdOf(nearbyHint, "cc.Label") },
    nearbyList: { __id__: nearby.scroll },
    nearbyContent: { __id__: nearby.content },
    blockTitle: { __id__: b.compIdOf(blockTitle, "cc.Label") },
    blockList: { __id__: block.scroll },
    blockContent: { __id__: block.content },
    friendInputSlot: { __id__: friendInputSlot },
    friendAddButton: { __id__: friendAddButton.tone },
    enemyInputSlot: { __id__: enemyInputSlot },
    enemyAddButton: { __id__: enemyAddButton.tone },
    blockInputSlot: { __id__: blockInputSlot },
    blockAddButton: { __id__: blockAddButton.tone },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region GuildPanel（configs/layout/dialogs/social.ts 的 guildDialogLayout）

/**
 * 帮会页本体（内嵌在社交窗「帮会」页，不是弹窗）
 *
 * 两形态各一块容器：`guild_guest`（默认 active）/ `guild_member`（inactive 模板），
 * 按服务端的 `myGuild` 是否为空切。未加入页的创建行、已加入页的成员 / 待审批两块列表、
 * 公告编辑槽、退出·解散两枚同点小键都是实体节点；行仍数据驱动。
 */
function buildGuildPanel() {
  const b = new PrefabBuilder("GuildPanel");
  /** 根尺寸取社交窗大小：`guildDialogLayout` 的坐标是弹窗坐标，原样落在根上 */
  const W = 600;
  const H = 560;

  /** 未加入（layout.guest） */
  const GUEST = {
    hint: { x: 0, y: 148, width: 560, height: 22, fontSize: 14, color: T.text[1] },
    name: { x: -60, y: 110, width: 360, height: 34 },
    create: { x: 195, y: 110 },
    listTitle: { x: 0, y: 78, width: 560, height: 20, fontSize: 13, color: T.gold[4] },
    list: { x: 0, y: -86, width: 556, height: 300 },
  };
  /** 已加入（layout.member） */
  const MEMBER = {
    name: { x: -110, y: 148, width: 340, height: 24, fontSize: 16, color: T.gold[4] },
    summary: { x: 140, y: 148, width: 280, height: 22, fontSize: 12, color: T.text[3] },
    notice: { x: 0, y: 116, width: 548, height: 22, fontSize: 12, color: T.text[2] },
    noticeInput: { x: -60, y: 86, width: 360, height: 30 },
    saveButton: { x: 195, y: 86 },
    memberTitle: { x: 0, y: 56, width: 560, height: 20, fontSize: 13, color: T.gold[4] },
    memberList: { x: 0, y: -34, width: 556, height: 160 },
    applicantTitle: { x: 0, y: -126, width: 560, height: 20, fontSize: 13, color: T.gold[4] },
    applicantList: { x: 0, y: -184, width: 556, height: 104 },
    /** 退出 / 解散二选一，都摆 singleButtonPosition */
    singleButton: { x: 0, y: -254 },
  };
  const SMALL_BTN = { width: 56.5, height: 24, fontSize: 10 };

  const root = b.node("GuildPanel", null, {});
  b.ui(root, W, H);

  // ① 未加入（默认形态）
  const guest = b.group("guild_guest", root, { x: 0, y: 0, w: W, h: H });
  const guestHint = b.label("guild_guest_hint", guest, {
    x: GUEST.hint.x,
    y: GUEST.hint.y,
    w: GUEST.hint.width,
    h: GUEST.hint.height,
    text: "你还没有加入帮会：可以自己创建一个，或申请加入下面任意一个",
    fontSize: GUEST.hint.fontSize,
    color: GUEST.hint.color,
  });
  const nameSlot = b.group("guild_name_input_slot", guest, { x: GUEST.name.x, y: GUEST.name.y, w: GUEST.name.width, h: GUEST.name.height });
  const createButton = b.toneButton("guild_create_button", guest, {
    x: GUEST.create.x,
    y: GUEST.create.y,
    w: MIDDLE.width,
    h: MIDDLE.height,
    text: "创建帮会",
    fontSize: MIDDLE.fontSize,
    tone: "normal",
  });
  const listTitle = b.label("guild_list_title", guest, {
    x: GUEST.listTitle.x,
    y: GUEST.listTitle.y,
    w: GUEST.listTitle.width,
    h: GUEST.listTitle.height,
    text: "全部帮会（0）",
    fontSize: GUEST.listTitle.fontSize,
    color: GUEST.listTitle.color,
  });
  const list = scrollList(b, guest, "guild_list", GUEST.list);

  // ② 已加入（inactive 模板：编辑器里切 active 就能改）
  const member = b.group("guild_member", root, { x: 0, y: 0, w: W, h: H, active: false });
  const memberName = b.label("guild_member_name", member, {
    x: MEMBER.name.x,
    y: MEMBER.name.y,
    w: MEMBER.name.width,
    h: MEMBER.name.height,
    text: "铁血盟",
    fontSize: MEMBER.name.fontSize,
    color: MEMBER.name.color,
  });
  const memberSummary = b.label("guild_member_summary", member, {
    x: MEMBER.summary.x,
    y: MEMBER.summary.y,
    w: MEMBER.summary.width,
    h: MEMBER.summary.height,
    text: "12/50 人 · 我的职位：成员",
    fontSize: MEMBER.summary.fontSize,
    color: MEMBER.summary.color,
  });
  const notice = b.label("guild_notice", member, {
    x: MEMBER.notice.x,
    y: MEMBER.notice.y,
    w: MEMBER.notice.width,
    h: MEMBER.notice.height,
    text: "公告：（暂无）",
    fontSize: MEMBER.notice.fontSize,
    color: MEMBER.notice.color,
  });
  const noticeSlot = b.group("guild_notice_input_slot", member, {
    x: MEMBER.noticeInput.x,
    y: MEMBER.noticeInput.y,
    w: MEMBER.noticeInput.width,
    h: MEMBER.noticeInput.height,
  });
  const saveButton = b.toneButton("guild_notice_save_button", member, {
    x: MEMBER.saveButton.x,
    y: MEMBER.saveButton.y,
    w: SMALL_BTN.width,
    h: SMALL_BTN.height,
    text: "保存公告",
    fontSize: SMALL_BTN.fontSize,
    tone: "normal",
  });
  const memberTitle = b.label("guild_member_title", member, {
    x: MEMBER.memberTitle.x,
    y: MEMBER.memberTitle.y,
    w: MEMBER.memberTitle.width,
    h: MEMBER.memberTitle.height,
    text: "成员（0/0）",
    fontSize: MEMBER.memberTitle.fontSize,
    color: MEMBER.memberTitle.color,
  });
  const memberList = scrollList(b, member, "guild_member_list", MEMBER.memberList);
  const applicantTitle = b.label("guild_applicant_title", member, {
    x: MEMBER.applicantTitle.x,
    y: MEMBER.applicantTitle.y,
    w: MEMBER.applicantTitle.width,
    h: MEMBER.applicantTitle.height,
    text: "待审批（0）",
    fontSize: MEMBER.applicantTitle.fontSize,
    color: MEMBER.applicantTitle.color,
  });
  const applicantList = scrollList(b, member, "guild_applicant_list", MEMBER.applicantList);
  // 退出 / 解散同点摆位（服务端 canDisband 决定亮哪一枚）
  const leaveButton = b.toneButton("guild_leave_button", member, {
    x: MEMBER.singleButton.x,
    y: MEMBER.singleButton.y,
    w: SMALL_BTN.width,
    h: SMALL_BTN.height,
    text: "退出帮会",
    fontSize: SMALL_BTN.fontSize,
    tone: "normal",
  });
  const disbandButton = b.toneButton("guild_disband_button", member, {
    x: MEMBER.singleButton.x,
    y: MEMBER.singleButton.y,
    w: SMALL_BTN.width,
    h: SMALL_BTN.height,
    text: "解散帮会",
    fontSize: SMALL_BTN.fontSize,
    tone: "normal",
  });

  b.custom(scriptType("ui/components/dialogs/GuildBody.ts.meta"), root, {
    guestForm: { __id__: guest },
    memberForm: { __id__: member },
    guestHint: { __id__: b.compIdOf(guestHint, "cc.Label") },
    nameSlot: { __id__: nameSlot },
    createButton: { __id__: createButton.tone },
    listTitle: { __id__: b.compIdOf(listTitle, "cc.Label") },
    list: { __id__: list.scroll },
    listContent: { __id__: list.content },
    memberName: { __id__: b.compIdOf(memberName, "cc.Label") },
    memberSummary: { __id__: b.compIdOf(memberSummary, "cc.Label") },
    notice: { __id__: b.compIdOf(notice, "cc.Label") },
    noticeSlot: { __id__: noticeSlot },
    saveButton: { __id__: saveButton.tone },
    memberTitle: { __id__: b.compIdOf(memberTitle, "cc.Label") },
    memberList: { __id__: memberList.scroll },
    memberContent: { __id__: memberList.content },
    applicantTitle: { __id__: b.compIdOf(applicantTitle, "cc.Label") },
    applicantList: { __id__: applicantList.scroll },
    applicantContent: { __id__: applicantList.content },
    leaveButton: { __id__: leaveButton.tone },
    disbandButton: { __id__: disbandButton.tone },
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [buildSocialDialog(), buildGuildPanel()];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
