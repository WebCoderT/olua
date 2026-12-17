#!/usr/bin/env node
/**
 * 一次性重建任务链（#2183）
 *
 *   cd server && node scripts/oneoff-rebuild-quest-chain.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-rebuild-quest-chain.cjs --apply      # 真写库
 *   node scripts/oneoff-rebuild-quest-chain.cjs --db /path/to/olua.db     # 换库
 *
 * 部署机：
 *   docker exec olua-server node scripts/oneoff-rebuild-quest-chain.cjs --apply
 *
 * ## 这刀做什么
 *
 * 把任务改成「一个连着一个的击杀链」：
 * 一、清空 quest_progress / quests / quest_chain_nodes / quest_chains 四张表（老 28 条含 talk 全清）；
 * 二、按 monsters 表**等级升序**取 60 级以下（含 60）的怪，每只怪一个 kill 环：
 *     - 每环统一杀 100 只（不再区分 normal/boss 数量）；本库下正好是 60 只普通怪（1–60 级），61 级起的 boss 不编入；
 *     - min_level = 该怪等级；链首是 1 级怪，服务端 mine() 对在线角色惰性补接，人人自动接到第一环；
 *     - npc_id 留空（#2183 免 NPC 接取）；
 *     - 经验现算（读 role_level_curves，≈ 40% 该级升级需求，boss 60%），逐环显式写值；
 *     - 绑金 = (min_level+1)×100（boss ×3），物品奖励留空（v1 边界，与 docs/31 §9.4 同口径）。
 * 三、建一条链 `main_kill`（label「试炼之路」），按上面顺序把所有环挂进去，
 *     并回写每环的 prev_quest_id = 上一环（链首清空）——与服务端 reorderNodes 同一口径。
 *
 * ## 幂等
 *
 * 全部按「先删自己这批再插」：四张表清空 + 固定 id 段重插，重跑零变化；
 * 仅当本次确有写入时 config_version +1（客户端快照按版本缓存，不推版本会一直发旧数据）。
 *
 * ## 不碰什么
 *
 * monsters / maps / 刷怪区 / npcs / 成就 / 曲线 / 运营其他配置一律不动 ——
 * 本刀只重建「任务配置 + 链」两件事，怪的位置与数值由各自的脚本/管理端管。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

const CHAIN_ID = "main_kill";
const CHAIN_LABEL = "试炼之路";
const QUEST_ID_START = 8001;
const KILL_COUNT = 100;
const MAX_LEVEL = 60; // 60 级以下（含 60）的怪才编入；本库下正好是全部 60 只普通怪
const EXP_PCT = { kill: 0.4, boss: 0.6 };

/** 升级经验需求（与 oneoff-rebuild-quest-line.cjs / runtime-config-cache 同式） */
function buildExpNeed(db) {
  const segments = db
    .prepare("SELECT seq, from_level, to_level, start_value, per_level, accel FROM role_level_curves WHERE curve='exp' ORDER BY seq")
    .all();
  if (segments.length === 0) throw new Error("role_level_curves 里没有 exp 曲线段");
  return (level) => {
    const seg =
      segments.find((row) => level >= row.from_level && level <= row.to_level) ??
      segments.reduce((best, row) => (row.from_level > (best?.from_level ?? -1) ? row : best), null);
    const k = Math.max(0, level - seg.from_level);
    return Math.round(seg.start_value + seg.per_level * k + (seg.accel * k * (k - 1)) / 2);
  };
}

/** 60 级以下（含 60）的怪，按等级升序（同等级按数字 id 稳定排序） */
function monstersInOrder(db) {
  return db
    .prepare(
      "SELECT id, label, level, tier FROM monsters WHERE level <= ? ORDER BY level ASC, CAST(id AS INTEGER) ASC",
    )
    .all(MAX_LEVEL);
}

function plan(db) {
  const expNeed = buildExpNeed(db);
  const monsters = monstersInOrder(db);
  const rows = monsters.map((monster, index) => {
    const isBoss = monster.tier === "boss";
    const level = Math.max(1, monster.level);
    return {
      id: String(QUEST_ID_START + index),
      kind: "main",
      label: `讨伐·${monster.label}`,
      description: `击败 ${monster.label} ${KILL_COUNT} 只，完成试炼的一环。`,
      prev_quest_id: "",
      min_level: level,
      npc_id: "",
      objective_type: "kill",
      objective_target: monster.id,
      objective_count: KILL_COUNT,
      reward_bind_gold: (level + 1) * 100 * (isBoss ? 3 : 1),
      reward_exp: Math.round(expNeed(level) * (isBoss ? EXP_PCT.boss : EXP_PCT.kill)),
      reward_items: "[]",
      monster_label: monster.label,
      monster_level: monster.level,
      tier: monster.tier,
    };
  });
  return rows;
}

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    // 存量库可能还没经过新服务端的 migrate（没这两张链表）；先幂等建出来，
    // 否则「清链表」会 no such table。DDL 与 database.service 的建表语句同口径。
    db.exec(`CREATE TABLE IF NOT EXISTS quest_chains (
      id TEXT PRIMARY KEY, label TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'main',
      enabled INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)`);
    db.exec(`CREATE TABLE IF NOT EXISTS quest_chain_nodes (
      chain_id TEXT NOT NULL, quest_id TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (chain_id, quest_id))`);
    db.exec("CREATE INDEX IF NOT EXISTS idx_quest_chain_nodes_chain ON quest_chain_nodes(chain_id, seq)");

    const rows = plan(db);
    const counts = {
      quests: db.prepare("SELECT COUNT(*) n FROM quests").get().n,
      progress: db.prepare("SELECT COUNT(*) n FROM quest_progress").get().n,
      chains: db.prepare("SELECT COUNT(*) n FROM quest_chains").get().n,
      nodes: db.prepare("SELECT COUNT(*) n FROM quest_chain_nodes").get().n,
    };

    console.log(`库：${dbPath}`);
    console.log(
      `清空：quests ${counts.quests} / quest_progress ${counts.progress} / quest_chains ${counts.chains} / quest_chain_nodes ${counts.nodes}`,
    );
    console.log(`生成：1 条链「${CHAIN_LABEL}」(${CHAIN_ID})，${rows.length} 个击杀环（id ${rows[0]?.id ?? "-"} 起）`);
    for (const row of rows.slice(0, 8)) {
      console.log(
        `  ${row.id}  ${row.label}  等级${row.monster_level}  杀×${row.objective_count}  exp=${row.reward_exp}  绑金=${row.reward_bind_gold}`,
      );
    }
    if (rows.length > 8) console.log(`  ... 其余 ${rows.length - 8} 环`);

    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（有写入时自动 config_version +1）。");
      return;
    }
    if (rows.length === 0) throw new Error("monsters 表里没有怪，拒绝建空链");

    const wrote = db.exec("BEGIN IMMEDIATE");
    void wrote;
    try {
      db.exec("DELETE FROM quest_progress");
      db.exec("DELETE FROM quests");
      db.exec("DELETE FROM quest_chain_nodes");
      db.exec("DELETE FROM quest_chains");

      const insertQuest = db.prepare(
        `INSERT INTO quests
           (id, kind, label, description, prev_quest_id, min_level, npc_id,
            objective_type, objective_target, objective_count, reward_bind_gold, reward_exp, reward_items, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const now = Date.now();
      rows.forEach((row, index) => {
        insertQuest.run(
          row.id, row.kind, row.label, row.description,
          index === 0 ? "" : rows[index - 1].id,
          row.min_level, row.npc_id, row.objective_type, row.objective_target, row.objective_count,
          row.reward_bind_gold, row.reward_exp, row.reward_items, now,
        );
      });

      db.prepare(
        "INSERT INTO quest_chains (id, label, kind, enabled, sort_order, updated_at) VALUES (?, ?, 'main', 1, 0, ?)",
      ).run(CHAIN_ID, CHAIN_LABEL, now);
      const insertNode = db.prepare("INSERT INTO quest_chain_nodes (chain_id, quest_id, seq) VALUES (?, ?, ?)");
      rows.forEach((row, seq) => insertNode.run(CHAIN_ID, row.id, seq));

      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare(
        "UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-rebuild-quest-chain' WHERE id = 1 RETURNING version",
      )
      .get(Date.now()).version;
    console.log(`\n已写入 ${rows.length} 个击杀环 + 1 条链。config_version → ${version}。`);
    console.log("下一步：在管理端「系统信息」页导出配置快照（#1518 起这是配置同步的唯一入口）。");
  } finally {
    db.close();
  }
}

main();
