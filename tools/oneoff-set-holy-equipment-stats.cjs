#!/usr/bin/env node
/**
 * 一次性脚本：给 120 件「圣X」装备（holy_*，十部位 × 12 阶）配齐八项基础属性。
 *
 * 设计口径（12 阶一整套 10 件穿满 = 面板总加成，三系攻 / 三系防同值）：
 *   · 攻击（physical/magic/taoist attack 上限）：10000，下限 = 上限 × 0.7
 *   · 血量（max_hp）：20000
 *   · 防御（physical/magic/taoist defense 上限）：5000，下限 = 上限 × 0.7
 *   · 每秒回血（hp_recover）：40（少量，每件都 > 0）
 * 阶位曲线：前低后高（凸曲线），每阶整套总值为下表 TIER_TOTALS；
 * 同阶内按部位权重（十件权重和 = 100）用最大余数法取整，保证每阶整套合计精确等于目标值，
 * 且每件八项属性全部 > 0。
 *
 * 落盘两处：
 *   1. server/data/olua.db（运行时真身，先备份再改）
 *   2. server/data/config-sync.sql（配置基线，按 id 精确替换 14 个属性列，不动别的字段）
 *
 * 用法：
 *   node tools/oneoff-set-holy-equipment-stats.cjs            # 干跑
 *   node tools/oneoff-set-holy-equipment-stats.cjs --apply    # 落盘
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const apply = process.argv.includes("--apply");
const DB_PATH = path.join(ROOT, "server", "data", "olua.db");
const SQL_PATH = path.join(ROOT, "server", "data", "config-sync.sql");

/** 攻防下限 = 上限 × 该值（与等级曲线 ROLE_LEVEL_RATIOS.floorOfMax 一致） */
const FLOOR_RATIO = 0.7;

/** 十部位（顺序即输出 / 权重表顺序） */
const SLOTS = [
  "holy_ring",
  "holy_hand",
  "holy_helmet",
  "holy_necklace",
  "holy_bracelet",
  "holy_finger",
  "holy_boots",
  "holy_belt",
  "holy_sword",
  "holy_armor",
];

/** 每阶整套属性合计（下标 0 = 一阶 … 11 = 十二阶） */
const TIER_TOTALS = {
  attackMax: [200, 500, 900, 1400, 2000, 2800, 3700, 4700, 5800, 7100, 8500, 10000],
  hp: [400, 1000, 1800, 2800, 4000, 5600, 7400, 9400, 11600, 14200, 17000, 20000],
  defenseMax: [100, 250, 450, 700, 1000, 1400, 1850, 2350, 2900, 3550, 4250, 5000],
  hpRecover: [10, 12, 14, 16, 18, 20, 23, 26, 29, 32, 36, 40],
};

/** 部位权重（每张表十件合计 100；攻击偏剑/戒/手，血防偏铠/盔/带/靴） */
const SLOT_WEIGHTS = {
  attackMax: { holy_ring: 13, holy_hand: 12, holy_helmet: 7, holy_necklace: 10, holy_bracelet: 10, holy_finger: 10, holy_boots: 8, holy_belt: 7, holy_sword: 16, holy_armor: 7 },
  hp: { holy_ring: 8, holy_hand: 8, holy_helmet: 12, holy_necklace: 10, holy_bracelet: 9, holy_finger: 8, holy_boots: 11, holy_belt: 11, holy_sword: 8, holy_armor: 15 },
  defenseMax: { holy_ring: 8, holy_hand: 7, holy_helmet: 13, holy_necklace: 9, holy_bracelet: 9, holy_finger: 8, holy_boots: 10, holy_belt: 11, holy_sword: 9, holy_armor: 16 },
  hpRecover: { holy_ring: 9, holy_hand: 9, holy_helmet: 11, holy_necklace: 11, holy_bracelet: 11, holy_finger: 10, holy_boots: 10, holy_belt: 10, holy_sword: 7, holy_armor: 12 },
};

/** 按权重把 total 拆成整数（最大余数法），保证总和精确等于 total */
function allocate(total, weights) {
  const weightSum = SLOTS.reduce((sum, slot) => sum + weights[slot], 0);
  if (weightSum !== 100) throw new Error(`权重合计应为 100，实际 ${weightSum}`);
  const parts = SLOTS.map((slot, index) => {
    const exact = (total * weights[slot]) / weightSum;
    return { slot, index, base: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let rest = total - parts.reduce((sum, p) => sum + p.base, 0);
  const order = [...parts].sort((a, b) => b.frac - a.frac || weights[b.slot] - weights[a.slot] || a.index - b.index);
  for (const part of order) {
    if (rest <= 0) break;
    part.base += 1;
    rest -= 1;
  }
  if (rest !== 0) throw new Error(`分配余数异常：${rest}`);
  const out = {};
  for (const part of parts) out[part.slot] = part.base;
  return out;
}

/** 某一阶十件装备的完整属性（slot → 14 列） */
function buildTier(tierIndex) {
  const attackMax = allocate(TIER_TOTALS.attackMax[tierIndex], SLOT_WEIGHTS.attackMax);
  const hp = allocate(TIER_TOTALS.hp[tierIndex], SLOT_WEIGHTS.hp);
  const defenseMax = allocate(TIER_TOTALS.defenseMax[tierIndex], SLOT_WEIGHTS.defenseMax);
  const hpRecover = allocate(TIER_TOTALS.hpRecover[tierIndex], SLOT_WEIGHTS.hpRecover);
  const out = {};
  for (const slot of SLOTS) {
    const atk = attackMax[slot];
    const def = defenseMax[slot];
    const atkMin = Math.max(1, Math.round(atk * FLOOR_RATIO));
    const defMin = Math.max(1, Math.round(def * FLOOR_RATIO));
    if (!hp[slot] || !hpRecover[slot] || atkMin < 1 || defMin < 1) {
      throw new Error(`${slot} 第 ${tierIndex + 1} 阶存在非正属性：hp=${hp[slot]} rec=${hpRecover[slot]} atkMin=${atkMin} defMin=${defMin}`);
    }
    out[slot] = {
      max_hp: hp[slot],
      hp_recover: hpRecover[slot],
      physical_attack_min: atkMin,
      physical_attack_max: atk,
      magic_attack_min: atkMin,
      magic_attack_max: atk,
      taoist_attack_min: atkMin,
      taoist_attack_max: atk,
      physical_defense_min: defMin,
      physical_defense_max: def,
      magic_defense_min: defMin,
      magic_defense_max: def,
      taoist_defense_min: defMin,
      taoist_defense_max: def,
    };
  }
  return out;
}

const STAT_COLUMNS = [
  "max_hp",
  "hp_recover",
  "physical_attack_min",
  "physical_attack_max",
  "magic_attack_min",
  "magic_attack_max",
  "taoist_attack_min",
  "taoist_attack_max",
  "physical_defense_min",
  "physical_defense_max",
  "magic_defense_min",
  "magic_defense_max",
  "taoist_defense_min",
  "taoist_defense_max",
];

/** 拆 SQL VALUES(...) 里的值，跳过单引号串里的逗号与转义引号 */
function splitValues(text) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      if (quoted && text[i + 1] === "'") {
        cur += "''";
        i += 1;
        continue;
      }
      quoted = !quoted;
      cur += ch;
      continue;
    }
    if (!quoted && ch === ",") {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function main() {
  // 1) 生成目标表：id → 14 列值
  const target = new Map();
  for (let tierIndex = 0; tierIndex < 12; tierIndex += 1) {
    const tier = buildTier(tierIndex);
    for (const slot of SLOTS) target.set(`${slot}_${tierIndex + 1}`, tier[slot]);
  }
  if (target.size !== 120) throw new Error(`目标应有 120 件，实际 ${target.size}`);

  // 2) 自检：12 阶整套合计精确命中上限
  const sumOf = (level, col) => SLOTS.reduce((sum, slot) => sum + target.get(`${slot}_${level}`)[col], 0);
  const cap = { atkMax: sumOf(12, "physical_attack_max"), hp: sumOf(12, "max_hp"), defMax: sumOf(12, "physical_defense_max"), rec: sumOf(12, "hp_recover") };
  if (cap.atkMax !== 10000 || cap.hp !== 20000 || cap.defMax !== 5000) throw new Error(`12 阶整套合计超出设计：${JSON.stringify(cap)}`);
  console.log("12 阶整套合计：", JSON.stringify({
    攻击上限: cap.atkMax,
    攻击下限: sumOf(12, "physical_attack_min"),
    血量: cap.hp,
    防御上限: cap.defMax,
    防御下限: sumOf(12, "physical_defense_min"),
    每秒回血: cap.rec,
  }));
  console.log("各阶整套合计（攻上限 / 血 / 防上限 / 回血）：");
  for (let level = 1; level <= 12; level += 1) {
    console.log(`  ${String(level).padStart(2)} 阶: ${sumOf(level, "physical_attack_max")} / ${sumOf(level, "max_hp")} / ${sumOf(level, "physical_defense_max")} / ${sumOf(level, "hp_recover")}`);
  }
  console.log("12 阶单件（攻上限 / 血 / 防上限 / 回血）：");
  for (const slot of SLOTS) {
    const v = target.get(`${slot}_12`);
    console.log(`  ${slot}: ${v.physical_attack_min}-${v.physical_attack_max} / ${v.max_hp} / ${v.physical_defense_min}-${v.physical_defense_max} / ${v.hp_recover}`);
  }

  // 3) 对照数据库
  const db = new DatabaseSync(DB_PATH, { readOnly: !apply });
  const rows = db.prepare("SELECT * FROM equipments WHERE id LIKE ? ORDER BY id").all("holy_%");
  if (rows.length !== 120) throw new Error(`期望 120 件 holy_* 装备，实际 ${rows.length} 件`);
  const changes = [];
  for (const row of rows) {
    const want = target.get(row.id);
    if (!want) throw new Error(`库里出现未知圣装 id：${row.id}`);
    if (STAT_COLUMNS.some((col) => row[col] !== want[col])) changes.push({ id: row.id, want });
  }
  console.log(`计划修改 ${changes.length} / 120 件圣装的属性。`);
  if (!apply) {
    console.log("\n干跑结束。加 --apply 落盘（库 + config-sync.sql 一起改）。");
    return;
  }

  // 4) 写库（先备份）
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const backup = `${DB_PATH}.before-holy-stats-${stamp}`;
  fs.copyFileSync(DB_PATH, backup);
  console.log(`\n已备份数据库：${backup}`);
  db.exec("BEGIN");
  try {
    const update = db.prepare(`UPDATE equipments SET ${STAT_COLUMNS.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`);
    for (const { id, want } of changes) update.run(...STAT_COLUMNS.map((col) => want[col]), id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  // 5) 同步 config-sync.sql（按 id 精确替换 14 列）
  const sql = fs.readFileSync(SQL_PATH, "utf8");
  const eol = sql.includes("\r\n") ? "\r\n" : "\n";
  const lines = sql.split(eol);
  const lineRe = /^(INSERT INTO "equipments" \(([^)]*)\) VALUES \()(.*)\);$/;
  let touched = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const match = lineRe.exec(lines[i]);
    if (!match) continue;
    const idMatch = /^'((?:[^']|'')*)'/.exec(match[3]);
    const id = idMatch && idMatch[1].replace(/''/g, "'");
    if (!id || !id.startsWith("holy_")) continue;
    const want = target.get(id);
    if (!want) throw new Error(`[holy-stats] 快照里出现未知圣装 id：${id}`);
    const columns = match[2].split(",").map((column) => column.trim().replace(/^"|"$/g, ""));
    if (columns.length !== splitValues(match[3]).length) throw new Error(`[holy-stats] ${id} 快照列数对不上`);
    const values = splitValues(match[3]);
    for (const col of STAT_COLUMNS) {
      const index = columns.indexOf(col);
      if (index < 0) throw new Error(`[holy-stats] 快照 equipments 行里找不到 ${col} 列`);
      values[index] = String(want[col]);
    }
    lines[i] = `${match[1]}${values.join(", ")});`;
    touched += 1;
  }
  if (touched !== 120) throw new Error(`[holy-stats] 快照应替换 120 行，实际 ${touched} 行`);
  fs.writeFileSync(SQL_PATH, lines.join(eol));
  console.log(`完成：库 ${changes.length} 行，config-sync.sql ${touched} 行同步。`);
}

main();
