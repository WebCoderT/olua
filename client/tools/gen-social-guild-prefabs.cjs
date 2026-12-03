#!/usr/bin/env node
/**
 * 「社交行 + 社交窗 + 帮会页」prefab 生成器（#1620 批 4c 起，#1853 按稿 13 重做）
 *
 * 生成 `ui/prefabs/dialogs/` 下的五份：
 * - `SocialRow.prefab`（列表行：头像 / 名字 + 标签 / 说明 / 行尾动作键 / 自己那一行的金边）
 * - `SocialSection.prefab`（一段列表：段落头 `标题 + 计数 + 通栏线` / 空态 / 行容器）
 * - `GuildMemberTop.prefab`（帮会页正文顶端：`g-head` + `notice-bar`）
 * - `SocialDialog.prefab`（社交窗 600×460：页签 + 五页，每页「正文滚动 + 页脚带」）
 * - `GuildPanel.prefab`（帮会页，内嵌进「帮会」页签：未加入 / 已加入两形态）
 *
 * ## 为什么行与段落都要单独成 prefab
 * 稿 13 的行是 `[头像] [名字 + 标签 / 说明] ……… [动作键]` 两行结构，好友 / 成员 / 待审批
 * 三处完全同构。以前这三十多个节点由 `SocialDialog` / `GuildPanel` 在代码里逐个
 * `UiHelper.createLabel` + `Graphics` 画出来（两份各画一遍，`audit-ui-prefab-only` 里
 * 两个文件合计 79 处）—— 改一次行高要改两处，还永远对不上稿。现在只有这一份骨架，
 * 运行时按数据实例化，代码只写 `label.string` / `node.active`。
 *
 * 段落（`SocialSection`）与顶端两件（`GuildMemberTop`）是**滚动区内容的孩子**：
 * `ScrollArea.prefab` 的 content 在实例内部，往里摆东西只能走 `mountedChildren`，
 * 而那份表只许登记嵌套实例（`tools/audit-prefab-nesting.cjs` 第 5 条）——
 * 所以它们必须是 prefab，好处是编辑器里看到的就是真样板。
 *
 * ## 结构口径
 * - 名字块的**左移是 Layout 干的**：头像 `active=false` 时横向 Layout 跳过它，名字自然贴左缘；
 * - 动作键**右对齐也是 Layout 干的**：`actions` 组固定右缘、内部横向右起排（RIGHT_TO_LEFT），
 *   给几个键就露几个槽，第 1 枚永远贴最右；
 * - 标签（「好友」）跟着名字走：`name_row` 是横向 Layout，名字用 `Overflow.NONE`（宽度随文字
 *   变），引擎对子节点 `SIZE_CHANGED` 会重排（layout.ts `_doLayoutDirty`），所以标签永远紧贴名字；
 * - 页签 / 段落头 / 页脚带 / 输入框全是实体件：`TabBar` / `ScrollArea` / `InputField` / `ToneButton`
 *   四枚 lib 实例 + 段落头三件（标题 / 计数 / 通栏细线）。
 *
 * 几何与配色按 configs 的口径烘进 prefab（`configs/layout/dialogs/social.ts` 的
 * socialDialogLayout.row / guildDialogLayout、`tokens.ts` 配色、`sizes.ts` 的按钮档）——
 * configs 里那一份是同一口径的**镜像**，守点按它校验，改数值要两边一起改。
 *
 * 用法：node client/tools/gen-social-guild-prefabs.cjs
 */
const { PrefabBuilder, scriptType, TOKENS, prefabRef, addNestedShell } = require("./lib/prefab-builder.cjs");
const { addTabBar } = require("./lib/tab-bar-part.cjs");
const { addScrollArea, mountInScrollArea, addRoundPlate, addInputField, addDivider } = require("./lib/lib-parts.cjs");

const T = TOKENS;
/** 页签两态配色（`socialDialogLayout.tabs`：金底深字 / 暗底亮字） */
const TAB_STYLE = {
  activeFill: T.gold[4],
  activeText: T.surface[3],
  idleFill: T.surface[2],
  idleText: T.text[1],
  idleBorder: T.surface[3],
  radius: T.radius.r2,
};
/** 小键档（`socialDialogLayout.row.action`：56×24 + f10） */
const SMALL = { width: 56, height: 24, fontSize: T.fontSize.f10 };
/** 中键档（建帮 / 加人：92×36 + f12；`uiSize.middleButtonSize` 同档） */
const MIDDLE = { width: 92, height: 36, fontSize: T.fontSize.f12 };
/** 页脚主档（稿 13 `.panel-foot`：100×36 danger） */
const FOOT = { width: 100, height: 36, fontSize: T.fontSize.f12 };
/** 行内间距（稿 `.row{padding:0 10px}`；`gap:12`；动作键 `gap:4`） */
const ROW = {
  width: 558,
  height: 52,
  padX: T.spacing.sp5,
  gap: T.spacing.sp6,
  radius: T.radius.r2,
  avatar: 28,
  mainWidth: 368,
  actionsWidth: 236,
  /** 动作键中心 x（右起：240 / 180 / 120 / 60 —— 右缘 268 = 行右缘 279 − 1 描边 − 10 内距 + 3） */
  actionX: [240, 180, 120, 60],
  /** 角标中心 x（右缘贴 268） */
  badgeX: 252,
  /** 名字与「好友」标签的间距（稿里是名字后一个空格，取 6） */
  nameGap: T.spacing.sp3,
};
/** 段落头（稿 `.sec-t`：标题 12 金 / 计数 10 灰 / 通栏 1px 线） */
const SECTION = {
  height: 19,
  titleFontSize: T.fontSize.f12,
  countFontSize: T.fontSize.f10,
  /** 段落头内的间距（稿 `.sec-t{gap:var(--sp-4)}` = 8：标题 → 计数 → 通栏线各 8） */
  gap: T.spacing.sp4,
  rowGap: T.spacing.sp3,
  bottomGap: T.spacing.sp3,
  /** 通栏线固定宽度：超出滚动区右缘的部分由 Mask 裁掉，于是「画到右缘」不用算坐标 */
  ruleWidth: 900,
};

//#region SocialRow（configs/layout/dialogs/social.ts 的 socialDialogLayout.row）

/**
 * 一行：头像是可隐的、名字块靠 Layout 跟着走、动作键右对齐
 *
 * 组件 `SocialRow` 的 `@property` 全部指向这里建出来的节点；文本一律 `TextLabel` 实例。
 */
function buildSocialRow() {
  const b = new PrefabBuilder("SocialRow");
  const W = ROW.width;
  const H = ROW.height;

  const root = b.node("SocialRow", null, {});
  b.ui(root, W, H);

  // ① 行底（稿 `.row`：rgba(0,0,0,.24) 底 + line-1 描边 + r-2 圆角）
  addRoundPlate(b, root, {
    name: "row_bg",
    w: W,
    h: H,
    fill: T.overlay.rowFill,
    stroke: T.line[1],
    lineWidth: 1,
    radius: ROW.radius,
  });

  // ② 自己那一行（稿 `.row--me`：金边 + 左侧 2px 金条）
  const selfMark = b.group("self_mark", root, { x: 0, y: 0, w: W, h: H, active: false });
  addRoundPlate(b, selfMark, {
    name: "self_bar",
    x: -W / 2 + ROW.radius / 2,
    w: 2,
    h: H,
    fill: T.gold[3],
    lineWidth: 0,
    radius: 1,
  });
  addRoundPlate(b, selfMark, {
    name: "self_frame",
    w: W,
    h: H,
    fill: T.overlay.transparent,
    stroke: T.gold[2],
    lineWidth: 1,
    radius: ROW.radius,
  });

  // ③ 左侧簇（头像 + 名字块）：横向 Layout，头像隐了就自动左移
  const content = b.group("row_content", root, { x: 0, y: 0, w: W - 2, h: H });
  b.layout(content, {
    type: "horizontal",
    resizeMode: 0,
    spacingX: ROW.gap,
    paddingLeft: ROW.padX,
    paddingRight: ROW.padX,
  });

  const avatar = b.group("row_avatar", content, { x: 0, y: 0, w: ROW.avatar, h: H, active: true });
  addRoundPlate(b, avatar, {
    name: "avatar_plate",
    w: ROW.avatar,
    h: ROW.avatar,
    fill: T.surface.avatarPlate,
    stroke: T.gold[2],
    lineWidth: 1,
    radius: T.radius.r2,
  });
  const avatarLabel = b.text("avatar_label", avatar, {
    x: 0,
    y: 0,
    w: ROW.avatar,
    h: ROW.avatar,
    text: "战",
    fontSize: T.fontSize.f12,
    color: T.gold[4],
    overflow: 0,
  });

  const main = b.group("row_main", content, { x: 0, y: 0, w: ROW.mainWidth, h: H });
  // 名字 + 标签：名字宽度随文字（Overflow.NONE），标签因此永远紧贴名字右缘
  const nameRow = b.group("row_name_row", main, { x: 0, y: 10, w: ROW.mainWidth, h: 22 });
  b.layout(nameRow, { type: "horizontal", resizeMode: 0, spacingX: ROW.nameGap });
  const name = b.text("row_name", nameRow, {
    x: 0,
    y: 0,
    w: 100,
    h: 22,
    text: "夜鸦",
    fontSize: T.fontSize.f14,
    color: T.text[1],
    overflow: 0,
    hAlign: 0,
  });
  const tag = b.group("row_tag", nameRow, { x: 0, y: 0, w: 40, h: 22, active: false });
  addRoundPlate(b, tag, {
    name: "tag_plate",
    w: 40,
    h: 22,
    fill: T.badge.jade.fill,
    stroke: T.badge.jade.border,
    lineWidth: 1,
    radius: T.radius.r2,
  });
  const tagLabel = b.text("tag_label", tag, {
    x: 0,
    y: 0,
    w: 40,
    h: 22,
    text: "好友",
    fontSize: T.fontSize.f11,
    color: T.badge.jade.text,
    overflow: 0,
  });
  const meta = b.text("row_meta", main, {
    x: 0,
    y: -12,
    w: ROW.mainWidth,
    h: 18,
    text: "38 级 · 法师 ·「义薄云天」",
    fontSize: T.fontSize.f12,
    color: T.text[3],
    hAlign: 0,
  });

  // ④ 行尾动作键（右起第 1~4 枚；默认只露第 1 枚，编辑器里看得见有按钮）
  const actionNodes = ROW.actionX.map((x, index) =>
    b.toneButton(`row_action${index + 1}`, root, {
      x,
      y: 0,
      w: SMALL.width,
      h: SMALL.height,
      text: index === 0 ? "动作" : "",
      fontSize: SMALL.fontSize,
      tone: "ghost",
      active: index === 0,
    }).node,
  );

  // ⑤ 行尾角标（稿 `.badge--gold` 32×18：自报职位「长老」）
  const badge = b.group("row_badge", root, { x: ROW.badgeX, y: 0, w: 32, h: 18, active: false });
  addRoundPlate(b, badge, {
    name: "badge_plate",
    w: 32,
    h: 18,
    fill: T.badge.gold.fill,
    stroke: T.badge.gold.border,
    lineWidth: 1,
    radius: 9,
  });
  const badgeLabel = b.text("badge_label", badge, {
    x: 0,
    y: 0,
    w: 32,
    h: 18,
    text: "长老",
    fontSize: T.fontSize.f10,
    color: T.badge.gold.text,
    overflow: 0,
  });

  // 关系色组件挂在名字行上（它只管把 configs/social 的关系色落到名字的 Label）
  const relation = b.component(scriptType("ui/components/common/RelationLabel.ts.meta"), nameRow, {
    labelNode: { __id__: name },
  });

  b.custom(scriptType("ui/components/dialogs/SocialRow.ts.meta"), root, {
    selfMarkNode: { __id__: selfMark },
    avatarNode: { __id__: avatar },
    avatarLabelNode: { __id__: avatarLabel },
    nameNode: { __id__: name },
    tagNode: { __id__: tag },
    tagLabelNode: { __id__: tagLabel },
    metaLabelNode: { __id__: meta },
    badgeNode: { __id__: badge },
    badgeLabelNode: { __id__: badgeLabel },
    action1Node: { __id__: actionNodes[0] },
    action2Node: { __id__: actionNodes[1] },
    action3Node: { __id__: actionNodes[2] },
    action4Node: { __id__: actionNodes[3] },
  });
  // 关系组件必须被序列化成「挂在名字行上」，别让它变成游离组件
  void relation;

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region 段落 / 帮会页顶端两件（各自一份 prefab）

/**
 * 段落 prefab（`SocialSection.prefab`）：段落头 + 空态 + 行容器
 *
 * 为什么段落要单独成一份 prefab：段落是**滚动区内容**的孩子，而 `ScrollArea.prefab` 的
 * content 在实例内部 —— 往实例内部摆东西只能走 `mountedChildren`，那份表只许登记嵌套实例
 * （`tools/audit-prefab-nesting.cjs` 第 5 条）。段落因此是一枚实例，而不是手拼的节点。
 *
 * 段落头是**横向 Layout**：标题与计数都 `Overflow.NONE`（宽度随文字），
 * 通栏细线固定超长挂最后、超出右缘的部分由 Mask 裁掉 —— 「从计数右侧画到右缘」是布出来的。
 */
function buildSocialSection() {
  const b = new PrefabBuilder("SocialSection");
  const W = ROW.width;

  const root = b.node("SocialSection", null, {});
  b.ui(root, W, 0);
  b.layout(root, { type: "vertical", spacingY: SECTION.rowGap, paddingBottom: SECTION.bottomGap, resizeMode: 1 });

  const header = b.group("sec_header", root, { x: 0, y: 0, w: W, h: SECTION.height });
  b.layout(header, { type: "horizontal", resizeMode: 0, spacingX: SECTION.gap });
  const title = b.text("sec_title", header, {
    x: 0,
    y: 0,
    w: 48,
    h: SECTION.height,
    text: "标题",
    fontSize: SECTION.titleFontSize,
    color: T.gold[4],
    overflow: 0,
    hAlign: 0,
  });
  const count = b.text("sec_count", header, {
    x: 0,
    y: 0,
    w: 16,
    h: SECTION.height,
    text: "0",
    fontSize: SECTION.countFontSize,
    color: T.text[4],
    overflow: 0,
    hAlign: 0,
  });
  addDivider(b, header, { name: "sec_rule", x: 0, y: 0, w: SECTION.ruleWidth, h: 1, color: T.line[1] });

  // 空态（稿的空列表就是一行灰字）：实体节点，运行时只切 active + 写一句文案
  const empty = b.text("sec_empty", root, {
    x: 0,
    y: 0,
    w: W,
    h: 32,
    text: "（空）",
    fontSize: T.fontSize.f12,
    color: T.text[3],
    hAlign: 0,
    active: false,
  });
  const list = b.group("sec_list", root, { x: 0, y: 0, w: W, h: 0 });
  b.layout(list, { type: "vertical", spacingY: SECTION.rowGap, resizeMode: 1 });

  b.custom(scriptType("ui/components/dialogs/SocialSection.ts.meta"), root, {
    titleNode: { __id__: title },
    countNode: { __id__: count },
    emptyNode: { __id__: empty },
    contentNode: { __id__: list },
    title: "标题",
    countText: "0",
    emptyText: "（空）",
  });

  return b.finish("ui/prefabs/dialogs");
}

/**
 * 帮会页正文顶端两件 prefab（`GuildMemberTop.prefab`）：`g-head` + `notice-bar`
 *
 * 稿 13 里这两件**属于正文滚动区**（跟着列表一起滚），所以同样只能是挂在
 * `guild_member_scroll` 上的**实例**（理由同 `SocialSection`）。
 */
function buildGuildMemberTop() {
  const b = new PrefabBuilder("GuildMemberTop");
  const W = ROW.width;

  const root = b.node("GuildMemberTop", null, {});
  b.ui(root, W, 0);
  b.layout(root, { type: "vertical", spacingY: SECTION.rowGap, resizeMode: 1 });

  // ① 帮会名 + 人数职位（稿 `.g-head`：底边一条 1px 线）
  const head = b.group("guild_head", root, { x: 0, y: 0, w: W, h: 37 });
  const name = b.text("guild_head_name", head, {
    x: -W / 2 + 170,
    y: 2,
    w: 340,
    h: 28,
    text: "义薄云天",
    fontSize: T.fontSize.f18,
    color: T.gold[4],
    hAlign: 0,
  });
  const summary = b.text("guild_head_summary", head, {
    x: W / 2 - 140,
    y: 0,
    w: 280,
    h: 18,
    text: "0 / 0 人 · 我的职位：成员",
    fontSize: T.fontSize.f11,
    color: T.text[3],
    hAlign: 2,
  });
  addDivider(b, head, { name: "guild_head_rule", x: 0, y: -18, w: W, h: 1, color: T.line[1] });

  // ② 公告条（稿 `.notice-bar`：公告标签 + 正文 + 编辑 / 输入框 + 保存）
  const bar = b.group("guild_notice_bar", root, { x: 0, y: 0, w: W, h: 42 });
  addRoundPlate(b, bar, {
    name: "notice_plate",
    w: W,
    h: 42,
    fill: T.overlay.rowFill,
    stroke: T.line[1],
    lineWidth: 1,
    radius: T.radius.r2,
  });
  b.text("guild_notice_tag", bar, {
    x: -W / 2 + 24,
    y: 0,
    w: 24,
    h: 18,
    text: "公告",
    fontSize: T.fontSize.f11,
    color: T.gold[3],
    hAlign: 0,
  });
  const notice = b.text("guild_notice", bar, {
    x: -16,
    y: 0,
    w: 435,
    h: 20,
    text: "公告：（暂无）",
    fontSize: T.fontSize.f12,
    color: T.text[2],
    hAlign: 0,
  });
  const editButton = b.toneButton("guild_notice_edit_button", bar, {
    x: 238,
    y: 0,
    w: SMALL.width,
    h: SMALL.height,
    text: "编辑",
    fontSize: SMALL.fontSize,
    tone: "ghost",
  });
  // 编辑态：输入框盖住正文位，右侧换成「保存」（两态互斥，运行时只切 active）
  // 输入框本体是 lib 实例（EditBox 在里面），隐身要藏**外层槽位**：实例占位节点只有
  // `_parent` / `_prefab`，没有 `_active` 可覆写。
  const inputSlot = b.group("guild_notice_input_slot", bar, { x: -44, y: 0, w: 380, h: 30, active: false });
  addInputField(b, inputSlot, {
    name: "guild_notice_input",
    x: 0,
    y: 0,
    w: 380,
    h: 30,
    placeholder: "输入新公告（0~200 字）",
  });
  const saveButton = b.toneButton("guild_notice_save_button", bar, {
    x: 238,
    y: 0,
    w: SMALL.width,
    h: SMALL.height,
    text: "保存",
    fontSize: SMALL.fontSize,
    tone: "gold",
    active: false,
  });

  b.custom(scriptType("ui/components/dialogs/GuildMemberTop.ts.meta"), root, {
    nameNode: { __id__: name },
    summaryNode: { __id__: summary },
    noticeNode: { __id__: notice },
    editButtonNode: { __id__: editButton.node },
    inputSlotNode: { __id__: inputSlot },
    saveButtonNode: { __id__: saveButton.node },
    guildName: "义薄云天",
    summaryText: "0 / 0 人 · 我的职位：成员",
    noticeText: "公告：（暂无）",
  });

  return b.finish("ui/prefabs/dialogs");
}

/**
 * 往父节点挂一段段落实例（文案走组件 props：编辑器里也看得到真标题）
 *
 * `title` / `countText` / `emptyText` 是数据的初始值，运行时由弹窗按快照覆盖。
 */
function sectionInstance(b, parentId, opt) {
  return b.instance(parentId, {
    rel: "ui/prefabs/dialogs/SocialSection.prefab",
    name: opt.name,
    overrides: [
      { comp: `SocialSection|${scriptType("ui/components/dialogs/SocialSection.ts.meta")}`, path: ["title"], value: opt.title },
      { comp: `SocialSection|${scriptType("ui/components/dialogs/SocialSection.ts.meta")}`, path: ["countText"], value: opt.count ?? "0" },
      { comp: `SocialSection|${scriptType("ui/components/dialogs/SocialSection.ts.meta")}`, path: ["emptyText"], value: opt.emptyText ?? "" },
    ],
  });
}

/**
 * 页脚带（稿 `.panel-foot`：598×53、`rgba(0,0,0,.2)` 底、顶部 1px、下圆角 6）
 *
 * 页级按钮一律进这里（不随正文滚动）—— 稿的 `.panel-foot` 就是这条带子。
 *
 * @returns 页脚带的节点 id（里面的输入框 / 按钮由调用方接着摆）
 */
/**
 * 页脚带（稿 `.panel-foot`：598×53、`rgba(0,0,0,.2)` 底、顶部 1px、下圆角 6）
 *
 * 页级按钮一律进这里（不随正文滚动）—— 稿的 `.panel-foot` 就是这条带子。
 *
 * @returns 页脚带的节点 id（里面的输入框 / 按钮由调用方接着摆）
 */
function footBand(b, parent, name) {
  const W = 598;
  const H = 53;
  const band = b.group(name, parent, { x: 0, y: -202.5, w: W, h: H });
  addRoundPlate(b, band, {
    name: `${name}_plate`,
    w: W,
    h: H,
    fill: T.overlay.footBand,
    lineWidth: 0,
    radius: T.radius.r3,
  });
  addDivider(b, band, { name: `${name}_rule`, x: 0, y: H / 2 - 1, w: W, h: 1, color: T.line[1] });
  return band;
}

//#endregion

//#region SocialDialog（configs/layout/dialogs/social.ts 的 socialDialogLayout）

/**
 * 社交窗本体（600×460）
 *
 * 五块页容器只有一块 active（默认「帮会」）。四页各自「正文一条滚动 + 页脚带」：
 * - 正文滚动区 558×308 @ (0,−22)（顶 = 页签下沿 +10，底 = 页脚带上沿）；
 * - 页脚带 598×53 @ (0,−202.5)（好友 / 敌人 / 黑名单三页是「输入 + 加人」，附近页没有）。
 *
 * 「帮会」页是空容器：内容由 `GuildPanel.prefab` 填（它有自己的 `GuildBody`）。
 */
function buildSocialDialog() {
  const b = new PrefabBuilder("SocialDialog");
  const W = 600;
  const H = 460;
  const TAB = { size: { width: 96, height: 32 }, y: 158, columns: [-200, -100, 0, 100, 200], fontSize: T.fontSize.f14 };
  /** 正文滚动区（顶 132 / 底 −176 → 308 高，中心 −22） */
  const BODY = { x: 0, y: -22, width: 558, height: 308 };
  const ROW_PREFAB = prefabRef("ui/prefabs/dialogs/SocialRow.prefab");

  const root = b.node("SocialDialog", null, {});
  b.ui(root, W, H);
  // #1717 编辑时可见真壳（首子节点，底板垫底；运行时由 adoptNestedShell 绑行为）
  addNestedShell(b, root, { width: W, height: H, title: "社 交" });

  // ① 页签条（`TabBar.prefab` 实例装五颗页签）
  const tabBar = addTabBar(b, root, {
    name: "social_dialog_tabs",
    x: 0,
    y: TAB.y,
    itemWidth: TAB.size.width,
    itemHeight: TAB.size.height,
    gap: TAB.columns[1] - TAB.columns[0] - TAB.size.width,
    fontSize: TAB.fontSize,
  });

  // ② 五块页容器（只有「帮会」亮着：默认页就是它，其余四块互为模板）
  const pageOf = (key, active) => b.group(`social_page_${key}`, root, { x: 0, y: 0, w: W, h: H, active });
  const pageGuild = pageOf("guild", true);
  const pageFriends = pageOf("friends", false);
  const pageEnemies = pageOf("enemies", false);
  const pageNearby = pageOf("nearby", false);
  const pageBlocks = pageOf("blocks", false);

  /** 一页 = 滚动区（内容里三层段落 / 一层段落） */
  const pageScroll = (page, name) =>
    addScrollArea(b, page, { name, x: BODY.x, y: BODY.y, w: BODY.width, h: BODY.height, spacingY: SECTION.bottomGap });

  // ③ 好友页：别人加我 / 我的好友 / 我发出的申请
  const friendsScroll = pageScroll(pageFriends, "social_friends_scroll");
  let inSection;
  let friendSection;
  let outSection;
  mountInScrollArea(b, friendsScroll, () => {
    inSection = sectionInstance(b, friendsScroll, {
      name: "social_incoming_section",
      title: "别人加我",
      emptyText: "（没有等你处理的申请）",
    });
    friendSection = sectionInstance(b, friendsScroll, {
      name: "social_friend_section",
      title: "我的好友",
      emptyText: "（还没有好友：在「附近」点「加好友」，或按名字申请）",
    });
    outSection = sectionInstance(b, friendsScroll, {
      name: "social_outgoing_section",
      title: "我发出的申请",
      emptyText: "（没有等对方处理的申请）",
    });
  });
  const friendsFoot = footBand(b, pageFriends, "social_friends_footer");
  const friendInputSlot = addInputField(b, friendsFoot, {
    name: "social_add_friend_input_slot",
    x: -49,
    y: 0,
    w: 460,
    h: 32,
    placeholder: "输入角色名加好友",
  });
  const friendAddButton = b.toneButton("social_add_friend", friendsFoot, {
    x: 233,
    y: 0,
    w: MIDDLE.width,
    h: MIDDLE.height,
    text: "加好友",
    fontSize: MIDDLE.fontSize,
    tone: "gold",
  });

  // ④ 敌人页
  const enemyScroll = pageScroll(pageEnemies, "social_enemy_scroll");
  let enemySection;
  mountInScrollArea(b, enemyScroll, () => {
    enemySection = sectionInstance(b, enemyScroll, {
      name: "social_enemy_section",
      title: "我标的敌人",
      emptyText: "（还没标过谁：把名字标成敌人后，你看到他的名字就是红的）",
    });
  });
  const enemyFoot = footBand(b, pageEnemies, "social_enemy_footer");
  const enemyInputSlot = addInputField(b, enemyFoot, {
    name: "social_add_enemy_input_slot",
    x: -49,
    y: 0,
    w: 460,
    h: 32,
    placeholder: "输入角色名标敌人",
  });
  const enemyAddButton = b.toneButton("social_add_enemy", enemyFoot, {
    x: 233,
    y: 0,
    w: MIDDLE.width,
    h: MIDDLE.height,
    text: "标敌人",
    fontSize: MIDDLE.fontSize,
    tone: "normal",
  });

  // ⑤ 附近页（没有页脚：加人是点行内按钮）
  const nearbyScroll = pageScroll(pageNearby, "social_nearby_scroll");
  let nearbySection;
  mountInScrollArea(b, nearbyScroll, () => {
    nearbySection = sectionInstance(b, nearbyScroll, {
      name: "social_nearby_section",
      title: "附近的人",
      emptyText: "（附近没有其他玩家）",
    });
  });

  // ⑥ 黑名单页
  const blockScroll = pageScroll(pageBlocks, "social_block_scroll");
  let blockSection;
  mountInScrollArea(b, blockScroll, () => {
    blockSection = sectionInstance(b, blockScroll, {
      name: "social_block_section",
      title: "黑名单",
      emptyText: "（黑名单是空的：在「附近」点「拉黑」，屏蔽他的人与消息）",
    });
  });
  const blockFoot = footBand(b, pageBlocks, "social_block_footer");
  const blockInputSlot = addInputField(b, blockFoot, {
    name: "social_add_block_input_slot",
    x: -49,
    y: 0,
    w: 460,
    h: 32,
    placeholder: "输入角色名拉黑",
  });
  const blockAddButton = b.toneButton("social_add_block", blockFoot, {
    x: 233,
    y: 0,
    w: MIDDLE.width,
    h: MIDDLE.height,
    text: "拉黑",
    fontSize: MIDDLE.fontSize,
    tone: "normal",
  });

  b.custom(scriptType("ui/components/dialogs/SocialBody.ts.meta"), root, {
    tabBarNode: { __id__: tabBar },
    pageGuild: { __id__: pageGuild },
    pageFriends: { __id__: pageFriends },
    pageEnemies: { __id__: pageEnemies },
    pageNearby: { __id__: pageNearby },
    pageBlocks: { __id__: pageBlocks },
    friendScroll: { __id__: friendsScroll },
    incomingSectionNode: { __id__: inSection },
    friendSectionNode: { __id__: friendSection },
    outgoingSectionNode: { __id__: outSection },
    enemyScroll: { __id__: enemyScroll },
    enemySectionNode: { __id__: enemySection },
    nearbyScroll: { __id__: nearbyScroll },
    nearbySectionNode: { __id__: nearbySection },
    blockScroll: { __id__: blockScroll },
    blockSectionNode: { __id__: blockSection },
    friendInputSlot: { __id__: friendInputSlot },
    friendAddButtonNode: { __id__: friendAddButton.node },
    enemyInputSlot: { __id__: enemyInputSlot },
    enemyAddButtonNode: { __id__: enemyAddButton.node },
    blockInputSlot: { __id__: blockInputSlot },
    blockAddButtonNode: { __id__: blockAddButton.node },
    rowPrefab: ROW_PREFAB,
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

//#region GuildPanel（configs/layout/dialogs/social.ts 的 guildDialogLayout）

/**
 * 帮会页本体（内嵌在社交窗「帮会」页，不是弹窗）
 *
 * 两形态各一块容器：`guild_guest`（默认 active）/ `guild_member`（inactive 模板）。
 * - 未加入：一句门槛说明 + 「帮会名 + 创建帮会」+ 全部帮会列表（行 = `SocialRow`）；
 * - 已加入：`g-head`（帮会名 / 人数与职位，稿 `.g-head`）+ 公告条（稿 `.notice-bar`，
 *   管理人员多一枚「编辑」→ 就地换成输入框 + 保存）+ 成员 / 待审批两段 + 页脚「退出 / 解散」。
 */
function buildGuildPanel() {
  const b = new PrefabBuilder("GuildPanel");
  const W = 600;
  const H = 460;
  const ROW_PREFAB = prefabRef("ui/prefabs/dialogs/SocialRow.prefab");
  /** 正文滚动区与社交窗四页同口径 */
  const BODY = { x: 0, y: -22, width: 558, height: 308 };

  const root = b.node("GuildPanel", null, {});
  b.ui(root, W, H);

  //#region 未加入
  const guest = b.group("guild_guest", root, { x: 0, y: 0, w: W, h: H });
  const guestHint = b.text("guild_guest_hint", guest, {
    x: -279 + 264,
    y: 121,
    w: 528,
    h: 22,
    text: "你还没有加入帮会：可以自己创建一个，或申请加入下面任意一个",
    fontSize: T.fontSize.f12,
    color: T.text[2],
    hAlign: 0,
  });
  const nameSlot = addInputField(b, guest, {
    name: "guild_name_input_slot",
    x: -60,
    y: 88,
    w: 360,
    h: 34,
    placeholder: "输入帮会名（2~12 字）",
  });
  const createButton = b.toneButton("guild_create_button", guest, {
    x: 195,
    y: 88,
    w: 123,
    h: MIDDLE.height,
    text: "创建帮会",
    fontSize: T.fontSize.f14,
    tone: "normal",
  });
  const guestScroll = addScrollArea(b, guest, {
    name: "guild_list_scroll",
    x: BODY.x,
    y: -60,
    w: BODY.width,
    h: 236,
    spacingY: SECTION.bottomGap,
  });
  let guestSection;
  mountInScrollArea(b, guestScroll, () => {
    guestSection = sectionInstance(b, guestScroll, {
      name: "guild_list_section",
      title: "全部帮会",
      emptyText: "还没有人创建帮会，你可以是第一个",
    });
  });
  //#endregion

  //#region 已加入
  const member = b.group("guild_member", root, { x: 0, y: 0, w: W, h: H, active: false });
  const memberScroll = addScrollArea(b, member, {
    name: "guild_member_scroll",
    x: BODY.x,
    y: BODY.y,
    w: BODY.width,
    h: BODY.height,
    spacingY: SECTION.bottomGap,
  });
  let memberTop;
  let memberSection;
  let applicantSection;
  mountInScrollArea(b, memberScroll, () => {
    // ① 顶端两件（帮会名 + 人数职位 / 公告条）：`GuildMemberTop.prefab` 实例
    memberTop = b.instance(memberScroll, {
      rel: "ui/prefabs/dialogs/GuildMemberTop.prefab",
      name: "guild_member_top",
    });
    // ② 成员 / 待审批两段
    memberSection = sectionInstance(b, memberScroll, {
      name: "guild_member_section",
      title: "成员",
      count: "0 / 0",
      emptyText: "（没有成员）",
    });
    applicantSection = sectionInstance(b, memberScroll, {
      name: "guild_applicant_section",
      title: "待审批",
      emptyText: "（没有待审批的申请）",
    });
  });

  const memberFoot = footBand(b, member, "guild_member_footer");
  const leaveButton = b.toneButton("guild_leave_button", memberFoot, {
    x: 0,
    y: 0,
    w: FOOT.width,
    h: FOOT.height,
    text: "退出帮会",
    fontSize: FOOT.fontSize,
    tone: "danger",
  });
  const disbandButton = b.toneButton("guild_disband_button", memberFoot, {
    x: 0,
    y: 0,
    w: FOOT.width,
    h: FOOT.height,
    text: "解散帮会",
    fontSize: FOOT.fontSize,
    tone: "danger",
    active: false,
  });
  //#endregion

  b.custom(scriptType("ui/components/dialogs/GuildBody.ts.meta"), root, {
    guestForm: { __id__: guest },
    memberForm: { __id__: member },
    guestHintNode: { __id__: guestHint },
    nameSlot: { __id__: nameSlot },
    createButtonNode: { __id__: createButton.node },
    listScroll: { __id__: guestScroll },
    listSectionNode: { __id__: guestSection },
    memberScroll: { __id__: memberScroll },
    topNode: { __id__: memberTop },
    memberSectionNode: { __id__: memberSection },
    applicantSectionNode: { __id__: applicantSection },
    leaveButtonNode: { __id__: leaveButton.node },
    disbandButtonNode: { __id__: disbandButton.node },
    rowPrefab: ROW_PREFAB,
  });

  return b.finish("ui/prefabs/dialogs");
}

//#endregion

const written = [
  // 段落 / 顶端两件先写：社交窗与帮会页要把它们当实例挂进滚动区（需要它们的 .prefab 在位）
  buildSocialSection(),
  buildGuildMemberTop(),
  buildSocialRow(),
  buildSocialDialog(),
  buildGuildPanel(),
];
written.forEach((r) => console.log(`${r.path}  节点 ${r.nodes} / 组件 ${r.components} / objects ${r.objects}`));
