#!/usr/bin/env node
/**
 * 一次性迁移：把 54 组「同名 × 3 件」的三职业装备合并成一件（全职业版）
 *
 * #2346 口径：装备不再区分三职业。库里戒指 / 项链 / 饰品各有 54 件 = 18 档 × 3 职业，
 * 三件同名、只有攻击属性不同（战士版加物攻、法师版加魔攻、道士版加道攻）。
 * 现在把每组三件的攻击属性合到保留件（数字最小 id）上，删掉另两件。
 *
 * 改什么：
 * 1. `equipments`：保留件 12 列属性按「三件取最大值」合并；删掉另 108 行。
 * 2. `equipment_variants`：同步保留件的 p0s0 行属性；删掉另 108 行。
 * 3. `drop_tables.entries`：JSON 里被删 id 换成保留 id（同一掉落表可能出现三条同 id，权重叠加 = 原概率不变）。
 * 4. `roles.data`：背包 / 穿戴 / 仓库里被删 id 换成保留 id。
 *
 * 不改历史流水（event_logs / audit_logs / config_revisions / map_monitor_events / drop_records）：
 * 那是历史真相，改了等于抹掉玩家曾经拿过某件装备的记录。
 *
 * 用法：
 *   node tools/oneoff-merge-tri-job-equipments.cjs --db server/data/olua.db          # 干跑
 *   node tools/oneoff-merge-tri-job-equipments.cjs --db server/data/olua.db --apply  # 写库
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const DB = path.resolve(process.cwd(), arg("--db", "server/data/olua.db"));
const APPLY = process.argv.includes("--apply");
if (!fs.existsSync(DB)) {
  console.error(`库不存在：${DB}`);
  process.exit(1);
}

const db = new DatabaseSync(DB);
const all = (sql, ...args) => db.prepare(sql).all(...args);
const run = (sql, ...args) => db.prepare(sql).run(...args);

const ATTRS = [
  "max_hp", "hp_recover",
  "physical_attack_min", "physical_attack_max",
  "magic_attack_min", "magic_attack_max",
  "taoist_attack_min", "taoist_attack_max",
  "physical_defense_min", "physical_defense_max",
  "magic_defense_min", "magic_defense_max",
  "taoist_defense_min", "taoist_defense_max",
  "sell_price",
];

// 1. 分组：同名（去掉职业后缀）+ 同部位 + 同等级 = 一组三件
const rows = all("SELECT * FROM equipments");
const groups = new Map();
for (const row of rows) {
  const label = String(row.label || "").replace(/·(?:战士|魔法师|道士)$/, "");
  const key = `${row.slot}|${label}|${row.level}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(row);
}
const pairs = [];
for (const members of groups.values()) {
  if (members.length !== 3) continue;
  const sorted = [...members].sort((a, b) => {
    const na = Number((String(a.id).match(/(\d+)$/) || [])[1] ?? 0);
    const nb = Number((String(b.id).match(/(\d+)$/) || [])[1] ?? 0);
    return na - nb;
  });
  const keep = sorted[0];
  const merged = {};
  for (const col of ATTRS) merged[col] = Math.max(...sorted.map((r) => Number(r[col]) || 0));
  pairs.push({ keep, drop: sorted.slice(1), merged });
}
const mapping = new Map();
for (const p of pairs) for (const d of p.drop) mapping.set(d.id, p.keep.id);
const dropIds = new Set(mapping.keys());

console.log(`分组 ${pairs.length} 组：保留 ${pairs.length} 件 / 删除 ${dropIds.size} 件`);
for (const p of pairs.slice(0, 5)) {
  console.log(`  ${p.keep.id} ← ${p.drop.map((d) => d.id).join(",")} | 物攻 ${p.merged.physical_attack_min} 魔攻 ${p.merged.magic_attack_min} 道攻 ${p.merged.taoist_attack_min}`);
}

// 2. 掉落表：把被删 id 换成保留 id（JSON 整串替换）
const dropTablePlans = [];
for (const row of all("SELECT id, entries FROM drop_tables")) {
  const text = row.entries;
  if (typeof text !== "string") continue;
  let hits = 0;
  const next = text.replace(/"(?:goodId|id)":"([^"]+)"/g, (full, id) => {
    if (!dropIds.has(id)) return full;
    hits += 1;
    return full.replace(id, mapping.get(id));
  });
  if (hits) dropTablePlans.push({ id: row.id, entries: next, hits });
}
console.log(`掉落表：${dropTablePlans.length} 行需改 / ${dropTablePlans.reduce((s, p) => s + p.hits, 0)} 处 id`);

// 3. 角色存档：背包 / 穿戴 / 仓库里的 id 替换
const rolePlans = [];
for (const row of all("SELECT id, data FROM roles")) {
  if (typeof row.data !== "string") continue;
  let hits = 0;
  const next = row.data.replace(/"(?:id|goodId|itemId)":"([^"]+)"/g, (full, id) => {
    if (!dropIds.has(id)) return full;
    hits += 1;
    return full.replace(id, mapping.get(id));
  });
  if (hits) rolePlans.push({ id: row.id, data: next, hits });
}
console.log(`角色存档：${rolePlans.length} 个需改 / ${rolePlans.reduce((s, p) => s + p.hits, 0)} 处 id`);

// 4. 变体行：保留件属性同步，被删件变体行删除
const variantPlans = [];
for (const p of pairs) {
  const row = all("SELECT * FROM equipment_variants WHERE id = ?", p.keep.id)[0];
  if (!row) continue;
  const sets = ATTRS.map((col) => `${col} = ?`).join(", ");
  variantPlans.push({ id: p.keep.id, sql: `UPDATE equipment_variants SET ${sets}, updated_at = ? WHERE id = ?`, args: [...ATTRS.map((col) => p.merged[col]), Date.now(), p.keep.id] });
}

if (!APPLY) {
  console.log("干跑（未写库）；确认无误加 --apply");
} else {
  db.exec("BEGIN");
  try {
    // 装备合并 + 删除
    for (const p of pairs) {
      const sets = ATTRS.map((col) => `${col} = ?`).join(", ");
      run(`UPDATE equipments SET ${sets}, updated_at = ? WHERE id = ?`, ...ATTRS.map((col) => p.merged[col]), Date.now(), p.keep.id);
      for (const d of p.drop) run("DELETE FROM equipments WHERE id = ?", d.id);
    }
    // 变体同步 + 删除
    for (const plan of variantPlans) run(plan.sql, ...plan.args);
    for (const id of dropIds) run("DELETE FROM equipment_variants WHERE id = ? OR base_id = ?", id, id);
    // 掉落表 / 存档
    for (const plan of dropTablePlans) run("UPDATE drop_tables SET entries = ?, updated_at = ? WHERE id = ?", plan.entries, Date.now(), plan.id);
    for (const plan of rolePlans) run("UPDATE roles SET data = ? WHERE id = ?", plan.data, plan.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  console.log("已写库");
}
db.close();
