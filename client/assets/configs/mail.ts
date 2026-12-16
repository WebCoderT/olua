import { getText } from "./texts";

/**
 * 游戏内邮件（#429）
 *
 * 与 `mail_queue`（外发 SMTP 投递队列）没有关系：那是把信发到玩家注册邮箱，
 * 这是玩家在游戏里打开的收件箱。邮件**只能由服务端产生**，客户端能做的只有看、领、删。
 *
 * ## 文案边界（2026-12-16 重新划线）
 *
 * 界面上永远不动的文字（标题 / 页签 / 按钮 / 行内领取与删除 / 空态 / 翻页按钮）
 * **全部烘在 `ui/prefabs/dialogs/MailDialog.prefab`**，编辑器里改 prefab 即改界面；
 * 本文件与 `MailDialog.ts` 都不再持有这些静态值，也不在运行时覆盖。
 *
 * 这里只留**必须运行时写入**的文字：带数据插值的反馈、附件摘要、删除确认消息，
 * 以及 `kind` → 中文的数据映射。它们由服务端数据决定，烘不成固定 Label。
 */
export const mailTexts = {
  /** 角标超过 9 的写法（两位数会把小圆点撑变形）——角标数字本身是动态的 */
  dotOverflow: getText("mail_dot_overflow"),
  /** 领取反馈（飘字是运行时生成的瞬态 UI，文案带数量插值） */
  claimSuccess: getText("mail_claim_success"),
  claimBagFull: getText("mail_claim_bag_full"),
  alreadyClaimed: getText("mail_already_claimed"),
  claimAllDone: getText("mail_claim_all_done"),
  claimAllPartial: getText("mail_claim_all_partial"),
  claimAllStopped: getText("mail_claim_all_stopped"),
  claimFailed: getText("mail_claim_failed"),
  removeFailed: getText("mail_remove_failed"),
  /** 删除确认：标题静态、正文带邮件标题，都是运行时创建的一次性弹窗文案 */
  removeConfirmTitle: getText("mail_remove_confirm_title"),
  removeConfirmText: getText("mail_remove_confirm_text"),
  removeUnclaimed: getText("mail_remove_unclaimed"),
  /** 附件摘要（{count}/{name} 由运行时数据填） */
  bindGold: getText("mail_bind_gold"),
  exp: getText("mail_exp"),
  item: getText("mail_item"),
  separator: getText("mail_separator"),
};

/** 客户端的频道键：与 prefab 里 TabStrip.keys 一一对应（顺序也在 prefab 上） */
export type MailChannelKey = "all" | "system" | "reward" | "social" | "combat";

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
