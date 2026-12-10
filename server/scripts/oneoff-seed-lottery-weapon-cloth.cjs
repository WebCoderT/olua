#!/usr/bin/env node
/**
 * 一次性补数据：把 #2025 新增的武器 / 衣服 100 档加入对应抽奖池（#2027）
 *
 * > ⚠️ 已被 #2083 取代：武器 / 衣服改成 18 档后，两池已由
 * > `oneoff-retier-weapon-cloth-sets.ts` 整份替换成 18 条（档位顺序）。本脚本只作历史记录，
 * > 再跑一次会把已删的 100 档 id 插回去 —— 不要重跑。
 *
 *   cd server && node scripts/oneoff-seed-lottery-weapon-cloth.cjs                          # 干跑
 *   cd server && node scripts/oneoff-seed-lottery-weapon-cloth.cjs --apply                  # 真写库 + config_version +1
 *   node scripts/oneoff-seed-lottery-weapon-cloth.cjs --db /path/to/olua.db --apply         # 指定库
 *
 * ## 这刀写什么
 *
 * - 池 2「武器抽奖」← `weapon_00101` … `weapon_10001`（100 条）；
 * - 池 3「衣服抽奖」← `clothes_00101` … `clothes_10001`（100 条）。
 *
 * 条目配**基础件 id**，结算时服务端再按 equipment_meta 前后缀权重展开成变体
 * （见 roles.service.ts resolveLotteryGoodId），不写 `_pNsM` 变体 id。
 * weight = 1 / count = 1 等权：两池原本 0 条，各加 100 条刚好到单池上限 100。
 * 不含 1 级件 `weapon_00001` / `clothes_00001`（否则 101 条越过上限）。
 *
 * ## 幂等与校验
 *
 * 只插不存在的 (pool_id, good_id)；重跑零 diff。写前断言：池存在、池名匹配、
 * 物品在 equipments 里存在、写后条数 ≤ LOTTERY_ITEMS_PER_POOL_MAX(=100)。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

/** 单池物品条数上限（与 server/src/common/constants/lottery.ts 的 LOTTERY_ITEMS_PER_POOL_MAX 一致） */
const ITEMS_PER_POOL_MAX = 100;

/** 目标池：id → 期望池名 / id 前缀 */
const POOLS = [
  { id: 2, name: "武器抽奖", prefix: "weapon" },
  { id: 3, name: "衣服抽奖", prefix: "clothes" },
];

/** 等级档：101 / 201 / … / 10001（100 档） */
const LEVELS = Array.from({ length: 100 }, (_, i) => (i + 1) * 100 + 1);

function tierId(prefix, level) {
  return `${prefix}_${String(level).padStart(5, "0")}`;
}

function main() {
  const apply = process.argv.includes("--apply");
  const dbPath = resolveDbPath(argValue("--db"));
  const db = new DatabaseSync(dbPath);
  const now = Date.now();

  try {
    const insert = db.prepare("INSERT INTO lottery_items (pool_id, good_id, weight, count) VALUES (?, ?, 1, 1)");
    const existsItem = db.prepare("SELECT 1 FROM lottery_items WHERE pool_id = ? AND good_id = ?");
    const existsEquip = db.prepare("SELECT 1 FROM equipments WHERE id = ?");
    let total = 0;

    for (const pool of POOLS) {
      const row = db.prepare("SELECT * FROM lottery_pools WHERE id = ?").get(pool.id);
      if (!row) throw new Error(`抽奖池不存在：id=${pool.id}`);
      if (row.name !== pool.name) throw new Error(`抽奖池 ${pool.id} 名称不符：期望「${pool.name}」实际「${row.name}」`);

      const current = db.prepare("SELECT COUNT(*) n FROM lottery_items WHERE pool_id = ?").get(pool.id).n;
      const wanted = LEVELS.map((lv) => tierId(pool.prefix, lv));
      const missing = wanted.filter((goodId) => {
        if (!existsEquip.get(goodId)) throw new Error(`装备不存在：${goodId}`);
        return !existsItem.get(pool.id, goodId);
      });
      const after = current + missing.length;
      if (after > ITEMS_PER_POOL_MAX) {
        throw new Error(`池 ${pool.id}「${pool.name}」现有 ${current} + 新增 ${missing.length} = ${after} > 上限 ${ITEMS_PER_POOL_MAX}`);
      }

      console.log(`池 ${pool.id}「${pool.name}」：现有 ${current} 条 / 新增 ${missing.length} 条 / 写后 ${after} 条`);
      if (missing.length > 0) console.log(`  ${missing[0]} … ${missing[missing.length - 1]}`);

      if (apply) {
        db.exec("BEGIN");
        try {
          for (const goodId of missing) insert.run(pool.id, goodId);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      total += missing.length;
    }

    if (total === 0) {
      console.log("全部已存在，无需写库（幂等重跑零 diff）。");
      return;
    }
    if (!apply) {
      console.log(`\n干跑结束：共 ${total} 条待写。加 --apply 真写库。`);
      return;
    }

    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-lottery-weapon-cloth' WHERE id = 1 RETURNING version")
      .get(now).version;
    console.log(`\n已写入 ${total} 条抽奖物品。config_version → ${version}。下一步：config-export.cjs 重导快照。`);
  } finally {
    db.close();
  }
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

main();
