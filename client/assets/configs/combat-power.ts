/**
 * 客户端本地战斗力（2026-12-15：客户端自算，只用于自己显示）
 *
 * 服务端不再推送战斗力（roleUpdate 帧 / HTTP 应答都不带 combat）—— 服务端仍算自己的
 * 那份供排行榜 / 成就，客户端则按「帧下发的 11 项属性 + 快照下发的权重表」本地现算。
 * 两处用**同一套公式**（与服务端的 `common/utils/combat-power.util.ts` 逐条对齐）：
 * - 权重表有哪几项算哪几项（运营改 `combat_weights` 即时生效，客户端跟着快照走）；
 * - 单值属性（maxHp / hpRecover / maxMp / critRate / critDamage）直接 × 权重；
 * - 区间属性（六项攻防 `[下限, 上限]`）取两端之和 × 权重；
 * - 只在出口 `Math.floor` 一次、负数夹 0 —— 与服务端拿到同一个整数口径。
 *
 * `computeWithWeights` 是纯公式（零依赖、权重注入），便于单测独立编译验证；
 * `computeLocalCombat` 是业务出口，把快照权重表 `game-config.combatCalc` 喂给它。
 * 两者都不碰 Role、不写缓存、不刷 UI —— 谁要显示战力谁调 `computeLocalCombat`。
 */
import { combatCalc } from "./game-config";

/** 算战力所需的属性形状：单值 + 六项区间，缺字段按 0（旧档 / 等级不在曲线的边角） */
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

/** 单值属性键（值直接乘权重） */
const SINGLE_KEYS = ["maxHp", "hpRecover", "maxMp", "critRate", "critDamage"];

/** 区间属性键（[下限, 上限] 取两端之和） */
const RANGE_KEYS = [
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
];

/** 取单值（非有限值按 0，脏数据不把整份战力带成 NaN） */
function singleOf(source: CombatPowerSource, key: string): number {
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 取区间两端之和（非 [a,b] 形状按 0） */
function rangeSumOf(source: CombatPowerSource, key: string): number {
  const value = (source as Record<string, unknown>)[key];
  if (!Array.isArray(value) || value.length < 2) return 0;
  const low = Number(value[0]);
  const high = Number(value[1]);
  return Number.isFinite(low) && Number.isFinite(high) ? low + high : 0;
}

/**
 * 纯公式：按给定权重表现算战斗力（零依赖，权重注入，便于单测独立编译）
 *
 * @param source 属性快照（Role 实例满足这个形状，缺字段按 0）
 * @param weights 属性名 → 倍率（来自快照的 combatCalc）
 */
export function computeWithWeights(source: CombatPowerSource, weights: Map<string, number>): number {
  let total = 0;
  weights.forEach((weight, key) => {
    if (!Number.isFinite(weight) || weight <= 0) return;
    if (SINGLE_KEYS.indexOf(key) >= 0) {
      total += singleOf(source, key) * weight;
      return;
    }
    if (RANGE_KEYS.indexOf(key) >= 0) {
      total += rangeSumOf(source, key) * weight;
    }
    // 未知键跳过：权重表多一行未登记属性不该静默参与求和
  });
  return Math.max(0, Math.floor(total));
}

/** 业务出口：用快照下发的权重表现算本地战力（整数，与服务端同口径） */
export function computeLocalCombat(source: CombatPowerSource): number {
  return computeWithWeights(source, combatCalc);
}
