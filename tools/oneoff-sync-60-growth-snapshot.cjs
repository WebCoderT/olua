#!/usr/bin/env node
/**
 * 定向同步配置快照里的「60 级成长体系」段（#2073）
 *
 * 干跑：node tools/oneoff-sync-60-growth-snapshot.cjs
 * 落库：node tools/oneoff-sync-60-growth-snapshot.cjs --apply
 *
 * ## 为什么不整个重导
 * 本地开发库比 `config-sync.sql` **旧**（快照是 #2003 之后的协作基线：108 只分级怪、
 * 108 个刷怪区、37 张掉落表……本地库只有 14 只怪、6 个刷怪区）。整份重导会把快照
 * 里那些配置一起抹掉。所以这里只替换本次真正改动的段，其余文本原样保留。
 *
 * ## 替换 / 过滤
 * - **整段替换**（内容取本地库）：`role_level_curves`、`growth_scalars`、`rebirths`、
 *   `monsters`、`monster_presentation`。`rebirths` 的列清单按新表结构写（没有 `attr_rate`）。
 * - **过滤行**：`monster_drops` 与 `map_spawn_areas` 里 `monster_key` 指向 61–114 的行
 *   —— 60 级体系下那些怪已经不存在，留着就是刷不出怪的空气区与指向空气的掉落表。
 * - 头部 `-- 表 / 行 / counts / config-version` 按替换后的实际内容重算。
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const SQL_PATH = path.resolve(process.cwd(), arg("--sql", "server/data/config-sync.sql"));
const DB_PATH = path.resolve(process.cwd(), arg("--db", "server/data/olua.db"));
const APPLY = process.argv.includes("--apply");
const MAX_MONSTER = 60;

for (const file of [SQL_PATH, DB_PATH]) {
  if (!fs.existsSync(file)) {
    console.error(`缺文件：${file}`);
    process.exit(1);
  }
}

const db = new DatabaseSync(DB_PATH, { readOnly: true });
const text = fs.readFileSync(SQL_PATH, "utf8");

/** 快照里每个段的正文（`-- ===== name（N 行）=====` 之后到下一个段头之前） */
const SECTION_RE = /-- ===== (\w+)（(\d+) 行）=====\n([\s\S]*?)(?=\n-- ===== |\nCOMMIT;)/g;

function parseSections(source) {
  const out = [];
  let m;
  SECTION_RE.lastIndex = 0;
  while ((m = SECTION_RE.exec(source)) !== null) {
    out.push({ table: m[1], count: Number(m[2]), body: m[3], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const sections = parseSections(text);
if (!sections.length) {
  console.error("没解析到任何段 —— 快照格式变了？");
  process.exit(1);
}
const byTable = new Map(sections.map((s) => [s.table, s]));

/** 从已有 INSERT 里取列清单（快照的列顺序由 `canonicalColumns` 固定，沿用即可） */
function columnListOf(table, fallback) {
  const section = byTable.get(table);
  if (section) {
    const m = new RegExp(`INSERT INTO "${table}" \\(([^)]+)\\) VALUES`).exec(section.body);
    if (m) return m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
  }
  return fallback;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** 用本地库当前内容生成一个段 */
function rebuildSection(table, columns, orderBy) {
  const rows = db.prepare(`SELECT ${columns.map((c) => `"${c}"`).join(", ")} FROM "${table}"${orderBy ? ` ORDER BY ${orderBy}` : ""}`).all();
  const lines = [`-- ===== ${table}（${rows.length} 行）=====`, `DELETE FROM "${table}";`];
  const columnList = columns.map((c) => `"${c}"`).join(", ");
  for (const row of rows) {
    lines.push(`INSERT INTO "${table}" (${columnList}) VALUES (${columns.map((c) => sqlLiteral(row[c])).join(", ")});`);
  }
  return { body: lines.join("\n"), count: rows.length };
}

/** 过滤段内 `monster_key` 超出 60 的 INSERT 行（列清单与其余行原样保留） */
function filterMonsterRows(section) {
  const lines = section.body.split("\n");
  const kept = lines.filter((line) => {
    if (!line.startsWith("INSERT INTO")) return true;
    const m = /VALUES \((?:'(?:[^']|'')*'|NULL|[-\d.]+),\s*(?:'(?:[^']|'')*'|NULL|[-\d.]+)/.exec(line);
    // monster_key 不是第二列（map_spawn_areas 的列顺序是字母序，monster_key 在中间），
    // 所以用「列名 → 值」的显式映射：从列清单里找下标，再按最朴素的逗号切分取值。
    const cols = /\(([^)]+)\) VALUES/.exec(line);
    if (!m || !cols) return true;
    const names = cols[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
    const keyIndex = names.indexOf("monster_key");
    if (keyIndex < 0) return true;
    const values = splitValues(line.slice(line.indexOf("VALUES (") + 8, line.lastIndexOf(")")));
    const key = Number(String(values[keyIndex] ?? "").replace(/'/g, ""));
    return !(Number.isFinite(key) && key > MAX_MONSTER);
  });
  return { body: kept.join("\n"), count: kept.filter((line) => line.startsWith("INSERT INTO")).length };
}

/** 朴素切分 VALUES 元组（本项目导出的字面量只有字符串 / 数字 / NULL，字符串里的逗号不会出现在 JSON 外） */
function splitValues(inner) {
  const out = [];
  let current = "";
  let inString = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "'" && inner[i + 1] === "'" && inString) {
      current += "''";
      i += 1;
      continue;
    }
    if (ch === "'") {
      inString = !inString;
      current += ch;
      continue;
    }
    if (ch === "," && !inString) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  out.push(current.trim());
  return out;
}

//#region 目标段
const replacements = new Map();

replacements.set(
  "role_level_curves",
  rebuildSection(
    "role_level_curves",
    columnListOf("role_level_curves", ["curve", "seq", "from_level", "to_level", "start_value", "per_level", "accel", "updated_at"]),
    "curve, seq",
  ),
);
replacements.set(
  "growth_scalars",
  rebuildSection("growth_scalars", columnListOf("growth_scalars", ["key", "value", "description", "updated_at"]), "key"),
);
// 新表结构：没有 attr_rate（#2073）
replacements.set("rebirths", rebuildSection("rebirths", ["times", "level_need", "label", "updated_at"], "times"));
replacements.set(
  "monsters",
  rebuildSection(
    "monsters",
    columnListOf("monsters", [
      "id",
      "label",
      "level",
      "magic_attack_max",
      "magic_attack_min",
      "magic_defense_max",
      "magic_defense_min",
      "max_hp",
      "physical_attack_max",
      "physical_attack_min",
      "physical_defense_max",
      "physical_defense_min",
      "taoist_attack_max",
      "taoist_attack_min",
      "taoist_defense_max",
      "taoist_defense_min",
      "tier",
      "updated_at",
    ]),
    "CAST(id AS INTEGER)",
  ),
);
replacements.set(
  "monster_presentation",
  rebuildSection(
    "monster_presentation",
    columnListOf("monster_presentation", [
      "id",
      "aggressive",
      "content_height",
      "content_width",
      "detect_range",
      "icon",
      "move_speed",
      "out",
      "out_offset_x",
      "out_offset_y",
      "speed_rate",
      "updated_at",
    ]),
    "CAST(id AS INTEGER)",
  ),
);
for (const table of ["monster_drops", "map_spawn_areas"]) {
  const section = byTable.get(table);
  if (!section) continue;
  replacements.set(table, filterMonsterRows(section));
}
//#endregion

//#region 拼新文本
let next = text;
// 从后往前替换，保证偏移量不串
const tasks = [];
for (const [table, rep] of replacements) {
  const section = byTable.get(table);
  if (!section) {
    console.warn(`快照里没有 ${table} 段，跳过`);
    continue;
  }
  tasks.push({ start: section.start, end: section.end, body: `-- ===== ${table}（${rep.count} 行）=====\n${rep.body}` });
}
tasks.sort((a, b) => b.start - a.start);
for (const task of tasks) next = next.slice(0, task.start) + task.body + next.slice(task.end);

// 头部：表数 / 行数 / counts / 版本
const finalSections = parseSections(next);
const counts = finalSections.map((s) => `${s.table}=${s.count}`);
const totalRows = finalSections.reduce((sum, s) => sum + s.count, 0);
const version = db.prepare("SELECT version FROM config_version").get()?.version ?? 0;
next = next.replace(/-- 表 \d+ 张 \/ 行 \d+ 条/, `-- 表 ${finalSections.length} 张 / 行 ${totalRows} 条`);
next = next.replace(/-- counts: [^\n]+/, `-- counts: ${counts.join(",")}`);
next = next.replace(/-- config-version: \d+/, `-- config-version: ${version}`);
//#endregion

console.log(`段落：${tasks.length} 处改动`);
for (const [table, rep] of replacements) {
  const before = byTable.get(table);
  console.log(`  ${table.padEnd(22)} ${String(before ? before.count : 0).padStart(5)} → ${rep.count}`);
}
console.log(`头部：表 ${finalSections.length} 张 / 行 ${totalRows} 条 / version ${version}`);

if (!APPLY) {
  console.log("\n干跑结束。加 --apply 写回（建议先 cp 备份这份 SQL）。");
  process.exit(0);
}
fs.writeFileSync(SQL_PATH, next);
console.log(`\n已写回 ${SQL_PATH}`);
