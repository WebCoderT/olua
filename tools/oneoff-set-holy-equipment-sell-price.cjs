#!/usr/bin/env node
/**
 * 一次性脚本：把 120 件「圣X」装备（holy_*，十部位 × 12 阶）的回收价统一改成 1000 绑定元宝。
 *
 * 回收价口径：sellPriceOf() 第一优先级读 equipments.sell_price（无 holy 变体覆盖层），
 * 服务端出售 / 一键回收把这笔钱入账到 bindGold —— 所以这张列的值就是「绑定元宝/件」。
 *
 * 落盘两处：
 *   1. server/data/olua.db（运行时真身，先备份再改）
 *   2. server/data/config-sync.sql（配置基线，按 id 精确替换 sell_price 列，不动别的字段）
 *
 * 用法：
 *   node tools/oneoff-set-holy-equipment-sell-price.cjs            # 干跑
 *   node tools/oneoff-set-holy-equipment-sell-price.cjs --apply    # 落盘
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const apply = process.argv.includes("--apply");
const DB_PATH = path.join(ROOT, "server", "data", "olua.db");
const SQL_PATH = path.join(ROOT, "server", "data", "config-sync.sql");
const PRICE = 1000;

/** 拆 SQL VALUES(...) 里的值，跳过单引号串里的逗号与转义引号 */
function splitValues(text) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      if (quoted && text[i + 1] === "'") {
        cur += "''";
        i += 1;
        continue;
      }
      quoted = !quoted;
      cur += ch;
      continue;
    }
    if (!quoted && ch === ",") {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function main() {
  const db = new DatabaseSync(DB_PATH, { readOnly: !apply });
  const rows = db.prepare("SELECT id, sell_price FROM equipments WHERE id LIKE ? ORDER BY id").all("holy_%");
  if (rows.length !== 120) throw new Error(`[holy-price] 期望 120 件 holy_* 装备，实际 ${rows.length} 件`);

  const changes = rows.filter((row) => row.sell_price !== PRICE);
  console.log(`计划把 ${changes.length} 件圣X装备的 sell_price 改成 ${PRICE}（共 ${rows.length} 件，其余已是目标价）：`);
  for (const row of changes) console.log(`  ${row.id}\t${row.sell_price} → ${PRICE}`);
  if (!apply) {
    console.log("\n干跑结束。加 --apply 落盘（库 + config-sync.sql 一起改）。");
    return;
  }

  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const backup = `${DB_PATH}.before-holy-price-${stamp}`;
  fs.copyFileSync(DB_PATH, backup);
  console.log(`\n已备份数据库：${backup}`);

  db.exec("BEGIN");
  try {
    const update = db.prepare("UPDATE equipments SET sell_price = ? WHERE id = ?");
    for (const row of changes) update.run(PRICE, row.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  db.close();

  const sql = fs.readFileSync(SQL_PATH, "utf8");
  const eol = sql.includes("\r\n") ? "\r\n" : "\n";
  const lines = sql.split(eol);
  const lineRe = /^(INSERT INTO "equipments" \(([^)]*)\) VALUES \()(.*)\);$/;
  let touched = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const match = lineRe.exec(lines[i]);
    if (!match) continue;
    const idMatch = /^'((?:[^']|'')*)'/.exec(match[3]);
    const id = idMatch && idMatch[1].replace(/''/g, "'");
    if (!id || !id.startsWith("holy_")) continue;
    const columns = match[2].split(",").map((column) => column.trim().replace(/^"|"$/g, ""));
    const index = columns.indexOf("sell_price");
    if (index < 0) throw new Error("[holy-price] 快照 equipments 行里找不到 sell_price 列");
    const values = splitValues(match[3]);
    if (values.length !== columns.length) throw new Error(`[holy-price] ${id} 快照列数对不上（${values.length}/${columns.length}）`);
    if (Number(values[index]) === PRICE) continue;
    values[index] = String(PRICE);
    lines[i] = `${match[1]}${values.join(", ")});`;
    touched += 1;
  }
  fs.writeFileSync(SQL_PATH, lines.join(eol));
  console.log(`完成：库 ${changes.length} 行，config-sync.sql ${touched} 行同步。`);
}

main();
