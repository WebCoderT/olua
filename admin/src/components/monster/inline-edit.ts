/**
 * 怪物列表行内编辑的纯逻辑（#2069）
 *
 * 这三件东西**不碰 React**，好让 `tools/test-inline-edit.ts` 用 node 直跑断言：
 * 单元格的「回车 / 失焦 / Esc 到底提交几次」是最容易回归的一处，而它在浏览器里手测很费劲
 * （要在 input 卸载的瞬间观察有没有多发一次 PATCH）。
 */

/** 非负整数（与编辑弹窗 `AttributesGrid` 的 `toCount` 同一口径：负数、空串、小数都落到合法值上） */
export function toCount(value: string): number {
  return Math.max(0, Math.floor(Number(value) || 0));
}

/** 区间 → 展示文字：两头相等只写一个数（怪物大半是固定值，满屏 `10~10` 只是占宽度） */
export function rangeText(range: { min: number; max: number }): string {
  return range.min === range.max ? String(range.min) : `${range.min}~${range.max}`;
}

/**
 * 一轮编辑的「结算闸」
 *
 * 为什么需要：`Enter` / `Esc` 之后 input 立刻被卸载，而浏览器在元素被移除时仍可能补派一次
 * `blur`。没有这道闸，`Esc` 取消会被紧接着的 blur 翻成「保存」—— 人以为没改，库里已经变了。
 *
 * 用法固定三段：双击时 `begin()`；`Enter` / `Esc` / `blur` 里都调 `claim()`，
 * 只有返回 `true` 的那一次才真的去保存或取消。
 */
export function createEditSession() {
  let settled = false;
  return {
    /** 进入新一轮编辑（上一次的「已结算」标记在这里清掉） */
    begin(): void {
      settled = false;
    },
    /** 认领这一次结算：`true` = 该你处理；`false` = 这一轮已经有人处理过了，忽略 */
    claim(): boolean {
      if (settled) return false;
      settled = true;
      return true;
    },
  };
}
