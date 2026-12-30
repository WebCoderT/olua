/**
 * 装备素材根的纯函数单测（#1594，2026-12-30 武器与衣服统一「一套一目录」新布局；内观一律静态单图）
 *
 * 跑法：`node --experimental-strip-types tools/test-equipment-asset-root.ts`
 * （也由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 为什么值得焊：这个映射错一格是**静默**的 —— 装备编辑页的动画选择器按
 * `rootDir` + 第一段（新布局再锁 `leafName`）切「一套」，根写错了不是报错，
 * 而是弹一句「这个目录下没有动画资源」，运营以为素材没放对（#1594 就是这么来的）。
 */
import assert from "node:assert/strict";

import { equipmentAssetField, equipmentAssetRoot } from "../admin/src/pages/equipmentAssetRoot.ts";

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

console.log("equipmentAssetRoot / equipmentAssetField");

ok("武器根仍是 equipment/weapons，但格式与衣服完全一致（一套一目录 + 固定文件名）", () => {
  assert.equal(equipmentAssetRoot("weapon"), "equipment/weapons");
  for (const kind of ["icon", "in", "out"] as const) {
    assert.deepEqual(equipmentAssetField("weapon", kind), {
      rootDir: "equipment/weapons",
      leafName: kind,
      placeholder: `equipment/weapons/0000002/${kind}`,
    });
  }
});

ok("衣服与其它部位共用 clothes 树，按套装目录 + 固定文件名", () => {
  for (const slot of [
    "cloth",
    "necklace",
    "ring",
    "helmet",
    "belt",
    "wristband",
    "shoes",
    "accessories",
    "jewelry_box",
    "other2",
  ]) {
    assert.equal(equipmentAssetRoot(slot), "equipment/clothes", `slot=${slot}`);
    for (const kind of ["icon", "in", "out"] as const) {
      assert.deepEqual(equipmentAssetField(slot, kind), {
        rootDir: "equipment/clothes",
        leafName: kind,
        placeholder: `equipment/clothes/0000002/${kind}`,
      });
    }
  }
});

ok("空串（部位还没选 / 数据异常）退回 clothes，不抛错", () => {
  assert.equal(equipmentAssetRoot(""), "equipment/clothes");
  assert.equal(equipmentAssetField("", "out").leafName, "out");
});

ok("客户端现存新衣服的三条路径与字段口径一致", () => {
  const set = "0000002";
  for (const kind of ["icon", "in", "out"] as const) {
    const field = equipmentAssetField("cloth", kind);
    assert.equal(`${field.rootDir}/${set}/${field.leafName}`, `equipment/clothes/${set}/${kind}`);
  }
});

console.log(`\n${passed} 条通过`);
