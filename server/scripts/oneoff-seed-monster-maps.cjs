#!/usr/bin/env node
/**
 * 一次性补数据：为 108 只怪批量建刷怪地图（#2011）
 *
 *   cd server && node scripts/oneoff-seed-monster-maps.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-monster-maps.cjs --apply      # 真写库
 *   node scripts/oneoff-seed-monster-maps.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-seed-monster-maps.cjs --apply
 *
 * ## 这刀写什么（#2011 口径）
 *
 * 以地图 00002「1级怪物刷怪区」为模板，为当前 108 只怪每只建一张地图（一张地图放一只怪）：
 *
 * - **地图**：map_id `00008`–`00115` 连号，label = `<等级>级<形象>刷怪区`；
 *   content / src_map_id / grid / pixel / revive / type / level 全部复制模板 00002
 *   （level 取怪物等级；type 沿用模板 = 1），is_initial=0；
 * - **碰撞**：复制模板的 28 条 map_collisions 到每张新图（points 原样）；
 * - **传送门**：复制模板的 1 条 map_teleports 到每张新图（to_map_id=00000 青溪村）；
 * - **刷怪区**：每图 1 条 map_spawn_areas，monster_key = 对应怪 id，坐标/尺寸复制模板：
 *   - 普通怪（tier=normal）：min=50 / max=100 / refresh_sec=30；
 *   - boss（tier=boss）：min=1 / max=1 / refresh_sec=60（固定 1 只）。
 *
 * ## 实现与幂等
 *
 * - 前置校验：模板 00002 存在、108 只怪齐全、目标地图段没有非本脚本的占用行。
 * - 本脚本按 map_id 00008–00115 识别「自己的行」：差异比较忽略 updated_at 与自增 id，
 *   重跑若目标态一致就零写；有差异则单事务内先删自己段内的旧行（maps/碰撞/传送门/刷怪区）
 *   再插目标态。`--apply` 成功后 `config_version` +1。
 * - 自增 id（collisions / teleports / spawn_areas）在重跑时会变，但按 map_id 归属识别，
 *   不影响幂等判定。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

const SOURCE = "oneoff-monster-maps";
const TEMPLATE_MAP_ID = "00002";
const FIRST_MAP_ID = 8;
/** 地图 id 段：00008 – 00115（108 张） */
const MAP_IDS = Array.from({ length: 108 }, (_, i) => String(FIRST_MAP_ID + i).padStart(5, "0"));
const LAST_MAP_ID = MAP_IDS[MAP_IDS.length - 1];

const MAP_COLUMNS = [
  "map_id", "label", "type", "level", "grid_cols", "grid_rows", "tile_width", "tile_height",
  "pixel_width", "pixel_height", "content", "revive_cx", "revive_cy", "src_map_id", "is_initial",
];
const COLLISION_COLUMNS = ["map_id", "points"];
const TELEPORT_COLUMNS = ["map_id", "teleport_id", "label", "x", "y", "to_map_id", "land_x", "land_y"];
const SPAWN_COLUMNS = ["map_id", "name", "monster_key", "min", "max", "cx", "cy", "w", "h", "density_peak", "density_off", "peak_hours", "refresh_sec"];

/** 只比对业务列，忽略 updated_at 与自增 id —— 保证幂等 */
const same = (a, b, columns) => columns.every((column) => a[column] === b[column]);

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();

    // ---- 前置校验 ----
    const template = db.prepare("SELECT * FROM maps WHERE map_id = ?").get(TEMPLATE_MAP_ID);
    if (!template) throw new Error(`模板地图 ${TEMPLATE_MAP_ID} 不存在`);
    const monsters = db.prepare("SELECT id, label, level, tier FROM monsters ORDER BY CAST(id AS INTEGER)").all();
    if (monsters.length !== 108) throw new Error(`怪物数量异常：${monsters.length}（应为 108）`);

    const templateCollisions = db.prepare("SELECT * FROM map_collisions WHERE map_id = ? ORDER BY id").all(TEMPLATE_MAP_ID);
    const templateTeleports = db.prepare("SELECT * FROM map_teleports WHERE map_id = ? ORDER BY id").all(TEMPLATE_MAP_ID);
    const templateSpawn = db.prepare("SELECT cx, cy, w, h FROM map_spawn_areas WHERE map_id = ? ORDER BY id LIMIT 1").get(TEMPLATE_MAP_ID);
    if (templateCollisions.length === 0) throw new Error(`模板地图 ${TEMPLATE_MAP_ID} 没有碰撞数据`);
    if (templateTeleports.length === 0) throw new Error(`模板地图 ${TEMPLATE_MAP_ID} 没有传送门`);
    if (!templateSpawn) throw new Error(`模板地图 ${TEMPLATE_MAP_ID} 没有刷怪区（无法复制几何）`);

    // 目标段不能有其他来源的地图占用（避免覆盖非本脚本的行）
    const occupied = db.prepare("SELECT map_id, updated_by FROM maps WHERE map_id BETWEEN ? AND ?").all(MAP_IDS[0], LAST_MAP_ID)
      .filter((row) => row.updated_by && row.updated_by !== SOURCE);
    if (occupied.length > 0)
      throw new Error(`目标地图段存在非 ${SOURCE} 的行：${occupied.map((r) => `${r.map_id}(${r.updated_by})`).join(", ")}`);

    // ---- 生成目标态 ----
    const mapPlans = [];
    const collisionPlans = [];
    const teleportPlans = [];
    const spawnPlans = [];
    for (let i = 0; i < monsters.length; i += 1) {
      const monster = monsters[i];
      const mapId = MAP_IDS[i];
      const label = `${monster.level}级${monster.label}刷怪区`;
      const isBoss = monster.tier === "boss";

      mapPlans.push({
        map_id: mapId,
        label,
        type: template.type,
        level: monster.level,
        grid_cols: template.grid_cols,
        grid_rows: template.grid_rows,
        tile_width: template.tile_width,
        tile_height: template.tile_height,
        pixel_width: template.pixel_width,
        pixel_height: template.pixel_height,
        content: template.content,
        revive_cx: template.revive_cx,
        revive_cy: template.revive_cy,
        src_map_id: template.src_map_id,
        is_initial: 0,
      });
      for (const c of templateCollisions) collisionPlans.push({ map_id: mapId, points: c.points });
      for (const t of templateTeleports)
        teleportPlans.push({
          map_id: mapId,
          teleport_id: t.teleport_id,
          label: t.label,
          x: t.x,
          y: t.y,
          to_map_id: t.to_map_id,
          land_x: t.land_x,
          land_y: t.land_y,
        });
      spawnPlans.push({
        map_id: mapId,
        name: `${monster.level}级${monster.label}`,
        monster_key: monster.id,
        min: isBoss ? 1 : 50,
        max: isBoss ? 1 : 100,
        cx: templateSpawn.cx,
        cy: templateSpawn.cy,
        w: templateSpawn.w,
        h: templateSpawn.h,
        density_peak: null,
        density_off: null,
        peak_hours: null,
        refresh_sec: isBoss ? 60 : 30,
      });
    }

    // ---- 差异计算（忽略 updated_at / 自增 id）----
    const existingMaps = new Map(db.prepare("SELECT * FROM maps WHERE map_id BETWEEN ? AND ?").all(MAP_IDS[0], LAST_MAP_ID).map((r) => [r.map_id, r]));
    const existingCollisions = db.prepare("SELECT * FROM map_collisions WHERE map_id BETWEEN ? AND ?").all(MAP_IDS[0], LAST_MAP_ID);
    const existingTeleports = db.prepare("SELECT * FROM map_teleports WHERE map_id BETWEEN ? AND ?").all(MAP_IDS[0], LAST_MAP_ID);
    const existingSpawns = db.prepare("SELECT * FROM map_spawn_areas WHERE map_id BETWEEN ? AND ?").all(MAP_IDS[0], LAST_MAP_ID);

    const diff = {
      maps: mapPlans.filter((p) => !same(existingMaps.get(p.map_id) ?? {}, p, MAP_COLUMNS)),
      collisions: collisionPlans.filter((p) => !existingCollisions.some((r) => r.map_id === p.map_id && r.points === p.points)),
      teleports: teleportPlans.filter((p) => !existingTeleports.some((r) => same(r, p, TELEPORT_COLUMNS))),
      spawns: spawnPlans.filter((p) => !existingSpawns.some((r) => same(r, p, SPAWN_COLUMNS))),
    };
    const needWrite = diff.maps.length + diff.collisions.length + diff.teleports.length + diff.spawns.length > 0;

    // ---- 报告 ----
    console.log(`模板地图 ${TEMPLATE_MAP_ID}：${templateCollisions.length} 条碰撞 + ${templateTeleports.length} 条传送门。`);
    console.log(`目标 ${mapPlans.length} 张地图（${MAP_IDS[0]}–${LAST_MAP_ID}），每张 1 刷怪区：普通 50–100/30s、boss 1–1/60s。`);
    for (const i of [0, 6, 12, 42, 102, 107]) {
      const s = spawnPlans[i];
      console.log(`  ${s.map_id} ${mapPlans[i].label}: monster_key=${s.monster_key} min/max=${s.min}/${s.max} refresh=${s.refresh_sec}s`);
    }
    console.log(`差异：maps ${diff.maps.length} / collisions ${diff.collisions.length} / teleports ${diff.teleports.length} / spawns ${diff.spawns.length}`);
    console.log(`整体状态：${needWrite ? "有差异，需要写库" : "与库逐列一致，无需写库"}`);

    if (!needWrite) return;
    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（写完自动 config_version +1）。");
      return;
    }

    // ---- 真写：单事务，先删自己段内的旧行再插目标态 ----
    const insert = (table, columns, rows) => {
      if (rows.length === 0) return;
      const allColumns = [...columns, "updated_at"];
      const statement = db.prepare(
        `INSERT INTO ${table} (${allColumns.join(", ")}) VALUES (${allColumns.map(() => "?").join(", ")})`,
      );
      for (const row of rows) statement.run(...allColumns.map((column) => row[column] ?? (column === "updated_at" ? now : null)));
    };

    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM maps WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);
      db.exec("DELETE FROM map_collisions WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);
      db.exec("DELETE FROM map_teleports WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);
      db.exec("DELETE FROM map_spawn_areas WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);

      insert("maps", MAP_COLUMNS, mapPlans);
      insert("map_collisions", COLLISION_COLUMNS, collisionPlans);
      insert("map_teleports", TELEPORT_COLUMNS, teleportPlans);
      insert("map_spawn_areas", SPAWN_COLUMNS, spawnPlans);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    console.log(`\n已写入：maps ${mapPlans.length} / collisions ${collisionPlans.length} / teleports ${teleportPlans.length} / spawns ${spawnPlans.length} 行。`);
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
