/**
 * 碰撞格子的纯函数单测（#1570）
 *
 * 跑法：`node --experimental-strip-types tools/test-collision-grid.ts`
 *
 * 这些函数决定「刷出来的格子最后变成库里什么多边形」，写错的表现是**静默**的：
 * 墙少一格（玩家能挤过去）、矩形合并错（撞到不该撞的地方）、负索引被抹（四面围墙消失）。
 * 所以每条都按「几何形状」断言，不只跑通。
 */

import assert from "node:assert/strict";

import {
  applyCells,
  applyRect,
  borderCells,
  cellAt,
  cellKey,
  cellsInPolygon,
  cellsToPolygons,
  cellsToRects,
  pointInPolygon,
  polygonsToCells,
  rectBetween,
  rectCellCount,
  rectsInView,
  rectsToPolygons,
  type CellKey,
  type CellRect,
  type CellSet,
  type CollisionGridSpec,
} from "../admin/src/components/map/collisionGrid.ts";

const spec: CollisionGridSpec = { cols: 10, rows: 8, tileW: 48, tileH: 32 };

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log("collisionGrid");

ok("cellAt：格内任意点落同一格，边界归下一格", () => {
  assert.deepEqual(cellAt(0, 0, spec), { c: 0, r: 0 });
  assert.deepEqual(cellAt(47.9, 31.9, spec), { c: 0, r: 0 });
  assert.deepEqual(cellAt(48, 32, spec), { c: 1, r: 1 });
  assert.deepEqual(cellAt(-1, -1, spec), { c: -1, r: -1 });
});

ok("rectBetween：两点乱序也给归一化的格子矩形", () => {
  const rect = rectBetween({ x: 100, y: 100 }, { x: 10, y: 10 }, spec);
  assert.deepEqual(rect, { c0: 0, r0: 0, c1: 2, r1: 3 });
  assert.equal(rectCellCount(rect), 3 * 4);
});

ok("applyRect：涂一片 / 擦一片互逆", () => {
  const rect: CellRect = { c0: 1, r0: 1, c1: 2, r1: 1 };
  let cells: CellSet = new Set();
  cells = applyRect(cells, rect);
  assert.equal(cells.size, 2);
  assert.ok(cells.has(cellKey(1, 1)) && cells.has(cellKey(2, 1)));
  cells = applyRect(cells, rect, true);
  assert.equal(cells.size, 0);
});

ok("applyRect：擦只影响矩形范围，别的格子留着", () => {
  let cells: CellSet = new Set([cellKey(0, 0), cellKey(5, 5)]);
  cells = applyRect(cells, { c0: 0, r0: 0, c1: 0, r1: 0 }, true);
  assert.deepEqual([...cells], [cellKey(5, 5)]);
});

ok("cellsToRects：一行连续 3 格 → 1 个矩形", () => {
  const cells: CellSet = new Set([cellKey(2, 3), cellKey(3, 3), cellKey(4, 3)]);
  assert.deepEqual(cellsToRects(cells), [{ c0: 2, r0: 3, c1: 4, r1: 3 }]);
});

ok("cellsToRects：上下同区间两行并成一块", () => {
  const cells: CellSet = new Set([
    cellKey(1, 1),
    cellKey(2, 1),
    cellKey(1, 2),
    cellKey(2, 2),
  ]);
  assert.deepEqual(cellsToRects(cells), [{ c0: 1, r0: 1, c1: 2, r1: 2 }]);
});

ok("cellsToRects：L 形 → 2 个矩形而不是 1 个（不多吞空格）", () => {
  // 横条 (0..2, r0) + 竖条 (0, r0..2)
  const cells: CellSet = new Set([
    cellKey(0, 0),
    cellKey(1, 0),
    cellKey(2, 0),
    cellKey(0, 1),
    cellKey(0, 2),
  ]);
  const rects = cellsToRects(cells);
  assert.equal(rects.length, 2);
  // 面积守恒：合并后覆盖的格子数必须等于原来（否则会产生「凭空多出来的墙」）
  assert.equal(rects.reduce((sum, r) => sum + rectCellCount(r), 0), cells.size);
});

ok("cellsToRects：行区间不同就不硬并", () => {
  const cells: CellSet = new Set([
    cellKey(0, 0),
    cellKey(1, 0),
    cellKey(0, 1), // 第二行只有一格 → 区间不同
  ]);
  const rects = cellsToRects(cells);
  assert.equal(rects.reduce((sum, r) => sum + rectCellCount(r), 0), 3);
  assert.ok(rects.every((r) => r !== null));
});

ok("rectsToPolygons：4 点、世界坐标 y 为负、绕向逆时针", () => {
  const polys = rectsToPolygons([{ c0: 1, r0: 2, c1: 2, r1: 3 }], spec);
  assert.equal(polys.length, 1);
  const pts = polys[0];
  assert.equal(pts.length, 4);
  assert.deepEqual(pts, [
    [48, -128],
    [144, -128],
    [144, -64],
    [48, -64],
  ]);
  // 有向面积 > 0 = 逆时针（与 #1190 的库内数据同绕向，Box2D 期望的方向）
  let area = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  assert.ok(area > 0, `绕向应为逆时针，实际有向面积 ${area}`);
});

ok("往返：格子 → 多边形 → 格子，集合不变", () => {
  const cells: CellSet = new Set([
    cellKey(0, 0),
    cellKey(1, 0),
    cellKey(0, 1),
    cellKey(7, 6),
  ]);
  const back = polygonsToCells(cellsToPolygons(cells, spec), spec);
  assert.deepEqual([...back].sort(), [...cells].sort());
});

ok("图外负索引不被抹：c=-1 的围墙来回一趟还在", () => {
  const cells: CellSet = new Set([cellKey(-1, 0), cellKey(-1, 1), cellKey(-1, 2)]);
  const polys = cellsToPolygons(cells, spec);
  assert.equal(polys[0][0][0], -48, "多边形应落在图外（x < 0）");
  const back = polygonsToCells(polys, spec);
  assert.deepEqual([...back].sort(), [...cells].sort());
});

ok("pointInPolygon：凸多边形内外与边界附近", () => {
  const square = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ];
  assert.equal(pointInPolygon(50, 50, square), true);
  assert.equal(pointInPolygon(-10, 50, square), false);
  assert.equal(pointInPolygon(150, 50, square), false);
});

ok("polygonsToCells：旧数据里的凹多边形只落真正在内侧的格", () => {
  // 世界坐标（y 向上为负）：大块 x∈[0,144] y∈[-96,0]，挖掉 x∈[0,48] y∈[-64,-32]（= 格 (0,1)）
  const concave = [
    [0, 0],
    [144, 0],
    [144, -96],
    [0, -96],
    [0, -64],
    [48, -64],
    [48, -32],
    [0, -32],
  ];
  const cells = polygonsToCells([concave], spec);
  // 右下大块在内、被挖的缺口不在内
  assert.equal(cells.has(cellKey(2, 2)), true);
  assert.equal(cells.has(cellKey(0, 1)), false);
  // 缺口的右边那一列仍在（凹形不该被当成整块填掉）
  assert.equal(cells.has(cellKey(1, 1)), true);
});

ok("borderCells：一圈厚度 1 = 周长格数，且全在图外/图缘", () => {
  const cells = borderCells(spec, 1);
  // 矩形范围 c ∈ [-1, cols]、r ∈ [-1, rows] 的周长
  const expected = 2 * (spec.cols + 2 + spec.rows + 2) - 4;
  assert.equal(cells.size, expected);
  assert.ok(cells.has(cellKey(-1, -1)) && cells.has(cellKey(spec.cols, spec.rows)));
  // 中间不该被填（否则外墙会变成一整块实心，整张图走不了）
  assert.equal(cells.has(cellKey(Math.floor(spec.cols / 2), Math.floor(spec.rows / 2))), false);
});

ok("borderCells：厚度 2 比厚度 1 多一圈且包含它", () => {
  const one = borderCells(spec, 1);
  const two = borderCells(spec, 2);
  assert.ok(two.size > one.size);
  for (const key of one) assert.ok(two.has(key), `厚度 2 应包含厚度 1 的 ${key}`);
  assert.ok(two.has(cellKey(-2, -2)));
});

ok("cellsToRects：七千多格合并后逐格展开与原集合完全一致（#1645 大图不丢）", () => {
  // 大片 + 零散单格混着来：既压合并的路径，也压「同区间多条行段」的 Map 索引
  const cells: CellSet = new Set();
  for (let r = 10; r < 40; r += 1) {
    for (let c = 5; c < 90; c += 1) cells.add(cellKey(c, r));
  }
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  while (cells.size < 7600) cells.add(cellKey(Math.floor(rand() * 138), Math.floor(rand() * 138)));
  const rects = cellsToRects(cells);
  assert.ok(rects.length < cells.size, `合并应减少块数，实际 ${rects.length} 块 / ${cells.size} 格`);
  assert.equal(rects.reduce((sum, r) => sum + rectCellCount(r), 0), cells.size);
  // 不只看数量：逐格展开必须 == 原集合（多吞空格 = 凭空多墙，少格 = 墙上漏风）
  const back: CellSet = new Set();
  for (const rect of rects) {
    for (let r = rect.r0; r <= rect.r1; r += 1) {
      for (let c = rect.c0; c <= rect.c1; c += 1) back.add(cellKey(c, r));
    }
  }
  assert.deepEqual([...back].sort(), [...cells].sort());
});

ok("rectsInView：贴边与图外矩形都留着（外墙画在图外，view.x = 0）", () => {
  const rects: CellRect[] = [
    { c0: -1, r0: 0, c1: -1, r1: 2 }, // 图外那圈墙
    { c0: 0, r0: 0, c1: 0, r1: 0 }, // 贴左上角
    { c0: 5, r0: 5, c1: 6, r1: 6 }, // 视口外
  ];
  const kept = rectsInView(rects, { x: 0, y: 0, w: 48 * 2, h: 32 * 2 }, spec);
  assert.deepEqual(
    kept.map((r) => `${r.c0},${r.r0}`),
    ["-1,0", "0,0"],
  );
});

ok("rectsInView：整图视野一个不少，放大后只剩相交块", () => {
  const cells: CellSet = new Set();
  for (let r = 0; r < spec.rows; r += 1) {
    for (let c = 0; c < spec.cols; c += 1) cells.add(cellKey(c, r));
  }
  const rects = cellsToRects(cells);
  const whole = rectsInView(rects, { x: 0, y: 0, w: spec.cols * spec.tileW, h: spec.rows * spec.tileH }, spec);
  assert.equal(whole.length, rects.length);
  const zoomed = rectsInView(rects, { x: 48 * 3, y: 32 * 3, w: 48 * 2, h: 32 * 2 }, spec);
  assert.equal(zoomed.length, 1, "整块实心图放大后只剩覆盖视口的那一个矩形");
});

ok("cellsInPolygon：矩形圈 = 圈内所有格（按格心判定）", () => {
  // Tiled 口径（y 向下）：x∈[10,140] y∈[10,90] → 列 0~2、行 0~2 的格心都落在里面
  const cells = cellsInPolygon(
    [
      { x: 10, y: 10 },
      { x: 140, y: 10 },
      { x: 140, y: 90 },
      { x: 10, y: 90 },
    ],
    spec,
  );
  assert.equal(cells.size, 9);
  const expected = applyRect(new Set<CellKey>(), { c0: 0, r0: 0, c1: 2, r1: 2 });
  assert.deepEqual([...cells].sort(), [...expected].sort());
});

ok("cellsInPolygon：绕向无关（顺手画反也和正着画一样）", () => {
  const square = [
    { x: 10, y: 10 },
    { x: 140, y: 10 },
    { x: 140, y: 90 },
    { x: 10, y: 90 },
  ];
  const reversed = [...square].reverse();
  assert.deepEqual([...cellsInPolygon(reversed, spec)].sort(), [...cellsInPolygon(square, spec)].sort());
});

ok("cellsInPolygon：凹多边形只圈内侧，凹口不多涂", () => {
  // L 形：上半横块 x∈[0,192] y∈[0,64]（列 0~3、行 0~1）+ 左侧竖条 x∈[0,48] y∈[64,160]（列 0、行 2~4）
  const ell = [
    { x: 0, y: 0 },
    { x: 192, y: 0 },
    { x: 192, y: 64 },
    { x: 48, y: 64 },
    { x: 48, y: 160 },
    { x: 0, y: 160 },
  ];
  const cells = cellsInPolygon(ell, spec);
  assert.equal(cells.size, 11, `应为 8 + 3 格，实际 ${cells.size}`);
  assert.ok(cells.has(cellKey(3, 0)) && cells.has(cellKey(3, 1)), "横块右端应圈住");
  assert.ok(cells.has(cellKey(0, 3)), "竖条应圈住");
  assert.equal(cells.has(cellKey(3, 2)), false, "凹口右侧不该被涂");
  assert.equal(cells.has(cellKey(1, 3)), false, "凹口下方右半不该被涂");
});

ok("cellsInPolygon：负索引照样能圈（图外那圈围墙）", () => {
  const cells = cellsInPolygon(
    [
      { x: -96, y: -64 },
      { x: -48, y: -64 },
      { x: -48, y: -32 },
      { x: -96, y: -32 },
    ],
    spec,
  );
  // 只有格心 (-72,-48) 在圈内：右边那一格的心 x=-24 已在圈外
  assert.deepEqual([...cells], [cellKey(-2, -2)]);
});

ok("cellsInPolygon：顶点不足 / 退化（一条线）出空集，不是整片", () => {
  assert.equal(cellsInPolygon([{ x: 0, y: 0 }, { x: 100, y: 0 }], spec).size, 0);
  // 共线三点：射线法永远不跨越，圈内为空 —— 手抖画成一条直线时不该把半张图涂黑
  assert.equal(
    cellsInPolygon(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 0 },
      ],
      spec,
    ).size,
    0,
  );
});

ok("cellsInPolygon：与 polygonsToCells 同一口径（Tiled 画一圈 = 世界坐标存一圈）", () => {
  const tiled = [
    { x: 10, y: 10 },
    { x: 200, y: 4 },
    { x: 140, y: 90 },
    { x: 30, y: 70 },
  ];
  const world = tiled.map((point) => [point.x, -point.y]);
  const fromLasso = cellsInPolygon(tiled, spec);
  const fromPolygon = polygonsToCells([world], spec);
  assert.ok(fromLasso.size > 0);
  assert.deepEqual([...fromLasso].sort(), [...fromPolygon].sort());
});

ok("applyCells：涂一批 / 擦一批互逆", () => {
  const painted = applyCells(new Set<CellKey>(), [cellKey(1, 1), cellKey(2, 1)]);
  assert.equal(painted.size, 2);
  const erased = applyCells(painted, [cellKey(1, 1)], true);
  assert.deepEqual([...erased], [cellKey(2, 1)]);
  // 擦不存在的格子不该出错，也不该凭空多出东西
  assert.deepEqual([...applyCells(painted, [cellKey(9, 9)], true)].sort(), [...painted].sort());
});

console.log(`\n✓ ${passed} 项通过`);
