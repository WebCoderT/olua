/**
 * 裸模对齐几何（#1656）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-role-align-geometry.ts`
 *
 * 守的是「**库里已保存的值 → 预览参考物**」这条合并链，它错起来全是静默的：
 *
 * 1. 该用库里的值却回了出厂值 —— 裸模整体偏十几像素，运营把特效拖到位，进游戏歪；
 * 2. 8 项没补满 —— 缺的那几个方向裸模会从画面里消失（或全堆在原点）；
 * 3. `outScale` 当成 0 —— 裸模缩成看不见的一点，看着像「素材没加载」；
 * 4. `-0` 没归零 —— 数值上等于 0，`Object.is` 却不等，把断言红在一个看不见的符号上。
 */

import assert from "node:assert/strict";

import {
  ROLE_ALIGN_DIRECTIONS,
  normalizeRoleAlignPositions,
  pickRoleAlign,
} from "../admin/src/components/roleAlignGeometry.ts";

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

/** 客户端 role.ts 的 BOY 出厂值（真实数据，别用 0 填充 —— 那样「回退错项」看不出来） */
const BOY_FALLBACK = [
  [1, 31],
  [-0.5, 31],
  [-1.5, 31],
  [0.5, 30],
  [0, 31],
  [-1.5, 32],
  [-1, 32],
  [1.5, 31],
] as const;

console.log("pickRoleAlign");

ok("库里没有这一行 = 没调过：8 项全是出厂值，adjusted 为 false", () => {
  const geometry = pickRoleAlign(null, BOY_FALLBACK);
  assert.equal(geometry.adjusted, false);
  assert.equal(geometry.outScale, 1);
  assert.equal(geometry.positions.length, ROLE_ALIGN_DIRECTIONS);
  assert.deepEqual(geometry.positions, BOY_FALLBACK.map((point) => [point[0], point[1]]));
});

ok("库里有行：位置与缩放都取库里的，adjusted 为 true", () => {
  const geometry = pickRoleAlign(
    {
      outScale: 1.25,
      outPositions: Array.from({ length: 8 }, () => ({ x: 16, y: 31 })),
    },
    BOY_FALLBACK,
  );
  assert.equal(geometry.adjusted, true);
  assert.equal(geometry.outScale, 1.25);
  assert.deepEqual(geometry.positions, Array.from({ length: 8 }, () => [16, 31]));
});

ok("只有 4 个方向：缺的逐项回退出厂值，不整份丢弃", () => {
  const geometry = pickRoleAlign(
    { outScale: 1, outPositions: [0, 1, 2, 3].map((index) => ({ x: 40 + index, y: 50 })) },
    BOY_FALLBACK,
  );
  assert.deepEqual(
    geometry.positions.map((point) => [...point]),
    [
      [40, 50],
      [41, 50],
      [42, 50],
      [43, 50],
      [0, 31],
      [-1.5, 32],
      [-1, 32],
      [1.5, 31],
    ],
  );
});

ok("坏点（null / 缺字段 / NaN / 非数字串）逐项回退出厂值", () => {
  const geometry = pickRoleAlign(
    { outScale: 1, outPositions: [null, { x: 5 }, { x: "x", y: 1 }, { x: Number.NaN, y: 0 }] },
    BOY_FALLBACK,
  );
  assert.deepEqual(geometry.positions.slice(0, 4), [
    [1, 31],
    [-0.5, 31],
    [-1.5, 31],
    [0.5, 30],
  ]);
});

ok("数字字符串照收（手工改库常见）：\"16\" 当 16", () => {
  const geometry = pickRoleAlign({ outScale: 1, outPositions: [{ x: "16", y: "31" }] }, BOY_FALLBACK);
  assert.deepEqual([...geometry.positions[0]], [16, 31]);
});

ok("outScale 非法（0 / 负数 / NaN / 非数字）：回落到 1，不是 0", () => {
  for (const outScale of [0, -2, Number.NaN, "big", undefined]) {
    assert.equal(pickRoleAlign({ outScale, outPositions: [] }, BOY_FALLBACK).outScale, 1, String(outScale));
  }
});

ok("两位小数且 -0 归零：-0.004 → 0（不是 -0）", () => {
  const geometry = pickRoleAlign({ outScale: 1, outPositions: [{ x: -0.004, y: 30.006 }] }, BOY_FALLBACK);
  assert.equal(Object.is(geometry.positions[0][0], -0), false);
  assert.equal(geometry.positions[0][0], 0);
  assert.equal(geometry.positions[0][1], 30.01);
});

console.log("normalizeRoleAlignPositions");

ok("出厂值本身不足 8 项：缺的方向补 [0, 0]，长度仍为 8", () => {
  const positions = normalizeRoleAlignPositions(null, [
    [1, 31],
    [2, 31],
  ]);
  assert.equal(positions.length, ROLE_ALIGN_DIRECTIONS);
  assert.deepEqual([...positions[7]], [0, 0]);
});

ok("库里多给了方向：只取前 8 个（下标顺序是方向，多出来的没有语义）", () => {
  const positions = normalizeRoleAlignPositions(
    Array.from({ length: 12 }, (_, index) => ({ x: index, y: 0 })),
    BOY_FALLBACK,
  );
  assert.equal(positions.length, ROLE_ALIGN_DIRECTIONS);
  assert.deepEqual([...positions[7]], [7, 0]);
});

console.log(`\n${passed} 条全部通过`);
