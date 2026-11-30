/**
 * 图集帧取样与绘制（管理端所有「按 plist 帧矩形取图」的地方共用）
 *
 * ## 为什么不能直接用 `rect.w × rect.h` 取样
 *
 * plist 里 `rotated=true` 的帧，`rect` 的 w/h 记的是**未旋转尺寸**，纹理里实际占用的是
 * **h × w**。这是 Cocos 引擎的约定，见 `sprite-frame.ts` 的 `_calculateUV()` rotated 分支：
 *
 * ```ts
 * const r = (rect.x + rect.height) / texw;   // 横向跨度用 rect.height
 * const b = (rect.y + rect.width) / texh;    // 纵向跨度用 rect.width
 * ```
 *
 * 素材存放时把正立内容**顺时针**转了 90°（省图集空间），所以显示时要**逆时针**转回来。
 * canvas 的 `rotate()` 正角在 y 轴向下时是顺时针，故用 `-Math.PI / 2`。
 *
 * 按 `w × h` 直接取样 + 顺时针转的组合，会让画面「右侧被切掉一块 + 底部串进下一帧」，
 * 也就是管理端预览曾经出现的「鬼影」（#1475）。
 */

/** 一帧在图集里的打包矩形（`rotated=true` 时 w/h 是未旋转尺寸） */
export type AtlasFrameRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  rotated: boolean;
};

/** 纹理里的真实取样区域（rotated 帧宽高互换） */
export function atlasSourceRect(frame: AtlasFrameRect): { sx: number; sy: number; sw: number; sh: number } {
  return frame.rotated
    ? { sx: frame.x, sy: frame.y, sw: frame.h, sh: frame.w }
    : { sx: frame.x, sy: frame.y, sw: frame.w, sh: frame.h };
}

/** 一帧的显示尺寸（= plist 的 w/h；未旋转尺寸，也是 Cocos 里 sprite 的实际尺寸） */
export function atlasDisplaySize(frame: AtlasFrameRect): { width: number; height: number } {
  return { width: frame.w, height: frame.h };
}

/**
 * 把图集的一帧画到 canvas 的 (dx, dy) 起、dw × dh 的区域。
 * rotated 帧内部做逆时针 90° 摆正（调用方不用再管旋转）。
 */
export function drawAtlasFrame(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  frame: AtlasFrameRect,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
): void {
  const { sx, sy, sw, sh } = atlasSourceRect(frame);
  if (!frame.rotated) {
    ctx.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
    return;
  }
  // 旋转坐标系：原点落在目标区左下角，+x 朝上（长度 = dh）、+y 朝右（长度 = dw）
  ctx.save();
  ctx.translate(dx, dy + dh);
  ctx.rotate(-Math.PI / 2);
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, dh, dw);
  ctx.restore();
}
