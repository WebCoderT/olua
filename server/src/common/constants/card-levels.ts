/** 卡片收集：全服统一的星级数量门槛（唯一真相，服务端建表时种子值） */
export const CARD_LEVEL_MAX = 10;

/**
 * 默认门槛：1 张 = 1 星，5 张 = 2 星，此后每档按上一档 ×3。
 * 运营可在管理端改；运行时一律读 `card_level_thresholds` 表，代码里的常量只用于新库种子。
 */
export const DEFAULT_CARD_LEVEL_THRESHOLDS = [
  1, 5, 20, 60, 180, 540, 1620, 4860, 14580, 43740,
] as const;
