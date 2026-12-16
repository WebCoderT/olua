/**
 * 卡片收集面板的数据契约（文案 / 几何不在本文件）
 *
 * 当前不内置任何真实或伪造卡片数据；等服务端接口接通后再由运行时注入。
 */
/**
 * 分类键只作为 TS 侧的数据筛选类型；页签顺序与文案烘在 CardCollectionDialog.prefab，
 * 运行时从 TabStrip.keys 读，代码不持有分类文案表。
 */
export type CardCollectionCategory = "all" | "common" | "rare" | "legend" | "collectible" | "special";
export type CardCollectionEntry = {
  id: number;
  name: string;
  category: CardCollectionCategory;
  /** 卡面资源 key（来自服务端 monster_cards.icon），缺省时按 id 拼 card/<id> */
  icon?: string;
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
