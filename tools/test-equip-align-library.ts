/**
 * 对齐工作台的「装备行 → 条目」映射单测（#1614）
 *
 * 跑法：`node --experimental-strip-types tools/test-equip-align-library.ts`
 * （也由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 为什么值得焊：这一层是「数据库里的装备能不能出现在工作台上」的唯一通道。
 * 字段接错是**静默**的 —— 页面照样渲染，只是拿内观图集当外观图集、或者把 `{x,y}` 当成
 * `[x,y]`（`normalizePositions` 会给 8 个 `[0,0]`，看起来就是「所有装备都调好了」）。
 * 反证：把 `out` 改成 `row.inAtlas`，第 1 条立刻红。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import type { AlignEquipmentRow } from "../admin/src/pages/equipAlign/equipment-map.ts";
import { ALIGN_SLOTS, toLibraryEquipment } from "../admin/src/pages/equipAlign/equipment-map.ts";
import { pointToNormalized, pointsToWorkbench } from "../admin/src/pages/equipAlignIn/points.ts";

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

/** 一件「字段全不一样」的样本：任何一处接错都能看出来 */
const ROW: AlignEquipmentRow = {
  id: "clothes_00001",
  slot: "cloth",
  label: "新手衣服",
  outAtlas: "equipment/clothes/out/031",
  inAtlas: "equipment/clothes/in/031",
  outScale: 1.25,
  outPositions: [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ],
  inScaleX: 1.3,
  inScaleY: 0.8,
  inPosX: -72.5,
  inPosY: 48,
};

console.log("equipAlign 装备清单映射");

ok("外观图集进 out 与 atlas，内观图集进 in（三个字段不串）", () => {
  const item = toLibraryEquipment(ROW);
  assert.equal(item.out, "equipment/clothes/out/031");
  assert.equal(item.atlas, "equipment/clothes/out/031");
  assert.equal(item.in, "equipment/clothes/in/031");
});

ok("id / 名称 / 部位原样透传", () => {
  const item = toLibraryEquipment(ROW);
  assert.equal(item.key, "clothes_00001");
  assert.equal(item.label, "新手衣服");
  assert.equal(item.slot, "cloth");
});

ok("outPositions 从 {x,y} 转成 [x,y]，顺序不变", () => {
  const item = toLibraryEquipment(ROW);
  assert.deepEqual(item.outPositions, [
    [1, 2],
    [3, 4],
  ]);
});

ok("outPositions 缺省是空数组（8 项长度由页面的 normalizePositions 补，不在这里）", () => {
  const item = toLibraryEquipment({ ...ROW, outPositions: undefined as unknown as AlignEquipmentRow["outPositions"] });
  assert.deepEqual(item.outPositions, []);
});

ok("内观缩放 / 位置按列拆开（x 与 y 不互换）", () => {
  const item = toLibraryEquipment(ROW);
  assert.deepEqual(item.inScale, [1.3, 0.8]);
  assert.deepEqual(item.inPosition, [-72.5, 48]);
});

ok("缩放 0 / 负数兜底成 1（乘 0 会让整张图消失）", () => {
  const item = toLibraryEquipment({ ...ROW, outScale: 0, inScaleX: -2, inScaleY: 0 });
  assert.equal(item.outScale, 1);
  assert.deepEqual(item.inScale, [1, 1]);
});

ok("正常缩放原样保留", () => {
  const item = toLibraryEquipment(ROW);
  assert.equal(item.outScale, 1.25);
});

ok("manual 恒为 false（出厂语义：没手调过；绝对位置由页面按 kind 给 fallback）", () => {
  assert.equal(toLibraryEquipment(ROW).manual, false);
});

ok("只拉 cloth / weapon 两种部位（对齐 id 只认这两个前缀 + role）", () => {
  assert.deepEqual([...ALIGN_SLOTS], ["cloth", "weapon"]);
});

// ---- 内观工作台的 300×310 基准框与底边锚点（与客户端 RoleInfoDialog.prefab 同源）----
const catalog = JSON.parse(readFileSync(path.join(ROOT, "admin/src/data/equip-align.catalog.json"), "utf8")) as {
  inShow: Record<string, unknown> & {
    displayRect: { center: [number, number]; size: [number, number] };
    points: Array<{ name: string; pos: [number, number] }>;
  };
};
const prefab = JSON.parse(
  readFileSync(path.join(ROOT, "client/assets/ui/features/role/RoleInfoDialog.prefab"), "utf8"),
) as Array<Record<string, any>>;
const transformOf = (node: Record<string, any>) =>
  prefab[node._components.find((c: { __id__: number }) => prefab[c.__id__].__type__ === "cc.UITransform").__id__];
const nodeOf = (name: string) => {
  const index = prefab.findIndex((entry) => entry.__type__ === "cc.Node" && entry._name === name);
  assert.ok(index >= 0, `RoleInfoDialog.prefab 找不到 ${name}`);
  return prefab[index];
};
const slot = nodeOf("in_show_slot");
const slotTransform = transformOf(slot);
const slotSize: [number, number] = [slotTransform._contentSize.width, slotTransform._contentSize.height];

ok("内观基准框尺寸与客户端 in_show_slot 一致（300×310），且清单不含背景 / 圆盘", () => {
  assert.deepEqual(slotSize, [300, 310]);
  assert.deepEqual(catalog.inShow.displayRect.size, slotSize);
  assert.deepEqual(catalog.inShow.displayRect.center, [0, 0]);
  assert.deepEqual(Object.keys(catalog.inShow).sort(), ["baseClothKey", "displayRect", "points"]);
});

ok("通用点位默认含手 / 头 / 脚，按显示区归一化存储、换算往返一致", () => {
  const points = catalog.inShow.points;
  assert.deepEqual(
    points.map((point) => point.name),
    ["手", "头", "脚"],
  );
  for (const point of points) {
    assert.ok(Math.abs(point.pos[0]) <= 1 && Math.abs(point.pos[1]) <= 1, `${point.name} 点位应在显示区内`);
  }
  const displayRect = { center: [0, 0] as [number, number], size: [300, 310] as [number, number] };
  const workbench = pointsToWorkbench(displayRect, points);
  assert.deepEqual(workbench[0].pos, [-75, 20.15]);
  assert.deepEqual(workbench[2].pos, [0, -155]);
  for (let i = 0; i < points.length; i += 1) {
    assert.deepEqual(pointToNormalized(displayRect, workbench[i].pos), points[i].pos);
  }
  // 显示区尺寸变化时点位按比例跟随，而不是写死游戏坐标
  const bigger = { center: [10, 5] as [number, number], size: [600, 620] as [number, number] };
  assert.deepEqual(pointsToWorkbench(bigger, points)[2].pos, [10, -305]);
});

ok("客户端内观节点锚点在底边中点 (0.5, 0)，默认位置 = 框底 (0, -155)", () => {
  for (const name of ["cloth_in_show", "weapon_in_show"]) {
    const node = nodeOf(name);
    const transform = transformOf(node);
    assert.deepEqual([transform._anchorPoint.x, transform._anchorPoint.y], [0.5, 0]);
    assert.deepEqual([node._lpos.x, node._lpos.y], [0, -slotSize[1] / 2]);
    // 底边锚点 + (0, 画布高/2) = 节点框中心，默认落点下框中心与 in_show_slot 中心重合
    assert.equal(node._lpos.y + (transform._contentSize.height * 1) / 2, 0);
  }
});

console.log(`\n${passed} 条通过`);
