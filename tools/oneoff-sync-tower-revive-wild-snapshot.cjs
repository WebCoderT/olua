#!/usr/bin/env node
/**
 * 定向同步配置快照里的「试炼塔」行（#2099）
 *
 * 干跑：node tools/oneoff-sync-tower-revive-wild-snapshot.cjs
 * 写回：node tools/oneoff-sync-tower-revive-wild-snapshot.cjs --apply
 *
 * ## 为什么不整份重导、也不整段重建
 *
 * 本机开发库与 `server/data/config-sync.sql` 长期不是同一份东西：快照里有本地库没有的
 * 图（如 `00100`、`00009`–`00048` 那批），本地库里也有快照没有的（登月阁 `00201…`）。
 * 整份重导会把快照里那批配置抹掉；整段重建 `maps` 同样会让库中不存在的图消失。
 *
 * 所以这里只做**行级手术**：把 `maps` 段里 `map_id` ∈ `00101`–`00131` 的 31 条 INSERT
 * 换成库里现在那 31 行，其余行（含 `00100`）**原文本一字不动**；头部只同步
 * `counts` / 总行数 / `config-version`（行数不变，但重算一遍防手滑）。
 *
 * ## 断言
 *
 * 写回前确认库里塔就是 31 层 30–60 级、全部 `type='1'`（野外）、复活点一致；
 * 写回后重新解析一遍，逐行核对 31 条的 `type` / `revive_cx` / `revive_cy`。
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

const FIRST_ID = "00101";
const LAST_ID = "00131";
const FLOOR_COUNT = 31;
const FIRST_LEVEL = 30;
const WILD_TYPE = "1";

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

function insertLineOf(table, columns, row) {
  return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns
    .map((c) => sqlLiteral(row[c]))
    .join(", ")});`;
}

//#region 断言：库里的塔必须是 31 层 30–60 级、野外、复活点一致
const towers = db.prepare(`SELECT * FROM maps WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(FIRST_ID, LAST_ID);
if (towers.length !== FLOOR_COUNT) {
  console.error(`✗ 库里试炼塔不是 ${FLOOR_COUNT} 层（实际 ${towers.length}）`);
  process.exit(1);
}
for (let i = 0; i < towers.length; i += 1) {
  const row = towers[i];
  const expectId = "001" + String(i + 1).padStart(2, "0");
  if (row.map_id !== expectId) {
    console.error(`✗ 第 ${i + 1} 层应为 ${expectId}，实际 ${row.map_id}`);
    process.exit(1);
  }
  if (row.level !== FIRST_LEVEL + i) {
    console.error(`✗ ${row.map_id} 的 level 是 ${row.level}，期望 ${FIRST_LEVEL + i}`);
    process.exit(1);
  }
  if (row.type !== WILD_TYPE) {
    console.error(`✗ ${row.map_id} 的 type 是 ${row.type}，期望 ${WILD_TYPE}（先跑 oneoff-set-tower-revive-wild.cjs）`);
    process.exit(1);
  }
  if (row.revive_cx !== towers[0].revive_cx || row.revive_cy !== towers[0].revive_cy) {
    console.error(`✗ ${row.map_id} 的复活点 (${row.revive_cx}, ${row.revive_cy}) 与 1 层不一致（先跑 oneoff-set-tower-revive-wild.cjs）`);
    process.exit(1);
  }
}
console.log(
  `库形态正确：${towers[0].map_id}（${towers[0].label}）… ${towers[FLOOR_COUNT - 1].map_id}（${towers[FLOOR_COUNT - 1].label}）` +
    ` / 全野外 / 复活点 (${towers[0].revive_cx}, ${towers[0].revive_cy})`,
);
//#endregion

const sections = parseSections(text);
const byTable = new Map(sections.map((s) => [s.table, s]));
const mapsSection = byTable.get("maps");
if (!mapsSection) {
  console.error("快照里没有 maps 段 —— 格式变了？");
  process.exit(1);
}

/** 从已有 INSERT 里取列清单（快照的列顺序由 `canonicalColumns` 固定，沿用即可） */
const columnsMatch = /INSERT INTO "maps" \(([^)]+)\) VALUES/.exec(mapsSection.body);
if (!columnsMatch) {
  console.error("maps 段里没有 INSERT —— 格式变了？");
  process.exit(1);
}
const mapColumns = columnsMatch[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));

const towerIds = new Set(towers.map((row) => row.map_id));
const lines = mapsSection.body.split("\n");
const out = [];
let replaced = 0;
for (const line of lines) {
  if (line.startsWith("INSERT INTO")) {
    const values = rowValuesOf(line);
    const raw = values ? String(values.get("map_id") ?? "") : "";
    const mapId = raw.replace(/^'|'$/g, "").replace(/''/g, "'");
    if (towerIds.has(mapId)) {
      const row = towers.find((item) => item.map_id === mapId);
      out.push(insertLineOf("maps", mapColumns, row));
      replaced += 1;
      continue;
    }
  }
  out.push(line);
}
if (replaced !== FLOOR_COUNT) {
  console.error(`✗ 快照里只匹配到 ${replaced} 条试炼塔行（期望 ${FLOOR_COUNT}）`);
  process.exit(1);
}
const body = out.join("\n");

//#region 写回前自检：新正文里的 31 条确实达标
{
  let verified = 0;
  for (const line of body.split("\n")) {
    if (!line.startsWith("INSERT INTO")) continue;
    const values = rowValuesOf(line);
    const raw = String(values?.get("map_id") ?? "");
    const mapId = raw.replace(/^'|'$/g, "");
    if (!towerIds.has(mapId)) continue;
    const type = String(values.get("type") ?? "").replace(/^'|'$/g, "");
    const cx = values.get("revive_cx");
    const cy = values.get("revive_cy");
    if (type !== WILD_TYPE || cx !== sqlLiteral(towers[0].revive_cx) || cy !== sqlLiteral(towers[0].revive_cy)) {
      console.error(`✗ 新正文里 ${mapId} 仍是 type=${type} / 复活点=${cx},${cy}`);
      process.exit(1);
    }
    verified += 1;
  }
  if (verified !== FLOOR_COUNT) {
    console.error(`✗ 新正文自检只过了 ${verified} 条`);
    process.exit(1);
  }
  console.log(`  maps: 换掉 ${replaced} 条试炼塔行，自检 ${verified} 条全达标`);
}
//#endregion

//#region 拼新文本（只换 maps 段正文 + 头部计数/版本）
const mapCount = body.split("\n").filter((line) => line.startsWith("INSERT INTO")).length;
let next = text.slice(0, mapsSection.start) + `-- ===== maps（${mapCount} 行）=====\n${body}` + text.slice(mapsSection.end);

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
