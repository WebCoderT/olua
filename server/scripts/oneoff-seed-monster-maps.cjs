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
 * ## 这刀写什么（#2011 建、#2013 固化模板 + boss 命名）
 *
 * 以地图 00002「1级怪物刷怪区」为模板（**#2013 起模板数据固化在 TEMPLATE 常量**，
 * 因为 00002 已被 #2013 删除，重跑不再依赖库里有这张图），为当前 108 只怪每只建一张地图：
 *
 * - **地图**：map_id `00008`–`00115` 连号；
 *   - 普通怪：label = `<等级>级<形象>刷怪区`、type=1（野外）；
 *   - boss：label = `<等级>级BOSS刷怪区`、type=2（Boss 地图，#2013 口径）；
 *   content / src_map_id / grid / pixel / revive / level 全部取模板（level 取怪物等级），is_initial=0；
 * - **碰撞**：复制模板的 28 条 map_collisions 到每张新图（points 原样）；
 * - **传送门**：复制模板的 1 条 map_teleports 到每张新图（to_map_id=00000 青溪村）；
 * - **刷怪区**：每图 1 条 map_spawn_areas，monster_key = 对应怪 id，坐标/尺寸复制模板：
 *   - 普通怪（tier=normal）：min=50 / max=100 / refresh_sec=30；
 *   - boss（tier=boss）：min=1 / max=1 / refresh_sec=60（固定 1 只）。
 *
 * ## 实现与幂等
 *
 * - 前置校验：108 只怪齐全、目标地图段没有非本脚本的占用行。
 * - 本脚本按 map_id 00008–00115 识别「自己的行」：差异比较忽略 updated_at 与自增 id，
 *   重跑若目标态一致就零写；有差异则单事务内先删自己段内的旧行（maps/碰撞/传送门/刷怪区）
 *   再插目标态。`--apply` 成功后 `config_version` +1。
 * - 自增 id（collisions / teleports / spawn_areas）在重跑时会变，但按 map_id 归属识别，
 *   不影响幂等判定。
 * - 注意 node:sqlite 的 db.exec(sql, params) **不绑定参数**（占位符变 NULL），
 *   所有带参 SQL 一律走 prepare().run(...args)。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

const SOURCE = "oneoff-monster-maps";
const TEMPLATE_MAP_ID = "00002";
/**
 * 模板 00002 的业务数据（#2013 固化）：该图已被 #2013 删除，重跑不能依赖库里存在。
 * 值取自删除前的库，逐字段抄录。
 */
const TEMPLATE = {
  type: "1",
  grid_cols: 39,
  grid_rows: 42,
  tile_width: 48,
  tile_height: 32,
  pixel_width: 1872,
  pixel_height: 1344,
  content: "{\"layers\":[{\"name\":\"ground\",\"type\":\"image\",\"width\":1872,\"height\":1344,\"offsetX\":0,\"offsetY\":0,\"source\":\"1_p00.jpg\"}],\"groups\":[]}",
  revive_cx: 662.87,
  revive_cy: -491.81,
  src_map_id: "1",
  collisions: [
    "[[0,-320],[1872,-320],[1872,0],[0,0]]",
    "[[0,-352],[672,-352],[672,-320],[0,-320]]",
    "[[1152,-352],[1872,-352],[1872,-320],[1152,-320]]",
    "[[0,-384],[624,-384],[624,-352],[0,-352]]",
    "[[1200,-384],[1872,-384],[1872,-352],[1200,-352]]",
    "[[0,-416],[576,-416],[576,-384],[0,-384]]",
    "[[1248,-416],[1872,-416],[1872,-384],[1248,-384]]",
    "[[0,-448],[528,-448],[528,-416],[0,-416]]",
    "[[1296,-448],[1872,-448],[1872,-416],[1296,-416]]",
    "[[0,-480],[480,-480],[480,-448],[0,-448]]",
    "[[1344,-480],[1872,-480],[1872,-448],[1344,-448]]",
    "[[0,-512],[432,-512],[432,-480],[0,-480]]",
    "[[1392,-512],[1872,-512],[1872,-480],[1392,-480]]",
    "[[0,-864],[384,-864],[384,-512],[0,-512]]",
    "[[1488,-864],[1872,-864],[1872,-512],[1488,-512]]",
    "[[0,-896],[432,-896],[432,-864],[0,-864]]",
    "[[1440,-896],[1872,-896],[1872,-864],[1440,-864]]",
    "[[0,-928],[480,-928],[480,-896],[0,-896]]",
    "[[1392,-928],[1872,-928],[1872,-896],[1392,-896]]",
    "[[0,-960],[528,-960],[528,-928],[0,-928]]",
    "[[1344,-960],[1872,-960],[1872,-928],[1344,-928]]",
    "[[0,-992],[576,-992],[576,-960],[0,-960]]",
    "[[1296,-992],[1872,-992],[1872,-960],[1296,-960]]",
    "[[0,-1024],[624,-1024],[624,-992],[0,-992]]",
    "[[1248,-1024],[1872,-1024],[1872,-992],[1248,-992]]",
    "[[0,-1056],[672,-1056],[672,-1024],[0,-1024]]",
    "[[1200,-1056],[1872,-1056],[1872,-1024],[1200,-1024]]",
    "[[0,-1344],[1872,-1344],[1872,-1056],[0,-1056]]",
  ],
  teleports: [
    { teleport_id: 1, label: "青溪村", x: 919.26, y: -396.06, to_map_id: "00000", land_x: 919.26, land_y: -444.06 },
  ],
  spawnGeometry: { cx: 921.13, cy: -693.63, w: 635.98, h: 575.45 },
};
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

    // ---- 前置校验（模板已固化在 TEMPLATE 常量，不再读库 00002）----
    const monsters = db.prepare("SELECT id, label, level, tier FROM monsters ORDER BY CAST(id AS INTEGER)").all();
    if (monsters.length !== 108) throw new Error(`怪物数量异常：${monsters.length}（应为 108）`);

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
      const isBoss = monster.tier === "boss";
      // #2013：boss 图改名 + 改 Boss 类型；普通图维持原命名与野外类型
      const label = isBoss ? `${monster.level}级BOSS刷怪区` : `${monster.level}级${monster.label}刷怪区`;

      mapPlans.push({
        map_id: mapId,
        label,
        type: isBoss ? "2" : TEMPLATE.type,
        level: monster.level,
        grid_cols: TEMPLATE.grid_cols,
        grid_rows: TEMPLATE.grid_rows,
        tile_width: TEMPLATE.tile_width,
        tile_height: TEMPLATE.tile_height,
        pixel_width: TEMPLATE.pixel_width,
        pixel_height: TEMPLATE.pixel_height,
        content: TEMPLATE.content,
        revive_cx: TEMPLATE.revive_cx,
        revive_cy: TEMPLATE.revive_cy,
        src_map_id: TEMPLATE.src_map_id,
        is_initial: 0,
      });
      for (const points of TEMPLATE.collisions) collisionPlans.push({ map_id: mapId, points });
      for (const t of TEMPLATE.teleports)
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
        cx: TEMPLATE.spawnGeometry.cx,
        cy: TEMPLATE.spawnGeometry.cy,
        w: TEMPLATE.spawnGeometry.w,
        h: TEMPLATE.spawnGeometry.h,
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
    console.log(`模板 ${TEMPLATE_MAP_ID}（已固化为常量）：${TEMPLATE.collisions.length} 条碰撞 + ${TEMPLATE.teleports.length} 条传送门。`);
    console.log(`目标 ${mapPlans.length} 张地图（${MAP_IDS[0]}–${LAST_MAP_ID}），每张 1 刷怪区：普通 50–100/30s、boss 1–1/60s；boss 图 type=2 +「N级BOSS刷怪区」。`);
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

    // node:sqlite 的 db.exec(sql, params) 不绑定参数，带参删除一律走 prepare().run()
    const run = (sql, args) => db.prepare(sql).run(...args);
    db.exec("BEGIN");
    try {
      run("DELETE FROM maps WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);
      run("DELETE FROM map_collisions WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);
      run("DELETE FROM map_teleports WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);
      run("DELETE FROM map_spawn_areas WHERE map_id BETWEEN ? AND ?", [MAP_IDS[0], LAST_MAP_ID]);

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
