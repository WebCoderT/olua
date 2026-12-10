/**
 * 碰撞「格子」的纯函数（#1570）
 *
 * ## 为什么是格子
 *
 * 客户端 A\* 的 `PathGrid` 内部本来就是格栅（`Uint8Array` walkable），`map_collisions.points`
 * 里的多边形只是构造时烙格的输入源 —— 人要一边看图一边数顶点，机器再把多边形拆回格子。
 * #1570 起管理端改成「刷格子」，保存时把格子合并成少量矩形（4 点多边形）再写库：
 * 表结构、快照契约、客户端判定、服务端穿墙**一行不改**。
 *
 * ## 两套口径
 *
 * - **格子索引是 Tiled 口径**：左上角原点、y 向下，`c` 向右、`r` 向下，与画布 `viewBox` 同一套。
 * - **多边形是世界坐标**：原点同样是左上角，但 y 轴向上（`cy` 为负），与库表同构。
 *   换算只有 `cy = -y` 一条式子，只在 `rectsToPolygons` / `polygonsToCells` 两头发生。
 *
 * ## 允许负索引
 *
 * 现网四面围墙画在**图外**（`x ≈ -64`，见 00000 那 6 个多边形），栅格化不能把它抹成空集。
 * 所以 `c` / `r` 只在「能画出来的格子」上受 `cols` / `rows` 约束，数据本身可以是负数。
 */

/** 地图格子规格（来自 `MapDetail`：gridCols / gridRows / tileWidth / tileHeight） */
export interface CollisionGridSpec {
  /** 地图列数（= 像素宽 / tile 宽） */
  cols: number;
  /** 地图行数 */
  rows: number;
  /** 单格像素宽（现网 48） */
  tileW: number;
  /** 单格像素高（现网 32） */
  tileH: number;
}

/** 格子键：`"c,r"`。用字符串是为了负索引也天然可逆（不用偏移量） */
export type CellKey = string;
/** 格子集合 */
export type CellSet = Set<CellKey>;

/** 一组格子合并出来的矩形（含端点） */
export interface CellRect {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

export function cellKey(c: number, r: number): CellKey {
  return `${c},${r}`;
}

export function parseCell(key: CellKey): { c: number; r: number } {
  const [c, r] = key.split(",");
  return { c: Number(c), r: Number(r) };
}

/** Tiled 口径坐标 → 所在格子 */
export function cellAt(x: number, y: number, spec: CollisionGridSpec): { c: number; r: number } {
  return { c: Math.floor(x / spec.tileW), r: Math.floor(y / spec.tileH) };
}

/** 两个 Tiled 口径点 → 覆盖到的格子矩形（含端点，自动归一方向） */
export function rectBetween(a: { x: number; y: number }, b: { x: number; y: number }, spec: CollisionGridSpec): CellRect {
  const ca = cellAt(a.x, a.y, spec);
  const cb = cellAt(b.x, b.y, spec);
  return {
    c0: Math.min(ca.c, cb.c),
    r0: Math.min(ca.r, cb.r),
    c1: Math.max(ca.c, cb.c),
    r1: Math.max(ca.r, cb.r),
  };
}

/** 矩形覆盖的格子数 */
export function rectCellCount(rect: CellRect): number {
  return (rect.c1 - rect.c0 + 1) * (rect.r1 - rect.r0 + 1);
}

/** 把矩形里的格子并进集合（`erase` = 从集合里抹掉） */
export function applyRect(cells: CellSet, rect: CellRect, erase = false): CellSet {
  const next = new Set(cells);
  for (let r = rect.r0; r <= rect.r1; r += 1) {
    for (let c = rect.c0; c <= rect.c1; c += 1) {
      const key = cellKey(c, r);
      if (erase) next.delete(key);
      else next.add(key);
    }
  }
  return next;
}

/** 把一批格子并进集合（`erase` = 从集合里抹掉）。与 `applyRect` 同一套语义，只是入参是集合 */
export function applyCells(cells: CellSet, incoming: Iterable<CellKey>, erase = false): CellSet {
  const next = new Set(cells);
  for (const key of incoming) {
    if (erase) next.delete(key);
    else next.add(key);
  }
  return next;
}

/**
 * 任意闭合折线（**Tiled 口径**顶点）→ 圈内的格子（#2065 圈选填充）
 *
 * 判定口径与 `polygonsToCells` 完全一致：**格心落在多边形内**就算被圈住。所以
 * 「圈选填充」与「框选涂格」落库后是同一种数据（格子 → 合并矩形 → 4 点多边形），
 * 服务端穿墙判定与客户端 A\* 一行都不用改。
 *
 * 与 `polygonsToCells` 的区别只是坐标系：那边是库里的世界坐标（y 向上），这边是画布 /
 * 用户手画的 Tiled 坐标（y 向下）。两边都只做「同一个坐标系里的内外判定」，所以共用
 * `pointInPolygon`，谁也不用替谁翻 y。
 *
 * 顶点少于 3 个（拖了一下就松手）返回空集；允许负索引（图外的围墙照样能圈）。
 */
export function cellsInPolygon(points: Array<{ x: number; y: number }>, spec: CollisionGridSpec): CellSet {
  const cells: CellSet = new Set();
  // 手绘路径会有大量几乎重合的点：内外判定不受影响，但没必要为此把包围盒算歪
  const path = points.filter(
    (point, index) => index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y,
  );
  if (path.length < 3) return cells;
  const poly = path.map((point) => [point.x, point.y]);
  const xs = path.map((point) => point.x);
  const ys = path.map((point) => point.y);
  const c0 = Math.floor(Math.min(...xs) / spec.tileW);
  const c1 = Math.floor(Math.max(...xs) / spec.tileW);
  const r0 = Math.floor(Math.min(...ys) / spec.tileH);
  const r1 = Math.floor(Math.max(...ys) / spec.tileH);
  for (let r = r0; r <= r1; r += 1) {
    for (let c = c0; c <= c1; c += 1) {
      if (pointInPolygon((c + 0.5) * spec.tileW, (r + 0.5) * spec.tileH, poly)) cells.add(cellKey(c, r));
    }
  }
  return cells;
}

/** 格子的中心点（**世界坐标**：y 向上为负），多边形内外判定用它 */
function cellCenterWorld(c: number, r: number, spec: CollisionGridSpec): { x: number; y: number } {
  return { x: (c + 0.5) * spec.tileW, y: -(r + 0.5) * spec.tileH };
}

/** 射线法：点是否在（简单）多边形内。顶点是 `[x, y]` 数组，首尾自动闭合 */
export function pointInPolygon(x: number, y: number, points: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    // 只统计「跨越射线」的边；水平边直接跳过（yj === yi 时不参与）
    const crosses = yi > y !== yj > y;
    if (crosses && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * 多边形 → 格子集合（旧数据兼容）
 *
 * 逐个格中心做内外判定，而不是「先把多边形栅格化再找边界」：碰撞本身是格子精度，
 * 判定中心点就够，也不会因顶点落在格线上出现一格缝。
 *
 * 图外的多边形（`x < 0` 的围墙）同样会产出负索引格子 —— 调用方不要按 `cols/rows` 过滤。
 */
export function polygonsToCells(polygons: number[][][], spec: CollisionGridSpec): CellSet {
  const cells: CellSet = new Set();
  for (const points of polygons) {
    if (!points || points.length < 3) continue;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    // 世界 y 向上：Tiled 行号 = floor(-y / tileH)，所以 r 的上界来自 minY（最负）
    const c0 = Math.floor(minX / spec.tileW);
    const c1 = Math.floor(maxX / spec.tileW);
    const r0 = Math.floor(-maxY / spec.tileH);
    const r1 = Math.floor(-minY / spec.tileH);
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const center = cellCenterWorld(c, r, spec);
        if (pointInPolygon(center.x, center.y, points)) cells.add(cellKey(c, r));
      }
    }
  }
  return cells;
}

/**
 * 格子集合 → 矩形（贪心合并）
 *
 * 先按行切出连续段，再把「列区间完全相同且行相邻」的段向上并成一个矩形。
 * 不追求最少矩形数（那是精确覆盖问题），目标是「一面墙一条矩形」这种直觉结果：
 * L 形墙 = 2 个矩形，实心块 = 1 个，斜着刷的一串单格 = 各自一行。
 */
export function cellsToRects(cells: CellSet): CellRect[] {
  if (cells.size === 0) return [];
  const byRow = new Map<number, number[]>();
  for (const key of cells) {
    const { c, r } = parseCell(key);
    const row = byRow.get(r);
    if (row) row.push(c);
    else byRow.set(r, [c]);
  }

  // 1. 每行切成连续段
  const runs: Array<{ r: number; c0: number; c1: number }> = [];
  for (const [r, raw] of byRow) {
    const cols = raw.slice().sort((a, b) => a - b);
    let start = cols[0];
    let prev = cols[0];
    for (let i = 1; i < cols.length; i += 1) {
      const c = cols[i];
      if (c === prev + 1) {
        prev = c;
        continue;
      }
      runs.push({ r, c0: start, c1: prev });
      start = c;
      prev = c;
    }
    runs.push({ r, c0: start, c1: prev });
  }

  // 2. 同区间上下相邻的段并成一个矩形（先按列区间聚拢，行序天然递增）
  //
  //    用 Map 按列区间记「最近一个开放矩形」，而不是回头扫全表（#1645）：这个函数
  //    现在每次刷格都要跑一遍（画布渲染要用），格子上了七千、矩形上千时，
  //    `rects.find` 的 O(矩形数) 会变成 O(n²)。runs 已按 (c0, c1, r) 排序，
  //    同一区间的 run 必然连续且 r 递增，所以每个区间最多只有一个候选能接上。
  runs.sort((a, b) => a.c0 - b.c0 || a.c1 - b.c1 || a.r - b.r);
  const rects: CellRect[] = [];
  const openBySpan = new Map<string, CellRect>();
  for (const run of runs) {
    const span = `${run.c0},${run.c1}`;
    const open = openBySpan.get(span);
    if (open && open.r1 === run.r - 1) {
      open.r1 = run.r;
      continue;
    }
    const rect: CellRect = { c0: run.c0, r0: run.r, c1: run.c1, r1: run.r };
    rects.push(rect);
    openBySpan.set(span, rect);
  }
  // 输出顺序稳定（左上 → 右下），便于 diff 与排错
  rects.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0 || a.r1 - b.r1 || a.c1 - b.c1);
  return rects;
}

/**
 * 矩形 → 世界坐标多边形（4 点，逆时针）
 *
 * 逆时针是 Box2D / `PolygonCollider2D` 的期望绕向，也与库里既有数据一致（#1190）。
 * 顶点顺序：左下 → 右下 → 右上 → 左上（世界 y 向上，故「左下」的 `y` 最负）。
 */
export function rectsToPolygons(rects: CellRect[], spec: CollisionGridSpec): number[][][] {
  return rects.map((rect) => {
    const x0 = rect.c0 * spec.tileW;
    const x1 = (rect.c1 + 1) * spec.tileW;
    const yTop = -rect.r0 * spec.tileH;
    const yBottom = -(rect.r1 + 1) * spec.tileH;
    return [
      [x0, yBottom],
      [x1, yBottom],
      [x1, yTop],
      [x0, yTop],
    ];
  });
}

/** 视口（Tiled 口径像素矩形）：画布的 `view`，缩放平移后是整图的一个子矩形 */
export interface ViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 矩形 → 与视口相交的子集（画布渲染用，#1645）
 *
 * 只做「整块留 / 整块丢」：碰撞填充是格子精度，视口外的部分整块丢给 SVG 去裁，
 * 没必要为了省几个像素把矩形切开。边界取闭区间，与逐格时代「贴边那一列仍然画」一致。
 */
export function rectsInView(rects: CellRect[], view: ViewRect, spec: CollisionGridSpec): CellRect[] {
  const right = view.x + view.w;
  const bottom = view.y + view.h;
  return rects.filter((rect) => {
    const x0 = rect.c0 * spec.tileW;
    const x1 = (rect.c1 + 1) * spec.tileW;
    const y0 = rect.r0 * spec.tileH;
    const y1 = (rect.r1 + 1) * spec.tileH;
    return x1 >= view.x && x0 <= right && y1 >= view.y && y0 <= bottom;
  });
}

/** 格子 → 可直接提交给 `POST .../collisions/batch` 的多边形数组 */
export function cellsToPolygons(cells: CellSet, spec: CollisionGridSpec): number[][][] {
  return rectsToPolygons(cellsToRects(cells), spec);
}

/** 地图外一圈（厚度 `thickness` 格）：把玩家关在图里，与现网「围墙画在图外」同口径 */
export function borderCells(spec: CollisionGridSpec, thickness = 1): CellSet {
  const cells: CellSet = new Set();
  const t = Math.max(1, Math.floor(thickness));
  for (let k = 0; k < t; k += 1) {
    const cLeft = -1 - k;
    const cRight = spec.cols + k;
    const rTop = -1 - k;
    const rBottom = spec.rows + k;
    for (let c = cLeft; c <= cRight; c += 1) {
      cells.add(cellKey(c, rTop));
      cells.add(cellKey(c, rBottom));
    }
    for (let r = rTop; r <= rBottom; r += 1) {
      cells.add(cellKey(cLeft, r));
      cells.add(cellKey(cRight, r));
    }
  }
  return cells;
}
