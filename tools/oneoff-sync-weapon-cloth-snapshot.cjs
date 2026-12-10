#!/usr/bin/env node
/**
 * 定向同步配置快照里的武器 / 衣服段（#2083）
 *
 * 干跑：node tools/oneoff-sync-weapon-cloth-snapshot.cjs
 * 写回：node tools/oneoff-sync-weapon-cloth-snapshot.cjs --apply
 *
 * ## 为什么不能全量导出
 *
 * 库里还有用户尚未提交的改动（地图 / 抽奖池 4 / 部分几何），全量 `config-export` 会把它们
 * 一起带进 PR。所以这里**以现有快照为基底做行级手术**，只动三张表的指定行：
 *
 * | 表 | 保留 | 替换 |
 * |---|---|---|
 * | `equipments` | 非武器 / 衣服行（配饰 234 行，原样） | 武器 / 衣服 36 行（从库重新序列化） |
 * | `equipment_variants` | 非武器 / 衣服变体（3510 行，原样） | 540 行 |
 * | `lottery_items` | 池 1 / 池 4（快照原样） | 池 2 / 池 3 → 各 18 行 |
 *
 * 行文本用 `config-sql.build()` 同一份序列化（同一列序、同一字面量转义），不手写 SQL。
 *
 * ## 断言（写回前）
 *
 * - 装备 270 行（配饰 234 + 武器 18 + 衣服 18），变体 4050 行（270 × 15）；
 * - 抽奖池 2 / 3 各 18 行、`sort_order` = 0…17；
 * - 段头行数 == 段内 INSERT 条数 == `-- counts:` 里写的数；段头不重复；
 * - 头部总行数 == 各段之和。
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

const TIER_LEVELS = [1, 5, 10, 15, 20, 30, 40, 50, 61, 121, 181, 241, 301, 361, 421, 481, 541, 601];
const EQUIPMENT_ROWS = 270;
const VARIANT_ROWS = 4050;
const LOTTERY_ROWS = 53;

const db = new DatabaseSync(DB_PATH, { readOnly: true });
const oldText = fs.readFileSync(SQL_PATH, "utf8");
const fresh = configSql.build(DB_PATH);
db.close();

//#region 一、断言：库里的形态正确
const freshDb = new DatabaseSync(DB_PATH, { readOnly: true });
const weaponCount = freshDb.prepare("SELECT count(*) AS n FROM equipments WHERE slot = 'weapon'").get().n;
const clothCount = freshDb.prepare("SELECT count(*) AS n FROM equipments WHERE slot = 'cloth'").get().n;
const equipCount = freshDb.prepare("SELECT count(*) AS n FROM equipments").get().n;
const variantCount = freshDb.prepare("SELECT count(*) AS n FROM equipment_variants").get().n;
const poolRows = freshDb
  .prepare("SELECT pool_id, count(*) AS n, min(sort_order) AS lo, max(sort_order) AS hi FROM lottery_items WHERE pool_id IN (2,3) GROUP BY pool_id")
  .all();
const levels = freshDb
  .prepare("SELECT DISTINCT level FROM equipments WHERE slot IN ('weapon','cloth') ORDER BY level")
  .all()
  .map((row) => row.level);
freshDb.close();

const problems = [];
if (weaponCount !== TIER_LEVELS.length) problems.push(`武器 ${weaponCount} 件（应 ${TIER_LEVELS.length}）`);
if (clothCount !== TIER_LEVELS.length) problems.push(`衣服 ${clothCount} 件（应 ${TIER_LEVELS.length}）`);
if (equipCount !== EQUIPMENT_ROWS) problems.push(`装备总 ${equipCount} 行（应 ${EQUIPMENT_ROWS}）`);
if (variantCount !== VARIANT_ROWS) problems.push(`变体总 ${variantCount} 行（应 ${VARIANT_ROWS}）`);
if (levels.join(",") !== TIER_LEVELS.join(",")) problems.push(`档位序列不对：${levels.join(",")}`);
for (const pool of [2, 3]) {
  const row = poolRows.find((item) => item.pool_id === pool);
  if (!row) problems.push(`抽奖池 ${pool} 没有条目`);
  else if (row.n !== TIER_LEVELS.length || row.lo !== 0 || row.hi !== TIER_LEVELS.length - 1) {
    problems.push(`抽奖池 ${pool} 是 ${row.n} 行（sort_order ${row.lo}…${row.hi}，应 ${TIER_LEVELS.length} 行 0…${TIER_LEVELS.length - 1}）`);
  }
}
if (problems.length > 0) {
  console.error("✗ 库形态不对，拒绝同步：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
//#endregion

//#region 二、按段拆分（旧快照 / 新导出）
const SECTION_RE = /^-- ===== (\w+)（([\d,]+) 行）=====$/;

/** 把一份快照拆成 { header, sections: Map<table, { head, body: string[], tail }>, footer } */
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
    // 段尾的空行留给重建时统一处理
    while (body.length > 0 && body[body.length - 1] === "") body.pop();
    sections.set(table, { head, body });
  }
  const footer = lines.slice(index).join("\n");
  return { header, sections, footer };
}

const oldDoc = split(oldText);
const freshDoc = split(fresh.sql);

/** 段内 INSERT 行 → 首列字面量（用来判前缀 / pool_id） */
function firstValue(line) {
  const match = /^INSERT INTO "[^"]+" \([^)]*\) VALUES \('([^']*)'/.exec(line);
  return match ? match[1] : null;
}

/** 抽奖池行：第 2 列是 good_id，第 1 列是 pool_id（数字） */
function poolIdOf(line) {
  const match = /^INSERT INTO "[^"]+" \([^)]*\) VALUES \((\d+),/.exec(line);
  return match ? Number(match[1]) : null;
}

function rebuildSection(table, rows) {
  return [`-- ===== ${table}（${rows.length} 行）=====`, `DELETE FROM "${table}";`, ...rows, ""].join("\n");
}
//#endregion

//#region 三、构造三段
const isWeaponCloth = (id) => typeof id === "string" && (id.startsWith("weapon_") || id.startsWith("clothes_"));

function mergeRows(table, keepOld, takeFresh) {
  const oldSection = oldDoc.sections.get(table);
  const freshSection = freshDoc.sections.get(table);
  if (!oldSection || !freshSection) throw new Error(`段缺失：${table}`);
  const kept = oldSection.body.filter((line) => line.startsWith("INSERT") && keepOld(line));
  const taken = freshSection.body.filter((line) => line.startsWith("INSERT") && takeFresh(line));
  return [...kept, ...taken];
}

const equipmentRows = mergeRows("equipments", (line) => !isWeaponCloth(firstValue(line)), (line) => isWeaponCloth(firstValue(line)));
const variantRows = mergeRows(
  "equipment_variants",
  (line) => !isWeaponCloth(firstValue(line)),
  (line) => isWeaponCloth(firstValue(line)),
);
const lotteryRows = mergeRows(
  "lottery_items",
  (line) => !["2", "3"].includes(String(poolIdOf(line))),
  (line) => ["2", "3"].includes(String(poolIdOf(line))),
);
//#endregion

//#region 四、拼回整份快照
const counts = new Map();
for (const [table, section] of oldDoc.sections) counts.set(table, section.body.filter((line) => line.startsWith("INSERT")).length);
counts.set("equipments", equipmentRows.length);
counts.set("equipment_variants", variantRows.length);
counts.set("lottery_items", lotteryRows.length);

const sections = [...oldDoc.sections.keys()].map((table) => {
  if (table === "equipments") return rebuildSection("equipments", equipmentRows);
  if (table === "equipment_variants") return rebuildSection("equipment_variants", variantRows);
  if (table === "lottery_items") return rebuildSection("lottery_items", lotteryRows);
  const section = oldDoc.sections.get(table);
  return [section.head, ...section.body, ""].join("\n");
});

const totalRows = [...counts.values()].reduce((sum, value) => sum + value, 0);
const header = oldDoc.header
  .map((line) => {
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

//#region 五、自检
const problems2 = [];
if (equipmentRows.length !== EQUIPMENT_ROWS) problems2.push(`装备段 ${equipmentRows.length} 行（应 ${EQUIPMENT_ROWS}）`);
if (variantRows.length !== VARIANT_ROWS) problems2.push(`变体段 ${variantRows.length} 行（应 ${VARIANT_ROWS}）`);
if (lotteryRows.length !== LOTTERY_ROWS) problems2.push(`抽奖段 ${lotteryRows.length} 行（应 ${LOTTERY_ROWS}）`);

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

if (problems2.length > 0) {
  console.error("✗ 生成结果自检失败：");
  for (const problem of problems2) console.error(`  - ${problem}`);
  process.exit(1);
}
//#endregion

console.log(`旧快照：装备 ${counts.get("equipments")} / 变体 ${counts.get("equipment_variants")} / 抽奖 ${counts.get("lottery_items")}`);
console.log(`新快照：装备 ${equipmentRows.length} / 变体 ${variantRows.length} / 抽奖 ${lotteryRows.length} · 总 ${totalRows} 行 · v${fresh.stats.version}`);
console.log(`表数：${counts.size} 张（段头 ${heads.length} 个，无重复）`);

if (!APPLY) {
  fs.writeFileSync("/tmp/config-sync-2083.sql", out);
  console.log("\n干跑：结果写在 /tmp/config-sync-2083.sql，加 --apply 覆盖 server/data/config-sync.sql");
  process.exit(0);
}

configSql.writeAtomic(SQL_PATH, out);
console.log(`\n已写回 ${path.relative(process.cwd(), SQL_PATH)}`);
