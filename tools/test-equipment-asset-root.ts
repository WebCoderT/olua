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
 * 除了映射本身，还用**出厂对齐清单**（`admin/src/data/equip-align.catalog.json`）
 * 反向对一次：那份清单里的 `out` 是历史上真的能进游戏的路径 —— 映射与它对不上，
 * 说明要么清单过时、要么映射写错，两种都得当场看见。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { equipmentAssetRoot } from "../admin/src/pages/equipmentAssetRoot.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CATALOG = path.join(HERE, "..", "admin", "src", "data", "equip-align.catalog.json");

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
    "other1",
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

ok("出厂对齐清单的 out 全部落在映射出来的那棵树里（映射与历史路径同源）", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG, "utf8")) as {
    clothes: { key: string; slot: string; out: string }[];
    weapons: { key: string; slot: string; out: string }[];
  };
  const groups = [
    ["clothes", catalog.clothes],
    ["weapons", catalog.weapons],
  ] as const;
  for (const [group, rows] of groups) {
    assert.ok(rows.length > 0, `${group} 清单为空，反证不了`);
    for (const row of rows) {
      assert.ok(row.out, `${row.key} 没有 out 路径`);
      assert.ok(
        row.out.startsWith(`${equipmentAssetRoot(row.slot)}/out/`),
        `${row.key}（slot=${row.slot}）的 out=${row.out} 不在 ${equipmentAssetRoot(row.slot)}/out/ 下`,
      );
    }
  }
});

console.log(`\n${passed} 条通过`);
