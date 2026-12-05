/**
 * 贵族等级（#1798 / #1957）的取值域与序列化
 *
 * `status_ids` 在库里是一列 JSON 文本（一行挂 1~N 个状态 id），读写两侧都走这里的
 * 同一对函数 —— 手拼 JSON 字符串必然在「坏数据怎么办」上分叉。
 *
 * #1957 起 discount 是**数字折扣倍率**（0.9 = 9 折，0 / 1 = 不打折），商城结算按它
 * 乘价；title_id / effect_id 是真关联（自动获得的称号与特效），本文件提供折扣的
 * 解析与「是否真的打折」判据。
 */

/** 档位名 / 描述的最长长度 */
export const NOBLE_LABEL_MAX = 64;
export const NOBLE_DESCRIPTION_MAX = 200;

/** 阈值上限（元）：充值额度是整数元，留出足够空间，不做隐式截断 */
export const NOBLE_THRESHOLD_MAX = 1_000_000_000;

/** 单档最多挂多少个状态（防御：一屏图标放不下，倍率相乘也容易失控） */
export const NOBLE_STATUS_IDS_MAX = 20;

/** 折扣倍率取值域（#1957）：(0, 1) 开区间才真的打折；0 = 没配，1 = 原价没意义 */
export const NOBLE_DISCOUNT_MIN = 0;
export const NOBLE_DISCOUNT_MAX = 1;
/** 折扣最多几位小数（0.9 / 0.85 这一档粒度够运营用了） */
export const NOBLE_DISCOUNT_DECIMALS = 2;

/**
 * 解析库里的折扣（#1957）：坏值 → 0，越界夹回 [0, 1]，最多两位小数
 *
 * 读侧安静兜底，不让一条脏配置把商城结算带崩。
 */
export function parseNobleDiscount(raw: unknown): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return NOBLE_DISCOUNT_MIN;
  const rounded = Math.round(value * 100) / 100;
  if (rounded <= NOBLE_DISCOUNT_MIN) return NOBLE_DISCOUNT_MIN;
  return Math.min(NOBLE_DISCOUNT_MAX, rounded);
}

/** 折扣是否真的打折：只有 (0, 1) 开区间算数（0 = 没配，1 = 原价） */
export function nobleDiscountActive(discount: number): boolean {
  return discount > NOBLE_DISCOUNT_MIN && discount < NOBLE_DISCOUNT_MAX;
}

/**
 * 折扣倍率 → 展示文案（#1957）：0.9 → 「9 折」、0.85 → 「8.5 折」；不打折返回空串
 *
 * 数字唯一真相在库，文案两端（管理端 / 客户端）都现算，不存第二份。
 */
export function nobleDiscountLabel(discount: number): string {
  if (!nobleDiscountActive(discount)) return "";
  // 0.9 → "9"；0.85 → "8.5"：乘 10 去掉浮点尾巴后去掉多余的 0
  const fold = Math.round(discount * 100) / 10;
  const text = String(fold);
  return `${text} 折`;
}

/**
 * 解析库里的 `status_ids`：只保留非空字符串、去重、截断到上限
 *
 * 坏 JSON / 不是数组 → 空数组（读侧安静跳过，与「状态被删了」同一口径），
 * 不让一条脏配置把整份角色状态查询带崩。
 */
export function parseNobleStatusIds(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const value of parsed) {
    if (typeof value !== "string" || !value || seen.has(value)) continue;
    seen.add(value);
    ids.push(value);
    if (ids.length >= NOBLE_STATUS_IDS_MAX) break;
  }
  return ids;
}

/** 写入库前的序列化（去重 + 截断，保证存进去的一定是干净数组） */
export function serializeNobleStatusIds(ids: readonly string[]): string {
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const value of ids) {
    if (typeof value !== "string" || !value || seen.has(value)) continue;
    seen.add(value);
    clean.push(value);
    if (clean.length >= NOBLE_STATUS_IDS_MAX) break;
  }
  return JSON.stringify(clean);
}
