#!/usr/bin/env node
/**
 * 一次性脚本：补齐「首饰盒」系列礼包。
 *
 * 用户在管理端先加了两个：
 *   gift_1            = 首饰盒(随机圣手)，12 件 holy_hand_*  随机 1 件
 *   gift_jewelry_box  = 首饰盒(随机圣戒)，12 件 holy_ring_*  随机 1 件
 *
 * 本脚本按完全相同的字段口径补剩下 8 类（盔/链/镯/指/靴/带/剑/铠），
 * 每类一个礼包，随机抽 1 件该部位 1~12 阶圣装。同时同步：
 *   1. server/data/olua.db（运行时真身，先备份再改）
 *   2. server/data/config-sync.sql（入库基线，整段重写 gift_packs，避免库和快照分叉）
 *
 * 用法：
 *   node tools/oneoff-add-jewelry-box-gift-packs.cjs            # 干跑
 *   node tools/oneoff-add-jewelry-box-gift-packs.cjs --apply    # 落盘
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const apply = process.argv.includes("--apply");
const DB_PATH = path.join(ROOT, "server", "data", "olua.db");
const SQL_PATH = path.join(ROOT, "server", "data", "config-sync.sql");

/** 已有礼包（字段口径的参照） */
const REFERENCE_ID = "gift_jewelry_box";
/** 已有两个礼包里 items 的档位顺序（照抄，保持一致） */
const RANK_ORDER = [8, 6, 12, 4, 5, 10, 7, 2, 9, 3, 11, 1];

/** 剩下 8 类：id 部位段 → 中文圣装名 */
const REST = [
  ["helmet", "盔"],
  ["necklace", "链"],
  ["bracelet", "镯"],
  ["finger", "指"],
  ["boots", "靴"],
  ["belt", "带"],
  ["sword", "剑"],
  ["armor", "铠"],
];

const SQL_COLUMNS = [
  "id", "bind_on_drop", "border_effect", "border_key", "description",
  "icon", "items", "label", "max_stack", "mode", "random_count",
  "sell_price", "updated_at",
];

function sqlValue(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

function main() {
  const db = new DatabaseSync(DB_PATH, { readOnly: !apply });
  const reference = db.prepare("SELECT * FROM gift_packs WHERE id = ?").get(REFERENCE_ID);
  if (!reference) throw new Error(`[jewelry-box] 找不到参照礼包 ${REFERENCE_ID}`);

  const existing = db.prepare("SELECT id FROM gift_packs").all().map((r) => r.id);
  const stamp = Date.now();
  const rows = REST.map(([slot, cn]) => {
    const id = `gift_jewelry_box_${slot}`;
    if (existing.includes(id)) throw new Error(`[jewelry-box] ${id} 已存在，先确认是不是重复执行`);
    return {
      id,
      label: `首饰盒(随机圣${cn})`,
      description: `通过首饰盒活动购买获得，开启后可获得随机【圣${cn}】中的一个！`,
      icon: reference.icon,
      items: JSON.stringify(RANK_ORDER.map((rank) => ({ goodId: `holy_${slot}_${rank}`, count: 1, weight: 1 }))),
      max_stack: reference.max_stack,
      sell_price: reference.sell_price,
      bind_on_drop: reference.bind_on_drop,
      updated_at: stamp,
      mode: "random",
      random_count: 1,
      border_key: reference.border_key,
      border_effect: "", // 新口径：效果取边框清单本体，不在礼包里存快照
    };
  });

  // 内容里的装备必须真实存在，否则玩家开包会被发奖链路拦下
  const holyIds = new Set(db.prepare("SELECT id FROM equipments WHERE id LIKE 'holy_%'").all().map((r) => r.id));
  for (const row of rows) {
    for (const item of JSON.parse(row.items)) {
      if (!holyIds.has(item.goodId)) throw new Error(`[jewelry-box] ${row.id} 引用了不存在的装备 ${item.goodId}`);
    }
  }

  console.log(`计划新增 ${rows.length} 个首饰盒礼包（字段口径参照 ${REFERENCE_ID}）：`);
  for (const row of rows) {
    console.log(`  ${row.id}\t${row.label}\t${JSON.parse(row.items).length} 件\t${row.mode}/${row.random_count}\t${row.border_key}`);
  }
  if (!apply) {
    console.log("\n干跑结束。加 --apply 落盘（库 + config-sync.sql 一起改）。");
    return;
  }

  // 先 checkpoint 再备份：否则 WAL 里未合并的改动不在备份里
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const backup = `${DB_PATH}.before-jewelry-box-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}`;
  fs.copyFileSync(DB_PATH, backup);
  console.log(`\n已备份数据库：${backup}`);

  db.exec("BEGIN");
  try {
    const insert = db.prepare(
      `INSERT INTO gift_packs (${SQL_COLUMNS.join(", ")}) VALUES (${SQL_COLUMNS.map(() => "?").join(", ")})`,
    );
    for (const row of rows) insert.run(...SQL_COLUMNS.map((column) => row[column]));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const allRows = db.prepare(`SELECT ${SQL_COLUMNS.join(", ")} FROM gift_packs ORDER BY id ASC`).all();
  db.close();

  // 快照整段重写：DELETE + 全部 INSERT，并同步头部 counts
  const sql = fs.readFileSync(SQL_PATH, "utf8");
  const eol = sql.includes("\r\n") ? "\r\n" : "\n";
  const lines = sql.split(eol);
  const start = lines.findIndex((line) => line.startsWith("-- ===== gift_packs（"));
  if (start < 0) throw new Error("[jewelry-box] config-sync.sql 找不到 gift_packs 段");
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith("-- ===== ")) end += 1;
  const block = [
    `-- ===== gift_packs（${allRows.length} 行）=====`,
    'DELETE FROM "gift_packs";',
    ...allRows.map(
      (row) =>
        `INSERT INTO "gift_packs" (${SQL_COLUMNS.map((c) => `"${c}"`).join(", ")}) VALUES ` +
        `(${SQL_COLUMNS.map((c) => sqlValue(row[c])).join(", ")});`,
    ),
  ];
  lines.splice(start, end - start, ...block);
  const countsIndex = lines.findIndex((line) => line.startsWith("-- counts:"));
  if (countsIndex < 0) throw new Error("[jewelry-box] config-sync.sql 找不到 counts 行");
  lines[countsIndex] = lines[countsIndex].replace(/gift_packs=\d+/, `gift_packs=${allRows.length}`);
  fs.writeFileSync(SQL_PATH, lines.join(eol));
  console.log(`完成：库新增 ${rows.length} 行（共 ${allRows.length} 行），config-sync.sql 已整段同步。`);
}

main();
