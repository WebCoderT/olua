/**
 * 内观工作台的通用点位（手 / 头 / 脚等，数量与名字由用户定）
 *
 * - 全局一份，跟随客户端显示区（`in_show_slot` 200×260），**不按衣服轮廓算、不随选中装备变**；
 * - 归一化存盘：`u = (x - 框中心x) / (显示区宽/2)`、`v = (y - 框中心y) / (显示区高/2)`，
 *   显示区改尺寸或位置时按同一比例换算回工作台坐标；
 * - 单独成文件（不带运行时相对导入）：`tools/test-equip-align-library.ts` 用
 *   `node --experimental-strip-types` 直接跑，无法解析省略扩展名的相对 import。
 */

export type Vec2 = [number, number];
export type DisplayRect = { center: Vec2; size: [number, number] };

export interface NormalizedPoint {
  name: string;
  pos: Vec2;
}
export interface WorkbenchPoint {
  name: string;
  pos: Vec2;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 归一化点位 → 工作台坐标（跟随显示区） */
export function pointsToWorkbench(displayRect: DisplayRect, points: NormalizedPoint[]): WorkbenchPoint[] {
  const halfW = displayRect.size[0] / 2;
  const halfH = displayRect.size[1] / 2;
  return points.map((point) => ({
    name: point.name,
    pos: [round2(displayRect.center[0] + point.pos[0] * halfW), round2(displayRect.center[1] + point.pos[1] * halfH)],
  }));
}

/** 工作台坐标 → 归一化点位（写回存盘值） */
export function pointToNormalized(displayRect: DisplayRect, point: Vec2): Vec2 {
  return [
    round2((point[0] - displayRect.center[0]) / (displayRect.size[0] / 2)),
    round2((point[1] - displayRect.center[1]) / (displayRect.size[1] / 2)),
  ];
}
