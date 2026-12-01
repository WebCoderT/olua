/**
 * 技能「按等级的耗蓝」（#1684）—— 解析 / 取档，全在这一份里
 *
 * ===========================================================================
 * 为什么按等级
 * ===========================================================================
 * 用户口径：「所有技能的冷却和蓝耗，都必须按照技能的等级来配置」。
 * `skills.mp_costs` 是 JSON 数组（点法力），下标 + 1 = 技能等级，与 `skills.cooldowns` /
 * `statuses.levels` / `damage_coefficients` **同一套下标口径**（三处都按「第 N 级 = 第 N 个元素」）。
 *
 * 旧单值 `skills.mp_cost` 已随 #1684 下线：启动迁移把它写成第 1 档后再删列。
 * 所以「数组空」只可能是手工改库或还没配的新行 —— 语义是 0（不消耗），
 * 不再是「回落到某个单值」。
 *
 * 等级超出档数时取**最后一档**：蓝耗的最后一档通常是最高等级（最贵），
 * 取它最坏是「多扣一点」，取 0 等于让越档出手**免费**。
 *
 * 为什么自包含：`tools/test-*.ts` 用 `node --experimental-strip-types` 直跑，
 * **不容忍无扩展名的相对 import** —— 这个文件不 import 任何东西。
 */

/** 档数上限（与冷却 / 状态等级表 / 伤害系数表同一个量级） */
export const SKILL_MP_COST_MAX_LEVELS = 50;

/**
 * 单档蓝耗的限界
 *
 * 与旧单值 DTO 的上限一致（1_000_000）：再大不是「耗蓝」，是「这个技能放不出来」，
 * 那种设计应该用等级需求 / 前置条件表达，而不是一个天文数字的法力值。
 */
export const SKILL_MP_COST_LIMIT = 1_000_000;

/**
 * 取档只需要这一列（`skills.mp_costs` JSON 串 / 数组）
 *
 * 结构类型而不是 `Record<string, unknown>`：`SkillRow` 没有索引签名，传不进 `Record`
 * 形参（TS2345），而 `skillOf()` 手里的行是 `Record` —— 两种都要能吃。
 */
export interface SkillMpCostSource {
  mpCosts?: unknown;
}

/**
 * 一档蓝耗的合法值（整数，0 = 该级不消耗法力）；非数字 / 越界 / 负数一律当「这一档没配」
 *
 * 吃数字与「数字字符串」（手工改库 / 快照里可能出现 `"30"`），但**不吃 null / 空串 / 布尔**：
 * `Number(null)` / `Number("")` / `Number(true)` 分别得到 0 / 0 / 1，而 0 在蓝耗里的语义是
 * 「**免费**」—— 一格脏数据被读成 0，这个技能就永远不缺蓝。宁可丢掉这一档
 * （后面几档前移，最坏是多扣一点蓝），也不把一个坏值变成「免费」。
 */
function clampMpCost(value: unknown): number | null {
  const amount = typeof value === "string" ? (value.trim() === "" ? Number.NaN : Number(value)) : value;
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  if (amount < 0 || amount > SKILL_MP_COST_LIMIT) return null;
  // 取整而不是四舍五入：宁可少扣一点，也不让「3.7 蓝」变成「扣 4 点」这种配置里看不到的进位
  return Math.floor(amount);
}

/**
 * 把 `skills.mp_costs` 读成「按等级的蓝耗数组」（下标 = 技能等级 - 1）
 *
 * 入参两种形态都要吃：**落库的是 TEXT**（`skillOf()` 把整行原样给人，`mp_costs` 是 JSON 串），
 * 而 DTO / 管理端手里已经是数组。运行期漏了这一步的表现很安静 —— `Array.isArray("[]")` 为假，
 * 于是「配了按等级蓝耗」被当成「没配」，全等级免费。
 *
 * 坏 JSON / 不是数组 → 空数组（= 没配）；单档坏值**逐个丢**（不裁长度），
 * 丢掉之后下标会前移 —— 与冷却同一条取舍。
 */
export function parseMpCostsJson(raw: unknown): number[] {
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
    const cost = clampMpCost(item);
    if (cost === null) continue;
    tiers.push(cost);
  }
  return tiers;
}

/** 档数（= 按等级蓝耗给这个技能带来的等级上限；空数组 = 0，不参与上限计算） */
export function mpCostLevelCountOf(skill: SkillMpCostSource | null | undefined): number {
  return parseMpCostsJson(skill?.mpCosts).length;
}

/**
 * 把 DTO 的等级蓝耗数组压成落库 JSON（只留合法档；全非法写 `[]` = 该技能不耗蓝）
 *
 * 与 `parseMpCostsJson` 同一套夹取：写进去的和读出来的规则不一致的话，
 * 「管理端存了 3 档、闸门只看到 2 档」这种漂移永远查不出来。
 */
export function serializeMpCosts(values: unknown): string {
  const tiers: number[] = [];
  if (Array.isArray(values)) {
    for (const value of values) {
      const cost = clampMpCost(value);
      if (cost === null) continue;
      tiers.push(cost);
    }
  }
  return JSON.stringify(tiers);
}

/**
 * 这个技能在**某一级**的蓝耗（0 = 不消耗法力）
 *
 * 表空 = 0（#1684 起单值已下线；存量由启动迁移搬进第 1 档）。
 * @param skill 技能行（`skillOf()` 的原样行；`mpCosts` 是 TEXT 也能吃）
 * @param level 技能等级（缺省 / 0 / 负数按 1 处理；超出档数取最后一档）
 */
export function mpCostOf(skill: SkillMpCostSource | null | undefined, level: number): number {
  const tiers = parseMpCostsJson(skill?.mpCosts);
  if (tiers.length === 0) return 0;
  const index = Math.min(Math.max(1, Math.trunc(level) || 1), tiers.length) - 1;
  return tiers[index];
}
