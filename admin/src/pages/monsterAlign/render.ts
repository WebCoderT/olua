/**
 * 怪物对齐画布的绘制（纯 canvas，无 React）
 *
 * 每个方向一格：
 *   1. 画布框 + 脚底线（根节点锚点在脚底 0.5,0，不是中心）；
 *   2. 根节点框（selectSize，虚线金，底边贴脚底线）—— 这就是游戏里的「可选中节点」；
 *   3. 动画帧（stand 的 d<N>_00）—— 按 MonsterBodyView 的口径摆位：
 *      画布中心 = 脚底线 + (offset.x, offset.y + 画布高/2)，裁剪内容再按 spriteOffset 摆进画布；
 *   4. 当前方向高亮。
 *
 * 画布色属「数据可视化」，不是 UI token，按规范可以留字面量但要写明用途。
 */
import type { Atlas, SpriteFrameInfo } from "../equipAlign/atlas";
import { isBlankFrame } from "../equipAlign/atlas";
import { frameNameOf } from "../equipAlign/atlas";
import type { MonsterGeometry, ScreenRect, Vec2 } from "./model";
import { animationRect, originOfCell, rootRect } from "./model";

/** 画布专用色（数据可视化，非 UI token） */
const COLOR = {
  cell: "#2a2a30",
  cellActive: "#3a3320",
  line: "#3d3d46",
  origin: "#6b6b76",
  root: "#c9a24b", // 金：根节点框
  frame: "#e8d9a8", // 帧内容轮廓
  blank: "#5a5a64",
};

export interface CellSpec {
  rect: ScreenRect;
  /** 1 游戏单位 = k 屏幕像素 */
  k: number;
  active: boolean;
  hovered: boolean;
}

export interface DrawParams {
  atlas: Atlas | null;
  geometry: MonsterGeometry;
  direction: number;
  hovered: number | null;
}

function strokeRect(ctx: CanvasRenderingContext2D, rect: ScreenRect, color: string, dash: number[] = [], width = 1): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
}

/**
 * 取某方向的首帧：优先 `d<N>_00`，缺帧时按 `d<N>_` 前缀找第一个非空帧
 * （客户端按前缀循环播放，任一帧的画布尺寸一致；用首帧只影响摆位参考，不影响数值语义）。
 */
export function frameOfDirection(atlas: Atlas | null, directionIndex: number): SpriteFrameInfo | null {
  if (!atlas) return null;
  const preferred = atlas.frames.get(frameNameOf(directionIndex, 0));
  if (preferred && !isBlankFrame(preferred)) return preferred;
  const prefix = `d${directionIndex}_`;
  const names = Array.from(atlas.frames.keys()).sort();
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const frame = atlas.frames.get(name);
    if (frame && !isBlankFrame(frame)) return frame;
  }
  return null;
}

/** 画一格（帧 + 根节点框 + 原点十字 + 轮廓） */
export function drawCell(ctx: CanvasRenderingContext2D, cell: CellSpec, directionIndex: number, params: DrawParams): void {
  const { rect, k, active, hovered } = cell;
  const { atlas, geometry } = params;

  // 格子底
  ctx.fillStyle = active ? COLOR.cellActive : hovered ? COLOR.cell : COLOR.cell;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  strokeRect(ctx, rect, active ? COLOR.root : COLOR.line, [], active ? 2 : 1);

  const origin = originOfCell(rect);

  // 脚底线（根节点锚点 0.5,0）：一条水平线，两端各一小竖，目视对齐的是这条线而不是格子中心
  ctx.save();
  ctx.strokeStyle = COLOR.origin;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rect.x + 8, origin[1]);
  ctx.lineTo(rect.x + rect.w - 8, origin[1]);
  ctx.moveTo(rect.x + 8, origin[1] - 3);
  ctx.lineTo(rect.x + 8, origin[1] + 3);
  ctx.moveTo(rect.x + rect.w - 8, origin[1] - 3);
  ctx.lineTo(rect.x + rect.w - 8, origin[1] + 3);
  ctx.stroke();
  ctx.restore();

  // 根节点框（可选中节点，取该方向独立尺寸）
  strokeRect(ctx, rootRect(origin, geometry, k, directionIndex), COLOR.root, [4, 3], 1);

  // 动画帧
  const frame = frameOfDirection(atlas, directionIndex);
  if (!frame || !atlas) {
    ctx.fillStyle = COLOR.blank;
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("无图", origin[0], origin[1] + 4);
    return;
  }
  if (isBlankFrame(frame)) return;

  drawFrame(ctx, atlas.image, frame, animationRect(origin, frame.canvas, frame.offset, geometry, directionIndex, k), geometry, k);
}

/**
 * 把 plist 的一帧画到画布（不裁剪空白）
 *
 * dest = 原始画布（spriteSourceSize）× 缩放；裁剪区内容（textureRect）按 spriteOffset
 * 摆进画布，**保持原尺寸不拉伸** —— trim 掉的透明留白自然还原。
 * 这与 Cocos Sprite 的渲染口径一致：节点框 = sourceSize，内容中心 = 节点中心 + spriteOffset。
 */
function drawFrame(ctx: CanvasRenderingContext2D, image: HTMLImageElement, frame: SpriteFrameInfo, dest: ScreenRect, geometry: MonsterGeometry, k: number): void {
  const unitX = geometry.scaleX * k;
  const unitY = geometry.scaleY * k;
  const cw = frame.rect.w * unitX;
  const ch = frame.rect.h * unitY;
  // 内容中心 = 画布中心 + spriteOffset（y 向上 → 屏幕 y 取反）
  const ccx = dest.x + dest.w / 2 + frame.offset.x * unitX;
  const ccy = dest.y + dest.h / 2 - frame.offset.y * unitY;
  ctx.save();
  ctx.drawImage(image, frame.rect.x, frame.rect.y, frame.rect.w, frame.rect.h, ccx - cw / 2, ccy - ch / 2, cw, ch);
  // 内容轮廓（半透明，帮助判断身体边界）
  ctx.strokeStyle = COLOR.frame;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1;
  ctx.strokeRect(ccx - cw / 2, ccy - ch / 2, cw, ch);
  ctx.restore();
}

/** 方向标签（画在格子左上角） */
export function drawDirectionLabel(ctx: CanvasRenderingContext2D, rect: ScreenRect, label: string, active: boolean): void {
  ctx.save();
  ctx.fillStyle = active ? COLOR.root : COLOR.origin;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(label, rect.x + 4, rect.y + 13);
  ctx.restore();
}

/** 画整块画布 */
export function drawAll(
  ctx: CanvasRenderingContext2D,
  cells: ScreenRect[],
  params: DrawParams,
  k: number,
  labels: string[],
): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  cells.forEach((rect, index) => {
    drawCell(ctx, { rect, k, active: index === params.direction, hovered: index === params.hovered }, index, params);
    drawDirectionLabel(ctx, rect, labels[index] ?? String(index), index === params.direction);
  });
}

/** 拖拽命中：点落在动画帧内容矩形内才算（格子空白误拖不该改数值） */
export function hitFrame(
  point: Vec2,
  cell: ScreenRect,
  directionIndex: number,
  params: DrawParams,
  k: number,
): boolean {
  const frame = frameOfDirection(params.atlas, directionIndex);
  if (!frame) return false;
  const rect = animationRect(originOfCell(cell), frame.canvas, frame.offset, params.geometry, directionIndex, k);
  return point[0] >= rect.x && point[0] <= rect.x + rect.w && point[1] >= rect.y && point[1] <= rect.y + rect.h;
}
