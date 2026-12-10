#!/usr/bin/env node
/**
 * 一次性：#2089 按装备 18 档重建掉落表（一怪一表 70 张 + default）
 *
 * 规则（issue #2089，用户四问四答已定）：
 * - 档位 LV = 1/5/10/15/20/30/40/50/61/121/181/241/301/361/421/481/541/601
 * - 档 i 覆盖怪物等级 [LV[i], LV[i+1]]（末档 [601, ∞)），**两端都含**
 *   → 5/10/15/20/30/40/50/61… 这些边界怪掉相邻两档（30 件装）
 * - 普通怪 picks [2,4]、转生 BOSS picks [5,10]
 * - 非装备按怪物等级换档（金币 / 红包 / 回城石 / 药品 / 等级卷轴）
 *
 * 用法：
 *   node tools/oneoff-rebuild-drop-tables.cjs --db <olua.db> [--apply]
 *
 * 默认干跑：在事务里真写一遍再 ROLLBACK（只读一遍验不出唯一约束/拼写错）。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");

const TIER_LEVELS = [1, 5, 10, 15, 20, 30, 40, 50, 61, 121, 181, 241, 301, 361, 421, 481, 541, 601];

/** 每档 15 件的固定顺序：武器 / 衣服先，其余按部位，同部位按职业序号 */
const SLOT_ORDER = ["weapon", "cloth", "helmet", "wristband", "belt", "shoes", "ring", "necklace", "accessories"];

/** 卷轴概率（BOSS）：Lv1..Lv7 递减 */
const BOSS_SCROLL_CHANCES = [0.35, 0.25, 0.15, 0.08, 0.04, 0.02, 0.008];

function argOf(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const apply = process.argv.includes("--apply");
const dbPath = argOf("--db");
if (!dbPath) {
  console.error("用法: node tools/oneoff-rebuild-drop-tables.cjs --db <olua.db> [--apply]");
  process.exit(1);
}

const pad3 = (n) => String(n).padStart(3, "0");

/** 怪物等级 → 可掉的档下标（含两端） */
function tierIndexesOf(level) {
  const out = [];
  for (let i = 0; i < TIER_LEVELS.length; i += 1) {
    const lo = TIER_LEVELS[i];
    const hi = TIER_LEVELS[i + 1] ?? Number.POSITIVE_INFINITY;
    if (level >= lo && level <= hi) out.push(i);
  }
  return out;
}

function moneyOf(level) {
  if (level <= 10) return ["money_bind_gold_10", "money_bind_gold_50"];
  if (level <= 20) return ["money_bind_gold_50", "money_bind_gold_100"];
  if (level <= 30) return ["money_bind_gold_100", "money_bind_gold_200"];
  if (level <= 40) return ["money_bind_gold_200", "money_bind_gold_500"];
  if (level <= 50) return ["money_bind_gold_500", "money_bind_gold_1000"];
  if (level <= 60) return ["money_bind_gold_1000", "money_bind_gold_5000"];
  return ["money_bind_gold_5000", "money_bind_gold_100000"];
}

function packetsOf(level) {
  if (level <= 20) return ["red_packet_1", "red_packet_2"];
  if (level <= 40) return ["red_packet_2", "red_packet_5"];
  if (level <= 60) return ["red_packet_5", "red_packet_10"];
  return ["red_packet_10", "red_packet_20"];
}

function drugsOf(level) {
  if (level <= 9) return ["drug_hp_1", "drug_hp_2", "drug_mp_1", "drug_mp_2"];
  if (level <= 19) return ["drug_hp_2", "drug_hp_3", "drug_mp_2", "drug_mp_3"];
  if (level <= 29) return ["drug_hp_3", "drug_hp_4", "drug_mp_3", "drug_mp_pct"];
  if (level <= 49) return ["drug_hp_4", "drug_hp_5", "drug_hp_pct", "drug_mp_pct"];
  return ["drug_hp_5", "drug_hp_pct", "drug_mp_pct", "drug_sun"];
}

const stoneOf = (level) => (level <= 30 ? "return_stone_00000" : "return_stone_00002");

function scrollEntries(isBoss) {
  if (!isBoss) return [{ goodId: "level_scroll_1", weight: 1, chance: 0.02, count: [1, 1] }];
  return BOSS_SCROLL_CHANCES.map((chance, i) => ({
    goodId: `level_scroll_${i + 1}`,
    weight: 1,
    chance,
    count: [1, 1],
  }));
}

const db = new DatabaseSync(dbPath);
try {
  // —— 1. 装备按档归档（每档 15 件） ——
  const equipRows = db.prepare("SELECT id, slot, level FROM equipments").all();
  const byTier = TIER_LEVELS.map(() => ({
    weapon: [],
    cloth: [],
    helmet: [],
    wristband: [],
    belt: [],
    shoes: [],
    ring: [],
    necklace: [],
    accessories: [],
  }));
  const unmapped = [];
  for (const row of equipRows) {
    const idx = TIER_LEVELS.indexOf(Number(row.level));
    if (idx < 0) {
      unmapped.push(`${row.id}(level=${row.level})`);
      continue;
    }
    byTier[idx][row.slot].push(row.id);
  }
  if (unmapped.length) {
    console.error(`中止：有装备不在 18 档里：${unmapped.slice(0, 10).join(", ")}`);
    process.exitCode = 1;
    return;
  }
  const perTier = byTier.map((slots) => SLOT_ORDER.flatMap((slot) => slots[slot].sort()));
  const counts = perTier.map((list) => list.length);
  console.log(`装备 ${equipRows.length} 行 → ${TIER_LEVELS.length} 档，每档件数：${counts.join(" / ")}`);
  const badTier = perTier.findIndex((list) => list.length !== 15);
  if (badTier >= 0) {
    console.error(`中止：第 ${badTier + 1} 档（level=${TIER_LEVELS[badTier]}）是 ${perTier[badTier].length} 件，不是 15 件`);
    process.exitCode = 1;
    return;
  }

  // —— 2. 怪物（普通 id == level；BOSS 单列） ——
  const monsters = db.prepare("SELECT id, level, tier FROM monsters ORDER BY level").all();
  const normal = monsters.filter((m) => m.tier === "normal");
  const bosses = monsters.filter((m) => m.tier === "boss");
  console.log(`怪物：普通 ${normal.length} 只（等级 ${normal[0]?.level}~${normal.at(-1)?.level}）· BOSS ${bosses.length} 只`);

  // —— 3. 生成条目池 ——
  const equipEntries = (level) => {
    const out = [];
    for (const idx of tierIndexesOf(level)) {
      for (const goodId of perTier[idx]) out.push({ goodId, weight: 1, chance: 1, count: [1, 1] });
    }
    return out;
  };

  const buildEntries = (level, isBoss) => [
    ...equipEntries(level),
    ...moneyOf(level).map((goodId) => ({ goodId, weight: 2, chance: 1, count: [1, 1] })),
    ...packetsOf(level).map((goodId) => ({ goodId, weight: 1, chance: 1, count: [1, 1] })),
    { goodId: stoneOf(level), weight: 1, chance: 1, count: [1, 1] },
    ...drugsOf(level).map((goodId) => ({ goodId, weight: 2, chance: 1, count: [1, 2] })),
    ...scrollEntries(isBoss),
  ];

  /** 兜底表：只放杂物，不放装备 —— 未来新加的怪至少掉零钱，不会掉低级装备 */
  const defaultEntries = [
    ...["money_bind_gold_10", "money_bind_gold_50"].map((goodId) => ({ goodId, weight: 2, chance: 1, count: [1, 1] })),
    ...["red_packet_1", "red_packet_2"].map((goodId) => ({ goodId, weight: 1, chance: 1, count: [1, 1] })),
    { goodId: "return_stone_00000", weight: 1, chance: 1, count: [1, 1] },
    ...["drug_hp_1", "drug_hp_2", "drug_mp_1"].map((goodId) => ({ goodId, weight: 2, chance: 1, count: [1, 2] })),
  ];

  const tables = [];
  for (const m of normal) {
    tables.push({ id: `drop_lv${pad3(m.level)}`, picks: [2, 4], entries: buildEntries(m.level, false), monster: m });
  }
  for (const m of bosses) {
    tables.push({ id: `drop_boss_${pad3(m.level)}`, picks: [5, 10], entries: buildEntries(m.level, true), monster: m });
  }
  tables.push({ id: "default", picks: [1, 3], entries: defaultEntries, monster: null });

  // —— 4. 逐条校验 ——
  const itemPool = new Set();
  for (const table of ["equipments", "drugs", "money_items", "red_packets", "return_stones", "level_scrolls"]) {
    for (const row of db.prepare(`SELECT id FROM ${table}`).all()) itemPool.add(row.id);
  }
  const problems = [];
  for (const table of tables) {
    const seen = new Set();
    for (const entry of table.entries) {
      if (!itemPool.has(entry.goodId)) problems.push(`${table.id}: 物品不存在 ${entry.goodId}`);
      if (seen.has(entry.goodId)) problems.push(`${table.id}: 重复条目 ${entry.goodId}`);
      seen.add(entry.goodId);
      if (table.id === "default") continue;
      if (Number(entry.weight) <= 0 || entry.chance <= 0 || entry.chance > 1) {
        problems.push(`${table.id}: ${entry.goodId} 的 weight/chance 非法`);
      }
    }
    if (!table.entries.length) problems.push(`${table.id}: 空条目池`);
  }
  if (problems.length) {
    console.error(`中止：条目校验失败（${problems.length} 项）：\n  ${problems.slice(0, 20).join("\n  ")}`);
    process.exitCode = 1;
    return;
  }
  console.log(`条目校验：OK（${tables.length} 张表，物品全部在总表里、无重复）`);

  // —— 5. 打印等级 → 档 → 件数对照 ——
  console.log("\n等级 → 档 → 条目：");
  for (const table of tables) {
    if (table.id === "default") continue;
    const level = table.monster.level;
    const tiers = tierIndexesOf(level).map((i) => TIER_LEVELS[i]);
    const equipCount = tierIndexesOf(level).length * 15;
    console.log(
      `  ${table.id.padEnd(14)} Lv${String(level).padStart(3)}  档[${tiers.join(", ")}]  ` +
        `装备 ${String(equipCount).padStart(2)} + 杂物 ${table.entries.length - equipCount} = ${table.entries.length}  picks=${JSON.stringify(table.picks)}`,
    );
  }
  console.log(`  default        兜底（只杂物 ${defaultEntries.length} 条，无装备）`);

  // —— 6. 真写 ——
  const updatedAt = Date.now();
  const insertTable = db.prepare("INSERT INTO drop_tables (id, picks, entries, updated_at) VALUES (?, ?, ?, ?)");
  const insertDrop = db.prepare(
    "INSERT INTO monster_drops (monster_key, source, table_id, picks, entries, updated_at, bind_drops) VALUES (?, 'table', ?, NULL, NULL, ?, 0)",
  );

  db.exec("BEGIN IMMEDIATE");
  try {
    const beforeTables = db.prepare("SELECT count(*) AS n FROM drop_tables").get().n;
    const beforeDrops = db.prepare("SELECT count(*) AS n FROM monster_drops").get().n;
    console.log(`\n写入前：drop_tables ${beforeTables} 行 / monster_drops ${beforeDrops} 行`);
    db.exec("DELETE FROM monster_drops");
    db.exec("DELETE FROM drop_tables");

    for (const table of tables) {
      insertTable.run(table.id, JSON.stringify(table.picks), JSON.stringify(table.entries), updatedAt);
    }
    for (const table of tables) {
      if (!table.monster) continue;
      insertDrop.run(String(table.monster.id), table.id, updatedAt);
    }

    // —— 写后自检 ——
    const afterTables = db.prepare("SELECT id, picks, entries FROM drop_tables").all();
    const afterDrops = db.prepare("SELECT monster_key, table_id, source FROM monster_drops").all();
    if (afterTables.length !== tables.length) {
      throw new Error(`写后表数 ${afterTables.length} ≠ 期望 ${tables.length}`);
    }
    if (afterDrops.length !== normal.length + bosses.length) {
      throw new Error(`写后映射数 ${afterDrops.length} ≠ 期望 ${normal.length + bosses.length}`);
    }
    const idSet = new Set(afterTables.map((r) => r.id));
    const danglingRef = afterDrops.filter((r) => !idSet.has(r.table_id));
    if (danglingRef.length) throw new Error(`映射指向不存在的表：${danglingRef.map((r) => r.monster_key).join(", ")}`);
    if (!idSet.has("default")) throw new Error("default 表没写进去");
    const noDrop = monsters.filter((m) => !afterDrops.some((r) => r.monster_key === String(m.id)));
    if (noDrop.length) throw new Error(`有怪没配掉落：${noDrop.map((m) => m.id).join(", ")}`);

    // 装备条目必须真的属于该怪可掉的档
    const levelOf = new Map(equipRows.map((r) => [r.id, Number(r.level)]));
    const tierOfLevel = new Map(TIER_LEVELS.map((l, i) => [l, i]));
    for (const row of afterTables) {
      if (row.id === "default") continue;
      const monster = monsters.find((m) => (m.tier === "normal" ? `drop_lv${pad3(m.level)}` : `drop_boss_${pad3(m.level)}`) === row.id);
      const allowed = new Set(tierIndexesOf(monster.level));
      for (const entry of JSON.parse(row.entries)) {
        const equipLevel = levelOf.get(entry.goodId);
        if (equipLevel === undefined) continue;
        const idx = tierOfLevel.get(equipLevel);
        if (!allowed.has(idx)) throw new Error(`${row.id} 掉了不该掉的档：${entry.goodId}（level ${equipLevel}）`);
      }
    }
    console.log(`写后自检：OK（${afterTables.length} 张表 / ${afterDrops.length} 行映射 / 无悬空引用）`);

    if (!apply) {
      db.exec("ROLLBACK");
      console.log("\n干跑结束（已回滚）。加 --apply 真写库。");
      return;
    }

    db.prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = 1").run(
      updatedAt,
      "oneoff-rebuild-drop-tables",
    );
    db.exec("COMMIT");
    const v = db.prepare("SELECT version FROM config_version WHERE id = 1").get();
    const totalEntries = afterTables.reduce((sum, r) => sum + JSON.parse(r.entries).length, 0);
    console.log(`\n已提交。drop_tables ${afterTables.length} 张 / 条目 ${totalEntries} 条 / monster_drops ${afterDrops.length} 行 / config_version = ${v.version}`);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
} finally {
  db.close();
}
