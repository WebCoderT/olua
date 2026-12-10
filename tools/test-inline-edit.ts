/**
 * 怪物列表行内编辑的纯逻辑单测（#2069）
 *
 * 跑法：`node --experimental-strip-types tools/test-inline-edit.ts`
 *
 * 两件事最容易**静默**回归，所以单独测：
 *
 * 1. `createEditSession()` 的「同一轮只结算一次」—— 它挡的是「按 Esc 取消，input 一卸载
 *    浏览器补派 blur，结果写进了库」。这个 bug 只在真实浏览器里出现，手测很难稳定复现。
 * 2. `rangeText()` 的展示口径 —— 两头相等时写单值，写错的表现是列表里满屏 `10~10`。
 */

import assert from "node:assert/strict";

import { createEditSession, rangeText, toCount } from "../admin/src/components/monster/inline-edit.ts";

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

ok("Enter 之后的那次 blur 不许再提交一次", () => {
  const session = createEditSession();
  session.begin();
  assert.equal(session.claim(), true, "第一下（Enter）应该放行");
  assert.equal(session.claim(), false, "紧接着的 blur 必须被吞掉");
});

ok("Esc 取消后 blur 也不许翻成保存", () => {
  const session = createEditSession();
  session.begin();
  // Esc 走的是 save=false，它和 Enter 共用同一个 claim，所以这里只校验「只放行一次」
  assert.equal(session.claim(), true);
  assert.equal(session.claim(), false);
});

ok("双击开下一轮编辑，闸门重新放行", () => {
  const session = createEditSession();
  session.begin();
  assert.equal(session.claim(), true);
  session.begin();
  assert.equal(session.claim(), true, "新的一轮必须能再提交");
});

ok("没 begin 也不会无限放行", () => {
  const session = createEditSession();
  assert.equal(session.claim(), true);
  assert.equal(session.claim(), false);
});

ok("区间展示：固定值只写一个数", () => {
  assert.equal(rangeText({ min: 12, max: 12 }), "12");
  assert.equal(rangeText({ min: 0, max: 0 }), "0");
});

ok("区间展示：真区间写 min~max（不排序、不改值）", () => {
  assert.equal(rangeText({ min: 12, max: 20 }), "12~20");
  assert.equal(rangeText({ min: 0, max: 7 }), "0~7");
});

ok("输入收成非负整数", () => {
  assert.equal(toCount("12"), 12);
  assert.equal(toCount(""), 0, "空串 → 0（别落成 NaN）");
  assert.equal(toCount("-5"), 0, "负数 → 0");
  assert.equal(toCount("12.9"), 12, "小数向下取整");
  assert.equal(toCount("abc"), 0);
});

console.log(`\n✓ ${passed} 项通过`);
