#!/usr/bin/env node
/**
 * 一次性补数据：按套装等级区间的 18 张 monster_* 掉落表（#1997）
 *
 *   cd server && node scripts/oneoff-seed-monster-drop-tables.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-monster-drop-tables.cjs --apply      # 真写库
 *   node scripts/oneoff-seed-monster-drop-tables.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-seed-monster-drop-tables.cjs --apply
 *
 * ## 这刀写什么
 *
 * 用户 2026-12-05 拍板：按套装等级建 18 张掉落表 monster_1_10 / monster_11_20 / … /
 * monster_171_180（装备 1/11/…/171 级正好 18 档），每档：
 *
 * - **固定全放 6 条**（用户拍板「红包 + 元宝 + 回程石 + 卷轴都全放」）：
 *   red_packet_1 / red_packet_2 / money_bind_gold_10 / money_bind_gold_50 /
 *   return_stone_00000 / level_scroll_1；
 * - **按区间落档**：装备（equipments.level ∈ [lo,hi]）+ 药品（drugs.level）。
 *   **区间内没有就不加**（不并档、不外溢 —— 与 #1277 的「最后一档兜高段」不同）；
 * - **材料一律不进掉落表**（#1999）：`items` 表 5 种材料（粗布 / 宝石 / 药草 / 兽皮 / 铁矿）
 *   由 EXCLUDED_MATERIAL_IDS 显式排除。用户 2026-12-05 拍板「所有掉落表都不要这 5 种材料」，
 *   已在管理端把 `monster_1_10` 的 5 条手动删掉；脚本同步排除，重跑不回潮；
 * - 条目全平铺：weight=1、chance=1、count=[1,1]；
 * - picks 全部 `[1,3]`（跟现有 level_up_1_999）。
 *
 * **只建表不接线**：monster_drops 一概不动（当前库里 6 只怪接 level_up_1_999 保持原样）。
 *
 * ## 幂等
 *
 * 表内容按库里的 goods **重算**：算出的 entries 与库值逐字节一致就不写，重跑零 diff。
 * 装备 / 药品 / 材料后续在管理端加新货，重跑本脚本会自动进对应档的表。
 *
 * ## 快照可见性
 *
 * `--apply` 成功后 `config_version` +1（同其它 oneoff 口径）。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

/** 等级档（每 10 级一档，18 档覆盖装备 1~171 级） */
const BANDS = Array.from({ length: 18 }, (_, i) => {
  const lo = i * 10 + 1;
  return [lo, lo + 9];
});

/** 表 id：monster_<min>_<max> */
const tableIdOf = ([min, max]) => `monster_${min}_${max}`;

/**
 * 一律不进掉落表的材料 id（#1999 用户 2026-12-05 拍板）
 *
 * 这是 `items` 表里的 5 种材料（粗布 / 宝石 / 药草 / 兽皮 / 铁矿）。用户已在管理端把它们
 * 从 `monster_1_10` 手动删掉，脚本重算时显式跳过，避免部署机重跑把材料又写回去。
 * 若将来 `items` 加了新材料且用户要求进掉落表，把它从这个清单移除即可。
 */
const EXCLUDED_MATERIAL_IDS = new Set([
  "material_cloth",
  "material_gem",
  "material_herb",
  "material_hide",
  "material_iron",
]);

/** 每档固定全放的 6 条（显式写死 id，换档位就改这里） */
const FIXED_IDS = [
  "red_packet_1",
  "red_packet_2",
  "money_bind_gold_10",
  "money_bind_gold_50",
  "return_stone_00000",
  "level_scroll_1",
];

/** level 是否落在档内（严格区间：区间内没有就不加，超档不外溢） */
const inBand = (level, [lo, hi]) => level >= lo && level <= hi;

/** 条目（全平铺：weight=1、chance=1、count=[1,1]） */
const entryOf = (goodId) => ({ goodId, weight: 1, chance: 1, count: [1, 1] });

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();

    // ---- 固定项存在性校验（写死 id 拼错就早失败，不静默漏条目） ----
    const goodsTables = [
      ["red_packets", FIXED_IDS.slice(0, 2)],
      ["money_items", FIXED_IDS.slice(2, 4)],
      ["return_stones", FIXED_IDS.slice(4, 5)],
      ["level_scrolls", FIXED_IDS.slice(5, 6)],
    ];
    for (const [table, ids] of goodsTables) {
      const found = new Set(db.prepare(`SELECT id FROM ${table}`).all().map((r) => r.id));
      for (const id of ids) {
        if (!found.has(id)) throw new Error(`固定项 ${id} 在 ${table} 里不存在 —— 检查 FIXED_IDS 是否写错`);
      }
    }

    // ---- 从库里的 goods 重算 18 张表的 entries ----
    const equipments = db.prepare("SELECT id, level FROM equipments").all();
    const drugs = db.prepare("SELECT id, level FROM drugs").all();
    // #1999：材料一律不进掉落表（5 种材料显式排除）
    const materials = db
      .prepare("SELECT id, level FROM items")
      .all()
      .filter((row) => !EXCLUDED_MATERIAL_IDS.has(row.id));

    const byBand = BANDS.map(() => ({ equip: [], drug: [], item: [] }));
    for (const row of equipments) {
      for (let i = 0; i < BANDS.length; i++) if (inBand(row.level, BANDS[i])) byBand[i].equip.push(row.id);
    }
    for (const row of drugs) {
      for (let i = 0; i < BANDS.length; i++) if (inBand(row.level, BANDS[i])) byBand[i].drug.push(row.id);
    }
    for (const row of materials) {
      for (let i = 0; i < BANDS.length; i++) if (inBand(row.level, BANDS[i])) byBand[i].item.push(row.id);
    }
    for (const band of byBand) {
      band.equip.sort((a, b) => a.localeCompare(b, "en"));
      band.drug.sort((a, b) => a.localeCompare(b, "en"));
      band.item.sort((a, b) => a.localeCompare(b, "en"));
    }

    const entriesOf = (i) =>
      JSON.stringify([
        ...FIXED_IDS.map(entryOf),
        ...byBand[i].equip.map(entryOf),
        ...byBand[i].drug.map(entryOf),
        ...byBand[i].item.map(entryOf),
      ]);

    // ---- drop_tables：重算 18 张，逐字节一致就不写 ----
    const tableDiffs = [];
    const existingTables = new Map(
      db.prepare("SELECT id, picks, entries FROM drop_tables").all().map((row) => [row.id, row]),
    );
    for (let i = 0; i < BANDS.length; i++) {
      const id = tableIdOf(BANDS[i]);
      const entries = entriesOf(i);
      const current = existingTables.get(id);
      if (!current) tableDiffs.push({ id, kind: "insert", entries });
      else if (current.picks !== "[1,3]" || current.entries !== entries)
        tableDiffs.push({ id, kind: "update", entries });
    }

    console.log("等级档 × 表内容（固定 6 条 + 区间内装备 / 药品 / 材料）：");
    for (let i = 0; i < BANDS.length; i++) {
      const b = byBand[i];
      const total = FIXED_IDS.length + b.equip.length + b.drug.length + b.item.length;
      console.log(
        `  ${tableIdOf(BANDS[i])}: 固定 ${FIXED_IDS.length} + 装备 ${b.equip.length} + 药品 ${b.drug.length} + 材料 ${b.item.length} = ${total} 条`,
      );
    }
    console.log(
      `drop_tables：待写 ${tableDiffs.length} 行（${tableDiffs.map((d) => `${d.id}(${d.kind})`).join(", ") || "无"}）`,
    );
    console.log("monster_drops：不接线（本刀一概不动）。");

    if (tableDiffs.length === 0) {
      console.log("没有缺口，无需写库。");
      return;
    }
    if (!apply) {
      console.log(`\n干跑结束。加 --apply 真写库（写完自动 config_version +1）。`);
      return;
    }

    // ---- 真写：单事务，坏一半就整体回滚 ----
    const upsertTable = db.prepare(
      "INSERT INTO drop_tables (id, picks, entries, updated_at) VALUES (?, '[1,3]', ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET picks = '[1,3]', entries = excluded.entries, updated_at = excluded.updated_at",
    );
    db.exec("BEGIN");
    try {
      for (const diff of tableDiffs) upsertTable.run(diff.id, diff.entries, now);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    console.log(`\n已写入：drop_tables ${tableDiffs.length} 行。`);

    // 推配置版本（直接改库绕过管理端写接口的版本拦截器）
    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-monster-drop-tables' WHERE id = 1 RETURNING version")
      .get(now).version;
    console.log(`config_version → ${version}（运行中的服务端会在下一次客户端请求时重建快照，无需重启）。`);

    console.log("下一步：在管理端「系统信息」页导出配置快照（#1518 起这是配置同步的唯一入口）。");
  } finally {
    db.close();
  }
}

main();
