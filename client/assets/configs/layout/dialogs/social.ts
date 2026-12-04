/**
 * 社交线弹窗（聊天 / 组队 / 排行榜）布局
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2），数值与注释原样保留。
 * 行会 / 社交 / 举报三块已迁走（#1883 / #1885：几何留 prefab+生成器，文案住 configs/social.ts，契约进 Body 组件）。
 */
import { Size, Vec2 } from "cc";
import { T } from "../tokens";

//#region 聊天窗（#395；#469 起为常驻左下角小窗）

/**
 * 聊天窗布局（世界 / 帮会 / 私聊三页签）
 *
 * **#469 起不再是居中大弹窗**：按主流网游的习惯改成**常驻左下角的小窗**（440×280），
 * 进游戏自动打开（引导进行中除外）。**常驻不可关闭**（2026-11-18 用户拍板）：
 * 稿里的清屏钮已删（#1853），收起键按 #1837 拍板不做 —— 常驻就是常驻，窗体没有关闭入口。
 *
 * 停靠位置算过两侧邻居：左下角摇杆 175×172（margin 24/18，顶到 y=-185），
 * 任务追踪栏三行到 y=124 —— 本窗 marginY 205（下缘 y=-170）到 y=110，两头都不叠。
 *
 * 气泡（bubbles）不是窗体的一部分：它是屏幕左上角的常驻演出（窗关着的时候新消息往上冒），
 * 布局放在这里只是因为「聊天的长相关什么」都归这一块管。
 */

export const chatDialogLayout = {
  name: "chat_box",
  /** 稿 14-chat `.chat{width:356px;height:302px}`（左下常驻窗，无开关/无遮罩/无关闭壳） */
  size: new Size(356, 302),
  /** 常驻停靠位在 prefab 的 ChatBox 根节点上（#1361）：屏幕左下角（稿 left 20 / bottom 18） */
  /** 窗体底板配色（fill/fillTop/border/radius/铆钉）序列化在 prefab 的 Box 节点 VectorPlate 上（#1361） */
  /**
   * 页签（四个：世界 / 同图 / 帮会 / 私聊；贴窗顶左侧一格排开）
   *
   * 稿 `.chat-tabs{display:flex;gap:5px}` + `button{height:22px;padding:0 9px;font-size:11px}`：
   * 四个页签只占头部左半（约 175px），不是四条通栏；选中 = 金渐变底 + `text-on-gold` 字，
   * 未选中 = 半透明黑底 + `line-2` 描边 + `text-3` 字。
   */
  tabs: {
    /** 页签条的摆位在 prefab 的 TabsAnchor 锚点上（#1361）；页签相对锚点 y=0。
     *  稿：前三页签 44×22，私聊 67×22（要装下未读角标「私聊·N」） */
    size: new Size(44, 22),
    sizes: [new Size(44, 22), new Size(44, 22), new Size(44, 22), new Size(67, 22)],
    columns: [-143, -94, -46, 15],
    radius: T.radius.r2,
    /** 稿是 `linear-gradient(180deg,gold-4,gold-3)`：平涂取中间档 gold-3，文字用深色 */
    activeFill: T.gold[3],
    activeText: T.text.onGold,
    idleFill: T.surface.sunken,
    idleText: T.text[3],
    idleBorder: T.line[2],
    fontSize: T.fontSize.f11,
  },
  /** 头/底两条 1px 暗分隔线是 prefab 的静态 Sprite：DividerHead (0,88) / DividerInput (0,-104)（#1361） */
  /** 消息列表（窗体主体，稿 `.msgs` 354×193 中心 y −8） */
  list: { name: "chat_message_list", position: new Vec2(0, -8), size: new Size(354, 193) },
  /**
   * 消息行：时间戳 + 发送者名（按关系上色）+ 正文
   *
   * 稿 `.msg` 是**纯文字行**（没有行底板）：`[19:58] [世界] 铁头: 收 40 级武器`。
   * 早前每行一块 `surface[1]` 深底 + 看不见的 `surface[3]` 描边，聊天气泡区看着像一排黑条；
   * 这里底板与描边都置透明（组件据此跳过绘制），文字色单独给 `text`。
   */
  row: {
    /** 稿 `.msg`：330×17（列表 354 宽各让 12 内距），行高 17 + 间距 4 */
    size: new Size(330, 17),
    /** 空态行高（#1115 批次 3 收编组件内联的 32） */
    emptyHeight: 32,
    fill: T.overlay.transparent,
    border: T.overlay.transparent,
    radius: 6,
    nameFontSize: T.fontSize.f11,
    textFontSize: T.fontSize.f11,
    /** 时间戳（稿 `.msg .t`：27 宽贴行左缘，等宽、text-4） */
    timeX: -148,
    timeSize: new Size(34, 16),
    timeFontSize: T.fontSize.f10,
    /** 名字列（稿 `.c` 左缘 −131 起；名字 bbox 右缘与正文左缘留 2px 缝） */
    nameX: -83,
    nameSize: new Size(96, 16),
    /** 正文列（吃剩下的宽度） */
    textX: 66,
    textSize: new Size(198, 17),
    metaColor: T.text[3],
    /** 正文色（稿 `--text-2`） */
    text: T.text[2],
  },
  /**
   * 输入行（贴窗底；私聊有对象时旁边多一枚「返回」）
   *
   * 稿 `.chat-in{padding:8px 12px 10px}`：左侧频道 chip（26 高）｜ 输入框（26 高，吃满剩余）｜
   * 金色发送键（26 高、最小 56 宽）。
   */
  inputRow: {
    /** 当前频道 chip（稿 `.chat-in .chip`：26 高、`line-2` 边、金-4 字 + ▾） */
    chip: { position: new Vec2(-146, -127), size: new Vec2(37, 26), fontSize: T.fontSize.f11, fill: T.surface.input, border: T.line[2], radius: T.radius.r1 },
    /**
     * 输入条：26 高的窄框必须有底板 + 小字号 —— 默认 24 号字的字形就 24 高，
     * 在 26 高的框里会顶出上下边、贴到窗体边框上（#477 顺带发现）
     */
    input: {
      position: new Vec2(-14, -127),
      size: new Vec2(215, 26),
      fontSize: T.fontSize.f11,
      /** 稿 `.chat-in .input`：rgba(0,0,0,.42) 沉底 + `line-2` 发丝线 */
      fill: T.surface.input,
      border: T.line[2],
      radius: T.radius.r2,
    },
    /** 发送键（稿 `.btn--gold`：金渐变底 + 深字，min-width 56） */
    send: {
      position: new Vec2(132, -127),
      size: new Vec2(66, 26),
      fontSize: T.fontSize.f11,
      fill: T.gold[3],
      fillTop: T.gold[4],
      border: T.gold[5],
      text: T.text.onGold,
    },
    /** 返回键与 chip 同槽位互换显隐（会话态盖住 chip；新窗 356 放不下第二颗脚部键） */
    back: { position: new Vec2(-146, -127), size: new Vec2(37, 26) },
  },
  /** 私聊选人页：一行说明 + 候选列表（聊天记录里出现过的 + 附近的人） */
  /** 频道菜单（prefab 静态件 ChannelMenu；选中态用页签同一套重画，未选中行透明） */
  channelMenu: { size: new Size(142, 22) },
  privatePick: {
    hint: { position: new Vec2(0, 84), size: new Size(320, 18) },
    list: { name: "chat_private_pick_list", position: new Vec2(0, -10), size: new Size(320, 170) },
  },
  /**
   * 选人行的行内几何（行高 / 底色 / 描边复用上面的 row，只是名字列不同）：
   * 选人行只有「名字 + 一枚按钮」，名字列按消息行的窄列摆会几乎贴到行左缘，
   * 且 120 宽装不下最长 12 字的角色名 —— 这里把名字列居中放宽到 220，按钮挪到行尾
   */
  pickRow: {
    nameX: -47,
    nameSize: new Size(220, 18),
    buttonX: 121,
  },
  /** 屏幕气泡（弹窗关着时新消息在左上角冒一下；最多同时三条，逐条下移） */
  bubbles: {
    /** 首条气泡位置（横屏 1920×1080，屏幕坐标原点在中心） */
    position: new Vec2(-660, 290),
    size: new Size(430, 30),
    spacing: 34,
    maxCount: 3,
    fontSize: T.fontSize.f12,
    fill: T.surface[1],
    border: T.surface[3],
    radius: 6,
    /** 停留毫秒（到了自己消失；新消息来了重置计时） */
    lifetimeMs: 6000,
    /** 正文截断（气泡里只求「知道有人说话」，全量在面板里看） */
    textMaxLength: 40,
  },
  /** 小字 */
  titleColor: T.gold[4],
  titleFontSize: 12,
  /** 文案 */
  texts: {
    tabs: ["世界", "同图", "帮会", "私聊"],
    worldEmpty: "（还没有人说第一句——输入框在下面）",
    mapEmpty: "（同图频道还没有消息；跟眼前的人打个招呼）",
    guildEmpty: "（帮会频道还没有消息；没有帮会时发不出去）",
    /** 私聊**选人页**的空态（还没挑对象） */
    privateEmpty: "（还没有私聊：先点「选人」挑一个对象）",
    /**
     * 私聊**会话页**的空态（已经挑好对象、只是还没聊过）
     *
     * 不能复用 privateEmpty：那句是「先点选人挑一个对象」，而这时玩家已经挑好了，
     * 再让他去挑就是自相矛盾（#495，与 #491 的组队空态同一类错误）。
     */
    privateChatEmpty: "（还没有私聊消息，说点什么吧）",
    inputWorld: "对全世界说点什么…",
    inputMap: "对同图的人说点什么…",
    inputGuild: "对帮会的伙伴说点什么…",
    inputPrivate: "对「{name}」说…",
    send: "发送",
    back: "返回",
    pickHint: "选择私聊对象（聊过的 + 附近的人）",
    pickEmpty: "（附近没有其他玩家，也还没聊过天）",
    privateChat: "私 聊",
    disconnectedTip: "实时通道未连接，暂时不能发言",
    /** 频道菜单（稿 `.chan-menu`：chip 点开的小浮层；私聊项点名要先选人） */
    channelMenuPrivate: "私聊 · 需先选人",
    guildPrefix: "［{guild}］",
    privateTo: "→ {name}",
  },
};

//#endregion

//#region 任务弹窗（#396）

/**
 * 任务弹窗布局（与聊天弹窗同框：600×560）
 *
 * 两个页签（进行中 / 可接）—— 「已完成」不列：主线领奖后只是链门控的一行数据，
 * 日常领奖即删行，玩家真正要看的是「现在能做什么」。
 *
 * 行内左侧是任务名 + 进度 / 目标描述，右侧一枚动作按钮（接取 / 交付 / 灰掉）。
 */

export const partyDialogLayout = {
  name: "party_dialog",
  title: "队 伍",
  size: new Size(600, 460),
  /** 页签（两枚 96 宽，与任务弹窗同款；头部下沿 225 − 小结 30 − 半行高 16 = 179） */
  tabs: {
    y: 158,
    size: new Size(96, 32),
    columns: [-51, 51],
    radius: T.radius.r2,
    activeFill: T.gold[4],
    activeText: T.surface[3],
    idleFill: T.surface[2],
    idleText: T.text[1],
    idleBorder: T.surface[3],
    fontSize: T.fontSize.f14,
  },
  /** 顶部小结（「3 / 4 人 · 同图 2 人」；没队伍时显示一句引导）—— 稿 `.psum` 在页签上方 */
  summary: { position: new Vec2(0, 122), size: new Size(556, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /** 成员 / 候选列表（稿 `.plist` 360 高，中心 -27） */
  list: { name: "party_member_list", position: new Vec2(0, -51), size: new Size(558, 320) },
  /** 成员行：名字 + 等级/状态（左）+ 动作按钮（右，最多两枚） */
  row: {
    size: new Size(552, 56),
    /** 列表空态提示行高（#1115 批次 4 收编组件内联的 32） */
    emptyHeight: 32,
    fill: T.surface[1],
    border: T.surface[3],
    radius: T.radius.r2,
    nameFontSize: T.fontSize.f13,
    metaFontSize: T.fontSize.f11,
    nameColor: T.text[1],
    metaColor: T.text[3],
    leaderColor: T.gold[4],
    offlineColor: T.text[4],
    /**
     * 动作按钮的水平中心（两枚时左右各一；一枚时用 actionX）
     * 小按钮宽 56.5：184 / 244 → 155.75~212.25 与 215.75~272.25，两枚间距 3.5、右缘留 3.75 不越行（#477）
     */
    actionX: 184,
    action2X: 244,
    /** 名字 / 次行的 x 见 quest 行的注释：文本框左缘 + 16 = 行内左缘（552 宽 → x = −100，宽 320） */
    nameX: -100,
    nameSize: new Size(320, 20),
    metaX: -100,
    metaSize: new Size(320, 18),
  },
  /** 邀请行（队伍页顶部的「某人邀请你」，高一点点放两枚按钮） */
  inviteRow: {
    size: new Size(552, 52),
    fill: T.surface[2],
    border: T.gold[2],
    radius: T.radius.r2,
    acceptX: 150,
    declineX: 232,
    /** 同上：文本框左缘 + 16 = 行内左缘（x = −100，宽 320），两枚小按钮落在 121.75~260.25 不越行 */
    nameX: -100,
    /** 标题 / 提示两行的中心 y（#1115 批次 3 收编组件内联的 10 / -12） */
    titleY: 10,
    hintY: -12,
    nameSize: new Size(320, 20),
    textFontSize: T.fontSize.f12,
  },
  /** 底部按钮（邀请 / 退出 / 解散；不是队长的「解散」不画）—— 列表底 -207 − 12 − 半高 15 = -234 */
  footer: {
    invite: new Vec2(-150, -206),
    leave: new Vec2(0, -206),
    disband: new Vec2(150, -206),
  },
  /** 文案 */
  texts: {
    tabs: ["队 员", "邀 请"],
    /** 顶部小结：{count} / {limit} 人 · 同图 {sameMap} 人 */
    summary: "{count} / {limit} 人 · 同图 {sameMap} 人",
    /** 没队伍时的一句引导（面板空着也要说清「怎么开始」） */
    solo: "你还没有队伍：去「邀请」拉一个人，顺手就建队",
    /** 成员行第二行：Lv{level} · 状态 */
    memberMeta: "Lv {level} · {state}",
    stateLeader: "队长",
    stateOnline: "在线",
    stateOffline: "离线",
    stateOtherMap: "异图",
    memberEmpty: "（队伍里只有你一个人：去「邀请」再拉几个）",
    /**
     * 没队伍时成员区的占位（**不要**复用 memberEmpty）
     *
     * memberEmpty 说的是「队伍里只有你一个人」—— 没队伍时它和顶部的 solo（「你还没有队伍」）
     * 同屏出现就是自相矛盾（#491）。这里只做中性说明，不宣称任何队伍状态。
     */
    noPartyEmpty: "（队伍成员会显示在这里）",
    inviteEmpty: "（附近没有别的玩家 —— 同图的人才拉得到）",
    /** 候选行第二行：只有关系（互见帧不下发对方等级，写死一个 Lv 会骗人） */
    inviteMeta: "{relation}",
    /** 邀请行：{name} 邀请你加入队伍（{count}/{limit}） */
    inviteTitle: "{name} 邀请你加入队伍（{count}/{limit}）",
    inviteHint: "同意后就能一起打怪分经验（30 秒内有效）",
    accept: "同 意",
    decline: "拒 绝",
    invite: "邀 请",
    invited: "已邀请",
    /**
     * 已经邀请过、等对方回应（候选行右侧的**灰字**状态）
     *
     * 不能复用 `invite`（「邀 请」）：那和旁边真正可点的按钮长得一模一样，
     * 玩家分不清「这个还能点」和「已经发出去在等」（#498 顺带发现的）。
     */
    invitePending: "等待回应",
    kick: "踢 出",
    transfer: "转 让",
    leave: "退出队伍",
    disband: "解散队伍",
    /** 确认框（稿 12 onote：「踢出弹确认框」「解散弹确认框」，退出不弹） */
    kickConfirmTitle: "移出队伍",
    kickConfirmText: "确定把「{name}」移出队伍？",
    disbandConfirmTitle: "解散队伍",
    disbandConfirmText: "确定解散队伍？解散后所有成员都会离开。",
    /** 飘字 / 提示 */
    invitedTip: "已邀请「{name}」",
    inviteReceivedTip: "「{name}」邀请你组队（G 键查看）",
    expGainTip: "队友击杀 +{exp} 经验",
    joinTip: "「{name}」加入了队伍",
    /**
     * 进队 / 离队的通用提示（离队那一句服务端不下发原因：被踢、解散、自己退都是一份空快照）
     *
     * 没有单独的「你已退出队伍」了（#498）：退队的提示统一由 `endedTip` 承担 ——
     * 它由**服务端快照变化**驱动，天然不会在「退队被拒」时说假话；两处都写就是一句重复飘字。
     */
    joinedTip: "已加入「{name}」的队伍",
    endedTip: "你已不在队伍中",
    kickedTip: "你被移出了队伍",
    disbandedTip: "队伍已解散",
    fullTip: "队伍已满（{limit} 人）",
    transferTip: "队长已转给「{name}」",
    disconnectedTip: "实时通道未连接，暂时不能组队",
  },
};

/**
 * 队伍弹窗**本体** prefab 的节点契约（#1617 批 4b）
 *
 * 结构在 `ui/prefabs/dialogs/PartyDialog.prefab`（`PartyBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab。成员行 / 候选行是数据驱动的，不在契约里；
 * 底部三枚键显隐随身份变，但**位置恒定**（= `layout.footer` 三个点）。
 */
export const partyDialogPrefab = {
  name: "PartyDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三行成员（运行时 Body.onLoad 整块隐藏） */
    // #1681：两颗页签收成一条 `TabBar.prefab` 实例（文案 / 选中态走 `TabStrip`）
    tabBar: "party_dialog_tabs",
    /** 顶部小结（实体 Label，文案运行时写） */
    summary: "party_summary",
    /** 成员 / 候选滚动视口与顶对齐内容容器 */
    list: "party_member_list",
    content: "party_member_list_content",
    /** 底部三枚动作键（ToneButton，显隐 = 邀请恒在 / 退出看在队 / 解散看队长） */
    footInvite: "party_footer_invite",
    footLeave: "party_footer_leave",
    footDisband: "party_footer_disband",
  },
};

//#endregion

//#region 排行榜弹窗（#400）

/**
 * 排行榜弹窗布局（与聊天 / 任务 / 队伍同框：600×560）
 *
 * 三个页签就是三个榜（等级 / 战力 / 击杀）—— 它们是同一份数据的三种排法，
 * 分成三个弹窗会让玩家在打开之前就得先想清楚「我要看哪个」。
 *
 * 底部固定一条「我的名次」：榜只留前 N 条（默认 100），排在后面的人翻不到自己，
 * 那一行是**唯一**能让人确认「我到底第几」的地方。
 */
