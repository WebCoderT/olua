#!/usr/bin/env node
/**
 * 一次性补数据：按套装等级区间的 18 张 boss_* 掉落表（#2001）
 *
 *   cd server && node scripts/oneoff-seed-boss-drop-tables.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-boss-drop-tables.cjs --apply      # 真写库
 *   node scripts/oneoff-seed-boss-drop-tables.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-seed-boss-drop-tables.cjs --apply
 *
 * ## 这刀写什么
 *
 * 用户 2026-12-05 拍板：在现有 18 张 monster_* 之外，再建同区间的 boss_* 表
 * boss_1_10 / boss_11_20 / … / boss_171_180。与 monster_* 的差异：
 *
 * - **固定项四类全放**（不写死 id，从库里读全部，将来管理端加新品自动进）：
 *   7 个升级卷轴 + 8 个绑定元宝 + 9 个红包 + 1 个回程石 = 每档 25 条；
 *   monster_* 只放 1 卷轴 + 2 元宝 + 2 红包 + 1 回程石，boss 表更丰厚；
 * - **不放材料、不放药品**：本脚本只查 equipments 和四类固定项表，
 *   不查 items（5 种材料）也不查 drugs（11 种药品）；
 * - **区间装备**：equipments.level ∈ [lo,hi]，严格区间不外溢（与 monster_* 同口径）；
 * - 条目全平铺：weight=1、chance=1、count=[1,1]；picks 全部 `[5,10]`；
 *
 * **只建表不接线**：monster_drops 一概不动（当前库里 6 只怪接 level_up_1_999 保持原样）。
 *
 * ## 幂等
 *
 * 表内容按库里的 goods **重算**：算出的 entries 与库值逐字节一致就不写，重跑零 diff。
 *
 * ## 快照可见性
 *
 * `--apply` 成功后 `config_version` +1（同其它 oneoff 口径）。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

/** 等级档（每 10 级一档，18 档覆盖装备 1~171 级），与 monster_* 完全一致 */
const BANDS = Array.from({ length: 18 }, (_, i) => {
  const lo = i * 10 + 1;
  return [lo, lo + 9];
});

/** 表 id：boss_<min>_<max> */
const tableIdOf = ([min, max]) => `boss_${min}_${max}`;

/**
 * 固定项四类：从库里读**全部**条目（用户 2026-12-05 拍板「包含所有的」）。
 *
 * 空表直接抛错，不让任何一整类静默消失。表顺序即 entries 顺序，读者可预期。
 * 不读 items（材料）与 drugs（药品）—— 用户明确「掉落物品不包含材料、药品」。
 */
const FIXED_GROUPS = [
  ["level_scrolls", "升级卷轴"],
  ["money_items", "绑定元宝"],
  ["red_packets", "红包"],
  ["return_stones", "回程石"],
];

/** level 是否落在档内（严格区间：区间内没有就不加，超档不外溢） */
const inBand = (level, [lo, hi]) => level >= lo && level <= hi;

/** 字典序（固定项与装备都按 id 排，保证生成结果确定、可比对） */
const byId = (a, b) => a.localeCompare(b, "en");

/** 条目（全平铺：weight=1、chance=1、count=[1,1]） */
const entryOf = (goodId) => ({ goodId, weight: 1, chance: 1, count: [1, 1] });

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();

    // ---- 固定项：四类全部条目（空表早失败，不静默漏一整类） ----
    const fixedIds = [];
    const fixedBreakdown = [];
    for (const [table, label] of FIXED_GROUPS) {
      const ids = db
        .prepare(`SELECT id FROM ${table}`)
        .all()
        .map((row) => row.id)
        .sort(byId);
      if (ids.length === 0) throw new Error(`${table} 是空表 —— boss 表固定项不能少一整类`);
      fixedBreakdown.push(`${label} ${ids.length}`);
      fixedIds.push(...ids);
    }

    // ---- 区间装备（严格区间，不外溢；材料 / 药品一概不查） ----
    const equipments = db.prepare("SELECT id, level FROM equipments").all();
    const byBand = BANDS.map(() => []);
    for (const row of equipments) {
      for (let i = 0; i < BANDS.length; i++) if (inBand(row.level, BANDS[i])) byBand[i].push(row.id);
    }
    for (const band of byBand) band.sort(byId);

    const entriesOf = (i) => JSON.stringify([...fixedIds.map(entryOf), ...byBand[i].map(entryOf)]);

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
      else if (current.picks !== "[5,10]" || current.entries !== entries)
        tableDiffs.push({ id, kind: "update", entries });
    }

    console.log(`固定项 ${fixedIds.length} 条（${fixedBreakdown.join(" + ")}）：`);
    console.log(`  ${fixedIds.join(", ")}`);
    console.log("等级档 × 表内容（固定项 + 区间内装备；无材料 / 无药品）：");
    for (let i = 0; i < BANDS.length; i++) {
      console.log(
        `  ${tableIdOf(BANDS[i])}: 固定 ${fixedIds.length} + 装备 ${byBand[i].length} = ${fixedIds.length + byBand[i].length} 条`,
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
      "INSERT INTO drop_tables (id, picks, entries, updated_at) VALUES (?, '[5,10]', ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET picks = '[5,10]', entries = excluded.entries, updated_at = excluded.updated_at",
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
      .prepare(
        "UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-boss-drop-tables' WHERE id = 1 RETURNING version",
      )
      .get(now).version;
    console.log(`config_version → ${version}（运行中的服务端会在下一次客户端请求时重建快照，无需重启）。`);

    console.log("下一步：在管理端「系统信息」页导出配置快照（#1518 起这是配置同步的唯一入口）。");
  } finally {
    db.close();
  }
}

main();
