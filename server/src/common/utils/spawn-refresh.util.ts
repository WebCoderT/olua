/**
 * 刷怪区定时刷新（#1559）
 *
 * 口径（用户 2026-11-30 拍板）：
 * - 每个区配 `min` / `max` / 间隔秒；检查点按**自然时间**对齐（9:40 启动、1 小时间隔 → 10:00 才查）；
 * - 到点才「补」；存活数在 `[min, max]` 之间跳过，低于 `min` 随机补到区间内；
 * - 平时只有「裁」（配置改小 / 合并区搬迁），见 `RoomManager.alignTrim`。
 *
 * 为什么按 epoch 网格而不是「启动后 N 秒」：`setInterval` 的相位跟着进程启动时刻走，
 * 重启一次全服刷新节奏就错位。epoch 网格是确定性的，重启 / 多进程 / 分片都对齐同一个时点。
 * 30 秒 = 每分钟 :00/:30，60 秒 = 每分钟 :00，3600 秒 = 每个整点（东八区偏移是整小时）。
 */

/** 间隔秒 → 毫秒（0 / 负数 / NaN = 关闭这个区的定时刷新，调用方跳过） */
export function refreshIntervalMsOf(sec: number): number {
  const value = Number.isFinite(sec) ? Math.floor(sec) : 0;
  return value > 0 ? value * 1000 : 0;
}

/**
 * 严格晚于 `now` 的下一个对齐检查点（epoch 毫秒网格）
 *
 * `floor(now / interval) * interval + interval`：now 正好落在检查点上时给的是**下一个** ——
 * 房间加载 / 启动预加载那一拍不该立刻刷一次（9:40 启动就该等 10:00）。
 */
export function nextRefreshAt(now: number, intervalMs: number): number {
  if (intervalMs <= 0) return 0;
  return Math.floor(now / intervalMs) * intervalMs + intervalMs;
}

/**
 * 检查点该补到几只：在 `[min, max]` 里随机（闭区间）
 *
 * `min > max` 时按 `min` 处理 —— 接口层已经拒了，这里是防「有人在库里直接改坏」把
 * 世界 tick 抛异常。rand 可注入，e2e 用固定序列断言区间边界。
 */
export function randomSpawnCount(min: number, max: number, rand: () => number = Math.random): number {
  const lo = Math.max(0, Math.floor(min));
  const hi = Math.max(lo, Math.floor(max));
  return Math.min(hi, lo + Math.floor(rand() * (hi - lo + 1)));
}
