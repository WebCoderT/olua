/**
 * 内观视图的绘制（#523）
 *
 * 只画底边中点锚点的内观几何与必要的对齐参考：**200×260 基准框（原点在框底中点）→ 参照裸模 → 当前编辑对象**。
 * 不画弹窗背景 / 圆盘 / 画布框 / 裁剪框 —— 摆位只看 in_show_slot 与真实轮廓。
 *
 * 手 / 头 / 脚等通用点位由用户指定，**不按衣服轮廓算**，全在显示区坐标系里。
 * 所有几何都在**工作台坐标**里算（见 model.ts），这里只负责把框转成屏幕矩形再描边 / 贴图。
 */

import type { Atlas } from "../equipAlign/atlas";
import { measureSolid } from "../equipAlign/atlas";
import type { Box, InGeometry, ScreenRect, Vec2, ViewRect, WorkbenchPoint } from "./model";
import { boxToScreen, contentBox, solidBox, toScreen } from "./model";

/** 参考框开关 */
export interface InGuides {
  /** 客户端内观显示区域（in_show_slot，200×260；工作台原点 = 框底中点，框中心 (0, 130)） */
  displayRect: boolean;
  /** 真实轮廓（alpha>200，亮绿） */
  solid: boolean;
  /** 通用点位（手 / 头 / 脚等，用户指定，跟随显示区） */
  points: boolean;
  /** 框中心原点十字 + 当前对象底边锚点十字 */
  origin: boolean;
}

export const IN_COLORS = {
  solid: "rgba(110,232,110,0.75)",
  displayRect: "rgba(120,220,180,0.85)",
  point: "rgba(255,110,90,0.95)",
  pointActive: "rgba(250,204,21,1)",
  originCross: "rgba(120,160,220,0.5)",
  baseGhost: "rgba(150,200,255,0.45)",
  anchor: "rgba(129,140,248,0.95)",
};

/** 一层内观（当前对象 / 参照衣服都走这个结构） */
export interface InLayer {
  atlas: Atlas;
  frameName: string;
  geometry: InGeometry;
  /** 0~1，参照衣服画得淡一点 */
  alpha?: number;
}

export interface InScene {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  view: ViewRect;
  /** 1 游戏单位 = 多少像素 */
  k: number;
  /** 客户端 in_show_slot 显示区域（工作台坐标，原点 = 框中心），null = 清单没配 */
  displayRect: { center: Vec2; size: [number, number] } | null;
  guides: InGuides;
  /** 用户指定的通用点位（工作台坐标，跟随显示区） */
  points: WorkbenchPoint[];
  /** 当前正在指定 / 选中的点位名 */
  activePoint: string | null;
  /** 参照衣服（调武器时是第一件衣服；调衣服时为 null） */
  base: InLayer | null;
  item: InLayer | null;
}

/** 画一帧的内观：按内容框（裁剪区）铺图，不画节点框 / 裁剪框 */
function drawLayer(scene: InScene, layer: InLayer, alpha: number): Box | null {
  const frame = layer.atlas.frames.get(layer.frameName);
  if (!frame) return null;
  const content = contentBox(frame, layer.geometry);
  const rect = boxToScreen(scene.view, scene.k, content);
  const { ctx } = scene;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(
    layer.atlas.image,
    frame.rect.x,
    frame.rect.y,
    frame.rect.w,
    frame.rect.h,
    rect.x,
    rect.y,
    rect.w,
    rect.h,
  );
  ctx.restore();
  return content;
}

/** 某层的轮廓框（工作台坐标；量不到时 null） */
export function layerSolid(layer: InLayer): Box | null {
  const frame = layer.atlas.frames.get(layer.frameName);
  if (!frame) return null;
  const solid = measureSolid(layer.atlas, layer.frameName);
  if (!solid) return null;
  return solidBox(solid, contentBox(frame, layer.geometry), layer.geometry);
}

function strokeRect(ctx: CanvasRenderingContext2D, rect: ScreenRect, color: string, dash: number[] = [], width = 1) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.strokeRect(Math.round(rect.x) + 0.5, Math.round(rect.y) + 0.5, Math.round(rect.w), Math.round(rect.h));
  ctx.restore();
}

function cross(ctx: CanvasRenderingContext2D, point: Vec2, color: string, size = 6, width = 1) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(point[0] - size, point[1]);
  ctx.lineTo(point[0] + size, point[1]);
  ctx.moveTo(point[0], point[1] - size);
  ctx.lineTo(point[0], point[1] + size);
  ctx.stroke();
  ctx.restore();
}

/** 屏幕点命中通用点位（返回最近且落在半径内的点位名） */
export function hitPoint(
  scene: Pick<InScene, "view" | "k" | "guides" | "points">,
  screen: Vec2,
  radius = 16,
): string | null {
  if (!scene.guides.points) return null;
  let hit: string | null = null;
  let best = radius * radius;
  for (const point of scene.points) {
    const [x, y] = toScreen(scene.view, scene.k, point.pos);
    const d2 = (screen[0] - x) ** 2 + (screen[1] - y) ** 2;
    if (d2 <= best) {
      best = d2;
      hit = point.name;
    }
  }
  return hit;
}

/** 画整个内观视图 */
export function drawInShow(scene: InScene): void {
  const { ctx, view, k, guides } = scene;

  // ---- 1. 客户端内观显示区域（in_show_slot 200×260）—— 摆位的基准框 ----
  if (guides.displayRect && scene.displayRect) {
    const { center, size } = scene.displayRect;
    const rect = boxToScreen(view, k, { cx: center[0], cy: center[1], w: size[0], h: size[1] });
    strokeRect(ctx, rect, IN_COLORS.displayRect, [6, 3], 2);
    ctx.save();
    ctx.fillStyle = IN_COLORS.displayRect;
    ctx.font = "11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`in_show_slot ${size[0]} × ${size[1]}`, rect.x + rect.w / 2, rect.y - 5);
    ctx.restore();
  }

  // ---- 2. 参照衣服（调武器时的「第一件衣服」）----
  if (scene.base) {
    drawLayer(scene, scene.base, scene.base.alpha ?? 0.55);
    const solid = layerSolid(scene.base);
    if (solid && guides.solid) strokeRect(ctx, boxToScreen(view, k, solid), IN_COLORS.baseGhost, [5, 4], 1);
  }

  // ---- 3. 当前编辑对象 ----
  if (scene.item) {
    const solid = layerSolid(scene.item);
    drawLayer(scene, scene.item, scene.item.alpha ?? 1);
    if (guides.solid && solid) strokeRect(ctx, boxToScreen(view, k, solid), IN_COLORS.solid, [], 1.5);
    if (guides.origin) cross(ctx, toScreen(view, k, scene.item.geometry.inPosition), IN_COLORS.anchor, 5, 1.5);
  }

  // ---- 4. 通用点位（手 / 头 / 脚等）：用户指定、跟随显示区、不按衣服轮廓算 ----
  if (guides.points) {
    for (const point of scene.points) {
      const screen = toScreen(view, k, point.pos);
      const active = point.name === scene.activePoint;
      cross(ctx, screen, active ? IN_COLORS.pointActive : IN_COLORS.point, active ? 11 : 8, active ? 2.5 : 1.8);
      ctx.save();
      ctx.fillStyle = active ? IN_COLORS.pointActive : IN_COLORS.point;
      ctx.font = active ? "bold 12px sans-serif" : "11px sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(point.name, screen[0] + 10, screen[1] - 6);
      ctx.restore();
    }
  }

  // ---- 5. 框底原点（in_show_slot 锚点 0.5, 0，理解坐标用）----
  if (guides.origin) cross(ctx, toScreen(view, k, [0, 0]), IN_COLORS.originCross, 10, 1);
}
