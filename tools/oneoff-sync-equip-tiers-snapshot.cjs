#!/usr/bin/env node
/**
 * 定向同步配置快照里的 `equipments` / `equipment_variants` 两段（#2081）
 *
 * 干跑：node tools/oneoff-sync-equip-tiers-snapshot.cjs
 * 写回：node tools/oneoff-sync-equip-tiers-snapshot.cjs --apply
 *
 * ## 为什么这次可以整段动，不是行级手术
 *
 * 前几次（#2075 / #2079）快照与库不是同一份东西，只能按行挑。这两张表不一样：
 * **快照里的 `equipments`（436 行）与 `equipment_variants`（6540 行）的 id 集合与库完全一致**
 * （脚本会先断言「仅在某一边」的 id 为 0），所以按 id 逐行替换值是安全的 ——
 * 顺序、列序、行数全都不变，diff 只会落在数值行上。
 *
 * ## 断言（写回前先按库复核）
 *
 * - 7 个部位各 18 档 × 13 件 = 234 件，`level` = 1/5/10/15/20/30/40/50/61/121/…/601；
 * - 每件变体行数 15，且 `max_hp` / 攻上限 / 防上限 = `round(基础件 × 前后缀倍率) ±1`；
 * - 两表 id 集合与快照完全一致（多一行少一行都拒绝，避免「静默多出/丢失一件装备」）。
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

const SLOTS = ["helmet", "wristband", "belt", "shoes", "ring", "necklace", "accessories"];
const TIER_LEVELS = [1, 5, 10, 15, 20, 30, 40, 50, 61, 121, 181, 241, 301, 361, 421, 481, 541, 601];
const PER_TIER = 13;
const VARIANT_COMBO = 15;

const db = new DatabaseSync(DB_PATH, { readOnly: true });

//#region 一、断言：库里的 18 档形态正确
const placeholders = SLOTS.map(() => "?").join(",");
const bases = db
  .prepare(`SELECT * FROM equipments WHERE slot IN (${placeholders}) ORDER BY slot, level, id`)
  .all(...SLOTS);
if (bases.length !== TIER_LEVELS.length * PER_TIER) {
  console.error(`✗ 7 个部位不是 ${TIER_LEVELS.length * PER_TIER} 件（实际 ${bases.length}）`);
  process.exit(1);
}
for (const level of TIER_LEVELS) {
  const rows = bases.filter((row) => row.level === level);
  if (rows.length !== PER_TIER) {
    console.error(`✗ ${level} 级档不是 ${PER_TIER} 件（实际 ${rows.length}）`);
    process.exit(1);
  }
}
const levels = [...new Set(bases.map((row) => row.level))].sort((a, b) => a - b);
if (levels.join(",") !== TIER_LEVELS.join(",")) {
  console.error(`✗ 档位序列不对：${levels.join(",")}`);
  process.exit(1);
}
const variantCount = db
  .prepare(`SELECT COUNT(1) AS n FROM equipment_variants WHERE base_id IN (SELECT id FROM equipments WHERE slot IN (${placeholders}))`)
  .get(...SLOTS).n;
if (variantCount !== bases.length * VARIANT_COMBO) {
  console.error(`✗ 7 部位变体不是 ${bases.length * VARIANT_COMBO} 行（实际 ${variantCount}）`);
  process.exit(1);
}
// 变体与「基础件 × 倍率」逐行对一遍（只看血 / 攻上限 / 防上限，与重建实现同口径）
const meta = db.prepare("SELECT * FROM equipment_meta WHERE id = 1").get();
const prefixRates = JSON.parse(meta.prefix_rates);
const suffixRates = JSON.parse(meta.suffix_rates);
let drift = 0;
const baseById = new Map(bases.map((row) => [row.id, row]));
const variants = db
  .prepare(`SELECT * FROM equipment_variants WHERE base_id IN (SELECT id FROM equipments WHERE slot IN (${placeholders}))`)
  .all(...SLOTS);
for (const variant of variants) {
  const base = baseById.get(variant.base_id);
  const rate = (prefixRates[variant.prefix] ?? 1) * (suffixRates[variant.suffix] ?? 1);
  const pairs = [
    [base.max_hp, variant.max_hp],
    [base.physical_attack_max, variant.physical_attack_max],
    [base.physical_defense_max, variant.physical_defense_max],
  ];
  if (pairs.some(([baseValue, rowValue]) => Math.abs(Math.round(baseValue * rate) - rowValue) > 1)) drift += 1;
}
if (drift > 0) {
  console.error(`✗ 有 ${drift} 行变体与「基础件 × 倍率」不一致 —— 先重跑 oneoff-retier-accessory-sets.ts`);
  process.exit(1);
}
console.log(
  `库形态正确：${SLOTS.length} 部位 × ${TIER_LEVELS.length} 档 × ${PER_TIER} 件 = ${bases.length} 件，变体 ${variantCount} 行（漂移 0）`,
);
//#endregion

//#region 二、解析快照（行级，跳过重复段头空壳）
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

//#region 三、逐行拆值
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

function unbare(literal) {
  if (literal === "NULL") return null;
  if (literal.startsWith("'") && literal.endsWith("'")) {
    return literal.slice(1, -1).replace(/''/g, "'");
  }
  const num = Number(literal);
  return Number.isFinite(num) ? num : literal;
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
//#endregion

//#region 四、按 id 逐行替换（保持快照原顺序与列序）
/** 段内 id 集合 vs 库里该表 id 集合：必须完全一致才敢逐行替换 */
function assertSameIds(table, section) {
  const snapIds = new Set();
  for (const line of section.body) {
    if (!line.startsWith("INSERT INTO")) continue;
    const row = parseInsert(table, line)?.row;
    if (row) snapIds.add(String(row.id));
  }
  const dbIds = new Set(db.prepare(`SELECT id FROM ${table}`).all().map((r) => String(r.id)));
  const onlySnap = [...snapIds].filter((id) => !dbIds.has(id));
  const onlyDb = [...dbIds].filter((id) => !snapIds.has(id));
  if (onlySnap.length > 0 || onlyDb.length > 0) {
    console.error(
      `✗ ${table} 的 id 集合与库不一致（仅快照 ${onlySnap.length} / 仅库 ${onlyDb.length}）：` +
        `${onlySnap.slice(0, 5).join(",")} | ${onlyDb.slice(0, 5).join(",")}`,
    );
    process.exit(1);
  }
  return snapIds.size;
}

function rebuildRows(table) {
  const section = byTable.get(table);
  if (!section) {
    console.error(`✗ 快照里没有 ${table} 段`);
    process.exit(1);
  }
  const first = section.body.find((l) => l.startsWith("INSERT INTO"));
  const columns = parseInsert(table, first)?.columns;
  if (!columns) {
    console.error(`✗ ${table} 段首行解析失败`);
    process.exit(1);
  }
  const snapSize = assertSameIds(table, section);

  const dbRows = new Map(db.prepare(`SELECT * FROM ${table}`).all().map((row) => [String(row.id), row]));
  let changed = 0;
  const body = section.body.map((line) => {
    if (!line.startsWith("INSERT INTO")) return line;
    const parsed = parseInsert(table, line);
    const row = parsed?.row;
    if (!row) return line;
    const fresh = dbRows.get(String(row.id));
    if (!fresh) {
      console.error(`✗ ${table}.${row.id} 在库里查不到`);
      process.exit(1);
    }
    const rebuilt = insertLineOf(table, columns, fresh);
    if (rebuilt !== line) changed += 1;
    return rebuilt;
  });
  const count = body.filter((l) => l.startsWith("INSERT INTO")).length;
  console.log(`  ${table}: ${snapSize} 行 → 逐行替换，${changed} 行有变化（段内 ${count} 行）`);
  return { table, body, count };
}
//#endregion

//#region 五、拼新文本 + 头部重算
const replacements = [rebuildRows("equipments"), rebuildRows("equipment_variants")];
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
  // 连续的同名重复段头一起吞掉（历史脚本写重过的）
  while (cursor < lines.length && HEADER_RE.test(lines[cursor]) && HEADER_RE.exec(lines[cursor])[1] === table) {
    cursor += 1;
  }
  let end = cursor;
  while (end < lines.length && !HEADER_RE.test(lines[end])) end += 1;

  const replacement = replacementByTable.get(table);
  if (replacement) {
    output.push(`-- ===== ${table}（${replacement.count} 行）=====`);
    const trimmed = replacement.body.slice();
    while (trimmed.length && trimmed[trimmed.length - 1].trim() === "") trimmed.pop();
    output.push(...trimmed);
    output.push("");
  } else {
    output.push(lines[index]);
    output.push(...lines.slice(index + 1, end));
  }
  index = end;
}

let next = output.join("\n");
next = next.replace(/^-- 表 (\d+) 张 \/ 行 ([\d,]+) 条$/m, (whole, _tables, rows) => {
  const rowCount = output.reduce((sum, line) => {
    const m = HEADER_RE.exec(line);
    return sum + (m ? Number(m[2]) : 0);
  }, 0);
  return `-- 表 ${new Set(output.filter((l) => HEADER_RE.test(l)).map((l) => HEADER_RE.exec(l)[1])).size} 张 / 行 ${rowCount.toLocaleString("en-US")} 条`;
});

// 版本号跟库走（客户端快照按它缓存 —— 不推版本的话运行中的服务端会一直发旧数据）
const dbVersion = db.prepare("SELECT version FROM config_version WHERE id = 1").get()?.version;
if (dbVersion) next = next.replace(/^-- config-version: \d+$/m, `-- config-version: ${dbVersion}`);

const before = text;
const changedLines = before.split("\n").filter((line, i) => line !== next.split("\n")[i]).length;
console.log(`\n快照 ${changedLines} 行变化（原 ${before.length} 字节 → 新 ${next.length} 字节）`);
if (!APPLY) {
  console.log("干跑结束。加 --apply 写回快照。");
  process.exit(0);
}
fs.writeFileSync(SQL_PATH, next, "utf8");
console.log("已写回快照。");
//#endregion
