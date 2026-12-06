/**
 * 物品使用冷却钟（#2037）：背包格子的冷却显示数据源
 *
 * 表现与技能冷却（ShortcutKeySlot）同一套口径：冷却中图标置灰 + 居中倒计时（最多 2 位小数）。
 * 起表方式与技能不同：技能的冷却结束时刻由服务端三路下发（roleUpdate 冷却表 / settle-ok /
 * 拒绝帧 remainMs），物品的使用冷却没有权威下发通道，这里按「成功一次起一次表」记：
 * · 药品：时长读客户端配置 `Drug.cooldown`（秒 × 1000）—— 与服务端 `drugs.cooldown` 同一换算；
 * · 货币道具 / 红包：固定 1 秒 —— 与服务端 `MONEY_ITEM_COOLDOWN_MS` / `RED_PACKET_COOLDOWN_MS` 同源；
 * · 批量使用（bagUseBatch）按逐条回执回填（uses[].id / kind）。
 *
 * 键是**物品 id**（不是格子）：同 id 的整堆共享一道冷却 —— 服务端冷却键（角色 + 物品 id）
 * 的物品段同口径。只在客户端本地记表，服务端拒绝（20030 / 20031 / 20045 冷却中）不改表：
 * 能被判「冷却中」说明之前有过一次成功起表，表上的剩余就是服务端正在判的那道冷却。
 */

/** 货币道具 / 红包的固定使用冷却（毫秒）：镜像服务端 MONEY_ITEM_COOLDOWN_MS / RED_PACKET_COOLDOWN_MS */
export const FIXED_ITEM_USE_COOLDOWN_MS = 1000;

/** 冷却倒计时标签的节点名（BagGridView 按名字找标签；item-parts.createGoodCooldownLabel 创建） */
export const GOOD_COOLDOWN_NODE_NAME = "good_cooldown";

export default class ItemCooldowns {
  /** 物品 id → 冷却到点时刻（毫秒时间戳） */
  private static until = new Map<string, number>();

  /** 记一次成功使用：`cooldownMs` 毫秒内这个 id 显示冷却中（≤0 = 不起表并清掉旧表） */
  static note(itemId: string, cooldownMs: number, now: number = Date.now()) {
    if (cooldownMs > 0) this.until.set(itemId, now + cooldownMs);
    else this.until.delete(itemId);
  }

  /** 药品起表：时长 = 配置秒数 × 1000（未配置 / 0 = 无冷却，与服务端同一换算） */
  static noteDrug(itemId: string, cooldownSeconds: number | undefined, now: number = Date.now()) {
    ItemCooldowns.note(itemId, Math.max(0, Math.floor(Number(cooldownSeconds) || 0)) * 1000, now);
  }

  /** 货币道具 / 红包起表：固定 1 秒 */
  static noteFixed(itemId: string, now: number = Date.now()) {
    ItemCooldowns.note(itemId, FIXED_ITEM_USE_COOLDOWN_MS, now);
  }

  /**
   * 剩余冷却毫秒（≤0 = 没在冷却）
   * 到期的条目顺手清掉：Map 不做整体清理，靠读时淘汰防无界增长
   */
  static remainingOf(itemId: string, now: number = Date.now()): number {
    const until = this.until.get(itemId);
    if (until === undefined) return 0;
    const remaining = until - now;
    if (remaining <= 0) {
      this.until.delete(itemId);
      return 0;
    }
    return remaining;
  }

  /** 清表（换角色时调用：服务端冷却键带角色段，旧角色的表对新角色没有意义） */
  static clear() {
    this.until.clear();
  }
}
