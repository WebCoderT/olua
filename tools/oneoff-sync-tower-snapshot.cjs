#!/usr/bin/env node
/**
 * 定向同步配置快照里的「试炼塔」行（#2075）
 *
 * 干跑：node tools/oneoff-sync-tower-snapshot.cjs
 * 写回：node tools/oneoff-sync-tower-snapshot.cjs --apply
 *
 * ## 为什么不整个重导、也不整段重建
 * 本地开发库与 `config-sync.sql` 长期就不是同一份东西：快照里有 `00009`–`00048` 那批图、
 * 有 158 条传送点（id 1–158）；本地库那批图没有、传送点是重建过的（id 171–186），
 * 反而多了登月阁 `00201…` 与 `00002`–`00007`。所以：
 * - **不整份重导**：会把快照里那批配置抹掉；
 * - **也不整段重建**：`maps` 段一重建，那 40 张库中不存在的图同样会消失。
 *
 * 这里只做**行级手术**：把 `maps` / `map_collisions` 两段里 `map_id` 属于塔（00101–00150）
 * 的 INSERT 行换成库里现在那 31 层塔的行，其余行**原文本一字不动**。
 *
 * ## 断言
 * 写回前先确认库里的塔就是 31 层 30–60 级，否则拒绝改快照。
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const SQL_PATH = path.resolve(process.cwd(), arg("--sql", "server/data/config-sync.sql"));
const DB_PATH = path.resolve(process.cwd(), arg("--db", "server/data/olua.db"));
const APPLY = process.argv.includes("--apply");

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

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** 朴素切分 VALUES 元组（本项目导出的字面量只有字符串 / 数字 / NULL） */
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

/** 一条 INSERT 行 → 列名到「原始字面量」的映射 */
function rowValuesOf(line) {
  const cols = /\(([^)]+)\) VALUES/.exec(line);
  if (!cols) return null;
  const names = cols[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
  const inner = line.slice(line.indexOf("VALUES (") + 8, line.lastIndexOf(")"));
  const values = splitValues(inner);
  return new Map(names.map((n, i) => [n, values[i]]));
}

/** 从已有 INSERT 里取列清单（快照的列顺序由 `canonicalColumns` 固定，沿用即可） */
function columnListOf(table, fallback) {
  const section = byTable.get(table);
  if (section) {
    const m = new RegExp(`INSERT INTO "${table}" \\(([^)]+)\\) VALUES`).exec(section.body);
    if (m) return m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
  }
  return fallback;
}

function insertLineOf(table, columns, row) {
  return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns
    .map((c) => sqlLiteral(row[c]))
    .join(", ")});`;
}

//#region 断言：库里的塔必须是 31 层 30–60 级
const towers = db.prepare("select * from maps where type = '2' order by map_id").all();
if (towers.length !== 31) {
  console.error(`✗ 库里试炼塔不是 31 层（实际 ${towers.length}）—— 先跑 oneoff-retier-tower-30-60.cjs`);
  process.exit(1);
}
for (let i = 0; i < towers.length; i += 1) {
  const level = 30 + i;
  if (towers[i].level !== level) {
    console.error(`✗ ${towers[i].map_id} 的 level 是 ${towers[i].level}，期望 ${level}`);
    process.exit(1);
  }
}
console.log(`塔形态正确：${towers[0].map_id}（${towers[0].label}）… ${towers[30].map_id}（${towers[30].label}）`);
//#endregion

/** 旧塔全部 50 层：快照里凡是这些 map_id 的 INSERT 行都要换掉 */
const OLD_TOWER_IDS = new Set();
for (let n = 1; n <= 50; n += 1) OLD_TOWER_IDS.add("001" + String(n).padStart(2, "0"));

/**
 * 把段里 `map_id` 属于旧塔的 INSERT 行，替换成 `newLines`（插在第一次命中处，保持位置）
 */
function swapTowerRows(section, table, newLines) {
  const lines = section.body.split("\n");
  const out = [];
  let inserted = false;
  let removed = 0;
  for (const line of lines) {
    if (line.startsWith("INSERT INTO")) {
      const values = rowValuesOf(line);
      const raw = values ? String(values.get("map_id") ?? "") : "";
      const mapId = raw.replace(/^'|'$/g, "").replace(/''/g, "'");
      if (OLD_TOWER_IDS.has(mapId)) {
        removed += 1;
        if (!inserted) {
          out.push(...newLines);
          inserted = true;
        }
        continue;
      }
    }
    out.push(line);
  }
  if (!inserted) {
    // 快照里原本没有塔：追加在段尾（DELETE 在前，插入顺序无所谓）
    if (out.length && out[out.length - 1] === "") out.pop();
    out.push(...newLines);
  }
  const body = out.join("\n");
  const count = body.split("\n").filter((l) => l.startsWith("INSERT INTO")).length;
  console.log(`  ${table}: 换掉 ${removed} 行旧塔 → 插入 ${newLines.length} 行（段内共 ${count} 行）`);
  return { body, count, removed };
}

const mapColumns = columnListOf("maps", [
  "map_id",
  "label",
  "type",
  "level",
  "updated_by",
  "updated_at",
  "grid_cols",
  "grid_rows",
  "tile_width",
  "tile_height",
  "pixel_width",
  "pixel_height",
  "content",
  "revive_cx",
  "revive_cy",
  "src_map_id",
  "is_initial",
]);
const collisionColumns = columnListOf("map_collisions", ["id", "map_id", "updated_at", "points"]);

const towerIds = towers.map((t) => t.map_id);
const collisions = db
  .prepare(
    `select "id","map_id","updated_at","points" from map_collisions where map_id in (${towerIds
      .map(() => "?")
      .join(",")}) order by id`,
  )
  .all(...towerIds);

console.log(`库里：塔 ${towers.length} 层 / 塔碰撞 ${collisions.length} 块`);
if (collisions.length !== towers.length * 32) {
  console.error(`✗ 塔碰撞应为 ${towers.length * 32} 块（实际 ${collisions.length}）`);
  process.exit(1);
}

const replacements = new Map();
replacements.set(
  "maps",
  swapTowerRows(byTable.get("maps"), "maps", towers.map((row) => insertLineOf("maps", mapColumns, row))),
);
replacements.set(
  "map_collisions",
  swapTowerRows(
    byTable.get("map_collisions"),
    "map_collisions",
    collisions.map((row) => insertLineOf("map_collisions", collisionColumns, row)),
  ),
);

//#region 拼新文本
let next = text;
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

console.log(`头部：表 ${finalSections.length} 张 / 行 ${totalRows} 条 / version ${version}`);

if (!APPLY) {
  console.log("\n干跑结束。加 --apply 写回（建议先 cp 备份这份 SQL）。");
  process.exit(0);
}
fs.writeFileSync(SQL_PATH, next);
console.log(`\n已写回 ${SQL_PATH}`);
