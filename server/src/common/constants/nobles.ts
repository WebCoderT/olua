/**
 * 贵族等级（#1798）的取值域与状态清单序列化
 *
 * `status_ids` 在库里是一列 JSON 文本（一行挂 1~N 个状态 id），读写两侧都走这里的
 * 同一对函数 —— 手拼 JSON 字符串必然在「坏数据怎么办」上分叉。
 */

/** 档位名 / 描述的最长长度 */
export const NOBLE_LABEL_MAX = 64;
export const NOBLE_DESCRIPTION_MAX = 200;

/** 阈值上限（元）：充值额度是整数元，留出足够空间，不做隐式截断 */
export const NOBLE_THRESHOLD_MAX = 1_000_000_000;

/** 单档最多挂多少个状态（防御：一屏图标放不下，倍率相乘也容易失控） */
export const NOBLE_STATUS_IDS_MAX = 20;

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
