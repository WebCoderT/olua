/**
 * 抽奖（#1818）的取值域与校验常量
 *
 * 数值只有一份，放在常量里而不是散在 DTO / service / 脚本中；奖池表本身**不 seed**，
 * 所有行由运营在管理端自己添加（与红包 #1798 同一口径：数据由运营自己添加）。
 */

/** 奖池名称长度 */
export const LOTTERY_NAME_MAX = 40;

/** 每抽消耗（绑定元宝）上限（与售卖价同档的宽松上界，防手滑） */
export const LOTTERY_COST_MAX = 100_000_000;

/** 每日限抽次数上限（0 = 不限是语义值，这里限「配了限抽」时的最大档） */
export const LOTTERY_DAILY_LIMIT_MAX = 100_000;

/** 单个奖池的物品条数上限（一份清单整份替换，体量上限防误提交巨单） */
export const LOTTERY_ITEMS_PER_POOL_MAX = 100;

/** 单条物品的权重上限（概率 = weight / Σweight；上限够大让运营能配出 1 : 1000000 的梯度） */
export const LOTTERY_WEIGHT_MAX = 1_000_000;

/** 抽中一次发几件的上限 */
export const LOTTERY_ITEM_COUNT_MAX = 999;

/** 一次请求允许的抽数（单抽 / 十连；十连逐次独立 roll、可重复） */
export const LOTTERY_DRAW_COUNTS = [1, 10] as const;
export type LotteryDrawCount = (typeof LOTTERY_DRAW_COUNTS)[number];

/**
 * 同时处于启用态的奖池数上限（#2161）
 *
 * 只约束 `enabled = 1` 的行；停用池不占名额，可随便建。校验在服务端
 * create / update 两处（改停用池为启用也算占名额），管理端只是展示这个数。
 */
export const LOTTERY_ENABLED_POOL_MAX = 5;
