#!/usr/bin/env node
/**
 * 一次性变更：删除地图 00002–00007，18 张 boss 图改 Boss 类型 + 命名（#2013）
 *
 *   cd server && node scripts/oneoff-rework-boss-maps.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-rework-boss-maps.cjs --apply      # 真写库
 *   node scripts/oneoff-rework-boss-maps.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-rework-boss-maps.cjs --apply
 *
 * ## 这刀写什么（#2013 口径）
 *
 * 1. 删除地图 00002–00007 共 6 张（00002 旧刷怪模板、00003–00007 旧 BOSS 地图），
 *    并清理它们的图内附属数据与指向它们的外部引用，避免悬空：
 *    - map_collisions / map_teleports / map_spawn_areas 中 map_id 在这 6 张的行；
 *    - map_teleports 中主城 00000 指向这 6 张的传送门入口（to_map_id）；
 *    - world_map_nodes 中 map_id 在这 6 张的节点；
 *    - world_map_edges 中 from_map_id / to_map_id 落在这 6 张的边。
 * 2. 18 张 boss 怪所在地图（通过 map_spawn_areas → monsters.tier=boss 识别，不靠等级猜）：
 *    - maps.type 改为 "2"（Boss 地图）；
 *    - label 改为「<等级>级BOSS刷怪区」（如「10级BOSS刷怪区」）。
 *
 * ## 实现与幂等
 *
 * - 按目标态逐列判断：待删行归零、18 张 boss 图达标即零写；有差异才单事务写入，
 *   `--apply` 成功后 config_version +1。
 * - boss 图 UPDATE 只改 type/label/updated_at，**保留原 updated_by**——建图脚本
 *   oneoff-seed-monster-maps.cjs 用 updated_by 校验目标段归属，改成别的来源会让它重跑报错。
 *   建图脚本本刀同步改为直接生成 type=2 /「N级BOSS刷怪区」，两脚本目标态一致。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

const SOURCE = "oneoff-rework-boss-maps";
/** 待删的 6 张地图 */
const DELETE_IDS = ["00002", "00003", "00004", "00005", "00006", "00007"];
const PH = DELETE_IDS.map(() => "?").join(",");
const BOSS_TYPE = "2";
const BOSS_LABEL = (level) => `${level}级BOSS刷怪区`;

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();

    // ---- 前置校验：18 张 boss 图必须通过 spawn 关联到 boss 怪 ----
    const bossMaps = db
      .prepare(
        `SELECT m.map_id, m.label, m.type, mo.level
           FROM maps m
           JOIN map_spawn_areas sa ON sa.map_id = m.map_id
           JOIN monsters mo ON mo.id = sa.monster_key
          WHERE mo.tier = ?
          ORDER BY CAST(m.map_id AS INTEGER)`,
      )
      .all("boss");
    if (bossMaps.length !== 18) throw new Error(`boss 图数量异常：${bossMaps.length}（应为 18）`);
    if (bossMaps.some((m) => DELETE_IDS.includes(m.map_id))) throw new Error("待删地图里混入了 boss 图，终止");

    // ---- 待删行统计（图内附属 + 外部悬空引用）----
    const count = (sql, args) => db.prepare(sql).get(...args).n;
    const todo = {
      maps: count(`SELECT COUNT(*) n FROM maps WHERE map_id IN (${PH})`, DELETE_IDS),
      collisions: count(`SELECT COUNT(*) n FROM map_collisions WHERE map_id IN (${PH})`, DELETE_IDS),
      teleportsInside: count(`SELECT COUNT(*) n FROM map_teleports WHERE map_id IN (${PH})`, DELETE_IDS),
      teleportsEntry: count(`SELECT COUNT(*) n FROM map_teleports WHERE to_map_id IN (${PH})`, DELETE_IDS),
      spawns: count(`SELECT COUNT(*) n FROM map_spawn_areas WHERE map_id IN (${PH})`, DELETE_IDS),
      worldNodes: count(`SELECT COUNT(*) n FROM world_map_nodes WHERE map_id IN (${PH})`, DELETE_IDS),
      worldEdges: count(`SELECT COUNT(*) n FROM world_map_edges WHERE from_map_id IN (${PH}) OR to_map_id IN (${PH})`, [...DELETE_IDS, ...DELETE_IDS]),
    };
    const bossDiff = bossMaps.filter((m) => m.type !== BOSS_TYPE || m.label !== BOSS_LABEL(m.level));
    const needWrite = Object.values(todo).some((n) => n > 0) || bossDiff.length > 0;

    // ---- 报告 ----
    console.log(`待删地图：${DELETE_IDS.join(", ")}`);
    console.log(
      `待清理：maps ${todo.maps} / collisions ${todo.collisions} / 图内传送门 ${todo.teleportsInside} / ` +
        `主城入口 ${todo.teleportsEntry} / 刷怪区 ${todo.spawns} / 世界节点 ${todo.worldNodes} / 世界边 ${todo.worldEdges}`,
    );
    console.log(`boss 图 ${bossMaps.length} 张：待改 type/label ${bossDiff.length} 张（` + "如 " + (bossDiff[0] ? `${bossDiff[0].map_id} ${bossDiff[0].label}→${BOSS_LABEL(bossDiff[0].level)}` : "无") + "）");
    console.log(`整体状态：${needWrite ? "有差异，需要写库" : "目标态已达成，无需写库"}`);

    if (!needWrite) return;
    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（写完自动 config_version +1）。");
      return;
    }

    // ---- 真写：单事务 ----
    // 注意 node:sqlite 的 db.exec(sql, params) **不绑定参数**（占位符变 NULL），
    // 所有带参 SQL 一律走 prepare().run(...args)。
    const run = (sql, args) => db.prepare(sql).run(...args);
    db.exec("BEGIN");
    try {
      run(`DELETE FROM map_collisions WHERE map_id IN (${PH})`, DELETE_IDS);
      run(`DELETE FROM map_teleports WHERE map_id IN (${PH})`, DELETE_IDS);
      run(`DELETE FROM map_teleports WHERE to_map_id IN (${PH})`, DELETE_IDS);
      run(`DELETE FROM map_spawn_areas WHERE map_id IN (${PH})`, DELETE_IDS);
      run(`DELETE FROM world_map_nodes WHERE map_id IN (${PH})`, DELETE_IDS);
      run(`DELETE FROM world_map_edges WHERE from_map_id IN (${PH}) OR to_map_id IN (${PH})`, [...DELETE_IDS, ...DELETE_IDS]);
      run(`DELETE FROM maps WHERE map_id IN (${PH})`, DELETE_IDS);

      // 只改 type/label/updated_at，保留原 updated_by（见头部说明）
      const update = db.prepare("UPDATE maps SET type = ?, label = ?, updated_at = ? WHERE map_id = ?");
      for (const m of bossMaps) update.run(BOSS_TYPE, BOSS_LABEL(m.level), now, m.map_id);

      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    console.log(`\n已写入：删图 ${todo.maps}、清引用 ${todo.teleportsEntry + todo.worldNodes + todo.worldEdges}、改 boss 图 ${bossDiff.length} 张。`);
    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = 1 RETURNING version")
      .get(now, SOURCE).version;
    console.log(`config_version → ${version}。`);
    console.log("下一步：在管理端「系统信息」页导出配置快照。");
  } finally {
    db.close();
  }
}

main();
