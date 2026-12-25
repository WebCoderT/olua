/**
 * 技能「按等级的动作速度」—— 解析 / 取值，全在这一份里（#2389）
 *
 * ===========================================================================
 * 语义
 * ===========================================================================
 * 技能配置里的 `action` 决定「出手播哪段角色动作」，`action_speeds` 决定「这段动作
 * 每秒循环几次」（与角色动作速度 `speed_settings.roleSpeedRate` 同一个语义：4 = 整段 0.25 秒）。
 *
 * 为什么放在技能上而不是只放角色 `speedRate` 上（#2389 用户口径）：
 * - 多个技能共用同一段动作（1000 / 1002 / 1003 / 1004 都是 `attack_near`），
 *   只按动作配速制不出「甲技能挥一半、乙技能慢慢砍」；
 * - 动作速度本来就跟着技能走，和冷却 / 蓝耗 / 动作绑在后台技能配置一处配完；
 * - 不同等级可以不同速度（下标 + 1 = 技能等级，与 `cooldowns` / `mp_costs` 同一套口径）。
 *
 * `0` 是合法值 = **该级继承角色该动作的基础倍率**（`speed_settings.roleSpeedRate[action] ?? 1`，兜底取 1）：
 * 一格坏值 / 负数 / 超上限落回 0 而不是把后面几档顶掉 —— 动作速度纯演出，
 * 顶错下标只会让某级播快或播慢，和冷却错位（变成无限放）不是一个量级；
 * 宁可这一级回默认，也不让后面等级的速度整体前移。
 *
 * 为什么自包含：`tools/test-skill-action-speed.ts` 用 `node --experimental-strip-types` 直跑，
 * **不容忍无扩展名的相对 import** —— 这个文件不 import 任何东西。
 */

/** 档数上限（与冷却 / 蓝耗 / 状态等级表同一个量级） */
export const SKILL_ACTION_SPEED_MAX_LEVELS = 50;

/**
 * 单档动作速度上限（每秒循环次数；20 → 整段动作 50ms）
 *
 * 不是防手滑，是防语义被改写：再快就低于一个客户端渲染帧，只看得到闪烁而不是动作。
 */
export const SKILL_ACTION_SPEED_LIMIT = 20;

/** 取档只需要这一列（`skills.action_speeds` JSON 串 / 数组） */
export interface SkillActionSpeedSource {
  actionSpeeds?: unknown;
}

/**
 * 一档动作速度的合法值：正有限数且 ≤ 上限；其余（0 / 负数 / 空串 / null / 布尔 / 越界）返回 null
 *
 * 吃数字与「数字字符串」（手工改库 / 快照里可能出现 `"6"`），但**不吃 null / 空串 / 布尔**：
 * `Number(null)` / `Number("")` / `Number(true)` 得到 0 / 0 / 1 —— 0 在这里是「继承默认」，
 * 布尔 true 会被读成 1（一秒一刀），都不该按「配置值」收下。
 */
function clampActionSpeed(value: unknown): number | null {
  const speed = typeof value === "string" ? (value.trim() === "" ? Number.NaN : Number(value)) : value;
  if (typeof speed !== "number" || !Number.isFinite(speed)) return null;
  if (speed <= 0 || speed > SKILL_ACTION_SPEED_LIMIT) return null;
  return speed;
}

/**
 * 把 `skills.action_speeds` 读成「按等级的动作速度数组」（下标 = 技能等级 - 1）
 *
 * 落库的是 TEXT、DTO / 快照里已经是数组，两种形态都要吃。
 * 坏 JSON / 不是数组 → 空数组（= 全部等级继承基础倍率）；
 * 单档坏值**补 0**（0 = 继承）而不是丢弃 —— 丢掉会让后面等级整体前移，
 * 动作速度错档是「该级播快/播慢」，但也完全没有理由让下标漂移。
 */
export function parseActionSpeedsJson(raw: unknown): number[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const tiers: number[] = [];
  for (const item of parsed) {
    tiers.push(clampActionSpeed(item) ?? 0);
  }
  return tiers;
}

/** 把 DTO 的等级速度数组压成落库 JSON（与 parseActionSpeedsJson 同一套夹取） */
export function serializeActionSpeeds(values: unknown): string {
  if (!Array.isArray(values)) return "[]";
  const tiers: number[] = [];
  for (const value of values) tiers.push(clampActionSpeed(value) ?? 0);
  return JSON.stringify(tiers);
}

/**
 * 这个技能在**某一级**配置的动作速度（每秒循环次数；0 = 未配置，继承角色基础倍率）
 *
 * 空数组 = 所有等级都是 0（继承）；等级超出档数取最后一档（与冷却 / 蓝耗同一口径），
 * 缺省 / 0 / 负数 / NaN 等级按 1 级。
 */
export function actionSpeedOf(skill: SkillActionSpeedSource | null | undefined, level: number): number {
  const tiers = parseActionSpeedsJson(skill?.actionSpeeds);
  if (tiers.length === 0) return 0;
  const safeLevel = Number.isFinite(level) && level >= 1 ? Math.trunc(level) : 1;
  return tiers[Math.min(safeLevel, tiers.length) - 1] ?? 0;
}
