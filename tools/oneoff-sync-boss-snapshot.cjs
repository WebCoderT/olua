#!/usr/bin/env node
/**
 * 定向同步配置快照里的「转生 BOSS」行（#2077）
 *
 * 干跑：node tools/oneoff-sync-boss-snapshot.cjs
 * 写回：node tools/oneoff-sync-boss-snapshot.cjs --apply
 *
 * ## 为什么还是行级手术
 * 本地开发库与 `config-sync.sql` 长期不是同一份东西（见 `oneoff-sync-tower-snapshot.cjs`
 * 头部注释）：快照里有库里不存在的 40 张图、158 条传送点，整份重导会把它们抹掉。
 * 所以这里同样只碰 `monsters` / `monster_presentation` 两段，其余行原文本不动。
 *
 * ## 顺手修一个 bug
 * #2073 的 `oneoff-sync-60-growth-snapshot.cjs` 给 5 个段（`growth_scalars` /
 * `monster_presentation` / `monsters` / `rebirths` / `role_level_curves`）各写了**两遍段头**，
 * `audit-config-snapshot` 没抓（它按段头计数，重复头会让前一段 body 为空但计数照样对）。
 * 本脚本按行扫描解析，重复段头直接合并掉 —— 修完这 5 处。
 *
 * ## 断言
 * 写回前先确认库里的 boss 就是 10 只 61…601、数值统一 BOSS 档，否则拒绝改快照。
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

const BOSS_DIRS = ["127", "133", "134", "135", "142", "146", "149", "151", "152", "153"];
const BOSS_IDS = new Set(BOSS_DIRS);
const EXPECTED_LEVELS = [61, 121, 181, 241, 301, 361, 421, 481, 541, 601];

const db = new DatabaseSync(DB_PATH, { readOnly: true });

//#region 一、断言：库里的 boss 形态正确
const bosses = db.prepare("select * from monsters where tier = 'boss' order by level").all();
if (bosses.length !== 10) {
  console.error(`✗ 库里 tier='boss' 不是 10 只（实际 ${bosses.length}）—— 先跑 oneoff-add-rebirth-bosses.cjs`);
  process.exit(1);
}
const levels = bosses.map((b) => b.level);
if (levels.join(",") !== EXPECTED_LEVELS.join(",")) {
  console.error(`✗ boss 等级序列是 ${levels.join(",")}，期望 ${EXPECTED_LEVELS.join(",")}`);
  process.exit(1);
}
if (!bosses.every((b) => BOSS_IDS.has(String(b.id)))) {
  console.error(`✗ boss id 集合与资源目录不一致：${bosses.map((b) => b.id).join(",")}`);
  process.exit(1);
}
if (!bosses.every((b) => b.max_hp === 189196 && b.physical_attack_max === 7568 && b.physical_defense_max === 3140)) {
  console.error("✗ boss 数值不是统一 BOSS 档（189196 / 5298~7568 / 2198~3140）");
  process.exit(1);
}
const presentations = db
  .prepare(`select * from monster_presentation where id in (${BOSS_DIRS.map(() => "?").join(",")}) order by id`)
  .all(...BOSS_DIRS);
if (presentations.length !== 10) {
  console.error(`✗ monster_presentation 里 boss 只有 ${presentations.length} 行`);
  process.exit(1);
}
if (!presentations.every((p) => Number(p.content_width) > 0 && Number(p.content_height) > 0)) {
  console.error("✗ boss 几何还没实测（content_width/height 有 0）—— 先跑 client/tools/gen-monster-config.cjs");
  process.exit(1);
}
console.log(`库形态正确：boss ${bosses.length} 只，等级 ${levels[0]}…${levels[9]}，几何已实测`);
//#endregion

//#region 二、按行扫描解析快照（能识别重复段头）
const text = fs.readFileSync(SQL_PATH, "utf8");
const lines = text.split("\n");
const HEADER_RE = /^-- ===== (\w+)（(\d+) 行）=====$/;

const rawSections = [];
lines.forEach((line, index) => {
  const m = HEADER_RE.exec(line);
  if (m) rawSections.push({ table: m[1], count: Number(m[2]), headerLine: index });
});

// 合并重复段头：同名且中间没有任何内容的相邻段头，保留后一个
const sections = [];
for (let i = 0; i < rawSections.length; i += 1) {
  const cur = rawSections[i];
  const next = rawSections[i + 1];
  const bodyEnd = next ? next.headerLine : lines.length;
  const body = lines.slice(cur.headerLine + 1, bodyEnd);
  // 前一段 body 只有空行 = 它是重复段头的空壳，丢掉
  const isEmptyShell = body.every((l) => l.trim() === "");
  if (isEmptyShell && next && next.table === cur.table) {
    continue;
  }
  sections.push({ table: cur.table, count: cur.count, body });
}
const duplicates = rawSections.length - sections.length;
if (duplicates > 0) console.log(`解析：合并了 ${duplicates} 处重复段头（#2073 遗留）`);

const byTable = new Map();
for (const s of sections) {
  if (byTable.has(s.table)) {
    console.error(`✗ 段 ${s.table} 仍然重复，脚本不敢动`);
    process.exit(1);
  }
  byTable.set(s.table, s);
}
//#endregion

//#region 三、生成新行（列顺序沿用快照里现有的第一条 INSERT）
function sqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  return `'${String(value).replace(/'/g, "''")}'`;
}

function columnsOf(table) {
  const section = byTable.get(table);
  if (!section) return null;
  const first = section.body.find((l) => l.startsWith("INSERT INTO"));
  if (!first) return null;
  const m = new RegExp(`INSERT INTO "${table}" \\(([^)]+)\\) VALUES`).exec(first);
  return m ? m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, "")) : null;
}

function insertLineOf(table, columns, row) {
  return `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns
    .map((c) => sqlLiteral(row[c]))
    .join(", ")});`;
}

/** 把段里 id 属于 boss 的 INSERT 行先删掉（幂等），再追加新行 */
function upsertBossRows(table, newRows) {
  const section = byTable.get(table);
  if (!section) {
    console.error(`✗ 快照里没有 ${table} 段`);
    process.exit(1);
  }
  const columns = columnsOf(table);
  if (!columns) {
    console.error(`✗ ${table} 段里没有 INSERT 行，取不到列清单`);
    process.exit(1);
  }
  const keep = [];
  let removed = 0;
  for (const line of section.body) {
    if (line.startsWith("INSERT INTO")) {
      const m = new RegExp(`INSERT INTO "${table}" \\([^)]+\\) VALUES \\('([^']+)'`).exec(line);
      const id = m ? m[1] : null;
      if (id && BOSS_IDS.has(id)) {
        removed += 1;
        continue;
      }
    }
    keep.push(line);
  }
  // 去掉尾部空行后追加
  while (keep.length && keep[keep.length - 1].trim() === "") keep.pop();
  const added = newRows.map((row) => insertLineOf(table, columns, row));
  keep.push(...added);
  const count = keep.filter((l) => l.startsWith("INSERT INTO")).length;
  console.log(`  ${table}: 替换 ${removed} 行 → 新增 ${added.length} 行（段内共 ${count} 行）`);
  return { table, body: keep, count };
}
//#endregion

//#region 四、拼新文本
const monsterRows = bosses.map((row) => row);
const presentationRows = presentations.map((row) => row);
const replacements = [
  upsertBossRows("monsters", monsterRows),
  upsertBossRows("monster_presentation", presentationRows),
];

const replacementByTable = new Map(replacements.map((r) => [r.table, r]));

/** 逐行重写：段头行按新计数写，body 用新内容；其余行原样 */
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
  // 跳过紧随其后的重复段头
  let cursor = index + 1;
  while (cursor < lines.length && HEADER_RE.test(lines[cursor]) && HEADER_RE.exec(lines[cursor])[1] === table) {
    cursor += 1;
  }
  // 找本段真正的结束（下一个段头，且不是同名重复）
  let end = cursor;
  while (end < lines.length) {
    const nextHeader = HEADER_RE.exec(lines[end]);
    if (nextHeader && nextHeader[1] !== table) break;
    if (nextHeader && nextHeader[1] === table) {
      // 同名重复段头：跳过它
      end += 1;
      continue;
    }
    end += 1;
  }
  let bodyLines = lines.slice(cursor, end);
  const replacement = replacementByTable.get(table);
  if (replacement) {
    bodyLines = replacement.body;
  }
  const count = bodyLines.filter((l) => l.startsWith("INSERT INTO")).length;
  output.push(`-- ===== ${table}（${count} 行）=====`);
  // 去掉 body 尾部空行，保持段间一个空行
  const trimmed = [...bodyLines];
  while (trimmed.length && trimmed[trimmed.length - 1].trim() === "") trimmed.pop();
  output.push(...trimmed);
  output.push("");
  index = end;
}
//#endregion

//#region 五、重算头部（表数 / 行数 / counts / 版本）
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
next = next.replace(/-- 表 \d+ 张 \/ 行 \d+ 条/, `-- 表 ${finalSections.length} 张 / 行 ${totalRows} 条`);
next = next.replace(/-- counts: [^\n]+/, `-- counts: ${counts.join(",")}`);
next = next.replace(/-- config-version: \d+/, `-- config-version: ${version}`);
console.log(`头部：表 ${finalSections.length} 张 / 行 ${totalRows} 条 / version ${version}`);
//#endregion

if (!APPLY) {
  console.log("\n干跑结束。加 --apply 写回（建议先 cp 备份这份 SQL）。");
  process.exit(0);
}
fs.writeFileSync(SQL_PATH, next);
console.log(`\n已写回 ${SQL_PATH}`);
