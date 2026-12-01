/**
 * 技能「按等级的冷却」（#1674）—— 解析 / 取档，全在这一份里
 *
 * ===========================================================================
 * 为什么要按等级
 * ===========================================================================
 * `skills.cooldown` 一直是单值，「低级冷却长、高级冷却短」这种成长感配不出来：
 * 技能明明能从 1 级练到 10 级，冷却却从头到尾一个数。`skills.cooldowns` 补上这一课：
 * JSON 数组（秒），下标 + 1 = 技能等级，与 `statuses.levels` / `damage_coefficients`
 * **同一套下标口径**（三处都按「第 N 级 = 第 N 个元素」，别各自拍一个）。
 *
 * ===========================================================================
 * 两条兜底（都是「默认 = 旧行为」）
 * ===========================================================================
 * - 数组**空** → 所有等级都用 `cooldown` 单值（存量行零迁移，行为逐值一致）；
 * - 数组非空 → **以数组为准**，等级超出长度时取**最后一档**（与 `statusLevelRatioOf` 同口径：
 *   客户端可能在运营刚加长数组时还拿着旧等级发一次出手，取最后一档最坏是多等一会儿，
 *   取 `cooldown` 会让「刚调短的冷却」突然变回长的不一致）。
 *
 * 为什么自包含：`tools/test-*.ts` 用 `node --experimental-strip-types` 直跑，
 * **不容忍无扩展名的相对 import** —— 这个文件不 import 任何东西。
 */

/** 档数上限（与状态等级表 / 伤害系数表同一个量级；50 级已经远超现有技能） */
export const SKILL_COOLDOWN_MAX_LEVELS = 50;

/**
 * 单档冷却的限界（秒，1 小时）
 *
 * 不是「防手滑」而是防语义被改写：再大就不是冷却，是「这个技能一局只能用一次」，
 * 那种设计应该用次数限制（`daily_limit` 那一路）而不是一个巨大的秒数。
 */
export const SKILL_COOLDOWN_LIMIT = 3600;

/**
 * 取档只需要这两列（`skills.cooldown` 秒 + `skills.cooldowns` JSON 串 / 数组）
 *
 * 刻意写成结构类型而不是 `Record<string, unknown>`：`SkillRow` 是 interface，没有索引签名，
 * 传进 `Record<string, unknown>` 形参会直接编译不过（而 `skillOf()` 手里的行是 `Record`——
 * 两种都要能吃）。两列都 `unknown`，脏值由 `clampCooldownSeconds` 逐格判。
 */
export interface SkillCooldownSource {
  cooldown?: unknown;
  cooldowns?: unknown;
}

/**
 * 一档冷却的合法值：0 = 该级没有冷却；非数字 / 越界一律当「这一档没配」
 *
 * 吃数字与「数字字符串」（手工改库 / 快照里可能出现 `"6"`），但**不吃 null / 空串 / 布尔**：
 * `Number(null)` / `Number("")` / `Number(true)` 分别得到 0 / 0 / 1，而 0 在冷却里的语义是
 * 「**没有冷却**」—— 一格脏数据被读成 0，这个技能就能无限放了。宁可丢掉这一档
 * （后面几档前移，最坏是多等一会儿），也不把一个坏值变成「无冷却」。
 */
function clampCooldownSeconds(value: unknown): number | null {
  const seconds = typeof value === "string" ? (value.trim() === "" ? Number.NaN : Number(value)) : value;
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  if (seconds < 0 || seconds > SKILL_COOLDOWN_LIMIT) return null;
  return seconds;
}

/**
 * 把 `skills.cooldowns` 读成「按等级的冷却数组」（下标 = 技能等级 - 1）
 *
 * 入参两种形态都要吃：**落库的是 TEXT**（`skillOf()` 把整行原样给人，`cooldowns` 是 JSON 串），
 * 而 DTO / 管理端手里已经是数组。运行期漏了这一步的表现很安静 —— `Array.isArray("[]")` 为假，
 * 于是「配了按等级冷却」被当成「没配」，一路回落到 `cooldown` 单值。
 *
 * 坏 JSON / 不是数组 → 空数组（= 没配）；单档坏值**逐个丢**（不裁长度），
 * 丢掉之后下标会前移 —— 这是刻意的：宁可让后面几档提前生效，也不让一格 0 把整条曲线废掉。
 */
export function parseCooldownsJson(raw: unknown): number[] {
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
    const seconds = clampCooldownSeconds(item);
    if (seconds === null) continue;
    tiers.push(seconds);
  }
  return tiers;
}

/** 档数（= 按等级冷却给这个技能带来的等级上限；空数组 = 0，不参与上限计算） */
export function cooldownLevelCountOf(skill: SkillCooldownSource | null | undefined): number {
  return parseCooldownsJson(skill?.cooldowns).length;
}

/**
 * 把 DTO 的等级冷却数组压成落库 JSON（只留合法档；全非法写 `[]` = 回到 `cooldown` 单值）
 *
 * 与 `parseCooldownsJson` 同一套夹取：写进去的和读出来的规则不一致的话，
 * 「管理端存了 3 档、闸门只看到 2 档」这种漂移永远查不出来。
 */
export function serializeCooldowns(values: unknown): string {
  const tiers: number[] = [];
  if (Array.isArray(values)) {
    for (const value of values) {
      const seconds = clampCooldownSeconds(value);
      if (seconds === null) continue;
      tiers.push(seconds);
    }
  }
  return JSON.stringify(tiers);
}

/**
 * 这个技能在**某一级**的配置冷却（秒，0 = 没有冷却）
 *
 * @param skill 技能行（`skillOf()` 的原样行；`cooldowns` 是 TEXT 也能吃）
 * @param level 技能等级（缺省 / 0 / 负数按 1 处理；超出档数取最后一档）
 */
export function cooldownSecondsOf(
  skill: SkillCooldownSource | null | undefined,
  level: number,
): number {
  const tiers = parseCooldownsJson(skill?.cooldowns);
  if (tiers.length === 0) {
    const fallback = clampCooldownSeconds(skill?.cooldown);
    return fallback ?? 0;
  }
  const index = Math.min(Math.max(1, Math.trunc(level) || 1), tiers.length) - 1;
  return tiers[index];
}

/**
 * 角色存档里某个技能的等级（读不到 / 非法按 1 级）
 *
 * 与 `combat-settlement` 的 `readSkillLevel` 的差别只在**兜底值**：那边读不到返回 `null`
 * （没学过 → 拒绝出手），这边返回 1 —— 冷却闸在「学没学过」之前，它只需要一个取档用的等级，
 * 拿不到就该按最低档算（最保守 = 最长冷却），不能因为等级未知就当成没有冷却。
 */
export function skillLevelOf(roleData: Record<string, unknown> | null | undefined, skillId: string): number {
  const skills = roleData?.skills;
  if (!skills || typeof skills !== "object") return 1;
  const level = (skills as Record<string, unknown>)[skillId];
  return typeof level === "number" && Number.isFinite(level) && level >= 1 ? Math.trunc(level) : 1;
}
