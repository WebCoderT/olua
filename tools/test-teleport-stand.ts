/**
 * 进门站位默认值的单测（#1649）
 *
 * 跑法：`node --experimental-strip-types tools/test-teleport-stand.ts`
 *
 * 这个函数有**两个调用方**：服务端写入时回落（`map.service.standOf`）与管理端放置弹窗的
 * 预填。算错的后果都很安静 —— 服务端是玩家落点偏移半格、被门的挡位盒推开；管理端是
 * 表单显示 A、保存落库 B（甚至预填到图外直接 400）。所以按几何位置逐段断言。
 */

import assert from "node:assert/strict";

import { defaultTeleportStand } from "../server/src/common/constants/teleport.ts";

const map = { width: 3888, height: 2976 };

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

console.log("defaultTeleportStand");

ok("常规：门下方 48px，x 不变（世界 y 向上为负 → 减 48）", () => {
  assert.deepEqual(defaultTeleportStand({ cx: 1200, cy: -800 }, map), { cx: 1200, cy: -848 });
});

ok("与存量门一致：库里 14 扇门都是 land = (x, y − 48)", () => {
  // 直接从 `map_teleports` 取的真实四行（00000 的前四个门），算法必须复现它们
  const rows = [
    { x: 503.9, y: -980, landX: 503.9, landY: -1028 },
    { x: 2142.6, y: -1333.5, landX: 2142.6, landY: -1381.5 },
    { x: 976.8, y: -1906.6, landX: 976.8, landY: -1954.6 },
    { x: 1104.4, y: -1978.8, landX: 1104.4, landY: -2026.8 },
  ];
  for (const row of rows) {
    assert.deepEqual(defaultTeleportStand({ cx: row.x, cy: row.y }, map), { cx: row.landX, cy: row.landY });
  }
});

ok("贴底边放不下 → 翻到门后 72px（世界 y 增大）", () => {
  // down = -2960 - 48 = -3008 < -2976（越界）→ up = -2960 + 72 = -2888（在界内）
  assert.deepEqual(defaultTeleportStand({ cx: 700, cy: -2960 }, map), { cx: 700, cy: -2888 });
});

ok("整张图都放不下（图比门还矮）→ 退回门坐标，不返回图外的点", () => {
  const tiny = { width: 200, height: 50 };
  // down = -50 - 48 = -98 < -50；up = -50 + 72 = 22 > 0 —— 两段都不行
  assert.deepEqual(defaultTeleportStand({ cx: 30, cy: -50 }, tiny), { cx: 30, cy: -50 });
});

ok("浮点入口按两位小数落库（画布点出来是 1234.5678 这种）", () => {
  const stand = defaultTeleportStand({ cx: 1234.5678, cy: -900.126 }, map);
  assert.deepEqual(stand, { cx: 1234.5678, cy: -948.13 });
  // 三位以上的输入要被截到两位（表里存两位，重画同一个框才逐字节一致）
  assert.equal(Math.round(stand.cy * 100) / 100, stand.cy);
});

ok("边界：down 恰好等于 -height 时仍用门下方（闭区间）", () => {
  // 门放在 cy = -(height - 48) → down = -height，正好贴底边不算越界
  const point = { cx: 10, cy: -(map.height - 48) };
  assert.deepEqual(defaultTeleportStand(point, map), { cx: 10, cy: -map.height });
});

console.log(`\n✓ ${passed} 项通过`);
