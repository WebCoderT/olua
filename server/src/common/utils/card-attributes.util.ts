/**
 * 卡片累积属性（#2189）：把玩家持有的每张卡按星级累加成一份属性加成对象
 *
 * ===========================================================================
 * 口径（用户拍板）
 * ===========================================================================
 * - **每张卡独立算星级**：`count → 门槛表 → star`，与管理端 `cumulativeValue` 同口径；
 * - **累积加成** = 该卡所有 `target_star <= star` 的星级规则 `attr_value` 之和
 *   （1 星是初始态、无规则；2 星起每条规则给这一星的增量）；
 * - **属性键**由卡片表 `attr_key` 指定（缺省 maxHp），同名键跨卡相加；
 * - **12 键全支持**：这里输出的是配置层存下来的**整数原值**（星级规则 attr_value 是整数）。
 *   单值 / 区间键直接加；rate 三键（critRate/critDamage/defIgnore）是**百分点整数**
 *   （5 = 5%），由属性汇总侧除以 100 转成 0~1 的比例 —— 语义转换只有汇总一处。
 *
 * 这是**纯函数**：只吃传进来的四份数据，不读数据库、不读运行时缓存 —— 这样
 * 单测能直接对着表断言，写档路径与发卡路径也只能用同一份口径。
 */

// 唯一真相在 common/constants/monster-cards.ts；这里内联一份零依赖镜像，让本纯函数
// 能被 node --experimental-strip-types 直接 import 做单测（服务端 import 不写扩展名）。
// 守点 tools/test-card-attributes.ts 会比对两份常量，漂移即红。
export const CARD_ATTRIBUTE_KEYS = [
  "maxHp", "maxMp", "hpRecover",
  "physicalAttack", "magicAttack", "taoistAttack",
  "physicalDefense", "magicDefense", "taoistDefense",
  "critRate", "critDamage", "defIgnore",
] as const;
export const CARD_ATTRIBUTE_DEFAULT = "maxHp";

/** 星级门槛（按 star 升序由调用方保证；这里只认 requiredCount） */
export interface CardThreshold {
  star: number;
  requiredCount: number;
}

/** 玩家持有的一张卡 */
export interface OwnedCard {
  cardId: string;
  count: number;
}

/** 卡片配置（只需要属性键） */
export interface CardConfig {
  id: string;
  attrKey: string;
}

/** 一星的加成规则 */
export interface CardStarRule {
  cardId: string;
  targetStar: number;
  attrValue: number;
}

/** 12 键加成的形状（未出现的键不落，avoid 存档里塞一堆 0） */
export type CardAttributes = Partial<Record<(typeof CARD_ATTRIBUTE_KEYS)[number], number>>;

/** 数量 → 星级：门槛表里最后一个 count 够得着的 star；0 张 = 0 星 */
export function cardStarOf(count: number, thresholds: CardThreshold[]): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  let star = 0;
  for (const row of thresholds) {
    if (!Number.isFinite(row.requiredCount) || count < row.requiredCount) break;
    star = row.star;
  }
  return star;
}

/** 单张卡的累积加成值（所有 target_star <= star 的规则 attr_value 之和） */
export function cumulativeCardValue(cardId: string, star: number, rules: CardStarRule[]): number {
  if (star <= 0) return 0;
  let total = 0;
  for (const rule of rules) {
    if (rule.cardId !== cardId || rule.targetStar > star) continue;
    if (Number.isFinite(rule.attrValue)) total += rule.attrValue;
  }
  return total;
}

/**
 * 汇总全部持有卡的加成。
 *
 * -held 里有、但配置表查不到的卡：跳过（配置被删了，不能凭空给属性）。
 * -attrKey 不在白名单：回落 CARD_ATTRIBUTE_DEFAULT（与建卡口径一致）。
 * - 同名键跨卡相加；值为 0 的键也写入（运营配了 0 就是 0，不代表没配）。
 */
export function computeCardAttributes(
  held: OwnedCard[],
  configs: CardConfig[],
  rules: CardStarRule[],
  thresholds: CardThreshold[],
): CardAttributes {
  const configOf = new Map(configs.map((row) => [row.id, row.attrKey]));
  const result: CardAttributes = {};
  for (const card of held) {
    const attrKey = configOf.get(card.cardId);
    if (attrKey === undefined) continue;
    const key = (CARD_ATTRIBUTE_KEYS as readonly string[]).includes(attrKey) ? attrKey : CARD_ATTRIBUTE_DEFAULT;
    const star = cardStarOf(card.count, thresholds);
    const value = cumulativeCardValue(card.cardId, star, rules);
    const typed = key as (typeof CARD_ATTRIBUTE_KEYS)[number];
    result[typed] = (result[typed] ?? 0) + value;
  }
  return result;
}
