#!/usr/bin/env node
/**
 * 定向同步配置快照里的「登月阁」行（#2101）
 *
 * 干跑：node tools/oneoff-sync-moon-pavilion-snapshot.cjs
 * 写回：node tools/oneoff-sync-moon-pavilion-snapshot.cjs --apply
 *
 * ## 为什么只做行级手术
 *
 * 本地库与 `server/data/config-sync.sql` 长期不同源（快照里有本地库没有的图，本地库
 * 也有快照没有的），整份重导会抹掉对方那批配置。所以只碰 `002xx` 这几段：
 *
 * | 段 | 动作 |
 * | --- | --- |
 * | `maps` | `00201`–`00210` 换成库里现在的 10 行；`00211`–`00260` 的 50 行删掉 |
 * | `map_collisions` / `map_spawn_areas` | 同上（`map_id` 落在 `002xx` 的行整段换） |
 * | `map_teleports` | 换 `map_id` 落在 `002xx` 的行；再删 `to_map_id` 落在 `00211`–`00260` 的悬空门（`00003 → 00201` 那扇不动） |
 *
 * 其余行**一字不动**；头部只同步 `counts` / 总行数 / `config-version`。
 *
 * ## id 冲突
 *
 * `map_collisions` / `map_spawn_areas` / `map_teleports` 的主键是自增 `id`，两台库的号段
 * 互不相干。换行时若库里的 id 已被**文件里其它行**占用，就给这行换一个文件内未用的号
 * （`max(已用) + n`）—— 导入是整表替换，id 只要在文件内唯一即可，值本身没有语义。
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

const KEEP_FROM = "00201";
const KEEP_TO = "00210";
const DROP_FROM = "00211";
const DROP_TO = "00260";

const db = new DatabaseSync(DB_PATH, { readOnly: true });
const text = fs.readFileSync(SQL_PATH, "utf8");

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

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  return `'${String(value).replace(/'/g, "''")}'`;
}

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

function rowValuesOf(line) {
  const cols = /\(([^)]+)\) VALUES/.exec(line);
  if (!cols) return null;
  const names = cols[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
  const inner = line.slice(line.indexOf("VALUES (") + 8, line.lastIndexOf(")"));
  const values = splitValues(inner);
  return new Map(names.map((n, i) => [n, values[i]]));
}

function bare(literal) {
  if (literal === undefined) return null;
  return String(literal).replace(/^'|'$/g, "").replace(/''/g, "'");
}

function insertLineOf(table, columns, row) {
  return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns
    .map((c) => sqlLiteral(row[c]))
    .join(", ")});`;
}

function columnsOf(section, table) {
  const m = new RegExp(`INSERT INTO "${table}" \\(([^)]+)\\) VALUES`).exec(section.body);
  if (!m) {
    console.error(`快照 ${table} 段里没有 INSERT —— 格式变了？`);
    process.exit(1);
  }
  return m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
}

//#region 校验库形态：10 层、Boss、守关首领、两扇门
const floors = db.prepare(`SELECT * FROM maps WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(KEEP_FROM, KEEP_TO);
if (floors.length !== 10) {
  console.error(`✗ 库里登月阁不是 10 层（实际 ${floors.length}）—— 先跑 oneoff-rebuild-moon-pavilion-10.cjs`);
  process.exit(1);
}
for (const row of floors) {
  if (row.type !== "2") {
    console.error(`✗ ${row.map_id} 的 type 是 ${row.type}，期望 2`);
    process.exit(1);
  }
  const doors = db.prepare(`SELECT to_map_id FROM map_teleports WHERE map_id = ?`).all(row.map_id);
  if (doors.length !== 2) {
    console.error(`✗ ${row.map_id} 门 ${doors.length} 扇（应 2 扇）`);
    process.exit(1);
  }
}
console.log(`库形态正确：${floors[0].map_id}（${floors[0].label}, ${floors[0].level} 级）… ${floors[9].map_id}（${floors[9].label}, ${floors[9].level} 级）`);
//#endregion

const sections = parseSections(text);
const byTable = new Map(sections.map((s) => [s.table, s]));

/**
 * 段内行级手术：换掉 `map_id ∈ [keepFrom, keepTo]` 的行、删掉 `map_id ∈ [dropFrom, dropTo]` 的行
 *
 * @param {string} table
 * @param {object[]} incoming 目标行（列名 → 值）
 * @param {{dropByToMapId?: boolean, idColumn?: string}} [options]
 */
function surgery(table, incoming, options = {}) {
  const section = byTable.get(table);
  if (!section) {
    console.error(`✗ 快照里没有 ${table} 段`);
    process.exit(1);
  }
  const columns = columnsOf(section, table);
  const lines = section.body.split("\n");

  const kept = [];
  const replaceAt = [];
  let dropped = 0;
  for (const line of lines) {
    if (line.startsWith("INSERT INTO")) {
      const values = rowValuesOf(line);
      const mapId = bare(values?.get("map_id"));
      const toMapId = bare(values?.get("to_map_id"));
      const hitKeep = mapId !== null && mapId >= KEEP_FROM && mapId <= KEEP_TO;
      const hitDrop = mapId !== null && mapId >= DROP_FROM && mapId <= DROP_TO;
      const hitOrphan = options.dropByToMapId && toMapId !== null && toMapId >= DROP_FROM && toMapId <= DROP_TO;
      if (hitKeep) {
        replaceAt.push(kept.length);
      } else if (hitDrop || hitOrphan) {
        dropped += 1;
        continue;
      }
    }
    kept.push(line);
  }
  if (replaceAt.length === 0 && incoming.length === 0) {
    console.log(`  ${table}: 无改动`);
    return { body: section.body, count: section.count, dropped: 0 };
  }

  // id 冲突：文件里保留下来的行已占用的号
  const used = new Set();
  if (options.idColumn) {
    for (const line of kept) {
      if (!line.startsWith("INSERT INTO")) continue;
      const values = rowValuesOf(line);
      const id = bare(values?.get(options.idColumn));
      if (id !== null) used.add(Number(id));
    }
  }
  let nextId = used.size > 0 ? Math.max(...used) + 1 : 1;
  const rows = incoming.map((row) => {
    if (!options.idColumn) return row;
    const clone = { ...row };
    if (used.has(Number(clone[options.idColumn]))) {
      clone[options.idColumn] = nextId;
      used.add(nextId);
      nextId += 1;
    }
    return clone;
  });

  const insertAt = replaceAt.length > 0 ? replaceAt[0] : Math.max(0, kept.length - 1);
  const before = kept.slice(0, insertAt);
  const after = kept.slice(replaceAt.length > 0 ? replaceAt[replaceAt.length - 1] + 1 : insertAt);
  const body = [...before, ...rows.map((row) => insertLineOf(table, columns, row)), ...after].join("\n");
  const count = body.split("\n").filter((line) => line.startsWith("INSERT INTO")).length;
  console.log(`  ${table}: 换 ${replaceAt.length} 行 → ${rows.length} 行，删 ${dropped} 行（段内共 ${count} 行）`);
  return { body, count, dropped };
}

const replacements = new Map();

const mapColumns = columnsOf(byTable.get("maps"), "maps");
const mapRows = floors.map((row) => Object.fromEntries(mapColumns.map((name) => [name, row[name]])));
replacements.set("maps", surgery("maps", mapRows));

const collisionIncoming = db
  .prepare(`SELECT * FROM map_collisions WHERE map_id BETWEEN ? AND ? ORDER BY id`)
  .all(KEEP_FROM, KEEP_TO);
replacements.set("map_collisions", surgery("map_collisions", collisionIncoming, { idColumn: "id" }));

const areaIncoming = db
  .prepare(`SELECT * FROM map_spawn_areas WHERE map_id BETWEEN ? AND ? ORDER BY id`)
  .all(KEEP_FROM, KEEP_TO);
replacements.set("map_spawn_areas", surgery("map_spawn_areas", areaIncoming, { idColumn: "id" }));

const doorIncoming = db
  .prepare(`SELECT * FROM map_teleports WHERE map_id BETWEEN ? AND ? ORDER BY id`)
  .all(KEEP_FROM, KEEP_TO);
replacements.set("map_teleports", surgery("map_teleports", doorIncoming, { idColumn: "id", dropByToMapId: true }));

//#region 拼新文本
let next = text;
const tasks = [];
for (const [table, rep] of replacements) {
  const section = byTable.get(table);
  tasks.push({ start: section.start, end: section.end, body: `-- ===== ${table}（${rep.count} 行）=====\n${rep.body}` });
}
tasks.sort((a, b) => b.start - a.start);
for (const task of tasks) next = next.slice(0, task.start) + task.body + next.slice(task.end);

const finalSections = parseSections(next);
const counts = finalSections.map((s) => `${s.table}=${s.count}`);
const totalRows = finalSections.reduce((sum, s) => sum + s.count, 0);
const version = db.prepare("SELECT version FROM config_version").get()?.version ?? 0;
// 总行数允许千分位（历史文件里是 `9,574`），写回去统一成导出脚本的裸数字（导入读回校验要比字节）
next = next.replace(/-- 表 [\d,]+ 张 \/ 行 [\d,]+ 条/, `-- 表 ${finalSections.length} 张 / 行 ${totalRows} 条`);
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
