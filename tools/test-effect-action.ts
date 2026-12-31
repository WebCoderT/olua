/**
 * 特效「动作分组」预览（#1731）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-effect-action.ts`
 * （由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 现场：技能特效记录里配了 `action = loop`（#1726），挂点工作台预览已经只播那一组，
 * 但**列表卡片**还是整包播 —— 多动作图集（`casting` / `loop` / `track`）按帧号串起来，
 * 运营在卡片里看到的东西不是这条记录在游戏里实际播的。这类错**不会报错**：只是
 * 看起来「这条特效怎么动作怪怪的」，最容易当成素材本身有问题。
 *
 * 两段：
 *
 * 1. **纯函数**（`admin/src/components/effectAction.ts`）：分组怎么认、按组怎么筛、
 *    扫不到怎么回落。「列出」与「过滤」必须同一判据，否则下拉里能选的组、
 *    选中后筛不出帧（或反过来）。
 * 2. **源码守点**：卡片 / 工作台 / 播放器三处都得把 action 传到底 —— 漏一处就是
 *    那一条路径继续串帧，而且肉眼很难发现。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DIRECTIONAL_EFFECT_ACTION, actionOfFrame, atlasActionsOf, framesOfAction } from "../admin/src/components/effectAction.ts";

// Windows 下 import.meta.url.pathname 带前导斜杠会拼出 C://C://...，用 fileURLToPath 才是本机真实路径
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

/** 冒充一份 `2004` 图集的帧名（真实素材是 `2004/casting/00000.png` 这种三层） */
function framesOf2004() {
  return [
    { key: "2004/casting/00000.png" },
    { key: "2004/casting/00001.png" },
    { key: "2004/loop/00000.png" },
    { key: "2004/loop/00001.png" },
    { key: "2004/loop/00002.png" },
    { key: "2004/track/00000.png" },
    { key: "2004/2004/00000.png" },
    { key: "2004/00000.png" },
  ];
}

console.log("actionOfFrame");

ok("三层帧名取倒数第二段", () => {
  assert.equal(actionOfFrame("2004/casting/00000.png", "2004"), "casting");
  assert.equal(actionOfFrame("2004/loop/00031.png", "2004"), "loop");
  assert.equal(actionOfFrame("effect/status/2004/loop/00000.png", "2004"), "loop", "带目录前缀也只看最后两段");
});

ok("没有分组层不算动作（存量图集 `1002/00000.png`）", () => {
  assert.equal(actionOfFrame("1002/00000.png", "1002"), "");
  assert.equal(actionOfFrame("00000.png", "1002"), "");
});

ok("图集基名那一层不算动作（`1002/1002/0000.png` 是目录习惯不是动作）", () => {
  assert.equal(actionOfFrame("1002/1002/0000.png", "1002"), "");
  assert.equal(actionOfFrame("2004/2004/00000.png", "2004"), "");
});

console.log("\natlasActionsOf");

ok("列出真实分组，升序，排除基名层与无分组帧", () => {
  assert.deepEqual(atlasActionsOf(framesOf2004(), "effect/status/2004@0"), ["casting", "loop", "track"]);
});

ok("单页图集名带 @1 也按基名判（`2004@1` 的帧仍是 `2004/loop/...`）", () => {
  assert.deepEqual(atlasActionsOf(framesOf2004(), "effect/status/2004@1"), ["casting", "loop", "track"]);
});

ok("完全没有分组层 → 空数组（页面下拉只显示「整包」）", () => {
  assert.deepEqual(atlasActionsOf([{ key: "1002/00000.png" }, { key: "1002/00001.png" }], "1002"), []);
});

ok("8 方向帧组齐备时额外列出 directional（按施法方向自动切帧）", () => {
  const frames = Array.from({ length: 8 }, (_, d) =>
    Array.from({ length: 4 }, (_, f) => ({ key: `72016_1/d${d}/${String(f).padStart(5, "0")}.png` })),
  ).flat();
  assert.deepEqual(atlasActionsOf(frames, "effect/skill/72016_1"), [
    DIRECTIONAL_EFFECT_ACTION,
    "d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7",
  ]);
});

console.log("\nframesOfAction");

ok("空串 / 只有空白 = 整包，原样全给", () => {
  const frames = framesOf2004();
  assert.equal(framesOfAction(frames, "").length, frames.length);
  assert.equal(framesOfAction(frames, "   ").length, frames.length);
});

ok("只留指定分组，组内顺序不变", () => {
  const picked = framesOfAction(framesOf2004(), "loop");
  assert.deepEqual(
    picked.map((frame) => frame.key),
    ["2004/loop/00000.png", "2004/loop/00001.png", "2004/loop/00002.png"],
  );
});

ok("按「整段」命中：casting 不吃 casting2", () => {
  const frames = [{ key: "2004/casting/00000.png" }, { key: "2004/casting2/00000.png" }];
  assert.deepEqual(
    framesOfAction(frames, "casting").map((frame) => frame.key),
    ["2004/casting/00000.png"],
  );
});

ok("扫不到该分组回落整包（配置写坏 / 素材换了分组名 → 不该变成「没特效」）", () => {
  const frames = framesOf2004();
  assert.equal(framesOfAction(frames, "nonexistent").length, frames.length);
  assert.equal(framesOfAction(frames, "Loop").length, frames.length, "分组名区分大小写，写错就回落");
});

ok("directional 按选中方向取 d0..d7，缺省取 d0，不把 8 个方向串播", () => {
  const frames = Array.from({ length: 8 }, (_, d) =>
    Array.from({ length: 4 }, (_, f) => ({ key: `72016_1/d${d}/${String(f).padStart(5, "0")}.png` })),
  ).flat();
  for (let d = 0; d < 8; d++) {
    assert.deepEqual(
      framesOfAction(frames, DIRECTIONAL_EFFECT_ACTION, d).map((frame) => frame.key),
      Array.from({ length: 4 }, (_, f) => `72016_1/d${d}/${String(f).padStart(5, "0")}.png`),
    );
  }
  assert.equal(framesOfAction(frames, DIRECTIONAL_EFFECT_ACTION).length, 4, "没有方向上下文时默认 d0");
  assert.equal(framesOfAction(frames, DIRECTIONAL_EFFECT_ACTION, 99).length, 4, "越界方向钳到 d7");
});

ok("返回新数组，不改入参、不与调用方共享引用", () => {
  const frames = framesOf2004();
  const before = frames.map((frame) => frame.key);
  const picked = framesOfAction(frames, "loop");
  picked.pop();
  assert.deepEqual(frames.map((frame) => frame.key), before);
  assert.notEqual(framesOfAction(frames, ""), frames);
});

console.log("\n源码守点：action 一路传到底");

function sourceOf(relative: string): string {
  return fs.readFileSync(path.join(ROOT, relative), "utf8");
}

ok("FrameAnimation 走同一份判据，缓存键带 action", () => {
  const source = sourceOf("admin/src/components/FrameAnimation.tsx");
  assert.ok(source.includes("framesOfAction(prefixed, action)"), "取帧必须经过 effectAction.framesOfAction");
  assert.ok(!source.includes("/${action}/"), "别在播放器里再写一份 `/<action>/` 判据 —— 两份判据迟早分叉");
  assert.ok(
    source.includes("${base}#${framePrefix}#${action}"),
    "缓存键带 action：同一图集的「整包」与「loop」两条记录不能共用一份帧",
  );
  assert.ok(/action\?: string;/.test(source), "FrameAnimation 的 props 要有 action");
  assert.ok(source.includes("action={action}"), "灯箱大图也要按同一分组播（点开发现和卡片不一样 = 更难查）");
  assert.ok(
    source.includes("[atlas, size, frameRate, frameMs, framePrefix, action, smooth, mounted, still]"),
    "action 变化要重新取帧（改完保存，卡片要立刻换）",
  );
});

ok("技能特效列表卡片把记录里的 action 传给播放器", () => {
  const source = sourceOf("admin/src/pages/EffectsPage.tsx");
  const line = source
    .split("\n")
    .find((text) => text.includes("preview={<FrameAnimation atlas={item.resource}"));
  assert.ok(line, "卡片 preview 的写法变了（本断言读不到）");
  assert.ok(line!.includes("action={item.action"), "卡片缩略图不传 action = 多动作图集还是整包串帧（#1731 的现场）");
});

ok("工作台与卡片用同一份判据，且工作台把当前方向传下去", () => {
  const source = sourceOf("admin/src/components/EffectWorkbench.tsx");
  assert.ok(source.includes("framesOfAction(loaded.frames, action, direction)"), "工作台传 direction 给 effectAction.framesOfAction");
  assert.ok(/\[atlas, action, direction\]/.test(source), "切方向要重新取对应方向那一组帧");
  assert.ok(/\[replayToken, reference, direction\]/.test(source), "切方向要从对应方向第 0 帧起播");
  assert.ok(!source.includes("/${action}/"), "工作台别留第二份判据");
});

console.log(`\n✓ ${passed} 项通过`);
