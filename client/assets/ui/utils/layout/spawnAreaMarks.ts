/**
 * 刷怪区在预览图上的「四角角标 + 两行文字」几何（#1778）
 *
 * 纯函数、不碰 `cc` 节点：`MapPreviewDialog.buildMarkers` 拿它算线段与文案，
 * `client/tools/test-spawn-area-marks.cjs` 用 tsc 把本文件编出来直接跑（不靠正则读源码）。
 *
 * 坐标系 = **预览区局部**（原点在预览图中心、y 轴向上，与 `createPreviewProjection` 同一口径）。
 *
 * 角标为什么是 L 形而不是整圈边框：地图底图是满幅不透明贴图，连边的框会把区域内的地形
 * 细节压住；四个 L 形角已经足够说明「这块地的范围」，中间留给底图与怪物名。
 */

/** 预览区局部坐标下的矩形（中心 + 尺寸，y 向上） */
export interface SpawnAreaBox {
  cx: number;
  cy: number;
  width: number;
  height: number;
}

/** 一条线段（角标的一臂） */
export interface SpawnAreaSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 一个角 = 2 段（横臂 + 竖臂） */
export const SPAWN_AREA_CORNER_COUNT = 4;
export const SPAWN_AREA_SEGMENTS_PER_CORNER = 2;

/**
 * 四个角的 L 形角标（8 条线段，按 左上 / 右上 / 左下 / 右下 的顺序，每角先横后竖）
 *
 * 手臂方向一律**朝框内**：角标贴角点到角点 + 向内一段，看起来像「框的四个角被画出来了」，
 * 而不是四条朝外的箭头。
 *
 * 两臂各自夹到**半宽 / 半高**：窄框（例如 12px 宽的区域）上如果不夹，左右两个角标的横臂
 * 会在中线交叉，视觉上变成一条横线 —— 夹住之后最窄的框也只是「角标首尾相接」。
 *
 * @param box 区域在预览区局部坐标下的框（`width` / `height` ≤ 0 时返回空数组：没有框可画）
 * @param arm 手臂长度（**预览区像素**；调用方按 `1 / zoom` 折算，屏幕上才是固定长度）
 */
export function spawnAreaCornerSegments(box: SpawnAreaBox, arm: number): SpawnAreaSegment[] {
  if (!(box.width > 0) || !(box.height > 0) || !(arm > 0)) return [];
  const left = box.cx - box.width / 2;
  const right = box.cx + box.width / 2;
  const bottom = box.cy - box.height / 2;
  const top = box.cy + box.height / 2;
  const ax = Math.min(arm, box.width / 2);
  const ay = Math.min(arm, box.height / 2);
  return [
    // 左上：横臂向右、竖臂向下
    { x1: left, y1: top, x2: left + ax, y2: top },
    { x1: left, y1: top, x2: left, y2: top - ay },
    // 右上：横臂向左、竖臂向下
    { x1: right, y1: top, x2: right - ax, y2: top },
    { x1: right, y1: top, x2: right, y2: top - ay },
    // 左下：横臂向右、竖臂向上
    { x1: left, y1: bottom, x2: left + ax, y2: bottom },
    { x1: left, y1: bottom, x2: left, y2: bottom + ay },
    // 右下：横臂向左、竖臂向上
    { x1: right, y1: bottom, x2: right - ax, y2: bottom },
    { x1: right, y1: bottom, x2: right, y2: bottom + ay },
  ];
}

/**
 * 区域中心的两行文字：第一行区域名、第二行怪物等级
 *
 * - 区域名空着（老数据 / 运营没填）时退回**怪物名**，不让框里出现空行 —— 与
 *   `monsterLabelOf` 的退化口径一致；
 * - 等级未知（快照没到 / 缺行，按 0 处理）时**只出第一行**，不写 `Lv.0` 这种假等级；
 * - 等级文案走模板 `levelFormat`（含 `{level}` 占位），不在代码里拼 `Lv.` ——
 *   与 NPC / 传送点名字同一个约定（文案可查、可改，`audit-config-leak` 也认这一条）。
 *
 * @returns 1~2 行；区域名与怪物名都为空时返回空数组（调用方跳过这个标签）
 */
export function spawnAreaLabelLines(name: string, monsterLabel: string, level: number, levelFormat: string): string[] {
  const title = (name ?? "").trim() || (monsterLabel ?? "").trim();
  // 连第一行都凑不出来就不画这个标签：只有一行 `Lv.12` 的浮标在图上没有任何归属信息
  if (!title) return [];
  if (!(level > 0)) return [title];
  return [title, levelFormat.split("{level}").join(`${level}`)];
}
