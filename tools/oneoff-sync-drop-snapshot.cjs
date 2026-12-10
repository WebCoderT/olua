#!/usr/bin/env node
/**
 * 定向同步配置快照里的掉落两段（#2089）
 *
 * 干跑：node tools/oneoff-sync-drop-snapshot.cjs --db <olua.db>
 * 写回：node tools/oneoff-sync-drop-snapshot.cjs --db <olua.db> --apply
 *
 * ## 为什么不能全量导出
 *
 * 库里还有用户尚未提交的 WIP（地图 / 门 / 抽奖池 4 / 部分几何），全量 `config-export`
 * 会把它们一起带进 PR。所以只把 `drop_tables` / `monster_drops` 两段换成库里的最新序列化，
 * 其余段原样保留。
 *
 * ## 为什么是整段替换而不是行级
 *
 * 两张表的内容**整体重做**（旧 37 张 / 60 行引用的是 101 档时代的装备 id），
 * 没有一行需要保留，所以整段替换就是最小的改动面。
 *
 * ## 断言（写回前）
 *
 * - 库里 `drop_tables` 71 张（60 普通 + 10 BOSS + default）、`monster_drops` 70 行；
 * - 新生成的段头行数 == 段内 INSERT 条数；段头不重复；
 * - 头部总行数 == 各段之和；除这两段外**没有任何段的内容变化**。
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const configSql = require("../server/scripts/lib/config-sql.cjs");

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

const TABLE_ROWS = 71;
const DROP_ROWS = 70;
const TARGETS = ["drop_tables", "monster_drops"];

const oldText = fs.readFileSync(SQL_PATH, "utf8");
const fresh = configSql.build(DB_PATH);

//#region 一、断言：库里的形态正确
const db = new DatabaseSync(DB_PATH, { readOnly: true });
const tableCount = db.prepare("SELECT count(*) AS n FROM drop_tables").get().n;
const dropCount = db.prepare("SELECT count(*) AS n FROM monster_drops").get().n;
const hasDefault = db.prepare("SELECT count(*) AS n FROM drop_tables WHERE id = 'default'").get().n;
const dangling = db
  .prepare("SELECT count(*) AS n FROM monster_drops d LEFT JOIN drop_tables t ON t.id = d.table_id WHERE d.source = 'table' AND t.id IS NULL")
  .get().n;
const unconfigured = db
  .prepare("SELECT count(*) AS n FROM monsters m WHERE NOT EXISTS (SELECT 1 FROM monster_drops d WHERE d.monster_key = CAST(m.id AS TEXT))")
  .get().n;
db.close();

const problems = [];
if (tableCount !== TABLE_ROWS) problems.push(`drop_tables ${tableCount} 张（应 ${TABLE_ROWS}）`);
if (dropCount !== DROP_ROWS) problems.push(`monster_drops ${dropCount} 行（应 ${DROP_ROWS}）`);
if (hasDefault !== 1) problems.push("default 兜底表缺失");
if (dangling !== 0) problems.push(`有 ${dangling} 行映射指向不存在的表`);
if (unconfigured !== 0) problems.push(`有 ${unconfigured} 只怪没配掉落`);
if (problems.length > 0) {
  console.error("✗ 库形态不对，拒绝同步：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
//#endregion

//#region 二、按段拆分（旧快照 / 新导出）
const SECTION_RE = /^-- ===== (\w+)（([\d,]+) 行）=====$/;

function split(text) {
  const lines = text.split("\n");
  const sections = new Map();
  const header = [];
  let index = 0;
  while (index < lines.length && !SECTION_RE.test(lines[index])) {
    header.push(lines[index]);
    index += 1;
  }
  while (index < lines.length) {
    const head = lines[index];
    const match = SECTION_RE.exec(head);
    if (!match) break;
    const table = match[1];
    const body = [];
    index += 1;
    while (index < lines.length && !SECTION_RE.test(lines[index]) && lines[index] !== "COMMIT;") {
      body.push(lines[index]);
      index += 1;
    }
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    sections.set(table, { head, body });
  }
  const footer = lines.slice(index).join("\n");
  return { header, sections, footer };
}

const oldDoc = split(oldText);
const freshDoc = split(fresh.sql);

for (const table of TARGETS) {
  if (!oldDoc.sections.has(table)) {
    console.error(`旧快照缺段：${table}`);
    process.exit(1);
  }
  if (!freshDoc.sections.has(table)) {
    console.error(`新导出缺段：${table}`);
    process.exit(1);
  }
}
//#endregion

//#region 三、替换两段
const counts = new Map();
for (const [table, section] of oldDoc.sections) {
  counts.set(table, section.body.filter((line) => line.startsWith("INSERT")).length);
}

const sections = [...oldDoc.sections.keys()].map((table) => {
  if (!TARGETS.includes(table)) {
    const section = oldDoc.sections.get(table);
    return [section.head, ...section.body, ""].join("\n");
  }
  // fresh 段里带着自己的 `DELETE FROM` 行，这里只取 INSERT（DELETE 由下面统一加一行）
  const rows = freshDoc.sections.get(table).body.filter((line) => line.startsWith("INSERT"));
  counts.set(table, rows.length);
  return [`-- ===== ${table}（${rows.length} 行）=====`, `DELETE FROM "${table}";`, ...rows, ""].join("\n");
});

const totalRows = [...counts.values()].reduce((sum, value) => sum + value, 0);
const header = oldDoc.header.map((line) => {
  if (line.startsWith("-- 表 ") && line.includes(" 张 / 行 ")) {
    return line.replace(/^-- 表 (\d+) 张 \/ 行 [\d,]+ 条$/, (_, tables) => `-- 表 ${tables} 张 / 行 ${totalRows.toLocaleString("en-US")} 条`);
  }
  if (line.startsWith("-- config-version:")) return `-- config-version: ${fresh.stats.version}`;
  if (line.startsWith("-- counts:")) {
    const order = line.slice("-- counts: ".length).split(",").map((pair) => pair.split("=")[0]);
    return `-- counts: ${order.map((table) => `${table}=${counts.get(table) ?? 0}`).join(",")}`;
  }
  return line;
});

const out = `${header.join("\n")}\n${sections.join("\n")}${oldDoc.footer}`;
//#endregion

//#region 四、自检
const problems2 = [];
if (counts.get("drop_tables") !== TABLE_ROWS) problems2.push(`drop_tables 段 ${counts.get("drop_tables")} 行（应 ${TABLE_ROWS}）`);
if (counts.get("monster_drops") !== DROP_ROWS) problems2.push(`monster_drops 段 ${counts.get("monster_drops")} 行（应 ${DROP_ROWS}）`);

const heads = [...out.matchAll(/^-- ===== (\w+)（([\d,]+) 行）=====$/gm)];
const seen = new Set();
for (const [, table, declared] of heads) {
  if (seen.has(table)) problems2.push(`段头重复：${table}`);
  seen.add(table);
  const declaredCount = Number(declared.replace(/,/g, ""));
  const start = out.indexOf(`-- ===== ${table}（`);
  const next = heads.find((head) => head.index > start);
  const body = out.slice(start, next ? next.index : out.indexOf("\nCOMMIT;"));
  const actual = body.split("\n").filter((line) => line.startsWith("INSERT")).length;
  if (declaredCount !== actual) problems2.push(`段 ${table}：头写 ${declaredCount} 行、正文 ${actual} 行`);
  if ((counts.get(table) ?? 0) !== actual) problems2.push(`段 ${table}：counts 写 ${counts.get(table)}、正文 ${actual} 行`);
}

const headerTotal = /^-- 表 \d+ 张 \/ 行 ([\d,]+) 条$/m.exec(out);
if (!headerTotal || Number(headerTotal[1].replace(/,/g, "")) !== totalRows) {
  problems2.push(`头部总行数与各段之和 ${totalRows} 不一致`);
}

// 除这两段外，任何段的正文都不许变
for (const [table, section] of oldDoc.sections) {
  if (TARGETS.includes(table)) continue;
  const needle = [section.head, ...section.body].join("\n");
  if (!out.includes(needle)) problems2.push(`段 ${table} 被意外改动`);
}

if (problems2.length > 0) {
  console.error("✗ 生成结果自检失败：");
  for (const problem of problems2) console.error(`  - ${problem}`);
  process.exit(1);
}
//#endregion

console.log(`旧快照：drop_tables ${oldDoc.sections.get("drop_tables").body.length} / monster_drops ${oldDoc.sections.get("monster_drops").body.length}`);
console.log(
  `新快照：drop_tables ${counts.get("drop_tables")} / monster_drops ${counts.get("monster_drops")} · 总 ${totalRows.toLocaleString("en-US")} 行 · v${fresh.stats.version}`,
);
console.log(`表数：${counts.size} 张（段头 ${heads.length} 个，无重复）`);

if (!APPLY) {
  fs.writeFileSync("/tmp/config-sync-2089.sql", out);
  console.log("\n干跑：结果写在 /tmp/config-sync-2089.sql，加 --apply 覆盖 server/data/config-sync.sql");
  process.exit(0);
}

configSql.writeAtomic(SQL_PATH, out);
console.log(`\n已写回 ${path.relative(process.cwd(), SQL_PATH)}`);
