#!/usr/bin/env node
/**
 * 一次性清空游戏任务配置（#2007）
 *
 *   cd server && node scripts/oneoff-clear-quests.cjs              # 干跑：只打印要删什么
 *   cd server && node scripts/oneoff-clear-quests.cjs --apply      # 真写库
 *   node scripts/oneoff-clear-quests.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-clear-quests.cjs --apply
 *
 * ## 这刀做什么
 *
 * 清空 quests 表的全部任务配置（开发库现有 28 行 id 7001–7028），并顺带清空
 * quest_progress（当前已 0 行，DELETE 保证重跑幂等）。服务端对空 quests 表宽容：
 * findByKey 找不到即跳过；无其他表外键硬引用 quests；无 e2e-quest 测试。
 *
 * ## 幂等
 *
 * 干跑只统计行数；--apply 单事务 DELETE 两张表，行数 0 时也照常执行（零影响），
 * 仅当本次确有删除时 config_version +1。重跑零变化、版本号不再 +1。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const questCount = db.prepare("SELECT COUNT(*) n FROM quests").get().n;
    const progressCount = db.prepare("SELECT COUNT(*) n FROM quest_progress").get().n;

    console.log(`库：${dbPath}`);
    console.log(`quests 待清空：${questCount} 行`);
    console.log(`quest_progress 待清空：${progressCount} 行`);

    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（有删除时自动 config_version +1）。");
      return;
    }

    const deleted = db.exec("BEGIN IMMEDIATE");
    void deleted;
    try {
      db.exec("DELETE FROM quests");
      db.exec("DELETE FROM quest_progress");
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    const total = questCount + progressCount;
    if (total > 0) {
      db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
      const row = db
        .prepare(
          "UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-clear-quests' WHERE id = 1 RETURNING version",
        )
        .get(Date.now());
      console.log(`config_version → ${row.version}（运行中的服务端下一次客户端请求重建快照，无需重启）。`);
    } else {
      console.log("库已是空，config_version 不变。");
    }

    console.log(`\n已清空：quests ${questCount} 行 + quest_progress ${progressCount} 行。`);
    console.log("下一步：在管理端「系统信息」页导出配置快照（#1518 起这是配置同步的唯一入口）。");
  } finally {
    db.close();
  }
}

main();
