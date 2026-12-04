/**
 * 战斗力 = 完整属性快照的加权和（服务端唯一算法）
 *
 * 为什么独立成纯函数：
 * - `summarizeRoleAttributes`（写档基础属性）与 `summarizeOnlineAttributes`（叠状态倍率后
 *   的在线属性）必须用**同一套公式**，否则会出现「面板血 ×1.2、战力还是旧值」的分裂。
 * - 战力榜、战力成就、roleUpdate 全部读同一个数（#541 起客户端不再自算）。
 *
 * 口径（用户 2026-12-04 拍板）：
 * - **所有属性全部计入**（Q2）：权重表 `combat_weights` 里有哪几项就算哪几项，运营改权重
 *   即时生效；不是写死在算法里的七项。
 * - **单值 / 区间分流**：`maxHp` / `hpRecover` / `maxMp` / `critRate` / `critDamage` 是单值，
 *   直接 × 权重；六项攻防是 `[下限, 上限]`，取**两端之和** × 权重（客户端既有口径）。
 * - **不保留小数**（Q5）：整体 `Math.floor`，负数夹到 0。取整只在公式出口做一次，
 *   roleUpdate / 榜单 / 面板 / 成就拿到的都是同一个整数，不再各取各的。
 */

/** 公式覆盖的单值属性（值本身直接乘权重） */
export const COMBAT_SINGLE_KEYS = ["maxHp", "hpRecover", "maxMp", "critRate", "critDamage"] as const;

/** 公式覆盖的区间属性（[下限, 上限] 取两端之和） */
export const COMBAT_RANGE_KEYS = [
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
] as const;

/** 只需要公式覆盖的字段；`RoleAttributeSummary` 结构上满足它 */
export interface CombatPowerSource {
  maxHp?: unknown;
  hpRecover?: unknown;
  maxMp?: unknown;
  critRate?: unknown;
  critDamage?: unknown;
  physicalAttack?: unknown;
  magicAttack?: unknown;
  taoistAttack?: unknown;
  physicalDefense?: unknown;
  magicDefense?: unknown;
  taoistDefense?: unknown;
}

/** 取单值属性（非有限值按 0，避免脏档把整份战力带成 NaN） */
function singleOf(source: CombatPowerSource, key: string): number {
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 取区间属性两端之和（非 [a,b] 形状按 0） */
function rangeSumOf(source: CombatPowerSource, key: string): number {
  const value = (source as Record<string, unknown>)[key];
  if (!Array.isArray(value) || value.length < 2) return 0;
  const low = Number(value[0]);
  const high = Number(value[1]);
  return Number.isFinite(low) && Number.isFinite(high) ? low + high : 0;
}

/**
 * 按权重表算战斗力
 *
 * @param source 完整属性快照（单值 + 六项区间；缺字段按 0）
 * @param weights 属性名 → 倍率（来自 `combatWeightsOf()`，由调用方注入以保持本文件自包含）
 */
export function computeCombatPower(source: CombatPowerSource, weights: Record<string, number>): number {
  let total = 0;
  for (const [key, weight] of Object.entries(weights)) {
    if (!Number.isFinite(weight) || weight <= 0) continue;
    if ((COMBAT_SINGLE_KEYS as readonly string[]).includes(key)) {
      total += singleOf(source, key) * weight;
      continue;
    }
    if ((COMBAT_RANGE_KEYS as readonly string[]).includes(key)) {
      total += rangeSumOf(source, key) * weight;
    }
    // 未知键跳过：权重表多一行未经登记的属性不该静默参与求和
  }
  return Math.max(0, Math.floor(total));
}
