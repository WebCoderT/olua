#!/usr/bin/env node
/**
 * 世界地图几何守点（#1495）
 *
 * 两件「抄错一处就整张图错」的事，这里钉死：
 *
 * A. **快照坐标 → 弹窗画域**：快照是「原点左上、y 轴向上」，画域是「原点中心、y 轴向上」，
 *    两者只差半格平移，**不翻转 y**。#1470 初版写成 `H/2 - y`（当屏幕坐标了），结果整张
 *    世界地图上下镜像 —— 管理端摆在上方的图，客户端画在下方（2026-11-30 用户报「相反」）。
 * B. **曲线控制点** = 中点 + 左手法线 × curve；端点交换时服务端把 curve 取负，两边口径要对上
 *    （否则同一条线换个方向连，弧会翻到另一侧）。
 *
 * 断言的是**几何关系**（角点映射 / 法线方向 / 首尾点 / 弧长），不是具体坐标数值 ——
 * 数值随运营摆位变，关系不会。
 */
"use strict";

const path = require("node:path");
const { prepare, check, finish, fail } = require("./lib/configs-sandbox.cjs");

/** 浮点比较（几何断言不追求位精确） */
function near(actual, expected, eps = 1e-6) {
  return Math.abs(actual - expected) <= eps;
}

function main() {
  let outDir;
  try {
    outDir = prepare("olua-worldmap-geometry", [
      "configs/layout/worldMap.ts",
      "ui/utils/layout/worldMapCurve.ts",
    ]);
  } catch (error) {
    fail(String(error.message ?? error));
    return;
  }
  const { toAreaPoint, worldMapView } = require(path.join(outDir, "configs/layout/worldMap.js"));
  const { edgeControlPoint, sampleQuadratic, dashSegments, polylineLength } = require(
    path.join(outDir, "ui/utils/layout/worldMapCurve.js"),
  );
  const W = worldMapView.width;
  const H = worldMapView.height;

  //#region A. 快照坐标 → 画域：平移半格，不翻转

  console.log("\n— A. 快照 → 画域（不翻转 y） —");

  const center = toAreaPoint(W / 2, H / 2);
  check(near(center.x, 0) && near(center.y, 0), "画布中心 → 画域原点", `实际 (${center.x}, ${center.y})`);

  // 快照左上角 = (0, H)（y 向上，左上角是 y 的最大值）→ 画域应是左上方
  const topLeft = toAreaPoint(0, H);
  check(near(topLeft.x, -W / 2) && near(topLeft.y, H / 2), "快照左上角 (0, H) → 画域左上 (-W/2, +H/2)",
    `实际 (${topLeft.x}, ${topLeft.y})`,
  );

  // 快照右下角 = (W, 0) → 画域右下方
  const bottomRight = toAreaPoint(W, 0);
  check(near(bottomRight.x, W / 2) && near(bottomRight.y, -H / 2), "快照右下角 (W, 0) → 画域右下 (+W/2, -H/2)",
    `实际 (${bottomRight.x}, ${bottomRight.y})`,
  );

  // 方向关系：快照 y 越大 → 画域 y 越大（同一侧）。这是「不镜像」的本质断言。
  const low = toAreaPoint(100, 100);
  const high = toAreaPoint(100, 500);
  check(high.y > low.y, "快照 y 越大 → 画域 y 越大（同向，不镜像）", `y=100 → ${low.y}，y=500 → ${high.y}`);

  // 反证：写成 H/2 - y 时上面的方向断言必然不成立（把旧公式算一遍）
  const flippedHigh = H / 2 - 500;
  const flippedLow = H / 2 - 100;
  check(flippedHigh < flippedLow, "反证：旧公式 H/2 - y 会让「y 越大越靠上」翻转", `${flippedHigh} < ${flippedLow}`);

  //#endregion

  //#region B. 曲线控制点

  console.log("\n— B. 曲线控制点（中点 + 左手法线 × curve） —");

  const a = { x: 0, y: 0 };
  const b = { x: 100, y: 0 };

  const straight = edgeControlPoint(a, b, 0);
  check(near(straight.x, 50) && near(straight.y, 0), "curve = 0 → 控制点落在中点（退化成直线）", `实际 (${straight.x}, ${straight.y})`);

  const up = edgeControlPoint(a, b, 30);
  check(near(up.x, 50) && near(up.y, 30), "a 在左 b 在右、curve > 0 → 控制点在中点正上方（左手法线）", `实际 (${up.x}, ${up.y})`);

  const down = edgeControlPoint(a, b, -30);
  check(near(down.x, 50) && near(down.y, -30), "curve < 0 → 控制点在另一侧", `实际 (${down.x}, ${down.y})`);

  // 端点交换 + curve 取负（服务端 normalizeEdge 的做法）= 同一条视觉曲线
  const swapped = edgeControlPoint(b, a, -30);
  check(near(swapped.x, up.x) && near(swapped.y, up.y), "端点交换且 curve 取负 → 控制点相同（服务端归一化口径）",
    `交换后 (${swapped.x}, ${swapped.y}) vs 原 (${up.x}, ${up.y})`,
  );

  // 反证：交换端点但 curve 不取负，控制点会翻到另一侧
  const wrongSwap = edgeControlPoint(b, a, 30);
  check(!near(wrongSwap.y, up.y), "反证：交换端点却不翻 curve → 控制点跑到另一侧", `实际 y=${wrongSwap.y}`);

  const degenerate = edgeControlPoint({ x: 5, y: 5 }, { x: 5, y: 5 }, 50);
  check(Number.isFinite(degenerate.x) && Number.isFinite(degenerate.y) && near(degenerate.x, 5) && near(degenerate.y, 5), "两端重合 → 控制点退回中点（不产生 NaN）",
    `实际 (${degenerate.x}, ${degenerate.y})`,
  );

  //#endregion

  //#region C. 曲线采样

  console.log("\n— C. 曲线采样 —");

  const ctrl = edgeControlPoint(a, b, 60);
  const samples = sampleQuadratic(a, ctrl, b, 6);
  check(samples.length >= 2, "采样点数 ≥ 2（含首尾）", `实际 ${samples.length}`);
  check(near(samples[0].x, a.x) && near(samples[0].y, a.y) && near(samples[samples.length - 1].x, b.x) && near(samples[samples.length - 1].y, b.y), "首尾点 = 曲线端点",
    `首 ${samples[0].x},${samples[0].y} 尾 ${samples[samples.length - 1].x},${samples[samples.length - 1].y}`,
  );

  const straightSamples = sampleQuadratic(a, { x: 50, y: 0 }, b, 6);
  check(straightSamples.every((point) => near(point.y, 0, 1e-9)), "控制点在中点上时，所有采样点都在直线上（y ≈ 0）",
    `最大偏离 ${Math.max(...straightSamples.map((point) => Math.abs(point.y)))}`,
  );

  const curvedLength = polylineLength(samples);
  const straightLength = polylineLength(straightSamples);
  check(curvedLength > straightLength, "有弧度时弧长 > 直线长度", `${curvedLength} vs ${straightLength}`);

  //#endregion

  //#region D. 虚线沿曲线切段

  console.log("\n— D. 虚线沿曲线按弧长切段 —");

  const segs = dashSegments(straightSamples, 10, 10);
  check(segs.length === 5, "直线 100 长、dash 10 / gap 10 → 5 段", `实际 ${segs.length}`);
  check(near(segs[0][0].x, a.x) && near(segs[0][0].y, a.y), "第一段起点 = 线首");
  check(near(segs[0][1].x, 10), "第一段终点 = 走过 dash（10）", `实际 x=${segs[0][1].x}`);

  const curvedSegs = dashSegments(samples, 10, 10);
  const tooLong = curvedSegs.filter(([from, to]) => Math.hypot(to.x - from.x, to.y - from.y) > 10 + 1e-6);
  check(tooLong.length === 0, "曲线上每一段长度都 ≤ dash（不跨过弧顶）",
    `超长段 ${tooLong.length} 个`,
  );
  check(curvedSegs.length > segs.length, "曲线上段数 > 直线段数（弧长更长，同样 dash 切出更多段）",
    `曲线 ${curvedSegs.length} vs 直线 ${segs.length}`,
  );

  const solidAsOne = dashSegments(samples, 0, 0);
  check(solidAsOne.length === 1, "dash = 0 → 整条线一段（实线口径）", `实际 ${solidAsOne.length}`);

  //#endregion

  finish("世界地图几何守点全部通过");
}

main();
