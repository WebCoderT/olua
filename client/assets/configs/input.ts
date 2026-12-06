/**
 * 键盘输入相关阈值（#2038）
 *
 * `altStaleMs`：Alt 按住状态的有效窗口。
 *
 * Web 端引擎的键盘事件挂在 `#GameCanvas` 上，只有 canvas 有焦点才收得到；`Alt` 的按下/松开
 * 只靠 KEY_DOWN / KEY_UP 两个事件翻转。切窗口、EditBox 抢焦点、系统弹窗都会把 KEY_UP 丢掉，
 * 状态就永久停在「按着」——底栏字母快捷键（C/B/K/Z/F）会被「Alt 让路」静默吞掉，只有刷新
 * 页面才恢复（线上现象，见 #2038）。
 *
 * `Alt+Z` 是「按住 Alt 立刻按 Z」的瞬时组合，超过这个窗口还没收到 KEY_UP 就视为已松开。
 * 8 秒足够宽容（真按住 Alt 八秒不松再去按 Z 是极小概率的误操作），又能让脏状态自己好起来。
 */
export const inputTimings = {
  /** Alt 按住状态的有效窗口（毫秒） */
  altStaleMs: 8000,
};
