/**
 * 转生阶段配置（#1781 服务端 / #1787 客户端弹窗）
 *
 * 服务端 `rebirths` 表一行 = 一转，`times` 从 1 连续、门槛严格递增（管理端新建时保证）。
 * 客户端**不做任何派生**：门槛与倍率都是运营在管理端填的最终值，
 * 「能不能转、转完掉到几级」由服务端算（角色快照带 `reborn` / `nextRebirth`）。
 */
export interface RebirthStageConfig {
  /** 第几转（1 起连续；就是这一行的身份） */
  times: number;
  /** 展示名（管理端可改，缺省「第 N 转」） */
  label: string;
  /** 这一转要求的最低等级（判的是**当前等级**：转完掉回去重练） */
  levelNeed: number;
  /** 达到这一转之后的属性倍率（只乘等级曲线那一份，2 = 翻一倍） */
  attrRate: number;
}
