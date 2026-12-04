import { Color } from "cc";

/**
 * 社交：玩家关系（#388 帮会 / #389 好友与敌人）
 *
 * ## 关系是**客户端判定的**，服务端只下发原料
 * 「我和他什么关系」需要三份数据：**我的**好友 / 敌人 / 帮会（登录后拉一次快照），
 * 以及**对方的** `roleId` / `guildId`（随互见帧下发）。服务端不需要为每个观看者
 * 各算一遍（那是 O(n²)），客户端拿自己的快照一比即可。
 *
 * ## 优先级是**唯一一处**，改这里就全改
 * 拉黑 > 敌人 > 同队 > 同帮 > 好友 > 同地图 > 普通：
 * - **拉黑最高**：被拉黑的人本来就不该出现在我屏幕上（服务端也会把他的聊天与位置滤掉），
 *   万一有残帧漏进来（拉黑前已在场），也要按「拉黑」处理而不是按旧关系上色；
 * - 敌意覆盖其余一切 —— 把一个人标成敌人，就是要不管他是不是我好友/同帮都看得见红名；
 * - **同队强于同帮强于好友**（#399）：组队是「此刻一起打怪」的临时关系，比组织与私交都更即时 ——
 *   一个好友进了我的队，我要看得到「他是我队友」，而不是继续显示好友绿；
 * - 帮会身份强于私人好友 —— 同帮派是「组织关系」，比「我们互加了好友」更能说明立场。
 *
 * 判定的入口只有 `resolveRelation`：别在别处再写一遍 if/else，否则改优先级时必然漏一处
 * （典型症状：地图上名字是蓝的，社交面板里写着「好友」）。
 */

/** 关系种类（对外展示的七种） */
export const RELATION = {
  /** 自己（互见帧里会被过滤掉，留着是为了判定函数的口径完整） */
  SELF: "self",
  /** 已拉黑（#398）：他的聊天与位置由服务端过滤，本地见到也一律不显示 */
  BLOCK: "block",
  /** 敌人：我把他标成了敌人（后续 PvP 击杀也会自动入列） */
  ENEMY: "enemy",
  /** 同队（#399）：partyId 相同且不为空 —— 此刻一起打怪的人，名字是金色的 */
  PARTY: "party",
  /** 同帮派：guildId 相同且不为空 */
  GUILD: "guild",
  /** 好友：双向好友关系（服务端两行都 accepted） */
  FRIEND: "friend",
  /** 同地图：此刻在同一张图里看得见（互见帧里的人） */
  MAP: "map",
  /** 普通：以上都不是（好友列表里不在线的人、不同图的人） */
  NORMAL: "normal",
} as const;

export type RelationKind = (typeof RELATION)[keyof typeof RELATION];

/** 判定优先级（**从高到低**；`resolveRelation` 按这个顺序取第一个命中的） */
export const RELATION_PRIORITY: RelationKind[] = [
  RELATION.SELF,
  RELATION.BLOCK,
  RELATION.ENEMY,
  RELATION.PARTY,
  RELATION.GUILD,
  RELATION.FRIEND,
  RELATION.MAP,
  RELATION.NORMAL,
];

/**
 * 关系配色（名字颜色）
 *
 * 「同地图」用白色 = 现状的默认名色（role-parts 的 `ROLE_NAME_STYLE.color`）：陌生人还是那个白名，
 * 只把「有关系的」染出来 —— 满屏花花绿绿反而看不清谁是谁。
 */
export const relationColors: Record<RelationKind, Color> = {
  [RELATION.SELF]: new Color(255, 255, 255, 255),
  // 拉黑用暗灰：正常情况下根本看不到这个人（服务端已过滤），这个颜色只用在名单里
  [RELATION.BLOCK]: new Color(120, 126, 138, 255),
  [RELATION.ENEMY]: new Color(255, 91, 91, 255),
  // 同队用金色（#399）：比同帮的蓝更暖、比好友的绿更亮，满屏里一眼能挑出「自己人」
  [RELATION.PARTY]: new Color(255, 209, 102, 255),
  [RELATION.GUILD]: new Color(110, 168, 255, 255),
  [RELATION.FRIEND]: new Color(123, 224, 123, 255),
  [RELATION.MAP]: new Color(255, 255, 255, 255),
  [RELATION.NORMAL]: new Color(200, 200, 200, 255),
};

/** 关系中文名（社交面板每行右侧的标签） */
export const relationLabels: Record<RelationKind, string> = {
  [RELATION.SELF]: "自己",
  [RELATION.BLOCK]: "已拉黑",
  [RELATION.ENEMY]: "敌人",
  [RELATION.PARTY]: "同队",
  [RELATION.GUILD]: "同帮",
  [RELATION.FRIEND]: "好友",
  [RELATION.MAP]: "同地图",
  [RELATION.NORMAL]: "普通",
};

/** 判定所需的一方资料（我的快照与对方的帧条目都归一到这个形状） */
export interface RelationTarget {
  roleId: string;
  /** 所属帮会 id（空串 = 无帮会） */
  guildId: string;
  /**
   * 所在队伍 id（#399；空串 / 不传 = 没队伍）
   *
   * 可选：好友列表、聊天记录这类「他此刻可能不在线」的地方拿不到队伍 ——
   * 没队伍就等同于「不同队」，判定结果落回同帮 / 好友那一档。
   */
  partyId?: string;
}

/** 我的社交快照（登录后 / 社交面板操作后刷新；只存 id，不含名字） */
export interface RelationSelf extends RelationTarget {
  friendIds: string[];
  enemyIds: string[];
  /** 我拉黑的人（#398；单向，只会有「我拉黑的」，不会有「谁拉黑了我」） */
  blockIds: string[];
}

/**
 * 判定两个人之间的关系
 *
 * 参数里没有「是否同图」这一项：能拿到对方的帧条目，就说明此刻同图 ——
 * 所以 `sameMap` 是调用方的语境（互见帧里传 true，好友列表里传 false）。
 */
export function resolveRelation(self: RelationSelf, target: RelationTarget, sameMap: boolean): RelationKind {
  if (self.roleId === target.roleId) return RELATION.SELF;
  // 用 indexOf 而不是 includes：客户端编译目标是 ES2015，includes 要 ES2016 的 lib
  if (self.blockIds.indexOf(target.roleId) >= 0) return RELATION.BLOCK;
  if (self.enemyIds.indexOf(target.roleId) >= 0) return RELATION.ENEMY;
  // 同队（#399）：两边都有 partyId 且相同才算 —— 空串相等不能算「都叫没队伍的人」是一队
  if (self.partyId && target.partyId && self.partyId === target.partyId) return RELATION.PARTY;
  if (self.guildId && target.guildId && self.guildId === target.guildId) return RELATION.GUILD;
  if (self.friendIds.indexOf(target.roleId) >= 0) return RELATION.FRIEND;
  return sameMap ? RELATION.MAP : RELATION.NORMAL;
}

/** 关系对应的名字颜色（未知关系按普通处理，不炸） */
export function getRelationColor(relation: RelationKind): Color {
  return relationColors[relation] ?? relationColors[RELATION.NORMAL];
}

//#region 帮会口径（与服务端 common/constants/social.ts 同值）

/**
 * 帮会门槛的**客户端镜像**（帮会名长度 / 公告长度 / 建帮等级与花费）
 *
 * 两个用途，都只是「提前告诉玩家」：
 * - 输入框的 `maxLength` 与「名字要几个字」的即时提示；
 * - 建帮按钮下方的门槛说明（等级 / 绑定元宝）。
 *
 * 真正的判定在服务端（DTO 结构校验 + `GuildService` 按运行时参数判），两处不一致时
 * 以服务端为准 —— 客户端最多是「允许你输入但提交被拒」，失败文案里写着服务端认的数字。
 *
 * **登录拉快照时会整份覆写**（`apply-snapshot.applyRuntimeParams` 的 `guild` 段，运营在
 * 管理端「运行时参数」页改），所以这里写的初值只在「快照还没到」的那一瞬间有效 ——
 * 别把它当成第二份配置去改数值（改了也不会影响线上）。
 */
export const guildRules = {
  nameMin: 2,
  nameMax: 12,
  noticeMax: 200,
  /** 建帮最低等级（0 = 不限） */
  createLevelMin: 10,
  /** 建帮消耗绑定元宝（0 = 免费） */
  createCostBindGold: 100000,
};

/**
 * 用快照覆写上面这份镜像（登录取配置时调一次）
 *
 * 逐键覆写、只认有限数字：服务端漏字段 / 坏数据就保持当前值，别把「名字要几个字」覆写成
 * `NaN` 或 0（0 会让输入框一个字符都打不进去）。**对象引用不变** —— GuildPanel 拿的是同
 * 一个对象的引用，换对象等于把改动写在空气里（与 `applyDropRuntime` 同一条纪律）。
 */
export function applyGuildRules(params: Partial<typeof guildRules> | undefined): void {
  if (!params) return;
  (Object.keys(guildRules) as Array<keyof typeof guildRules>).forEach((key) => {
    const value = Number(params[key]);
    if (Number.isFinite(value)) guildRules[key] = value;
  });
}

/** 帮会职位（与服务端 GUILD_RANK 同值；中文名由服务端下发，这里只用于本地比较） */
export const GUILD_RANK = {
  LEADER: "leader",
  VICE: "vice",
  MEMBER: "member",
} as const;

//#endregion

/**
 * 帮会页文案（#1883 自 social.ts 布局的 texts 块 + 六处按钮 / 输入框内联文案归拢：
 * 布局几何迁 GuildPanel.ts 后，文案按 #1865 口径住业务配置域，键不进 texts.ts）
 */
export const guildTexts = {
    guestHint: "你还没有加入帮会：可以自己创建一个，或申请加入下面任意一个",
    guestHintWithCost: "建帮需 {need}，也可以直接申请加入下面的帮会",
    /** 建帮门槛的两个分句 + 连接符（门槛数值来自快照，单位词留在这里） */
    createNeedLevel: "{level} 级",
    createNeedBindGold: "{amount} 绑定元宝",
    createNeedJoin: " + ",
    /**
     * 三个段落标题**不带计数**（稿 `.sec-t`：`<b>成员</b><span>42 / 60</span><i></i>`）
     *
     * 计数是段落自己那一颗 `sec_count`（`SocialSection.setCount`）—— 标题里再写一遍
     * `（{count}）` 就成了两处口径，而且段落标题是烘进 prefab 的静态文案，没人填这个坑，
     * 客户端里会原样显示「成员（count/limit）」。
     */
    listTitle: "全部帮会",
    listEmpty: "还没有人创建帮会，你可以是第一个",
    nameRule: "帮会名要 {min}~{max} 个字",
    rowLeader: "帮主 {leader}",
    rowMembers: "{count} 人",
    applyButton: "申请",
    applyDone: "已申请",
    memberTitle: "成员",
    memberEmpty: "（没有成员）",
    memberMeta: "{level} 级 · {rank}",
    /** 自己那一行名字后缀（同列表里要一眼认出自己） */
    selfSuffix: "（我）",
    applicantTitle: "待审批",
    applicantTitleLocked: "待审批（只有帮主和副帮主能看到）",
    applicantEmpty: "（没有待审批的申请）",
    applicantEmptyLocked: "（你的职位看不到申请）",
    applicantMeta: "{level} 级",
    applicantMetaWithMessage: "{level} 级 · {message}",
    noticePrefix: "公告：{notice}",
    noticeNone: "公告：（暂无）",
    summary: "{count}/{limit} 人 · 我的职位：{rank}",
    accept: "通过",
    reject: "拒绝",
    kick: "踢出",
    transfer: "转让",
    /** 任命 / 卸任副帮主（#871；同一个按钮按目标当前职位换字，所以两个字都得短） */
    appoint: "任命",
    demote: "卸任",
    appointedTip: "已任命为副帮主",
    demotedTip: "已卸任副帮主",
    noticeSaved: "公告已更新",
    createdTip: "帮会创建成功",
    appliedTip: "申请已提交，等待帮主审批",
    leftTip: "已退出帮会",
    disbandedTip: "帮会已解散",
    kickedTip: "已把对方踢出帮会",
    transferredTip: "帮主已转让",
    /** 二次确认（不可恢复 / 影响他人的操作都要先问一句） */
    confirmLeaveTitle: "退出帮会",
    confirmLeaveText: "确定退出「{name}」吗？退出后要重新申请才能回来",
    confirmDisbandTitle: "解散帮会",
    confirmDisbandText: "确定解散「{name}」吗？成员与待审批申请会一并清除，不可恢复",
    confirmKickTitle: "踢出成员",
    confirmKickText: "确定把「{name}」踢出帮会吗？",
    confirmTransferTitle: "转让帮主",
    confirmTransferText: "确定把帮主转给「{name}」吗？你会变成普通成员，且自己无法撤回",
  guestNamePlaceholder: "输入帮会名（2~12 字）",
  createButtonText: "创建帮会",
  noticePlaceholder: "输入新公告（0~200 字）",
  saveButtonText: "保存",
  leaveButtonText: "退出帮会",
  disbandButtonText: "解散帮会",
};


/**
 * 社交弹窗文案（#1885 自 social.ts 布局的 texts 块归拢：几何留在 prefab + 生成器，
 * 文案按 #1883 guild 块口径住业务配置域，键不进 texts.ts）
 */
export const socialTexts = {
    tabs: ["帮 会", "好 友", "敌 人", "附 近", "黑名单"],
    friendsTitle: "我的好友",
    friendsEmpty: "（还没有好友：在「附近」点「加好友」，或按名字申请）",
    incomingTitle: "别人加我",
    incomingEmpty: "（没有等你处理的申请）",
    outgoingTitle: "我发出的申请",
    outgoingEmpty: "（没有等对方处理的申请）",
    enemiesTitle: "我标的敌人",
    enemiesEmpty: "（还没标过谁：把名字标成敌人后，你看到他的名字就是红的）",
    nearbyHint: "附近的人",
    nearbyEmpty: "（附近没有其他玩家）",
    blocksTitle: "黑名单",
    blocksEmpty: "（黑名单是空的：在「附近」点「拉黑」，屏蔽他的人与消息）",
    blockInput: "输入角色名拉黑",
    addBlock: "拉黑",
    removeBlock: "解除",
    block: "拉黑",
    blocked: "已拉黑",
    report: "举报",
    blockAddedTip: "已拉黑（他的消息与位置不再出现，对方不会收到通知）",
    blockRemovedTip: "已解除拉黑",
    reportSubmittedTip: "举报已提交，管理端会人工处理",
    confirmBlockTitle: "拉黑",
    confirmBlockText: "确定拉黑「{name}」吗？拉黑后你收不到他的聊天、看不到他的位置；他那边不会收到任何提示",
    confirmRemoveBlockTitle: "解除拉黑",
    confirmRemoveBlockText: "确定解除对「{name}」的拉黑吗？他的消息与位置会重新出现",
    friendInput: "输入角色名加好友",
    enemyInput: "输入角色名标敌人",
    addFriend: "加好友",
    addEnemy: "标敌人",
    accept: "同意",
    reject: "拒绝",
    removeFriend: "删除",
    removeEnemy: "解除",
    cancel: "撤回",
    friendMeta: "{level} 级 · {occupation}",
    guildMeta: "「{guild}」",
    noGuild: "无帮会",
    friendRequestedTip: "好友申请已发出",
    friendAcceptedTip: "已加为好友",
    friendRejectedTip: "已拒绝",
    friendRemovedTip: "已删除好友",
    enemyAddedTip: "已标为敌人（对方不会收到通知）",
    enemyRemovedTip: "已解除",
    ambiguousTip: "有多个同名角色，请在「附近」里点选添加",
    nameEmptyTip: "先输入角色名",
    confirmRemoveFriendTitle: "删除好友",
    confirmRemoveFriendText: "确定删除好友「{name}」吗？对方那边也会同时消失（可以重新加）",
    confirmRemoveEnemyTitle: "解除敌人",
    confirmRemoveEnemyText: "确定解除对「{name}」的敌意吗？他的名字会变回普通颜色",
  
};

/**
 * 举报弹窗文案（#1885 自 social.ts 布局的 texts 块归拢，同 socialTexts 口径）
 */
export const reportTexts = {
    title: "举报「{name}」",
    hint: "举报只提交给管理端人工处理，不会通知对方",
    reasonPlaceholder: "补充说明（可留空）",
    submit: "提交举报",
    cancel: "取消",
    categories: ["骚扰辱骂", "外挂刷资源", "名字违规", "其他"],
  
};

/**
 * 举报类别（顺序与 `reportDialogLayout.texts.categories` 一一对应）
 *
 * 值必须与服务端 `REPORT_CATEGORIES` 同集 —— 服务端按这几个字符串校验，客户端只做透传。
 * #1586 起从 `ReportDialog.ts` 挪到这里：prefab 的四个类别按钮按这个顺序对应，
 * Body 组件与门面都要用同一份顺序（放两处迟早会出现「界面上是外挂、提交的是名字」）。
 */
export const reportCategories = ["abuse", "cheat", "name", "other"];

/**
 * 聊天窗文案（#1887 自 layout/dialogs/social.ts 的 chatDialogLayout.texts 归拢）
 *
 * 读者是 ChatDialog（窗体）与 ChatBubbles（屏幕气泡）：帮会前缀 / 私聊箭头两块模板
 * 两处共用同一口径 —— 面板行和气泡里名字长得不一样就是 bug。
 */
export const chatTexts = {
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
    pickHint: "选择私聊对象（聊过的 + 附近的人）",
    pickEmpty: "（附近没有其他玩家，也还没聊过天）",
    privateChat: "私 聊",
    disconnectedTip: "实时通道未连接，暂时不能发言",
    guildPrefix: "［{guild}］",
    privateTo: "→ {name}",
};

/**
 * 队伍弹窗文案（#1887 自 layout/dialogs/social.ts 的 partyDialogLayout.texts 归拢）
 *
 * 读者是 PartyDialog（面板）与 Game.ts 组合根（组队飘字）：快照变化驱动的提示
 * 只在组合根发，面板里读不到就说明两份文案分了家。
 */
export const partyTexts = {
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
};
