/**
 * 背包物品全局冷却（#2055）
 *
 * 唯一来源是服务端配置快照 `runtimeParams.itemUse.cooldownMs`：
 * 进游戏拉到快照后由 `applyItemUseParams` 覆写；没有快照之前是 0（不显示冷却），
 * 不在这里放一份出厂值 —— 服务端才是权威。
 */

let cooldownMs = 0;

/** 设置快照下发的全局冷却（毫秒；0 = 不限制） */
export function applyItemUseParams(params: { cooldownMs?: number } | undefined): void {
  cooldownMs = Math.max(0, Math.floor(Number(params?.cooldownMs) || 0));
}

/** 当前生效的全局冷却（毫秒）；快照没到 = 0 */
export function itemUseCooldownMs(): number {
  return cooldownMs;
}
