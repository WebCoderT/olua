#!/usr/bin/env node
/**
 * 定向同步配置快照里的衣服素材行（#2085）
 *
 * 干跑：node tools/oneoff-sync-cloth-asset-snapshot.cjs
 * 写回：node tools/oneoff-sync-cloth-asset-snapshot.cjs --apply
 *
 * ## 为什么只做行级手术
 *
 * 库里还有用户未提交的地图 / 抽奖池等改动（config_version 已被管理端 bump 多次），
 * 全量 `config-export` 会把它们一并带进 PR。这里只替换 `equipments` 段的 18 行
 * `clothes_*`（素材路径），其余 252 行与所有其它段保持旧快照原样。
 *
 * ## 断言
 *
 * - 装备段仍 270 行（252 行原样 + 18 行衣服）；
 * - 18 行衣服的 `icon` 只指向 14 套编号；
 * - 段头不重复；段头声明数 == 正文 INSERT 数 == counts；头部总数 == 各段之和。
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

const EQUIPMENT_ROWS = 270;
const CLOTH_ROWS = 18;
const CLOTH_CODES = ["016", "015", "029", "005", "030", "031", "006", "021", "017", "028", "014", "022", "027", "026"];

const oldText = fs.readFileSync(SQL_PATH, "utf8");
const fresh = configSql.build(DB_PATH);

//#region 一、库形态断言
{
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const total = db.prepare("SELECT count(*) AS n FROM equipments").get().n;
  const cloth = db.prepare("SELECT id, level, icon FROM equipments WHERE slot='cloth' ORDER BY level").all();
  const codes = [...new Set(cloth.map((row) => row.icon.split("/").pop()))].sort();
  db.close();
  const problems = [];
  if (total !== EQUIPMENT_ROWS) problems.push(`装备 ${total} 行（应 ${EQUIPMENT_ROWS}）`);
  if (cloth.length !== CLOTH_ROWS) problems.push(`衣服 ${cloth.length} 行（应 ${CLOTH_ROWS}）`);
  if (codes.join(",") !== [...CLOTH_CODES].sort().join(",")) problems.push(`衣服引用的素材编号不对：${codes.join(",")}`);
  for (const row of cloth) {
    if (row.icon !== `equipment/clothes/icon/${row.icon.split("/").pop()}`) problems.push(`${row.id} 的 icon 路径形态异常`);
  }
  if (problems.length) {
    console.error("✗ 库形态不对，拒绝同步：");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
}
//#endregion

//#region 二、拆段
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
  return { header, sections, footer: lines.slice(index).join("\n") };
}

const firstValue = (line) => {
  const match = /^INSERT INTO "[^"]+" \([^)]*\) VALUES \('([^']*)'/.exec(line);
  return match ? match[1] : null;
};
const isCloth = (id) => typeof id === "string" && id.startsWith("clothes_");

const oldDoc = split(oldText);
const freshDoc = split(fresh.sql);
const oldSection = oldDoc.sections.get("equipments");
const freshSection = freshDoc.sections.get("equipments");
if (!oldSection || !freshSection) {
  console.error("✗ 缺 equipments 段");
  process.exit(1);
}

const kept = oldSection.body.filter((line) => line.startsWith("INSERT") && !isCloth(firstValue(line)));
const taken = freshSection.body.filter((line) => line.startsWith("INSERT") && isCloth(firstValue(line)));
const equipmentRows = [...kept, ...taken];
//#endregion

//#region 三、拼回
const counts = new Map();
for (const [table, section] of oldDoc.sections) {
  counts.set(table, section.body.filter((line) => line.startsWith("INSERT")).length);
}
counts.set("equipments", equipmentRows.length);

const sections = [...oldDoc.sections.keys()].map((table) => {
  if (table !== "equipments") {
    const section = oldDoc.sections.get(table);
    return [section.head, ...section.body, ""].join("\n");
  }
  return [`-- ===== equipments（${equipmentRows.length} 行）=====`, 'DELETE FROM "equipments";', ...equipmentRows, ""].join("\n");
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
const problems = [];
if (equipmentRows.length !== EQUIPMENT_ROWS) problems.push(`装备段 ${equipmentRows.length} 行（应 ${EQUIPMENT_ROWS}）`);
if (taken.length !== CLOTH_ROWS) problems.push(`衣服行 ${taken.length} 行（应 ${CLOTH_ROWS}）`);

const heads = [...out.matchAll(/^-- ===== (\w+)（([\d,]+) 行）=====$/gm)];
const seen = new Set();
for (const head of heads) {
  const [, table, declared] = head;
  if (seen.has(table)) problems.push(`段头重复：${table}`);
  seen.add(table);
  const declaredCount = Number(declared.replace(/,/g, ""));
  const start = out.indexOf(`-- ===== ${table}（`);
  const next = heads.find((item) => item.index > start);
  const body = out.slice(start, next ? next.index : out.indexOf("\nCOMMIT;"));
  const actual = body.split("\n").filter((line) => line.startsWith("INSERT")).length;
  if (declaredCount !== actual) problems.push(`段 ${table}：头写 ${declaredCount} 行、正文 ${actual} 行`);
  if ((counts.get(table) ?? 0) !== actual) problems.push(`段 ${table}：counts 写 ${counts.get(table)}、正文 ${actual} 行`);
}

const headerTotal = /^-- 表 \d+ 张 \/ 行 ([\d,]+) 条$/m.exec(out);
if (!headerTotal || Number(headerTotal[1].replace(/,/g, "")) !== totalRows) {
  problems.push(`头部总行数与各段之和 ${totalRows} 不一致`);
}

if (problems.length) {
  console.error("✗ 生成结果自检失败：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
//#endregion

console.log(`旧快照装备段：${counts.get("equipments")} 行（本次替换衣服 ${taken.length} 行、保留 ${kept.length} 行）`);
console.log(`新快照：总 ${totalRows} 行 · v${fresh.stats.version} · 段头 ${heads.length} 个（无重复）`);

if (!APPLY) {
  fs.writeFileSync("/tmp/config-sync-2085.sql", out);
  console.log("干跑：结果写在 /tmp/config-sync-2085.sql，加 --apply 覆盖 server/data/config-sync.sql");
  process.exit(0);
}

configSql.writeAtomic(SQL_PATH, out);
console.log(`已写回 ${path.relative(process.cwd(), SQL_PATH)}`);
