#!/usr/bin/env node
/**
 * 一次性脚本：按图集首帧上的「圣X」文字，修正 holy_* 装备的 icon 路径。
 *
 * 背景：建 holy_* 装备行时按「戒 / 手 / 盔 / 链 / 镯 / 指 / 靴 / 带 / 剑 / 铠」的固定顺序
 * 给每个档位编号 1~10，但素材目录里每一档的实际顺序并不统一（有的从「圣手」起，
 * 有的从「圣盔」起，11 阶 / 12 阶还把「圣手」「圣镯」换了位）。结果就是装备格显示的
 * 图标与名字对不上，且没有任何报错（资源路径本身有效）。
 *
 * 本脚本逐档列出**从图上认出来的**真实顺序，只改 `equipments.icon`：
 *   1. `server/data/olua.db`（运行时真身，先备份再改）
 *   2. `server/data/config-sync.sql`（入库的配置基线，改了要一起提交）
 *
 * 用法：
 *   node tools/oneoff-fix-holy-equipment-icons.cjs            # 干跑：列出会改的单元格
 *   node tools/oneoff-fix-holy-equipment-icons.cjs --apply    # 落盘（库 + 快照）
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const apply = process.argv.includes("--apply");
const DB_PATH = path.join(ROOT, "server", "data", "olua.db");
const SQL_PATH = path.join(ROOT, "server", "data", "config-sync.sql");

/** 装备 id 里的部位段 → 装备名前缀（与图片上的文字一一对应） */
const SLOT_TO_ID = {
  ring: "holy_ring",
  hand: "holy_hand",
  helmet: "holy_helmet",
  necklace: "holy_necklace",
  bracelet: "holy_bracelet",
  finger: "holy_finger",
  boots: "holy_boots",
  belt: "holy_belt",
  sword: "holy_sword",
  armor: "holy_armor",
};

/**
 * 每一档 10 张图的真实顺序（数组下标 0..9 = 该档编号 x1..x10），逐张看图认字得到：
 *   1~10 阶：戒 手 盔 链 镯 指 靴 带 剑 铠（原映射正确，不改）
 *   2/3、8/9 阶：手 盔 链 镯 指 靴 带 剑 铠 戒
 *   4~7、10 阶：盔 链 镯 指 靴 带 剑 铠 戒 手
 *   11 阶：戒 指 手 镯 盔 链 靴 带 铠 剑
 *   12 阶：戒 指 镯 手 盔 链 靴 带 铠 剑
 */
const SLOT_SEQUENCES = [
  ["ring", "hand", "helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor"],
  ["hand", "helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring"],
  ["hand", "helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring"],
  ["helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring", "hand"],
  ["helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring", "hand"],
  ["helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring", "hand"],
  ["helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring", "hand"],
  ["hand", "helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring"],
  ["hand", "helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring"],
  ["helmet", "necklace", "bracelet", "finger", "boots", "belt", "sword", "armor", "ring", "hand"],
  ["ring", "finger", "hand", "bracelet", "helmet", "necklace", "boots", "belt", "armor", "sword"],
  ["ring", "finger", "bracelet", "hand", "helmet", "necklace", "boots", "belt", "armor", "sword"],
];

/** 由装备 id 推出「图上认出来的」正确路径；认不出就返回 null（不动它） */
function correctIcon(id) {
  const match = /^holy_(ring|hand|helmet|necklace|bracelet|finger|boots|belt|sword|armor)_(\d+)$/.exec(id);
  if (!match) return null;
  const rank = Number(match[2]);
  const sequence = SLOT_SEQUENCES[rank - 1];
  if (!sequence) return null;
  const index = sequence.indexOf(match[1]);
  if (index < 0) throw new Error(`[holy-icon] ${id} 的部位不在档位顺序里`);
  const first = (rank - 1) * 10 + 1;
  const last = rank * 10;
  return `equipment/dynamic_jewelry/${first}-${last}/${first + index}`;
}

function main() {
  const db = new DatabaseSync(DB_PATH, { readOnly: !apply });
  const rows = db.prepare("SELECT id, icon FROM equipments WHERE id LIKE 'holy_%' ORDER BY id").all();
  if (rows.length !== 120) throw new Error(`[holy-icon] 期望 120 件 holy_* 装备，实际 ${rows.length} 件`);

  const changes = [];
  for (const row of rows) {
    const next = correctIcon(row.id);
    if (!next || next === row.icon) continue;
    changes.push({ id: row.id, from: row.icon, to: next });
  }

  console.log(`计划改 ${changes.length} 个 equipments.icon：`);
  for (const c of changes) console.log(`  ${c.id}  ${c.from} → ${c.to}`);
  if (changes.length === 0) return;
  if (!apply) {
    console.log("\n干跑结束。加 --apply 落盘（库 + config-sync.sql 一起改）。");
    return;
  }

  // 先 checkpoint 再备份：否则 WAL 里未合并的改动不在备份里
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const backup = `${DB_PATH}.before-holy-icon-${stamp}`;
  fs.copyFileSync(DB_PATH, backup);
  console.log(`\n已备份数据库：${backup}`);

  db.exec("BEGIN");
  try {
    const update = db.prepare("UPDATE equipments SET icon = ? WHERE id = ?");
    for (const c of changes) update.run(c.to, c.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  db.close();

  // 快照按行替换：只动包含该 id 的那条 INSERT，避免同名路径误伤别的表
  const sql = fs.readFileSync(SQL_PATH, "utf8");
  const eol = sql.includes("\r\n") ? "\r\n" : "\n";
  const lines = sql.split(eol);
  for (const c of changes) {
    const index = lines.findIndex((line) => line.includes(`'${c.id}'`) && line.includes(`'${c.from}'`));
    if (index < 0) throw new Error(`[holy-icon] config-sync.sql 找不到 ${c.id} 的旧路径 ${c.from}`);
    lines[index] = lines[index].replace(`'${c.from}'`, `'${c.to}'`);
  }
  fs.writeFileSync(SQL_PATH, lines.join(eol));
  console.log(`完成：库 ${changes.length} 处，config-sync.sql 同步替换。`);
}

main();
