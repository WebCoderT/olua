/**
 * 转生配置的取值域（#1781）
 *
 * 与升级卷轴同一个理由：管理端 DTO 的 `@Min/@Max`、仓储与服务层的校验、客户端弹窗的
 * 展示上限都读这一份 —— 抄几遍必然漂，而漂的表现是「后台能存、客户端显示成别的数」。
 */

import type { RebirthCost } from "./rebirth-runtime";

/** 门槛下限：1 级转生没有意义（转了也不掉级），但它是合法值，运营配错了自己会看出来 */
export const REBIRTH_LEVEL_MIN = 1;

/**
 * 门槛上限 = `roleMaxLevel` 的取值域上限（1000 万）—— 门槛是**累计等级**，可以高于当前等级上限
 *
 * 门槛比等级上限还高 = 这一转永远打不开。不用 `roleMaxLevel` 现值当上限：
 * 运营先把门槛配好、再把上限调大是正常顺序，卡现值会让人配不了。
 */
export const REBIRTH_LEVEL_MAX = 10_000_000;

/** 展示名长度上限（「三转」「转生·破境」这类短名） */
export const REBIRTH_LABEL_MAX = 20;

/**
 * 最多几转
 *
 * 不是玩法上限，而是「一张表别被填成 10 万行」的保护：每次转生都要掉级重练，
 * 100 转已经是天文数字。到顶后 `times` 拒绝继续加。
 */
export const REBIRTH_TIMES_MAX = 100;

/** 不给名字时的默认展示名：`第 N 转`（与 `label` 的缺省口径同一处） */
export function defaultRebirthLabel(times: number): string {
  return `第 ${times} 转`;
}

/** 转生消耗道具的类别（种类联合的唯一定义在 `rebirth-runtime`，这里只重导出） */
export type RebirthCostKind = RebirthCost["kind"];

/** 类别取值域，供 DTO `@IsIn` 与生成物共用；绑定元宝已拆成独立的 `bindGoldCost` 转生费用字段 */
export const REBIRTH_COST_KINDS: readonly RebirthCostKind[] = ["item"];

/** 一转最多配几种消耗 */
export const REBIRTH_COSTS_MAX = 20;

/** 单项消耗数量上限 */
export const REBIRTH_COST_COUNT_MAX = 999_999;

/** 道具 id 长度上限 */
export const REBIRTH_COST_ID_MAX = 64;

/** 独立的「转生费用」（绑定元宝）上限；0 = 不收 */
export const REBIRTH_BIND_GOLD_COST_MAX = 999_999_999;

