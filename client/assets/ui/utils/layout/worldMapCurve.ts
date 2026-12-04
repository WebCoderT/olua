/**
 * 世界地图连线几何（#1495）
 *
 * 连线可以拖成弧线：数据侧只存一个标量 `curve` = **控制点相对连线中点的垂直偏移**
 * （画布单位，正 = 沿 a→b 方向的左手侧）。为什么不存控制点绝对坐标：节点挪位时
 * 线形要跟着走 —— 存偏移量的话（中点 + 法线 × curve）自动跟随，存绝对坐标就得
 * 每次拖节点重算所有关联边的控制点。
 *
 * 全部是纯函数（只吃 `{x, y}`，不 import cc），单测直接编译真实文件跑
 * （`client/tools/test-world-map-geometry.cjs`）。
 *
 * **坐标口径**：y 轴向上（快照画布与弹窗画域一致，见 `configs/worldMap`（#1903 自 layout/ 迁入）的
 * `toAreaPoint`）。左手法线在这里是逆时针 90°：a 在左 b 在右时，curve > 0 向上弯。
 * 管理端 SVG 是 y 向下，所以它在画布坐标里算完控制点再翻 y —— 公式与本文件同口径。
 */

/** 平面点（不依赖引擎类型，纯函数好测） */
export interface FlatPoint {
  x: number;
  y: number;
}

/** 控制点的「垂直偏移」半径：中点 + 左手法线 × curve（curve = 0 或两端重合时退回中点） */
export function edgeControlPoint(a: FlatPoint, b: FlatPoint, curve: number): FlatPoint {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-6 || !curve) return mid;
  // 左手法线：方向向量逆时针转 90°（y 向上坐标系）
  return { x: mid.x + (-dy / len) * curve, y: mid.y + (dx / len) * curve };
}

/**
 * 二次贝塞尔采样（含首尾点）
 *
 * 虚线要沿曲线切段，得先把它离散成折线。段数按控制多边形的长度 / `step` 估，
 * 钳在 2–256 段之间（直线也得有首尾两点；超长曲线不至于生成百万顶点）。
 */
export function sampleQuadratic(a: FlatPoint, c: FlatPoint, b: FlatPoint, step: number): FlatPoint[] {
  const rough = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y);
  const span = Math.max(2, Math.min(256, Math.ceil(rough / Math.max(1, step))));
  const points: FlatPoint[] = [];
  for (let i = 0; i <= span; i += 1) {
    const t = i / span;
    const u = 1 - t;
    points.push({
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    });
  }
  return points;
}

/** 折线总长 */
export function polylineLength(points: FlatPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return total;
}

/**
 * 沿折线按弧长切虚线段（#1495：以前按两点直线距离切，曲线上会跨过弧顶）
 *
 * 返回每段的起止点（实线段）。`dash <= 0` 或 `gap < 0` 时返回整条线一段。
 */
export function dashSegments(points: FlatPoint[], dash: number, gap: number): Array<[FlatPoint, FlatPoint]> {
  if (points.length < 2) return [];
  if (dash <= 0 || gap < 0) return [[points[0], points[points.length - 1]]];

  const segments: Array<[FlatPoint, FlatPoint]> = [];
  const cycle = dash + gap;
  const total = polylineLength(points);
  // 段起点弧长 → 段内走 dash 的长度；命中点用「沿折线插值」求
  const pointAt = (distance: number): FlatPoint => {
    let walked = 0;
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const next = points[i];
      const len = Math.hypot(next.x - prev.x, next.y - prev.y);
      if (walked + len >= distance || i === points.length - 1) {
        const ratio = len <= 1e-9 ? 0 : Math.min(1, Math.max(0, (distance - walked) / len));
        return { x: prev.x + (next.x - prev.x) * ratio, y: prev.y + (next.y - prev.y) * ratio };
      }
      walked += len;
    }
    return points[points.length - 1];
  };
  for (let start = 0; start < total; start += cycle) {
    const end = Math.min(start + dash, total);
    segments.push([pointAt(start), pointAt(end)]);
    if (end >= total) break;
  }
  return segments;
}
