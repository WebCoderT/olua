/**
 * 配置表里「JSON 列」的读写口径（落库形状，不是某个模块的私有格式）
 *
 * 为什么放在 common：`skills.damage_coefficients` 与 `statuses.control_flags` 两列，
 * 写它们的是管理端（`modules/game-config`），读它们的还有**实时进程的怪物 AI**。
 * 把解析函数放在任何一个 `modules/` 里，都会逼出一条跨域 import 白名单边；
 * 而这里只是「字符串 ↔ 结构」的纯函数，与业务规则无关，放基础层最合适。
 *
 * 兜底口径与 DTO 一致：**脏数据不炸调用方**（解析失败按空值），因为下一次写入
 * 会把坏值纠正回来 —— 配置表被手工改坏时，宁可「这个状态没有修正」，
 * 也不要让整条 AI tick 抛错。
 */

/** 一条伤害系数（下标即技能等级 - 1） */
export interface CoefficientValue {
  /** 收益基数：physicalAttack / magicAttack / ... （合法集合见 constants/game-config） */
  baseType: string;
  baseTypeRate: number;
}

/** 把落库的 JSON 读成系数数组（非数组 / 坏 JSON / 元素不是对象都按空值兜底） */
export function parseCoefficientsJson(raw: string): CoefficientValue[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const entry = (item ?? {}) as Record<string, unknown>;
      return { baseType: String(entry.baseType ?? ""), baseTypeRate: Number(entry.baseTypeRate) || 0 };
    });
  } catch {
    return [];
  }
}

//#region 控制标记（#826 第三批；#1713 起周期效果整块下线）

/** 控制标记的三个键（顺序 = 写出顺序） */
export const CONTROL_FLAG_KEYS = ["stun", "root", "silence"] as const;

/** 控制标记（stun 既禁移动也禁出手；root 只禁移动；silence 只禁出手） */
export interface ControlFlagValue {
  stun: boolean;
  root: boolean;
  silence: boolean;
}

/**
 * 把 `statuses.control_flags` 读成三个布尔
 *
 * 认 `1` 与 `true` 两种写法（管理端表单存 1，手写 SQL 常写 true）；其余一律 false。
 * **恒返回三个键**：消费方写 `if (control.stun)` 时不必判 undefined。
 */
export function parseControlFlagsJson(raw: string): ControlFlagValue {
  const value: ControlFlagValue = { stun: false, root: false, silence: false };
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return value;
    const source = parsed as Record<string, unknown>;
    for (const key of CONTROL_FLAG_KEYS) {
      const entry = source[key];
      value[key] = entry === true || entry === 1 || entry === "1";
    }
    return value;
  } catch {
    return value;
  }
}

//#endregion

//#region 礼包内容清单（#2170）

/** 礼包内容的一条（物品 id × 数量） */
export interface GiftPackItemValue {
  goodId: string;
  count: number;
  /** 随机抽取权重（>= 1；mode=all 时忽略） */
  weight: number;
}

/** 读礼包 items JSON（非数组 / 坏 JSON / 坏条目跳过，不炸调用方） */
export function parseGiftItemsJson(raw: string): GiftPackItemValue[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({
      goodId: String(x.goodId ?? ""),
      count: Math.max(1, Math.floor(Number(x.count) || 0)),
      weight: Math.max(1, Math.floor(Number(x.weight) || 1)),
    }))
    .filter((x) => !!x.goodId);
}

/** 写礼包 items JSON（只留 goodId / count 两列） */
export function serializeGiftItemsJson(items: ReadonlyArray<{ goodId: string; count: number; weight?: number }>): string {
  return JSON.stringify(items.map((item) => ({ goodId: item.goodId, count: item.count, weight: item.weight ?? 1 })));
}

//#endregion

/**
 * 按权重不放回随机抽取 N 条（礼包 #2170）
 *
 * 每条被抽中的概率 = weight / Σ剩余 weight；抽中即从池中移除。
 * N >= 池长度时返回全部（调用方保存时已拒绝 N > 条目数，这里是兜底）。
 */
export function weightedPick<T extends { weight: number }>(items: readonly T[], count: number, random: () => number = Math.random): T[] {
  if (count <= 0) return [];
  const pool = items.map((item) => ({ item, weight: Math.max(1, Math.floor(item.weight) || 1) }));
  const picked: T[] = [];
  while (picked.length < count && pool.length) {
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = random() * total;
    let index = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i].weight;
      if (roll < 0) { index = i; break; }
    }
    picked.push(pool[index].item);
    pool.splice(index, 1);
  }
  return picked;
}
