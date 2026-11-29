/**
 * 等比适配（纯函数，无 cc 依赖 —— 单测直接在 node 里跑）
 *
 * 与 `UiHelper.fitCoverNode`（cover：铺满、允许裁切）互补：
 * 这里要的是 contain —— **完整可见、不裁切、不拉伸**。
 * 小地图弹窗的预览图就靠它：preview.jpg 是地图像素的等比缩略（比例随地图变），
 * 塞进固定 680×330 的框里必然变形，按图自身比例缩放后居中才不变形。
 */

/** 适配结果（宽高均为正数） */
export interface FitSize {
  width: number;
  height: number;
}

/**
 * 等比缩放到能完整放进 max 框的最大尺寸（contain）
 *
 * - 原图为横图 → 宽度顶满、高度按比例收；竖图反之；正好同比例时与框等大；
 * - 原图尺寸非法（≤ 0 / NaN）时退化为 max 框本身 —— 调用方不必先判一遍；
 * - max 框非法时返回 0×0（调用方据此跳过绘制）。
 *
 * @param srcWidth 原图宽（像素）
 * @param srcHeight 原图高（像素）
 * @param maxWidth 可用框宽
 * @param maxHeight 可用框高
 */
export function fitContain(srcWidth: number, srcHeight: number, maxWidth: number, maxHeight: number): FitSize {
  if (!(maxWidth > 0) || !(maxHeight > 0)) return { width: 0, height: 0 };
  const validSrc = isFinite(srcWidth) && isFinite(srcHeight) && srcWidth > 0 && srcHeight > 0;
  if (!validSrc) return { width: maxWidth, height: maxHeight };
  const scale = Math.min(maxWidth / srcWidth, maxHeight / srcHeight);
  return { width: srcWidth * scale, height: srcHeight * scale };
}
