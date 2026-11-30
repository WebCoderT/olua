/**
 * 特效挂点（#1652）的单测
 *
 * 跑法：`node --experimental-strip-types tools/test-effect-placement.ts`
 *
 * 两段，对应两个**会安静出错**的地方：
 *
 * 1. **取值范围**（`server/src/common/constants/effect-placement.ts`）：管理端拿它做前端拦截、
 *    服务端 DTO 拿它做权威校验。两处口径不一致的症状是「页面能存、接口 400」或者反过来
 *    「接口收了、页面渲染不出来」。
 * 2. **原画布几何**（`admin/src/components/effectFrameGeometry.ts`）：工作台按它把特效摆到
 *    人物脚底。算错的症状是**画面上看不出对错** —— 运营拖到「盾罩住胸口」，进游戏却飘在头顶，
 *    而且不会报错。所以这里直接拿三套真实 plist 的字段值当输入断言。
 */

import assert from "node:assert/strict";

import {
  EFFECT_PLACEMENT_LIMITS,
  effectPlacementProblem,
  normalizeEffectPlacement,
  roundEffectPlacement,
} from "../server/src/common/constants/effect-placement.ts";
import { APPEARANCE_EFFECT_LIMITS } from "../server/src/common/constants/equipment-appearance.ts";
import { frameGeometry } from "../admin/src/components/effectFrameGeometry.ts";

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

console.log("EFFECT_PLACEMENT_LIMITS");

ok("与外观显示效果同一套限界（两处写岔会出现「外观能拖 2000、技能只能拖 1000」）", () => {
  assert.deepEqual(EFFECT_PLACEMENT_LIMITS, APPEARANCE_EFFECT_LIMITS);
});

console.log("effectPlacementProblem");

ok("合法值：0 / 0 / 1 与边界值（±2000、0.1、10）都放行", () => {
  assert.equal(effectPlacementProblem({ x: 0, y: 0, scale: 1 }), null);
  assert.equal(effectPlacementProblem({ x: -2000, y: 2000, scale: 0.1 }), null);
  assert.equal(effectPlacementProblem({ x: 2000, y: -2000, scale: 10 }), null);
});

ok("不是对象：直接说不像挂点（不是「用默认值」）", () => {
  assert.notEqual(effectPlacementProblem(null), null);
  assert.notEqual(effectPlacementProblem("1,2,3"), null);
  assert.notEqual(effectPlacementProblem(undefined), null);
});

ok("越界：x / y 超出 ±2000、scale 出 [0.1, 10] 都要拦", () => {
  assert.match(String(effectPlacementProblem({ x: 2001, y: 0, scale: 1 })), /水平偏移/);
  assert.match(String(effectPlacementProblem({ x: 0, y: -2000.5, scale: 1 })), /垂直偏移/);
  assert.match(String(effectPlacementProblem({ x: 0, y: 0, scale: 10.1 })), /缩放/);
  assert.match(String(effectPlacementProblem({ x: 0, y: 0, scale: 0 })), /缩放/);
});

ok("缺字段 / NaN / 非数字：一律拒（静默补 0 会把刚拖好的位置抹掉）", () => {
  assert.notEqual(effectPlacementProblem({ x: 0, y: 0 }), null);
  assert.notEqual(effectPlacementProblem({ x: Number.NaN, y: 0, scale: 1 }), null);
  assert.notEqual(effectPlacementProblem({ x: "abc", y: 0, scale: 1 }), null);
});

ok("数字字符串照样认（管理端 input 传上来的就是字符串）", () => {
  assert.equal(effectPlacementProblem({ x: "12.5", y: "-3", scale: "1.5" }), null);
});

console.log("normalizeEffectPlacement / roundEffectPlacement");

ok("归一化保留两位小数（防浮点尾巴进库）", () => {
  assert.deepEqual(normalizeEffectPlacement({ x: 12.3456, y: -0.444, scale: 1.2349 }), { x: 12.35, y: -0.44, scale: 1.23 });
});

ok("整数与 0 原样保留（不能被 `|| 1` 之类的兜底改掉）", () => {
  assert.equal(roundEffectPlacement(0), 0);
  assert.equal(roundEffectPlacement(-7), -7);
  assert.equal(roundEffectPlacement(0.005), 0.01);
});

console.log("frameGeometry（三套 plist 方言）");

ok("format 3：effect/skill/1002@0 首帧 → 原画布 800×700，内容在 (-398.5, +348.5)", () => {
  // 真实字段：frame {{1,495},{3,3}} / sourceColorRect {{0,0},{3,3}} / offset {-398.5,348.5}
  const geometry = frameGeometry({ w: 3, h: 3, colorRect: [0, 0, 3, 3], offset: [-398.5, 348.5] });
  assert.deepEqual(geometry, { ow: 800, oh: 700, cx: -398.5, cy: 348.5 });
});

ok("format 3：effect/status/2004@0 首帧 → 原画布 400×400，内容在画布中心上方 98px", () => {
  // 真实字段：frame {{1,651},{96,62}} / sourceColorRect {{152,71},{96,62}} / offset {0,98}
  // offset.y = 98 = 内容中心比画布中心高 98（与推导出的 cy 必须一致 —— 这就是反解公式的自证）
  const geometry = frameGeometry({ w: 96, h: 62, colorRect: [152, 71, 96, 62], offset: [0, 98] });
  assert.deepEqual(geometry, { ow: 400, oh: 400, cx: 0, cy: 98 });
});

ok("format 2：spriteSourceSize 带位置 + sourceSize 给画布 → 换算成「相对画布中心」", () => {
  // {{44,26},{60,72}} 在 150×132 的画布里
  const geometry = frameGeometry({ w: 60, h: 72, sourceRect: [44, 26, 60, 72], sourceSize: [150, 132] });
  assert.deepEqual(geometry, { ow: 150, oh: 132, cx: -1, cy: 4 });
});

ok("format 2 缺 sourceSize：只能按内容尺寸兜底（cx/cy = 0，不瞎猜画布）", () => {
  const geometry = frameGeometry({ w: 60, h: 72, sourceRect: [44, 26, 60, 72] });
  assert.deepEqual(geometry, { ow: 60, oh: 72, cx: 0, cy: 0 });
});

ok("TexturePacker 老格式：spriteSize + spriteOffset + 2 数 spriteSourceSize → 与 format 2 同解", () => {
  // 裸模 role/boy/stand 的真实字段：spriteSize {60,72} / spriteOffset {-1,4} / spriteSourceSize {150,132}
  const geometry = frameGeometry({ w: 60, h: 72, sourceRect: [150, 132], spriteOffset: [-1, 4] });
  assert.deepEqual(geometry, { ow: 150, oh: 132, cx: -1, cy: 4 });
});

ok("内容正好铺满画布 → 偏移 0（客户端缺省 0 / 0 / 1 的「什么都不挪」）", () => {
  const geometry = frameGeometry({ w: 64, h: 64, sourceRect: [0, 0, 64, 64] });
  assert.deepEqual(geometry, { ow: 64, oh: 64, cx: 0, cy: 0 });
});

ok("推不出原画布 → null（调用方跳过这一帧，而不是按 0 摆）", () => {
  assert.equal(frameGeometry({ w: 60, h: 72 }), null);
  assert.equal(frameGeometry({ w: 0, h: 72, sourceSize: [100, 100] }), null);
});

ok("反解出的画布比内容还小（导出工具的怪值）→ 兜到内容尺寸，不产生负宽高", () => {
  const geometry = frameGeometry({ w: 100, h: 100, colorRect: [0, 0, 100, 100], offset: [0, 0] });
  assert.deepEqual(geometry, { ow: 100, oh: 100, cx: 0, cy: 0 });
});

console.log(`\n✓ ${passed} 项通过`);
