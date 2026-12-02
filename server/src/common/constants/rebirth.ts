/**
 * 转生配置的取值域（#1781）
 *
 * 与升级卷轴同一个理由：管理端 DTO 的 `@Min/@Max`、仓储与服务层的校验、客户端弹窗的
 * 展示上限都读这一份 —— 抄几遍必然漂，而漂的表现是「后台能存、客户端显示成别的数」。
 */

/** 门槛下限：1 级转生没有意义（转了也不掉级），但它是合法值，运营配错了自己会看出来 */
export const REBIRTH_LEVEL_MIN = 1;

/**
 * 门槛上限 = `roleMaxLevel` 的取值域上限（1000 万）
 *
 * 门槛比等级上限还高 = 这一转永远打不开。不用 `roleMaxLevel` 现值当上限：
 * 运营先把门槛配好、再把上限调大是正常顺序，卡现值会让人配不了。
 */
export const REBIRTH_LEVEL_MAX = 10_000_000;

/** 倍率下限：1 = 转了不加成（允许，用于「转生只为了开内容」的玩法） */
export const REBIRTH_RATE_MIN = 1;

/**
 * 倍率上限：1000
 *
 * 属性本身已经是分段指数（1010 级血量 654 万），再乘 1000 就是 65 亿，
 * 面板与伤害都在 JS 安全整数边缘。1000 倍足够做任何活动，再高就是配置事故。
 */
export const REBIRTH_RATE_MAX = 1000;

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

/**
 * 倍率缺省值：上一转的倍率 + 1（1 转 ×2、2 转 ×3 …）
 *
 * 就是用户口径「每转生一次等级属性 +1 倍」。运营想改成递增倍率时手动填即可，
 * 这里只保证「不改也能用」。
 */
export function defaultRebirthRate(previousRate: number | null | undefined): number {
  const base = Number(previousRate);
  if (!Number.isFinite(base) || base < REBIRTH_RATE_MIN) return 2;
  return Math.min(REBIRTH_RATE_MAX, base + 1);
}
