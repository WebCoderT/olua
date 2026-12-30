/**
 * 内观对齐工作台的几何模型（#523）
 *
 * 与外观（`equipAlign/model.ts`）的区别只有一处：**只有一个朝向**。
 * 所以这里没有「格子 × 8 方向」，而是以 `in_show_slot`（200×260）底边中点锚点为原点的视图 ——
 * 页面画的每一个像素都能直接换算成游戏里的内观坐标，改出来的数字就是 `inPosition` / `inScaleX` / `inScaleY`。
 *
 * 坐标约定（与 Cocos / 客户端 `RoleInShowView` 一致）：
 *   - 工作台坐标：原点 = `RoleInfoDialog.prefab` 里 `in_show_slot`（200×260）的**底边中点锚点 (0.5, 0)**，
 *     y **向上**，框中心在 (0, 130)；`inPosition` 就是这套坐标（三层内观节点挂在 in_show_slot 下）；
 *   - `no_cloth_in_show` / `cloth_in_show` / `weapon_in_show` 的 UITransform 锚点是**底边中点 (0.5, 0)**，
 *     所以 `inPosition` 指向节点框的**底边中点**（prefab 默认 (0, 0) 即框底）；
 *   - 节点框中心 = `inPosition` + (0, 画布高 × inScaleY / 2)；
 *     内容中心 = 节点框中心 + `spriteOffset`（y 向上，两轴各自乘缩放）；
 *   - 屏幕坐标 y 向下，所以只在最后一步 `toScreen` 取反 —— 中间计算全在工作台坐标里做，
 *     这样「拖动 1 像素 = 改多少游戏单位」不必到处翻符号。
 */

import type { SolidBox, SpriteFrameInfo } from "../equipAlign/atlas";
import { round2, snap } from "../equipAlign/model";

/** 吸附与取整是跨两个工作台同一个口径，直接从这里再导出，页面不用记它在哪个文件 */
export { round2, snap } from "../equipAlign/model";

export type Vec2 = [number, number];

/** 内观几何（= 客户端 `Equipment` 的 `inPosition` / `inScaleX` / `inScaleY` / `inManual`） */
export interface InGeometry {
  inScaleX: number;
  inScaleY: number;
  inPosition: Vec2;
  /**
   * 武器是否用手调的绝对值：false = 客户端按当前衣服的内容 bbox 自动算（此时本页改的数字
   * 只在「按第一件衣服给初值」时被用到，运行时并不读）。衣服恒为 true。
   */
  manual: boolean;
}

/** 工作台坐标里的矩形（以中心 + 尺寸表示，y 向上） */
export interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/** 屏幕矩形（y 向下，单位像素） */
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 视图窗口（工作台坐标）
 *
 * `left` / `top` 是窗口的**左边界 / 上边界**（top 是 y 的正向边界），
 * 与 canvas 的「左上角」对应 —— 换算时只需要这两个数。
 */
export interface ViewRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 内观条目（清单里的裸模 / 衣服 / 武器 / 时装） */
export interface InItem {
  id: string;
  kind: "role" | "cloth" | "weapon" | "fashion";
  key: string;
  label: string;
  /** 性别码 1 男 / 2 女 / 0 全性别；衣服 / 武器据此自动匹配参考裸模 */
  sex?: string;
  /** 内观静态图路径（`equipment/clothes/0000002/in`、`role/boy/in`），为空 = 没有内观素材 */
  inPath: string;
  base: InGeometry;
}

/** 清单 → 条目（`in` 为空时不列出来：没有内观素材的东西摆不进内观） */
export function itemsFromCatalog(
  catalog: { clothes: CatalogLike[]; weapons: CatalogLike[] },
  fallbackManual: boolean,
): { clothes: InItem[]; weapons: InItem[] } {
  const map = (list: CatalogLike[], kind: "cloth" | "weapon"): InItem[] =>
    list
      .filter((entry) => Boolean(entry.in))
      .map((entry) => ({
        id: `${kind}:${entry.key}`,
        kind,
        key: entry.key,
        label: entry.label,
        sex: entry.sex,
        inPath: entry.in ?? "",
        base: {
          inScaleX: entry.inScale[0] > 0 ? entry.inScale[0] : 1,
          inScaleY: entry.inScale[1] > 0 ? entry.inScale[1] : 1,
          inPosition: [Number(entry.inPosition[0]) || 0, Number(entry.inPosition[1]) || 0],
          manual: fallbackManual,
        },
      }));
  return { clothes: map(catalog.clothes, "cloth"), weapons: map(catalog.weapons, "weapon") };
}

/**
 * 时装 → 内观条目（#2088）
 *
 * 时装的基线是「画布中心 / 不缩放」（没有覆盖行时客户端就是这样摆），`manual` 恒 true：
 * 时装不像武器那样有「按当前衣服 bbox 自动算握持点」的运行时算法，工作台调到的位置就是最终值。
 */
export function itemsFromFashions(list: CatalogLike[]): InItem[] {
  return list
    .filter((entry) => Boolean(entry.in))
    .map((entry) => ({
      id: `fashion:${entry.key}`,
      kind: "fashion" as const,
      key: entry.key,
      label: entry.label,
      sex: entry.sex,
      inPath: entry.in ?? "",
      base: {
        inScaleX: entry.inScale[0] > 0 ? entry.inScale[0] : 1,
        inScaleY: entry.inScale[1] > 0 ? entry.inScale[1] : 1,
        inPosition: [Number(entry.inPosition[0]) || 0, Number(entry.inPosition[1]) || 0] as Vec2,
        manual: true,
      },
    }));
}

/** 裸模清单条目的形状（静态清单 `catalog.role`，id 为性别码 1 / 2） */
export interface CatalogRoleLike {
  id: string;
  label: string;
  in?: string;
  inScale: [number, number];
  inPosition: Vec2;
}

/** 静态清单的裸模 → 内观条目（id 形如 `role:1` / `role:2`，与外观 / 内观覆盖表同源） */
export function itemsFromRoles(list: CatalogRoleLike[]): InItem[] {
  return list
    .filter((entry) => Boolean(entry.in))
    .map((entry) => ({
      id: `role:${entry.id}`,
      kind: "role" as const,
      key: entry.id,
      label: entry.label,
      sex: entry.id,
      inPath: entry.in ?? "",
      base: {
        inScaleX: entry.inScale[0] > 0 ? entry.inScale[0] : 1,
        inScaleY: entry.inScale[1] > 0 ? entry.inScale[1] : 1,
        inPosition: [Number(entry.inPosition[0]) || 0, Number(entry.inPosition[1]) || 0] as Vec2,
        manual: true,
      },
    }));
}

/** 清单条目的形状（只声明这里用到的字段，避免把整个 JSON 的类型抄一遍） */
export interface CatalogLike {
  key: string;
  label: string;
  sex?: string;
  in?: string;
  inScale: [number, number];
  inPosition: Vec2;
}

/**
 * 节点框（工作台坐标）：锚点在底边中点 (0.5, 0)，
 * 所以中心 = inPosition + (0, 画布高 × inScaleY / 2)，尺寸 = 画布 × 两轴缩放
 */
export function frameBox(frame: SpriteFrameInfo, geo: InGeometry): Box {
  return {
    cx: geo.inPosition[0],
    cy: geo.inPosition[1] + (frame.canvas.h * geo.inScaleY) / 2,
    w: frame.canvas.w * geo.inScaleX,
    h: frame.canvas.h * geo.inScaleY,
  };
}

/** 内容框（工作台坐标）：中心 = 节点框中心 + offset × 缩放（offset 的 y 向上） */
export function contentBox(frame: SpriteFrameInfo, geo: InGeometry): Box {
  const node = frameBox(frame, geo);
  return {
    cx: node.cx + frame.offset.x * geo.inScaleX,
    cy: node.cy + frame.offset.y * geo.inScaleY,
    w: frame.rect.w * geo.inScaleX,
    h: frame.rect.h * geo.inScaleY,
  };
}

/**
 * 不透明轮廓框
 *
 * `solid` 是相对**内容左上角**的像素框，内容框在工作台坐标里是中心表示、y 向上 ——
 * 所以纵向要反过来算（`内容上边 - (solid.y + solid.h)`）。用裁剪框代替它会把
 * 影子的高度也算进轮廓（外观那边踩过这个坑，见 #517）。
 */
export function solidBox(solid: SolidBox, content: Box, geo: InGeometry): Box {
  const sx = geo.inScaleX;
  const sy = geo.inScaleY;
  return {
    cx: content.cx - content.w / 2 + (solid.x + solid.w / 2) * sx,
    cy: content.cy + content.h / 2 - (solid.y + solid.h / 2) * sy,
    w: solid.w * sx,
    h: solid.h * sy,
  };
}

/** 工作台坐标 → 屏幕坐标 */
export function toScreen(view: ViewRect, k: number, point: Vec2): Vec2 {
  return [(point[0] - view.left) * k, (view.top - point[1]) * k];
}

/** 屏幕坐标 → 工作台坐标（拖动时用） */
export function fromScreen(view: ViewRect, k: number, point: Vec2): Vec2 {
  return [view.left + point[0] / k, view.top - point[1] / k];
}

/** 工作台坐标的框 → 屏幕矩形 */
export function boxToScreen(view: ViewRect, k: number, box: Box): ScreenRect {
  const w = box.w * k;
  const h = box.h * k;
  const [cx, cy] = toScreen(view, k, [box.cx, box.cy]);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** 视图窗口：以 200×260 的 in_show_slot 基准框为准加一圈边距（不取弹窗背景） */
export function viewOfDisplayRect(displayRect: { center: Vec2; size: [number, number] }, margin = 100): ViewRect {
  const w = displayRect.size[0];
  const h = displayRect.size[1];
  return {
    left: displayRect.center[0] - w / 2 - margin,
    top: displayRect.center[1] + h / 2 + margin,
    width: w + margin * 2,
    height: h + margin * 2,
  };
}

/** 武器高度相对裸模轮廓的倍数（只用来定初值缩放） */
export const IN_WEAPON_HEIGHT_RATIO = 1.15;

export type { DisplayRect, NormalizedPoint, WorkbenchPoint } from "./points";
export { pointToNormalized, pointsToWorkbench } from "./points";

/**
 * 按**裸模**的高度给武器一个初值，落点用**用户指定的通用手位**
 *
 * 缩放取裸模轮廓高 × 1.15；手位不从裸模轮廓推算（通用点位与装备无关），
 * 所以换哪件衣服、选中谁，手位都不变 —— 用户指定在哪里，武器初值就贴在哪里。
 * 返回的两轴缩放相同，位置是底边中点锚点。
 */
export function fitWeaponToBody(
  bodySolid: Box,
  frame: SpriteFrameInfo,
  solid: SolidBox,
  hand: Vec2,
): { inScaleX: number; inScaleY: number; inPosition: Vec2 } {
  const scale = (bodySolid.h * IN_WEAPON_HEIGHT_RATIO) / solid.h;
  // 轮廓中心相对节点框中心的偏移（工作台坐标，y 向上）：内容中心偏移 + 轮廓中心在内容里的偏移
  const solidDx = solid.x + solid.w / 2 - frame.rect.w / 2;
  const solidDy = frame.rect.h / 2 - (solid.y + solid.h / 2);
  const offsetX = (frame.offset.x + solidDx) * scale;
  const offsetY = (frame.offset.y + solidDy + frame.canvas.h / 2) * scale;
  return {
    inScaleX: round2(scale),
    inScaleY: round2(scale),
    inPosition: [round2(hand[0] - offsetX), round2(hand[1] - offsetY)],
  };
}

/** 某件是否调过（与基线不同） */
export function isDirty(draft: InGeometry, base: InGeometry): boolean {
  return (
    Math.abs(draft.inScaleX - base.inScaleX) > 1e-6 ||
    Math.abs(draft.inScaleY - base.inScaleY) > 1e-6 ||
    Math.abs(draft.inPosition[0] - base.inPosition[0]) > 1e-6 ||
    Math.abs(draft.inPosition[1] - base.inPosition[1]) > 1e-6
  );
}

/** 坐标吸附（配置精度 0.1） */
export function nudge(geo: InGeometry, dx: number, dy: number): InGeometry {
  return {
    ...geo,
    inPosition: [snap(geo.inPosition[0] + dx), snap(geo.inPosition[1] + dy)],
  };
}

/** 等比缩放（滚轮 / 输入框用；两轴各自有值时也按比例一起动） */
export function scaleBy(geo: InGeometry, delta: number): InGeometry {
  const nextX = round2(Math.min(4, Math.max(0.2, geo.inScaleX + delta)));
  const nextY = round2(Math.min(4, Math.max(0.2, geo.inScaleY + delta)));
  return { ...geo, inScaleX: nextX, inScaleY: nextY };
}
