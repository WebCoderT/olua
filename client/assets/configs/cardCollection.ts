/**
 * 卡片收集面板的数据契约（文案 / 几何不在本文件）
 *
 * 当前不内置任何真实或伪造卡片数据；等服务端接口接通后再由运行时注入。
 */
import { goodDetailRowLabel } from "./good-detail-rows";
/**
 * 分类键只作为 TS 侧的数据筛选类型；页签顺序与文案烘在 CardCollectionDialog.prefab，
 * 运行时从 TabStrip.keys 读，代码不持有分类文案表。
 */
export type CardCollectionCategory = "all" | "common" | "rare" | "legend" | "collectible" | "special";
export type CardCollectionEntry = {
  /** 卡片 id（来自服务端 monster_cards.id，UUID；与 roleCards.cardId / 掉落 goodId 同一口径） */
  id: string;
  name: string;
  category: CardCollectionCategory;
  /** 卡面资源 key（来自服务端 monster_cards.icon），缺省时按 id 拼 card/<id> */
  icon?: string;
  /** 属性加成键（来自服务端 monster_cards.attr_key，缺省 maxHp） */
  attrKey?: string;
  /** 卡片等级；由服务端下发，缺省时界面留空 */
  level?: number;
  /** 距离下一次升级的当前碎片数；由服务端下发，缺省时界面留空 */
  upgradeCurrent?: number;
  /** 下一次升级所需碎片数；由服务端下发，缺省时沿用 prefab 里的静态分母 */
  upgradeNeed?: number;
};

/** 每页固定 10 张 = 2 行 × 5 张；版式由 prefab 决定，这里只是分页数据口径 */
export const CARD_COLLECTION_PAGE_SIZE = 10;

/** 卡片定义（来自配置快照 monster_cards），不在客户端写死 */
export const cardCollectionEntries: CardCollectionEntry[] = [];

/** 全服统一的星级门槛（来自配置快照 cardLevels） */
export const cardCollectionLevels: Array<{ star: number; requiredCount: number }> = [];

/** 玩家卡片数量（来自 /roles/:id/cards），由服务端按门槛现算星级 */
export const roleCards: Array<{
  cardId: string;
  count: number;
  star: number;
  nextStar: number;
  nextRequired: number;
}> = [];

/**
 * 卡片属性键白名单（与服务端 common/constants/monster-cards.ts 的 CARD_ATTR_KEYS 同源）
 * 非法键按 maxHp 处理，与服务端 computeCardAttributes 的兜底一致。
 */
export const CARD_ATTR_KEYS = [
  "maxHp", "maxMp", "hpRecover",
  "physicalAttack", "magicAttack", "taoistAttack",
  "physicalDefense", "magicDefense", "taoistDefense",
  "critRate", "critDamage", "defIgnore",
] as const;

/** 三个 rate 键在库里是百分点整数，展示要带 % */
const RATE_ATTR_KEYS: readonly string[] = ["critRate", "critDamage", "defIgnore"];

/** 一张卡某一星的加成规则（来自快照 monsterCardStars） */
export type CardStarRule = { cardId: string; targetStar: number; attrValue: number };

/** 全服逐卡逐星的加成规则（快照整表覆写，运营改数值不用重打客户端包） */
export const cardStarRules: CardStarRule[] = [];

/**
 * 单张卡「当前星级」的累计加成文案，例如「最大血量 +300」「暴击几率 +5%」。
 *
 * 口径与服务端 `cumulativeCardValue` 一致：该卡所有 target_star <= 当前星级的
 * attr_value 相加；0 星没有加成。客户端只做展示，服务端属性汇总仍是权威。
 */
export function cardBonusText(
  cardId: string,
  attrKey: string | undefined,
  star: number,
  rules: readonly CardStarRule[] = cardStarRules,
): string {
  const key = (CARD_ATTR_KEYS as readonly string[]).indexOf(attrKey ?? "") >= 0 ? attrKey as string : "maxHp";
  let value = 0;
  if (Number.isFinite(star) && star > 0) {
    for (const rule of rules) {
      if (rule.cardId !== cardId || rule.targetStar > star || !Number.isFinite(rule.attrValue)) continue;
      value += rule.attrValue;
    }
  }
  const suffix = RATE_ATTR_KEYS.indexOf(key) >= 0 ? "%" : "";
  return `${goodDetailRowLabel(key)} +${value}${suffix}`;
}
