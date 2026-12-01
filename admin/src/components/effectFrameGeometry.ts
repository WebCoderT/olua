/**
 * 一帧图集 → 「原画布几何」（#1652 特效挂点工作台的坐标系底座）
 *
 * **自包含、不 import 任何东西**：`tools/test-effect-placement.ts` 用 node 直跑它
 * （ESM 不容忍无扩展名的相对 import），管理端 `effectAtlas.ts` 读 DOM 后调它。
 * 之所以把这几个数单独拎出来：它们决定「特效画在哪」—— 算错一格，运营拖出来的位置
 * 与游戏里差出几百像素，而且**画面上看不出是算错还是素材本身偏**。
 *
 * ## 三套 plist 方言（项目里同时存在）
 *
 * | 方言 | 原画布尺寸 | 内容在原画布里的位置 |
 * | --- | --- | --- |
 * | format 2 老格式 | `sourceSize`（2 个数） | `spriteSourceSize`（4 个数，y 向下） |
 * | Cocos format 3 | 无 `sourceSize`，由 `offset` 与 `sourceColorRect` 反解 | `sourceColorRect`（y 向下） |
 * | TexturePacker 老格式 | `sourceSize` 或 2 个数的 `spriteSourceSize` | `spriteOffset` / `offset`（y **向上**） |
 *
 * 反解公式（format 3）：`offset` 是「内容中心 − 原画布中心」，所以
 * `W = 2×((rect.x + rect.w/2) − offset.x)`、`H = 2×(offset.y + rect.y + rect.h/2)`。
 * 实测 `effect/skill/1002@0` = 800×700、`effect/status/2004@0` = 400×400，
 * 与帧里内容的位置逐帧自洽（同一文件所有帧反解出同一个画布尺寸）。
 */

/** 一帧的原始字段（全部来自 plist；缺省给空数组） */
export type FrameGeometryInput = {
  /** 图集取样矩形的宽高（rotated 帧是**未旋转**尺寸） */
  w: number;
  h: number;
  /** `sourceSize`：原画布尺寸（2 个数） */
  sourceSize?: number[];
  /** `spriteSourceSize`：4 个数 = 内容位置 + 尺寸；2 个数 = 原画布尺寸 */
  sourceRect?: number[];
  /** `sourceColorRect`：内容在原画布里的位置与尺寸（y 向下） */
  colorRect?: number[];
  /** `offset`：内容中心 − 原画布中心（y 向上） */
  offset?: number[];
  /** `spriteOffset`：同 `offset`（TexturePacker 老格式的名字） */
  spriteOffset?: number[];
};

export type FrameGeometry = {
  /** 原画布尺寸 */
  ow: number;
  oh: number;
  /** 内容中心相对原画布中心的偏移（y 向上） */
  cx: number;
  cy: number;
};

/** 解析一帧的原画布几何；原画布尺寸推不出来时返回 null（调用方跳过这一帧） */
export function frameGeometry(input: FrameGeometryInput): FrameGeometry | null {
  const { w, h } = input;
  if (!(w > 0) || !(h > 0)) return null;
  const sourceSize = input.sourceSize ?? [];
  const sourceRect = input.sourceRect ?? [];
  const colorRect = input.colorRect ?? [];
  const offset = input.offset ?? [];
  const spriteOffset = input.spriteOffset ?? [];

  let ow = 0;
  let oh = 0;
  /** 内容在原画布里的左上角（y 向下） */
  let ox = 0;
  let oy = 0;

  if (sourceRect.length >= 4) {
    // format 2：spriteSourceSize 是「内容在原画布里的左上角 + 尺寸」，
    // **画布尺寸另在 sourceSize**；老图集没给 sourceSize 时只能认为「画布 = 内容」，
    // 此时位置也一并视为 0（有位置没画布尺寸时，那个位置指向一块不存在的画布）
    const hasCanvas = sourceSize.length >= 2;
    ow = hasCanvas ? sourceSize[0] : sourceRect[2];
    oh = hasCanvas ? sourceSize[1] : sourceRect[3];
    ox = hasCanvas ? sourceRect[0] : 0;
    oy = hasCanvas ? sourceRect[1] : 0;
  } else if (colorRect.length >= 4 && offset.length >= 2) {
    // format 3：内容位置在 sourceColorRect，原画布由 offset 反解
    ox = colorRect[0];
    oy = colorRect[1];
    ow = 2 * (colorRect[0] + colorRect[2] / 2 - offset[0]);
    oh = 2 * (offset[1] + colorRect[1] + colorRect[3] / 2);
  } else if (sourceSize.length >= 2 || sourceRect.length === 2) {
    // 显式给了原画布尺寸，内容偏移看 spriteOffset / offset（y 向上 → 换 y 向下）
    [ow, oh] = sourceSize.length >= 2 ? sourceSize : sourceRect;
    const dx = spriteOffset[0] ?? offset[0] ?? 0;
    const dy = spriteOffset[1] ?? offset[1] ?? 0;
    ox = (ow - w) / 2 + dx;
    oy = (oh - h) / 2 - dy;
  }

  if (!Number.isFinite(ow) || !Number.isFinite(oh) || ow <= 0 || oh <= 0) return null;
  // 反解出的画布可能比内容还小（导出工具的怪值）：兜到内容尺寸，别画出负宽高
  ow = Math.max(ow, w);
  oh = Math.max(oh, h);
  return {
    ow,
    oh,
    // 内容中心 − 原画布中心（y 向上）
    cx: ox + w / 2 - ow / 2,
    cy: oh / 2 - (oy + h / 2),
  };
}

/** 多帧内容的并集包围盒（相对**原画布中心**，y 向上）—— 缩略图按它取景 */
export type ContentBounds = { left: number; right: number; bottom: number; top: number };

/**
 * 所有帧内容的并集包围盒（#1664）
 *
 * ## 为什么缩略图不能按原画布取景
 *
 * 特效图集是「一张大画布 + 一小块内容」：`effect/skill/1002@0` 原画布 800×700，
 * 首帧内容 3×3、offset `{-398.5, 348.5}`。按原画布缩到 44px 的格子里，内容不足 1px ——
 * 播起来也是一个空框。取内容并集才是「这套特效长什么样」。
 *
 * ## 为什么是并集而不是逐帧各自裁剪
 *
 * 逐帧裁到自身内容会让帧间相对位置丢失（`d0` 的马头在左、`d1` 在右，各自居中后看起来
 * 像在原地抖）。并集裁剪**只去掉四周的空白**，帧与帧的相对位置一格不动。
 *
 * 像素素材（怪物 / 装备 / 称号）内容本来就占满画布，并集≈原画布，与旧口径逐像素一致；
 * 只有 trim 过的大画布素材会因此变「紧」，那正是它该有的样子。
 *
 * 调用方传入的是 `PlacedFrame`（`w/h` 内容尺寸、`cx/cy` 内容中心相对原画布中心，y 向上）。
 */
export function contentBounds(
  frames: ReadonlyArray<{ w: number; h: number; cx: number; cy: number }>,
): ContentBounds | null {
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (const frame of frames) {
    if (!(frame.w > 0) || !(frame.h > 0)) continue;
    left = Math.min(left, frame.cx - frame.w / 2);
    right = Math.max(right, frame.cx + frame.w / 2);
    bottom = Math.min(bottom, frame.cy - frame.h / 2);
    top = Math.max(top, frame.cy + frame.h / 2);
  }
  return Number.isFinite(left) && Number.isFinite(top) ? { left, right, bottom, top } : null;
}
