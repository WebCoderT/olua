/**
 * 怪物对齐工作台的几何模型（纯计算，不碰 DOM / React）
 *
 * 摆位口径与客户端 `MonsterBodyView.applyDirection` 逐句一致：
 *   - 根节点 = 可选中节点（selectSize），锚点居中；
 *   - 动画节点位置 = `offset`（锚点在脚底），后台配的 Y 直接就是节点 Y；
 *   - 动画缩放 = `(scaleX, scaleY)`。
 *
 * 屏幕坐标 y 向下，游戏坐标 y 向上：算屏幕矩形时 y 一律取反。
 * 页面、单测、离线合成都读这一份，免得「页面看着对、游戏里不对」。
 */

import type { ContentSize, MonsterPoint } from "../../api";

/** `[x, y]`（y 向上，与配置里的 Vec2 / positions 一致） */
export type Vec2 = [number, number];

/** 一只需要对齐的怪的可编辑几何（= monster_presentation 的表现参数） */
export interface MonsterGeometry {
  /** 可选中节点尺寸（根节点，单一值；每向尺寸缺项时回落它） */
  selectSize: { width: number; height: number };
  /** 每方向独立选中尺寸（定长 8 项，顺序 up → left_up） */
  selectSizes: Array<{ width: number; height: number }>;
  /** 动画横 / 纵缩放（0.1 ~ 10） */
  scaleX: number;
  scaleY: number;
  /** 8 向动画偏移，顺序 up → left_up（与 configs/animation.directions 同序） */
  positions: Vec2[];
}

export const DIRECTIONS = ["up", "right_up", "right", "right_down", "down", "left_down", "left", "left_up"] as const;

export const DIRECTION_LABELS: Record<string, string> = {
  up: "上",
  right_up: "右上",
  right: "右",
  right_down: "右下",
  down: "下",
  left_down: "左下",
  left: "左",
  left_up: "左上",
};

/** 屏幕矩形（y 向下，单位像素） */
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 浮点吸附（配置精度 0.1，别产出 12.300000000000001） */
export function snap(value: number, step = 0.1): number {
  return Math.round(value / step) * step;
}

/** 夹在一屏可见范围内（防止一次拖动把动画甩出格子抓不回来） */
export function clampPosition(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}

/** 规整到 2 位小数（落库口径与 gen:api 的其它几何一致） */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 把 positions 补齐到 8 项（图集缺段 / 手工改库都不该让页面崩） */
export function normalizePositions(positions: MonsterPoint[] | Vec2[] | undefined | null): Vec2[] {
  const list = (positions ?? []).map((item) => {
    if (Array.isArray(item)) return [Number(item[0]) || 0, Number(item[1]) || 0] as Vec2;
    return [Number(item.x) || 0, Number(item.y) || 0] as Vec2;
  });
  while (list.length < 8) list.push(list[0] ? [list[0][0], list[0][1]] : [0, 0]);
  return list.slice(0, 8);
}

/** presentation 行 → 可编辑几何（缺行时用 contentSize 兜底，保证页面能开） */
export function geometryFromPresentation(
  presentation: { selectSize?: ContentSize; selectSizes?: ContentSize[]; scaleX?: number; scaleY?: number; positions?: MonsterPoint[]; contentSize?: ContentSize } | null | undefined,
  fallback: ContentSize,
): MonsterGeometry {
  const content = presentation?.contentSize ?? fallback;
  const single = {
    width: Math.max(0, presentation?.selectSize?.width || content.width || 0),
    height: Math.max(0, presentation?.selectSize?.height || content.height || 0),
  };
  return {
    selectSize: single,
    selectSizes: Array.from({ length: 8 }, (_, index) => {
      const size = presentation?.selectSizes?.[index];
      return {
        width: Math.max(0, size?.width || single.width),
        height: Math.max(0, size?.height || single.height),
      };
    }),
    scaleX: presentation?.scaleX || 1,
    scaleY: presentation?.scaleY || 1,
    positions: normalizePositions(presentation?.positions),
  };
}

/** 页面几何 → PATCH presentation 段（整份 positions，2 位小数） */
export function toPresentationPatch(geometry: MonsterGeometry): {
  selectSize: { width: number; height: number };
  selectSizes: Array<{ width: number; height: number }>;
  scaleX: number;
  scaleY: number;
  positions: MonsterPoint[];
} {
  return {
    selectSize: { width: round2(geometry.selectSize.width), height: round2(geometry.selectSize.height) },
    selectSizes: geometry.selectSizes.map((size) => ({ width: round2(size.width), height: round2(size.height) })),
    scaleX: round2(geometry.scaleX),
    scaleY: round2(geometry.scaleY),
    positions: geometry.positions.map((pos) => ({ x: round2(pos[0]), y: round2(pos[1]) })),
  };
}

/** 两份几何是否不同（判断「有未保存改动」） */
export function isDirty(draft: MonsterGeometry, base: MonsterGeometry): boolean {
  if (Math.abs(draft.scaleX - base.scaleX) > 1e-6 || Math.abs(draft.scaleY - base.scaleY) > 1e-6) return true;
  if (Math.abs(draft.selectSize.width - base.selectSize.width) > 1e-6 || Math.abs(draft.selectSize.height - base.selectSize.height) > 1e-6) return true;
  if (draft.selectSizes.some((size, index) => {
    const ref = base.selectSizes[index] ?? base.selectSize;
    return Math.abs(size.width - ref.width) > 1e-6 || Math.abs(size.height - ref.height) > 1e-6;
  })) return true;
  return draft.positions.some((pos, index) => {
    const ref = base.positions[index] ?? [0, 0];
    return Math.abs(pos[0] - ref[0]) > 1e-6 || Math.abs(pos[1] - ref[1]) > 1e-6;
  });
}

/** 已调过的方向数（列表上的进度提示） */
export function adjustedDirections(draft: MonsterGeometry, base: MonsterGeometry): number {
  let count = 0;
  for (let index = 0; index < 8; index++) {
    const a = draft.positions[index] ?? [0, 0];
    const b = base.positions[index] ?? [0, 0];
    if (Math.abs(a[0] - b[0]) > 1e-6 || Math.abs(a[1] - b[1]) > 1e-6) count++;
  }
  return count;
}

/**
 * 动画帧画布（spriteSourceSize）在屏幕上的矩形
 *
 * 客户端动画节点锚点在脚底 (0.5, 0)，position = offset，contentSize = spriteSourceSize（Raw）。
 * 所以画布中心 = 脚底线 + (offset.x, offset.y + 画布高/2)（y 向上），屏幕 y 取反。
 * spriteOffset 不在这里加 —— 由 drawFrame 把裁剪内容摆进画布，加两次会错位（#2347）。
 *
 * @param origin 脚底线的屏幕坐标
 * @param frameCanvas 帧的原始画布尺寸（spriteSourceSize）— 动画节点完整尺寸，含透明留白，不裁剪
 * @param frameOffset 帧内容中心相对节点中心的偏移（spriteOffset，y 向上）；本函数不使用，由 drawFrame 消费
 * @param geometry 当前几何
 * @param directionIndex 方向下标
 * @param k 1 游戏单位 = k 屏幕像素（缩放倍率）
 */
export function animationRect(
  origin: Vec2,
  frameCanvas: { w: number; h: number },
  frameOffset: { x: number; y: number },
  geometry: MonsterGeometry,
  directionIndex: number,
  k: number,
): ScreenRect {
  void frameOffset; // 由 drawFrame 消费，这里保留签名避免破坏调用方
  const offset = geometry.positions[directionIndex] ?? [0, 0];
  // 不裁剪空白：画布 = 原始画布 spriteSourceSize × 缩放，trim 掉的留白要还原（#2347）。
  // 画布中心 = 节点脚底 + offset + 画布高/2（锚点在脚底，中心在半身高）；spriteOffset 由 drawFrame 消费。
  const w = frameCanvas.w * geometry.scaleX * k;
  const h = frameCanvas.h * geometry.scaleY * k;
  const centerX = origin[0] + offset[0] * k;
  const centerY = origin[1] - (offset[1] + frameCanvas.h * geometry.scaleY / 2) * k;
  return { x: centerX - w / 2, y: centerY - h / 2, w, h };
}

/**
 * 根节点（可选中节点）在屏幕上的矩形
 *
 * 客户端根节点锚点在脚底 (0.5, 0)：框底边贴脚底线，向上展开一个 selectSize.height，
 * 不是以 origin 居中（#2347）。尺寸取该方向独立的 selectSizes[directionIndex]，
 * 缺项回落单一 selectSize（与客户端 MonsterBodyView.applyDirection 一致）。
 */
export function rootRect(origin: Vec2, geometry: MonsterGeometry, k: number, directionIndex = 0): ScreenRect {
  const size = geometry.selectSizes[directionIndex] ?? geometry.selectSize;
  const w = size.width * k;
  const h = size.height * k;
  return { x: origin[0] - w / 2, y: origin[1] - h, w, h };
}

/** 8 格布局（等比网格，一屏排下） */
export function layoutCells(width: number, gap = 8, padding = 10): { cells: ScreenRect[]; cellSize: number; height: number } {
  const cellSize = Math.max(80, Math.floor((width - padding * 2 - gap * 3) / 4));
  const cells: ScreenRect[] = [];
  for (let index = 0; index < 8; index++) {
    const col = index % 4;
    const row = Math.floor(index / 4);
    cells.push({ x: padding + col * (cellSize + gap), y: padding + row * (cellSize + gap), w: cellSize, h: cellSize });
  }
  return { cells, cellSize, height: padding * 2 + cellSize * 2 + gap };
}

/**
 * 脚底线的屏幕坐标（= 根节点锚点）
 *
 * 客户端根节点锚点在脚底 (0.5, 0)，不是格子中心。脚底线放在格子中心偏下，
 * 让身体有空间向上展开；拖偏移时目视对齐的是这条脚底线，而不是中心（#2347）。
 */
export function originOfCell(cell: ScreenRect): Vec2 {
  return [cell.x + cell.w / 2, cell.y + cell.h / 2 + cell.h * 0.18];
}
