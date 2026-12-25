/**
 * 技能「按等级的升级等级条件」—— 解析 / 取值，全在这一份里（2026-12-26）
 *
 * 与 `cooldowns` / `mp_costs` / `action_speeds` 同一套口径：JSON 数组，下标 + 1 = **技能等级**，
 * 第 N 项 = 把技能升到 N 级时，角色需要达到的**累计等级**（`totalLevelOf(level, reborn_offset)`）。
 *
 * 为什么按累计等级而不是当前等级（用户口径）：转生后当前等级回到 1，如果按当前等级判，
 * 转生一次就把所有技能升级门槛全部重置，和转生「累计等级才是成长线」的口径冲突。
 *
 * `0` / 空数组 = **不限**（与存量库兼容：新列默认 `'[]'`，存量技能升级行为完全不变）。
 * 等级超出数组长度取最后一档（与冷却 / 蓝耗 / 动作速度一致）；单档坏值补 0 而不丢下标，
 * 避免「删掉一格就把后面所有等级条件整体前移」。
 *
 * 为什么自包含：`tools/test-skill-upgrade-level-req.ts` 用 `node --experimental-strip-types` 直跑，
 * 不容忍无扩展名的相对 import —— 这个文件不 import 任何东西。
 */

/** 档数上限（与冷却 / 蓝耗 / 动作速度一致） */
export const SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS = 50;

/** 单档角色累计等级上限（足够覆盖多转累计等级，挡住手滑填 999999） */
export const SKILL_UPGRADE_LEVEL_REQ_MAX = 999;

/** 取档只需要这一列（`skills.upgrade_level_reqs` JSON 串 / 数组） */
export interface SkillUpgradeLevelReqSource {
  upgradeLevelReqs?: unknown;
}

/**
 * 一档升级等级条件的合法值：0~上限的整数（吃数字与数字字符串）；其余返回 null
 *
 * `null` / 空串 / 布尔 / 小数 / 负数 / NaN 一律不认；`0` 是合法值 = 不限。
 */
function clampUpgradeLevelReq(value: unknown): number | null {
  const num = typeof value === "string" ? (value.trim() === "" ? Number.NaN : Number(value)) : value;
  if (typeof num !== "number" || !Number.isFinite(num)) return null;
  if (num < 0 || num > SKILL_UPGRADE_LEVEL_REQ_MAX) return null;
  return Math.floor(num);
}

/** 把 `skills.upgrade_level_reqs` 读成数组（下标 = 目标技能等级 - 1） */
export function parseUpgradeLevelReqsJson(raw: unknown): number[] {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw || "[]");
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map((item) => clampUpgradeLevelReq(item) ?? 0);
}

/** 把 DTO 的等级条件数组压成落库 JSON（与 parse 同一套夹取） */
export function serializeUpgradeLevelReqs(values: unknown): string {
  if (!Array.isArray(values)) return "[]";
  return JSON.stringify(values.map((value) => clampUpgradeLevelReq(value) ?? 0));
}

/**
 * 把技能升到 `targetLevel` 级所需的角色累计等级（0 = 不限）
 *
 * 空数组 = 所有等级都不限；超出档数取最后一档；非法等级按 1 级。
 */
export function upgradeLevelReqOf(skill: SkillUpgradeLevelReqSource | null | undefined, targetLevel: number): number {
  const tiers = parseUpgradeLevelReqsJson(skill?.upgradeLevelReqs);
  if (tiers.length === 0) return 0;
  const safeLevel = Number.isFinite(targetLevel) && targetLevel >= 1 ? Math.trunc(targetLevel) : 1;
  return tiers[Math.min(safeLevel, tiers.length) - 1] ?? 0;
}
