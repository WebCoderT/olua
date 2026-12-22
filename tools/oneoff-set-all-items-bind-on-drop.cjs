#!/usr/bin/env node
/**
 * 一次性脚本：把系统里所有物品的「掉落强制绑定」统一改成 1。
 *
 * 代码里 `bindOnDropOf()` 按 9 张表的 `bind_on_drop` 列判定（装备 / 药品 / 物品 /
 * 货币道具 / 升级卷轴 / 回城石 / 技能书 / 红包 / 礼包）。本脚本遍历所有带这一列的
 * 表，把仍为 0 的行改成 1；只动这一列，属性 / 价格 / 图标 / 时间戳一律不碰。
 *
 * 落盘两处：
 *   1. server/data/olua.db（运行时真身，先备份再改）
 *   2. server/data/config-sync.sql（配置基线，逐行按列名定位 bind_on_drop）
 *
 * 用法：
 *   node tools/oneoff-set-all-items-bind-on-drop.cjs            # 干跑
 *   node tools/oneoff-set-all-items-bind-on-drop.cjs --apply    # 落盘
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const apply = process.argv.includes("--apply");
const DB_PATH = path.join(ROOT, "server", "data", "olua.db");
const SQL_PATH = path.join(ROOT, "server", "data", "config-sync.sql");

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
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = ? ORDER BY name").all("table").map((r) => r.name);
  const tables = [];
  for (const name of names) {
    const column = db.prepare(`PRAGMA table_info("${name}")`).all().find((c) => c.name === "bind_on_drop");
    if (!column) continue;
    const total = db.prepare(`SELECT COUNT(*) c FROM "${name}"`).get().c;
    const pending = db.prepare(`SELECT COUNT(*) c FROM "${name}" WHERE bind_on_drop <> 1`).get().c;
    tables.push({ name, total, pending });
  }

  const totalPending = tables.reduce((sum, t) => sum + t.pending, 0);
  console.log(`计划把 ${totalPending} 行的 bind_on_drop 改成 1：`);
  for (const t of tables) console.log(`  ${t.name.padEnd(20)} 待改 ${String(t.pending).padStart(4)} / ${t.total}`);
  if (!apply) {
    console.log("\n干跑结束。加 --apply 落盘（库 + config-sync.sql 一起改）。");
    return;
  }

  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const backup = `${DB_PATH}.before-bind-all-${stamp}`;
  fs.copyFileSync(DB_PATH, backup);
  console.log(`\n已备份数据库：${backup}`);

  db.exec("BEGIN");
  try {
    for (const t of tables) {
      if (!t.pending) continue;
      db.exec(`UPDATE "${t.name}" SET bind_on_drop = 1 WHERE bind_on_drop <> 1`);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  db.close();

  const sql = fs.readFileSync(SQL_PATH, "utf8");
  const eol = sql.includes("\r\n") ? "\r\n" : "\n";
  const lines = sql.split(eol);
  const lineRe = /^(INSERT INTO "([^"]+)" \(([^)]*)\) VALUES \()(.*)\);$/;
  const bindTables = new Set(tables.map((t) => t.name));
  let touched = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const match = lineRe.exec(lines[i]);
    if (!match || !bindTables.has(match[2])) continue;
    const columns = match[3].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const index = columns.indexOf("bind_on_drop");
    if (index < 0) continue;
    const values = splitValues(match[4]);
    if (values.length !== columns.length) throw new Error(`[bind-all] ${match[2]} 快照列数对不上（${values.length}/${columns.length}）`);
    if (Number(values[index]) === 1) continue;
    values[index] = "1";
    lines[i] = `${match[1]}${values.join(", ")});`;
    touched += 1;
  }
  fs.writeFileSync(SQL_PATH, lines.join(eol));
  console.log(`完成：库 ${totalPending} 行，config-sync.sql ${touched} 行同步。`);
}

main();
