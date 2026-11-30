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
