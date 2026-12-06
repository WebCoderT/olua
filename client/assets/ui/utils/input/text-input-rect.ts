/**
 * 屏幕坐标 → 视口 CSS 矩形的纯换算（#2043，输入框 DOM 覆盖层对齐用）
 *
 * 两个坐标系的口径差别（引擎 `Camera.worldToScreen` 与浏览器各占一头）：
 *  - 屏幕坐标：物理像素，原点在**左下**（已含视口黑边偏移）；
 *  - CSS 坐标：CSS 像素，原点在**左上**（canvas 的 `getBoundingClientRect()` 口径）。
 *
 * 所以 y 要上下翻，像素差要乘 `CSS 尺寸 / 像素尺寸`（**不碰 `devicePixelRatio`**：引擎的
 * `screenAdapter.devicePixelRatio` 会 cap 到 2，与真实值不一定一致；canvas 的两个尺寸是浏览器
 * 自己给的，最可靠）。
 *
 * 零依赖纯函数（不 import cc、不读全局），守点 `client/tools/test-editbox-overlay.cjs` 直接编译它验算。
 */

/** 屏幕坐标点（物理像素，原点左下） */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** canvas 的几何：CSS 视口盒 + 像素尺寸 */
export interface CanvasBox {
  left: number;
  top: number;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
}

/** 视口 CSS 矩形（左上角 + 尺寸） */
export interface CssRect {
  left: number;
  top: number;
  width: number;
  height: number;
  /** CSS 像素 / 物理像素（字号换算用同一趟比例） */
  scaleY: number;
}

/**
 * 两个对角点的屏幕坐标 + canvas 几何 → 视口 CSS 矩形
 *
 * 对角点顺序无关（各自取 min / max）；canvas 任一尺寸为 0（未上屏 / 页面隐藏）时返回 null，
 * 调用方退化为引擎自己的落位。
 */
export function screenCornersToCssRect(cornerA: ScreenPoint, cornerB: ScreenPoint, box: CanvasBox): CssRect | null {
  if (box.width <= 0 || box.height <= 0 || box.pixelWidth <= 0 || box.pixelHeight <= 0) return null;
  const scaleX = box.width / box.pixelWidth;
  const scaleY = box.height / box.pixelHeight;
  return {
    left: box.left + Math.min(cornerA.x, cornerB.x) * scaleX,
    top: box.top + (box.pixelHeight - Math.max(cornerA.y, cornerB.y)) * scaleY,
    width: Math.abs(cornerB.x - cornerA.x) * scaleX,
    height: Math.abs(cornerB.y - cornerA.y) * scaleY,
    scaleY,
  };
}
