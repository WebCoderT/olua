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

/** 特权卡各段最长长度（名 / 类型标签 / 效果 / 说明） */
export const NOBLE_PRIVILEGE_NAME_MAX = 64;
export const NOBLE_PRIVILEGE_TAG_MAX = 64;
export const NOBLE_PRIVILEGE_EFFECT_MAX = 160;
export const NOBLE_PRIVILEGE_TIP_MAX = 160;
/** 折扣文案最长长度（如「9 折」） */
export const NOBLE_DISCOUNT_MAX = 32;

/**
 * 贵族特权卡（#1951 设计稿 34）：管理端可配的一段展示文案
 *
 * 三档特权（专属称号 / 专属特效）各是一张卡；「专属状态」不走这里 —— 它从
 * `statusIds` 关联的真实 `statuses` 快照取数，客户端零决策。
 */
export interface NoblePrivilegeCard {
  /** 名称（如「黄金贵族」） */
  name: string;
  /** 类型标签（如「称号 · 外显 · 史诗」） */
  tag: string;
  /** 效果 / 外显行（如「头顶名牌「黄金贵族」」） */
  effect: string;
  /** 底部说明（如「获得后自动佩戴，升档自动替换」） */
  tip: string;
}

/** 空特权卡（运营没配 = 这一项不显示，不回落假文案） */
export function emptyNoblePrivilege(): NoblePrivilegeCard {
  return { name: "", tag: "", effect: "", tip: "" };
}

const privilegeMaxOf: Record<keyof NoblePrivilegeCard, number> = {
  name: NOBLE_PRIVILEGE_NAME_MAX,
  tag: NOBLE_PRIVILEGE_TAG_MAX,
  effect: NOBLE_PRIVILEGE_EFFECT_MAX,
  tip: NOBLE_PRIVILEGE_TIP_MAX,
};

/** 解析库里的特权卡 JSON：坏数据 / 空串 → 空卡（读侧安静跳过，不抛） */
export function parseNoblePrivilege(raw: string): NoblePrivilegeCard {
  const empty = emptyNoblePrivilege();
  if (!raw) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
  const source = parsed as Record<string, unknown>;
  for (const key of Object.keys(empty) as Array<keyof NoblePrivilegeCard>) {
    const value = source[key];
    if (typeof value === "string") empty[key] = value.slice(0, privilegeMaxOf[key]);
  }
  return empty;
}

/** 写入库前的序列化（按四个字段截断，保证存进去的一定是干净对象） */
export function serializeNoblePrivilege(card: Partial<NoblePrivilegeCard> | undefined | null): string {
  if (!card || typeof card !== "object") return "";
  const clean = emptyNoblePrivilege();
  const source = card as Record<string, unknown>;
  for (const key of Object.keys(clean) as Array<keyof NoblePrivilegeCard>) {
    const value = source[key];
    if (typeof value === "string") clean[key] = value.slice(0, privilegeMaxOf[key]);
  }
  // 全空卡存空串（与「没配」同义，读侧统一回落空卡）
  if (!clean.name && !clean.tag && !clean.effect && !clean.tip) return "";
  return JSON.stringify(clean);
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
