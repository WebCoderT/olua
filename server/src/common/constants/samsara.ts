/**
 * 六道轮回（#2148）：一次性出厂行与加成白名单
 *
 * 这里**没有**任何属性数值 —— 每道的加成与晋升材料全在 `samsara_paths` / `samsara_costs`
 * 两张配置表里，管理端是唯一写口。本文件只放三样：
 * 1. 首次建库时的 6 行名字（运营随后可增删改；`config_meta` 标记保证只灌一次）；
 * 2. 加成 JSON 的白名单键（防止旧字段 / 拼错键静默留库里）；
 * 3. 表单与 SQL 的上限（DTO 校验与服务端兜底共用）。
 */

/** 一次性出厂行：顺序即初始晋升链，运营可改名、重排、增删 */
export const SAMSARA_DEFAULT_LABELS = ["地狱道", "饿鬼道", "畜生道", "阿修罗道", "人道", "天道"] as const;

/** `config_meta` 里的标记：灌过一次就不再灌（运营删空也不会复活） */
export const SAMSARA_SEED_MARKER = "samsara:default-seeded";

/** 道名最大长度 */
export const SAMSARA_LABEL_MAX = 20;

/** 一道最多配几种晋升材料 */
export const SAMSARA_COSTS_MAX = 20;

/** 单个材料数量上限（只校验体量，不校验数值合理性） */
export const SAMSARA_COST_COUNT_MAX = 999999;

/** 暴击率 / 破甲率这类比率加成上限（0~1） */
export const SAMSARA_RATE_MAX = 1;

/** 暴击倍率加成上限（0.2 = 暴击倍率 +0.2） */
export const SAMSARA_CRIT_DAMAGE_MAX = 10;

/** 面板标量加成上限 */
export const SAMSARA_ATTR_MAX = 1000000;

/** 允许作为晋升材料的 `items.type`（大小写不敏感） */
export const SAMSARA_MATERIAL_TYPES = ["material", "other"] as const;

/** 加成白名单：比率类（0 = 不参与） */
export const SAMSARA_RATE_KEYS = ["critRate", "critDamage", "defIgnore"] as const;

/** 加成白名单：面板标量（0 = 不参与） */
export const SAMSARA_SCALAR_KEYS = ["maxHp", "maxMp", "hpRecover"] as const;

/** 加成白名单：六项攻防区间（min/max 都为 0 = 不参与） */
export const SAMSARA_RANGE_KEYS = [
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
] as const;

type RangeValue = { min: number; max: number };

/**
 * 把任意来源（请求体 / 库里的 JSON）收敛成一份干净的加成对象
 *
 * 只保留白名单键，0 与空区间直接丢掉 —— 管理端「与上一道的差值」因此只看真正参与的数。
 * 不合法的区间（max < min / 负数 / 非整数）返回错误文案，由 service 转成 400。
 */
export function samsaraBonusProblem(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return "加成必须是对象";
  const source = raw as Record<string, unknown>;
  for (const key of SAMSARA_RATE_KEYS) {
    if (source[key] === undefined) continue;
    const value = Number(source[key]);
    if (!Number.isFinite(value) || value < 0) return `${key} 不能为负`;
    const cap = key === "critDamage" ? SAMSARA_CRIT_DAMAGE_MAX : SAMSARA_RATE_MAX;
    if (value > cap) return `${key} 不能超过 ${cap}`;
  }
  for (const key of SAMSARA_SCALAR_KEYS) {
    if (source[key] === undefined) continue;
    const value = Number(source[key]);
    if (!Number.isInteger(value) || value < 0 || value > SAMSARA_ATTR_MAX) {
      return `${key} 必须是 0 ~ ${SAMSARA_ATTR_MAX} 的整数`;
    }
  }
  for (const key of SAMSARA_RANGE_KEYS) {
    const value = source[key];
    if (value === undefined) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) return `${key} 必须是 {min, max}`;
    const range = value as Partial<RangeValue>;
    const min = Number(range.min);
    const max = Number(range.max);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 0) {
      return `${key} 的上下限必须是非负整数`;
    }
    if (max < min) return `${key} 的上限不能小于下限`;
    if (max > SAMSARA_ATTR_MAX) return `${key} 的上限不能超过 ${SAMSARA_ATTR_MAX}`;
  }
  return null;
}

/** 白名单归一（调用方先过 `samsaraBonusProblem`） */
export function normalizeSamsaraBonuses(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of SAMSARA_RATE_KEYS) {
    const value = Number(source[key]);
    if (Number.isFinite(value) && value > 0) result[key] = value;
  }
  for (const key of SAMSARA_SCALAR_KEYS) {
    const value = Number(source[key]);
    if (Number.isInteger(value) && value > 0) result[key] = value;
  }
  for (const key of SAMSARA_RANGE_KEYS) {
    const value = source[key] as Partial<RangeValue> | undefined;
    if (!value || typeof value !== "object") continue;
    const min = Number(value.min);
    const max = Number(value.max);
    if (Number.isInteger(min) && Number.isInteger(max) && (min > 0 || max > 0)) result[key] = { min, max };
  }
  return result;
}

/** 库里的 JSON → 管理端 DTO 形状（坏 JSON 当成空加成，不抛） */
export function parseSamsaraBonuses(text: string): Record<string, unknown> {
  try {
    return normalizeSamsaraBonuses(JSON.parse(text || "{}"));
  } catch {
    return {};
  }
}
