/**
 * 物品冷却钟（按类型，#2055 建 / #2062 改口径）
 *
 * 每类物品一道闸：药品 / 货币道具 / 卷轴 / 回城石 / 红包 / 装备 / 时装 / 背包操作。
 * 同类互斥、跨类不干扰。时长唯一来源是服务端快照 `runtimeParams.itemUse` 的对应字段
 * （见 configs/itemUse），不再按物品 id 分表、也不再读 `drugs.cooldown` / 固定 1 秒常量。
 *
 * 表现与技能冷却同一套：冷却中图标置灰 + 居中倒计时（BagGridView 每帧按格子物品的
 * 类型读取）。服务端拒绝（20048）不改表；本地只在成功之后起表。
 */

import { itemUseCooldownMs, type ItemUseKind } from "../../../configs/itemUse";

/** 冷却倒计时标签的节点名（BagGridView 按名字找标签；item-parts.createGoodCooldownLabel 创建） */
export const GOOD_COOLDOWN_NODE_NAME = "good_cooldown";

export default class ItemCooldowns {
  /** 类型 → 到点时刻（毫秒时间戳）；表里没有 = 该类没在冷却 */
  private static until = new Map<ItemUseKind, number>();

  /** 用配置里的秒数起一次某类冷却（该类的成功动作之后调）；0 = 不起表 */
  static noteKind(kind: ItemUseKind, now: number = Date.now()): void {
    ItemCooldowns.note(kind, itemUseCooldownMs(kind), now);
  }

  /** 用显式毫秒起表（低层入口；测试与「服务端回执带 cooldownMs」用） */
  static note(kind: ItemUseKind, cooldownMs: number, now: number = Date.now()): void {
    const ms = Math.max(0, Math.floor(Number(cooldownMs) || 0));
    if (ms > 0) ItemCooldowns.until.set(kind, now + ms);
    else ItemCooldowns.until.delete(kind);
  }

  /**
   * 某一类的剩余冷却毫秒（≤0 = 没在冷却）
   * 到点顺手清掉，避免留一个永远过期的数字。
   */
  static remainingOf(kind: ItemUseKind, now: number = Date.now()): number {
    const blockedUntil = ItemCooldowns.until.get(kind) ?? 0;
    if (blockedUntil <= 0) return 0;
    const remaining = blockedUntil - now;
    if (remaining <= 0) {
      ItemCooldowns.until.delete(kind);
      return 0;
    }
    return remaining;
  }

  /** 清表（换角色时调用：服务端冷却键带角色段，旧角色的表对新角色没有意义） */
  static clear(): void {
    ItemCooldowns.until.clear();
  }
}
