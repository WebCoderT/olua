import { getText } from "./texts";

/**
 * 游戏内邮件（#429）
 *
 * 与 `mail_queue`（外发 SMTP 投递队列）没有关系：那是把信发到玩家注册邮箱，
 * 这是玩家在游戏里打开的收件箱。邮件**只能由服务端产生**（成就奖励背包满兜底、
 * 以后的运营补发），客户端能做的只有看、领、删。
 *
 * 文案在这里（布局已内联进 MailDialog.ts，#1879）：
 * 组件里不写死节点名 / 颜色 / 字号（`audit-config-leak` 盯着这条）。
 */
export const mailTexts = {
  /** 弹窗标题（#1879 布局内联后，标题单一真相迁这里；原值「邮件」是死键旧稿） */
  title: getText("mail_title"),
  /** 顶部小结：{unread} 未读 / {unclaimed} 未领（**永远是全量**，与入口红点同口径） */
  summary: getText("mail_summary"),
  /** 频道页签（第一项是「全部」，其余与服务端 channel 一一对应） */
  channelAll: getText("mail_channel_all"),
  /** 行内按钮 */
  claim: getText("mail_claim"),
  claimed: getText("mail_claimed"),
  remove: getText("mail_remove"),
  /** 顶部按钮 */
  claimAll: getText("mail_claim_all"),
  announcement: getText("mail_announcement"),
  /** 列表三态 */
  loading: getText("mail_loading"),
  failed: getText("mail_failed"),
  /** 整个收件箱是空的（一封都没有） */
  emptyList: getText("mail_empty_list"),
  /** 这一栏是空的（收件箱里别的频道可能有） */
  emptyChannel: getText("mail_empty_channel"),
  /** 角标超过 tabs.dotCap 时的写法（两位数会把小圆点撑变形） */
  dotOverflow: getText("mail_dot_overflow"),
  /** 领取反馈 */
  claimSuccess: getText("mail_claim_success"),
  claimBagFull: getText("mail_claim_bag_full"),
  claimAllDone: getText("mail_claim_all_done"),
  /** 部分成功（#870）：一键领取是逐封的，领到几封、几封没领到要分开说 */
  claimAllPartial: getText("mail_claim_all_partial"),
  claimAllStopped: getText("mail_claim_all_stopped"),
  claimFailed: getText("mail_claim_failed"),
  removeFailed: getText("mail_remove_failed"),
  /** 删除确认框（稿 09 onote：「点「删除」弹确认框，确认后邮件移除」） */
  removeConfirmTitle: getText("mail_remove_confirm_title"),
  removeConfirmText: getText("mail_remove_confirm_text"),
  removeUnclaimed: getText("mail_remove_unclaimed"),
  /** 附件摘要：绑定元宝 / 经验 / 物品（{name} 换成共享快照里的物品名） */
  bindGold: getText("mail_bind_gold"),
  exp: getText("mail_exp"),
  item: getText("mail_item"),
  /** 三段之间的分隔符 */
  separator: getText("mail_separator"),
  noAttachment: getText("mail_no_attachment"),
  /** 分页翻页条（#2214，与商城同款五件；{page}/{total} 由运行时填，不写死数字） */
  firstPage: getText("mail_first_page"),
  prevPage: getText("mail_prev_page"),
  nextPage: getText("mail_next_page"),
  lastPage: getText("mail_last_page"),
  pageIndicator: getText("mail_page_indicator"),
};

/** 客户端的频道键：`all` 是「不筛」，其余与服务端 `channel` 字段同值 */
export type MailChannelKey = "all" | "system" | "reward" | "social" | "combat";

/**
 * 页签顺序与文案（**唯一来源**）
 *
 * 顺序不是随机的：玩家最常处理的是「全部」和「奖励」，社交与战斗是通知性质，放后面。
 * 服务端给的是这四个频道的角标（顺序由 `MAIL_CHANNELS` 定），这里只决定**怎么展示**。
 */
export const mailChannels: Array<{ key: MailChannelKey; label: string }> = [
  { key: "all", label: mailTexts.channelAll },
  { key: "system", label: getText("mail_channel_system") },
  { key: "reward", label: getText("mail_channel_reward") },
  { key: "social", label: getText("mail_channel_social") },
  { key: "combat", label: getText("mail_channel_combat") },
];

/**
 * 邮件来源标签（服务端 `MailView.kind` → 行右侧第一行的中文）
 *
 * `kind` 比频道更细（同为 system 频道，成就奖励与运营公告的 kind 不同）。
 * 映射不到的 kind 原样显示 —— 服务端加了新来源，界面上露出英文也比显示空白强。
 */
export const mailKindLabels: Record<string, string> = {
  system: getText("mail_kind_system"),
  achievement: getText("mail_kind_achievement"),
  reward: getText("mail_kind_reward"),
  friend: getText("mail_kind_friend"),
  guild: getText("mail_kind_guild"),
  boss: getText("mail_kind_boss"),
  combat: getText("mail_kind_combat"),
  gm: getText("mail_kind_gm"),
};
