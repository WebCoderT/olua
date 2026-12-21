/**
 * 装备素材根的纯函数单测（#1594）
 *
 * 跑法：`node --experimental-strip-types tools/test-equipment-asset-root.ts`
 * （也由 `make admin-test` / `make ci-static` 自动带上）
 *
 * 为什么值得焊：这个映射错一格是**静默**的 —— 装备编辑页的动画选择器按
 * `rootDir + 第一段` 切「一套」，根写错了不是报错，而是弹一句「这个目录下没有动画资源」，
 * 运营以为素材没放对（#1594 就是这么来的：武器放在 `equipment/weapons`，
 * 而三个字段的根写死成 `equipment/clothes`）。
 *
 * 除了映射本身，还用**历史真实路径**反向对一次：映射与它对不上，说明映射写错了。
 * （#1614 之前这份样本来自 `admin/src/data/equip-align.catalog.json` 的出厂清单，
 * 那份清单已删 —— 工作台改读 `equipments` 表，仓库里不再有「全量出厂路径」这种文件。）
 */

import assert from "node:assert/strict";

import { equipmentAssetRoot } from "../admin/src/pages/equipmentAssetRoot.ts";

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

console.log("equipmentAssetRoot");

ok("武器单独一棵树", () => {
  assert.equal(equipmentAssetRoot("weapon"), "equipment/weapons");
});

ok("衣服与其它部位共用 clothes（项链 / 戒指 / 头盔 / 护腿 / 腰带 / 护腕 / 鞋子 / 饰品 / 肩胛 / 其他）", () => {
  for (const slot of [
    "cloth",
    "necklace",
    "ring",
    "helmet",
    "shinguard",
    "belt",
    "wristband",
    "shoes",
    "accessories",
    "scapular",
    "jewelry_box",
    "other2",
  ]) {
    assert.equal(equipmentAssetRoot(slot), "equipment/clothes", `slot=${slot}`);
  }
});

ok("空串（部位还没选 / 数据异常）退回 clothes，不抛错", () => {
  assert.equal(equipmentAssetRoot(""), "equipment/clothes");
});

ok("三个字段的拼法与约定一致（icon / in / out 同根）", () => {
  const weapon = equipmentAssetRoot("weapon");
  assert.equal(`${weapon}/icon`, "equipment/weapons/icon");
  assert.equal(`${weapon}/in`, "equipment/weapons/in");
  assert.equal(`${weapon}/out`, "equipment/weapons/out");
  const cloth = equipmentAssetRoot("cloth");
  assert.equal(`${cloth}/icon`, "equipment/clothes/icon");
  assert.equal(`${cloth}/out`, "equipment/clothes/out");
});

/**
 * 历史真实路径的样本（#1614）
 *
 * 单测不连库：`equipments` 表里现在只有 `clothes_00001` / `weapon_00001` 两行，
 * 换一台机器就变。这里钉的是**确实存在过**的路径 —— 映射改错（比如把 weapons 并回 clothes）
 * 这几条会立刻红，目的就达到了。
 */
ok("历史真实路径落在映射出来的那棵树里（映射与历史路径同源）", () => {
  const samples = [
    { slot: "cloth", out: "equipment/clothes/out/031" },
    { slot: "cloth", out: "equipment/clothes/out/005" },
    { slot: "weapon", out: "equipment/weapons/out/001" },
  ];
  for (const row of samples) {
    assert.ok(
      row.out.startsWith(`${equipmentAssetRoot(row.slot)}/out/`),
      `slot=${row.slot} 的 out=${row.out} 不在 ${equipmentAssetRoot(row.slot)}/out/ 下`,
    );
  }
});

console.log(`\n${passed} 条通过`);
