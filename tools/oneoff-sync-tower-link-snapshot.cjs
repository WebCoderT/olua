#!/usr/bin/env node
/**
 * 定向同步配置快照里的「试炼塔串联」两段（#2079）
 *
 * 干跑：node tools/oneoff-sync-tower-link-snapshot.cjs
 * 写回：node tools/oneoff-sync-tower-link-snapshot.cjs --apply
 *
 * ## 为什么还是行级手术
 * 本地开发库与 `config-sync.sql` 长期不是同一份东西（见 `oneoff-sync-tower-snapshot.cjs`
 * 头部注释）：快照里有库里不存在的 40 张图、158 条传送点，整份重导会把它们抹掉。
 * 这里只碰 `map_teleports` / `map_spawn_areas` 两段。
 *
 * ## 顺手清掉改号前的旧门
 * #2075 把塔从「50 层 11–60 级」重排成「31 层 30–60 级」，但快照里那批门是按**旧层号**
 * 配的，语义已经全错：
 * - `00101`–`00115` 各一扇「青溪村 → `00000`」（id 107–122 中的 15 条，旧口径「每层回村」）；
 * - `00001` 上三扇「160 / 170 / 180 级 BOSS 刷怪区」指向 `00103` / `00109` / `00115`（id 168–170），
 *   这三个 id 现在是「试炼塔3层 / 9层 / 15层」= 32 / 38 / 44 级。
 * 判据是 `map_id` 或 `to_map_id` 落在 `00101`–`00131` 区间 → 整条换掉。
 *
 * ## 断言
 * 写回前先按库复核 62 扇门 + 31 个刷怪区（与 `oneoff-link-tower-floors.cjs` 同一套判据），
 * 对不上就拒绝改快照。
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

const FLOOR_FROM = "00101";
const FLOOR_TO = "00131";
const FLOOR_COUNT = 31;

const db = new DatabaseSync(DB_PATH, { readOnly: true });

//#region 一、断言：库里的塔形态正确
const doors = db
  .prepare(`SELECT * FROM map_teleports WHERE map_id BETWEEN ? AND ? ORDER BY map_id, id`)
  .all(FLOOR_FROM, FLOOR_TO);
if (doors.length !== FLOOR_COUNT * 2) {
  console.error(`✗ 塔内门不是 ${FLOOR_COUNT * 2} 扇（实际 ${doors.length}）—— 先跑 oneoff-link-tower-floors.cjs`);
  process.exit(1);
}
const pairs = new Set(doors.map((d) => `${d.map_id}->${d.to_map_id}`));
if (pairs.size !== doors.length) {
  console.error("✗ 塔内门有重复的 (map_id, to_map_id)");
  process.exit(1);
}
const FEED = db.prepare(`SELECT * FROM map_teleports WHERE to_map_id = ? AND map_id NOT BETWEEN ? AND ?`).get(
  FLOOR_FROM,
  FLOOR_FROM,
  FLOOR_TO,
);
if (!FEED) {
  console.error(`✗ 没有「外面进塔」的门（→ ${FLOOR_FROM}）`);
  process.exit(1);
}
const areas = db
  .prepare(`SELECT * FROM map_spawn_areas WHERE map_id BETWEEN ? AND ? ORDER BY map_id`)
  .all(FLOOR_FROM, FLOOR_TO);
if (areas.length !== FLOOR_COUNT) {
  console.error(`✗ 塔内刷怪区不是 ${FLOOR_COUNT} 个（实际 ${areas.length}）`);
  process.exit(1);
}
for (const area of areas) {
  const level = db.prepare(`SELECT level FROM maps WHERE map_id = ?`).get(area.map_id)?.level;
  if (String(area.monster_key) !== String(level)) {
    console.error(`✗ ${area.map_id} 的刷怪区放的是 ${area.monster_key} 号怪，该层是 ${level} 级`);
    process.exit(1);
  }
}
console.log(`库形态正确：塔内门 ${doors.length} 扇（含进塔门 #${FEED.id}），刷怪区 ${areas.length} 个`);
//#endregion

//#region 二、按行扫描解析快照（跳过重复段头空壳）
const text = fs.readFileSync(SQL_PATH, "utf8");
const lines = text.split("\n");
const HEADER_RE = /^-- ===== (\w+)（(\d+) 行）=====$/;

const rawSections = [];
lines.forEach((line, index) => {
  const m = HEADER_RE.exec(line);
  if (m) rawSections.push({ table: m[1], count: Number(m[2]), headerLine: index });
});

const byTable = new Map();
let duplicates = 0;
for (let i = 0; i < rawSections.length; i += 1) {
  const cur = rawSections[i];
  const next = rawSections[i + 1];
  const bodyEnd = next ? next.headerLine : lines.length;
  const body = lines.slice(cur.headerLine + 1, bodyEnd);
  if (body.every((l) => l.trim() === "") && next && next.table === cur.table) {
    duplicates += 1;
    continue;
  }
  if (byTable.has(cur.table)) {
    console.error(`✗ 段 ${cur.table} 仍然重复，脚本不敢动`);
    process.exit(1);
  }
  byTable.set(cur.table, { table: cur.table, count: cur.count, body });
}
if (duplicates > 0) console.log(`解析：合并了 ${duplicates} 处重复段头`);
//#endregion

//#region 三、逐行拆值（引号内的逗号不算分隔）
function splitValues(raw) {
  const out = [];
  let cur = "";
  let inStr = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (ch === "'") {
        if (raw[i + 1] === "'") {
          cur += "''";
          i += 1;
          continue;
        }
        inStr = false;
        cur += ch;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === "'") {
      inStr = true;
      cur += ch;
      continue;
    }
    if (ch === ",") {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") out.push(cur.trim());
  return out;
}

function parseInsert(table, line) {
  const m = new RegExp(`^INSERT INTO "${table}" \\(([^)]+)\\) VALUES \\((.*)\\);$`).exec(line);
  if (!m) return null;
  const columns = m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, ""));
  const values = splitValues(m[2]);
  if (columns.length !== values.length) return null;
  const row = {};
  columns.forEach((c, i) => {
    row[c] = unbare(values[i]);
  });
  return { columns, row };
}

/**
 * SQL 字面量 → 裸值（`'00101'` → `00101`、`107` → 107、`NULL` → null）
 *
 * 不剥引号的话 `row.map_id` 会带上单引号，`inTower('00101')` 永远 false ——
 * 第一次干跑就是「删 0 行」，看着像成功其实什么都没删。
 */
function unbare(literal) {
  if (literal === "NULL") return null;
  if (literal.startsWith("'") && literal.endsWith("'")) {
    return literal.slice(1, -1).replace(/''/g, "'");
  }
  const num = Number(literal);
  return Number.isFinite(num) ? num : literal;
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  return `'${String(value).replace(/'/g, "''")}'`;
}

function insertLineOf(table, columns, row) {
  return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns
    .map((c) => sqlLiteral(row[c]))
    .join(", ")});`;
}

const inTower = (id) => typeof id === "string" && id >= FLOOR_FROM && id <= FLOOR_TO;
//#endregion

//#region 四、重建两段
function columnsOf(table) {
  const section = byTable.get(table);
  if (!section) return null;
  const first = section.body.find((l) => l.startsWith("INSERT INTO"));
  if (!first) return null;
  return parseInsert(table, first)?.columns ?? null;
}

/** map_teleports：删掉所有「与塔相关」的行（旧青溪村门 / 旧 BOSS 区门），再追加库里的塔门 */
function rebuildTeleports() {
  const table = "map_teleports";
  const section = byTable.get(table);
  if (!section) {
    console.error(`✗ 快照里没有 ${table} 段`);
    process.exit(1);
  }
  const columns = columnsOf(table);
  const keep = [];
  const removed = [];
  for (const line of section.body) {
    if (line.startsWith("INSERT INTO")) {
      const parsed = parseInsert(table, line);
      const row = parsed?.row;
      const hit = row && (inTower(row.map_id) || inTower(row.to_map_id));
      if (hit) {
        removed.push(`#${row.id} ${row.map_id}→${row.to_map_id}「${row.label}」`);
        continue;
      }
    }
    keep.push(line);
  }
  while (keep.length && keep[keep.length - 1].trim() === "") keep.pop();

  const rows = [
    ...db.prepare(`SELECT * FROM map_teleports WHERE map_id BETWEEN ? AND ?`).all(FLOOR_FROM, FLOOR_TO),
    db.prepare(`SELECT * FROM map_teleports WHERE to_map_id = ? AND map_id NOT BETWEEN ? AND ?`).get(
      FLOOR_FROM,
      FLOOR_FROM,
      FLOOR_TO,
    ),
  ].sort((a, b) => a.id - b.id);

  // 段内 id 不能撞（导入是整段 DELETE + INSERT）
  const ids = rows.map((r) => r.id);
  if (new Set(ids).size !== ids.length) {
    console.error("✗ 追加的塔门里有重复 id");
    process.exit(1);
  }
  const keptIds = new Set(
    keep.filter((l) => l.startsWith("INSERT INTO")).map((l) => Number(parseInsert(table, l)?.row.id)),
  );
  for (const id of ids) {
    if (keptIds.has(id)) {
      console.error(`✗ 塔门 #${id} 与快照里保留的行撞 id`);
      process.exit(1);
    }
  }

  keep.push(...rows.map((row) => insertLineOf(table, columns, row)));
  const count = keep.filter((l) => l.startsWith("INSERT INTO")).length;
  console.log(`  ${table}: 删 ${removed.length} 行（${removed.slice(0, 4).join(" / ")}${removed.length > 4 ? " …" : ""}）→ 追加 ${rows.length} 行（段内 ${count} 行）`);
  return { table, body: keep, count };
}

/** map_spawn_areas：删掉塔区间的行（当前没有），追加库里 31 个 */
function rebuildSpawnAreas() {
  const table = "map_spawn_areas";
  const section = byTable.get(table);
  if (!section) {
    console.error(`✗ 快照里没有 ${table} 段`);
    process.exit(1);
  }
  const columns = columnsOf(table);
  const keep = [];
  let removed = 0;
  for (const line of section.body) {
    if (line.startsWith("INSERT INTO")) {
      const row = parseInsert(table, line)?.row;
      if (row && inTower(row.map_id)) {
        removed += 1;
        continue;
      }
    }
    keep.push(line);
  }
  while (keep.length && keep[keep.length - 1].trim() === "") keep.pop();

  const rows = db.prepare(`SELECT * FROM map_spawn_areas WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(
    FLOOR_FROM,
    FLOOR_TO,
  );
  const keptIds = new Set(
    keep.filter((l) => l.startsWith("INSERT INTO")).map((l) => Number(parseInsert(table, l)?.row.id)),
  );
  for (const row of rows) {
    if (keptIds.has(row.id)) {
      console.error(`✗ 刷怪区 #${row.id}（${row.map_id}）与快照里保留的行撞 id`);
      process.exit(1);
    }
  }

  keep.push(...rows.map((row) => insertLineOf(table, columns, row)));
  const count = keep.filter((l) => l.startsWith("INSERT INTO")).length;
  console.log(`  ${table}: 删 ${removed} 行 → 追加 ${rows.length} 行（段内 ${count} 行）`);
  return { table, body: keep, count };
}
//#endregion

//#region 五、拼新文本
const replacements = [rebuildTeleports(), rebuildSpawnAreas()];
const replacementByTable = new Map(replacements.map((r) => [r.table, r]));

const output = [];
let index = 0;
while (index < lines.length) {
  const m = HEADER_RE.exec(lines[index]);
  if (!m) {
    output.push(lines[index]);
    index += 1;
    continue;
  }
  const table = m[1];
  let cursor = index + 1;
  while (cursor < lines.length && HEADER_RE.test(lines[cursor]) && HEADER_RE.exec(lines[cursor])[1] === table) {
    cursor += 1;
  }
  let end = cursor;
  while (end < lines.length) {
    const nextHeader = HEADER_RE.exec(lines[end]);
    if (nextHeader && nextHeader[1] !== table) break;
    if (nextHeader && nextHeader[1] === table) {
      end += 1;
      continue;
    }
    end += 1;
  }
  let bodyLines = lines.slice(cursor, end);
  const replacement = replacementByTable.get(table);
  if (replacement) bodyLines = replacement.body;
  const count = bodyLines.filter((l) => l.startsWith("INSERT INTO")).length;
  output.push(`-- ===== ${table}（${count} 行）=====`);
  const trimmed = [...bodyLines];
  while (trimmed.length && trimmed[trimmed.length - 1].trim() === "") trimmed.pop();
  output.push(...trimmed);
  output.push("");
  index = end;
}
//#endregion

//#region 六、重算头部
let next = output.join("\n");
const finalSections = [];
{
  const outLines = next.split("\n");
  outLines.forEach((line) => {
    const m = HEADER_RE.exec(line);
    if (m) finalSections.push({ table: m[1], count: Number(m[2]) });
  });
}
const counts = finalSections.map((s) => `${s.table}=${s.count}`);
const totalRows = finalSections.reduce((sum, s) => sum + s.count, 0);
const version = db.prepare("SELECT version FROM config_version").get()?.version ?? 0;
if (!/-- 表 \d+ 张 \/ 行 \d+ 条/.test(next)) {
  console.error("✗ 头部没有「表 N 张 / 行 N 条」这一行，不敢改");
  process.exit(1);
}
next = next.replace(/-- 表 \d+ 张 \/ 行 \d+ 条/, `-- 表 ${finalSections.length} 张 / 行 ${totalRows} 条`);
next = next.replace(/-- counts: [^\n]+/, `-- counts: ${counts.join(",")}`);
next = next.replace(/-- config-version: \d+/, `-- config-version: ${version}`);
console.log(`头部：表 ${finalSections.length} 张 / 行 ${totalRows} 条 / version ${version}`);

const dupHeaders = finalSections.map((s) => s.table).filter((t, i, arr) => arr.indexOf(t) !== i);
if (dupHeaders.length > 0) {
  console.error(`✗ 仍有重复段头：${[...new Set(dupHeaders)].join(",")}`);
  process.exit(1);
}
//#endregion

if (!APPLY) {
  console.log("\n干跑结束。加 --apply 写回（建议先 cp 备份这份 SQL）。");
  process.exit(0);
}
fs.writeFileSync(SQL_PATH, next);
console.log(`\n已写回 ${SQL_PATH}`);
