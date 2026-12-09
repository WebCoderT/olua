/**
 * 背包物品全局冷却钟（#2055）
 *
 * 所有受管动作（消耗品 / 换装 / 时装穿购 / 丢弃 / 整理 / 搬运）共用**一道**冷却，
 * 时长唯一来源是服务端快照 `runtimeParams.itemUse.cooldownMs`（见 configs/itemUse），
 * 不再按物品 id 分表、也不再读 `drugs.cooldown` / 固定 1 秒常量。
 *
 * 表现与技能冷却同一套：冷却中图标置灰 + 居中倒计时（BagGridView 每帧刷新）。
 * 服务端拒绝（20048）不改表；本地只在成功之后起表。
 */

import { itemUseCooldownMs } from "../../../configs/itemUse";

/** 冷却倒计时标签的节点名（BagGridView 按名字找标签；item-parts.createGoodCooldownLabel 创建） */
export const GOOD_COOLDOWN_NODE_NAME = "good_cooldown";

export default class ItemCooldowns {
  /** 全局冷却到点时刻（毫秒时间戳）；0 = 没在冷却 */
  private static until = 0;

  /** 用配置里的秒数起一次全局冷却（成功使用 / 换装 / 整理之后调）；0 = 不起表 */
  static noteGlobal(now: number = Date.now()): void {
    ItemCooldowns.note(itemUseCooldownMs(), now);
  }

  /** 用显式毫秒起表（低层入口；测试与「服务端回执带 cooldownMs」用） */
  static note(cooldownMs: number, now: number = Date.now()): void {
    const ms = Math.max(0, Math.floor(Number(cooldownMs) || 0));
    ItemCooldowns.until = ms > 0 ? now + ms : 0;
  }

  /**
   * 剩余冷却毫秒（≤0 = 没在冷却）
   * 到点顺手清掉，避免留一个永远过期的数字。
   */
  static remainingOf(now: number = Date.now()): number {
    if (ItemCooldowns.until <= 0) return 0;
    const remaining = ItemCooldowns.until - now;
    if (remaining <= 0) {
      ItemCooldowns.until = 0;
      return 0;
    }
    return remaining;
  }

  /** 清表（换角色时调用：服务端冷却键带角色段，旧角色的表对新角色没有意义） */
  static clear(): void {
    ItemCooldowns.until = 0;
  }
}
