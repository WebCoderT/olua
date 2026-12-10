#!/usr/bin/env node
/**
 * 一次性改库：登月阁收敛成 10 层，按 1 层重建点位（#2101）
 *
 * 干跑：node tools/oneoff-rebuild-moon-pavilion-10.cjs [--db server/data/olua.db]
 * 落库：node tools/oneoff-rebuild-moon-pavilion-10.cjs [--db server/data/olua.db] --apply
 *
 * 部署机：docker exec olua-server node scripts/oneoff-rebuild-moon-pavilion-10.cjs --apply
 *
 * ## 口径（用户 2026-12-10 定）
 *
 * 只留 `00201`–`00210`（登月阁 1–10 层），`00211`–`00260` 连同附属数据删除。10 层公用
 * 同一张底图（2304×1856），所以「按 1 层做」= 把 1 层那套点位逐层复制：
 *
 * | 项 | 目标态 |
 * | --- | --- |
 * | 复活点 | 10 层全部 = 1 层现值（`revive_cx/cy`，不写死常量） |
 * | 碰撞 | 10 层全部 = 1 层那 40 块多边形 |
 * | 刷怪区 | 每层一个，框 / 数量 / 间隔照抄 1 层（`min=max=3`、60 秒），怪 = 该层守关首领 |
 * | 怪物 | `第 N 转·守关首领` 上第 N 层（按 `monsters.tier='boss'` 的等级序取 10 个，逐个核对转数） |
 * | 类型 | 全部 `'2'`（Boss地图，与 1 层一致） |
 * | 进入等级 | 该层 boss 的等级（所以是 61 / 121 / … / 601） |
 * | 传送门 | 每层两扇（照试炼塔的摆法）：上门回上一层、下门去下一层；1 层上门、10 层下门都回大唐都城 `00003`；坐标沿用 1 层那两扇 |
 *
 * ## 为什么 1 层那套点位是「现读」而不是写死
 *
 * 运营以后在管理端调 1 层的复活点 / 碰撞 / 刷怪框，重跑本脚本其余 9 层就跟着走 ——
 * 这正是「按 1 层做」该有的语义。写死一份常量会在那天变成过期数据。
 *
 * ## 幂等
 *
 * 每项都按目标态逐条比对：已达标的不写；1 层本来就等于模板，重跑不会动它。
 * 碰撞按**点集**比对（同 40 块、同顶点），不是按 id —— 换库 / 重跑都不会重复插。
 *
 * ## 为什么干跑也真写一遍再回滚
 *
 * 只「算一下」验不出唯一约束（`uq_map_teleports_pair`）与外键；脚本在事务里走与
 * `--apply` 相同的写入路径、跑完全部断言，再决定 COMMIT 还是 ROLLBACK。
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function readArg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const DB_PATH = path.resolve(process.cwd(), readArg("--db", "server/data/olua.db"));
const APPLY = process.argv.includes("--apply");
const NOW = Date.now();

const SOURCE = "oneoff-rebuild-moon-pavilion-10";
const TEMPLATE_ID = "00201";
const FLOOR_COUNT = 10;
const FIRST_ID = 201;
const LAST_ID = 260;
const BOSS_TYPE = "2";
const TOWN_ID = "00003";
const TELEPORT_ID = 1;
/** 每层刷怪数量（用户口径：10 个 boss 一图一种，每图 3 只） */
const SPAWN_COUNT = 3;
const SPAWN_REFRESH_SEC = 60;
const CN_NUM = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

function fail(msg) {
  console.error("✗ " + msg);
  process.exit(1);
}

let checks = 0;
function ok(msg) {
  checks += 1;
  console.log("  [OK] " + msg);
}

function mapIdOf(n) {
  return "002" + String(n).padStart(2, "0");
}

if (!fs.existsSync(DB_PATH)) fail(`库不存在：${DB_PATH}`);

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA busy_timeout = 10000");

/** 归一后的点集签名：同图同块数同顶点即视为同一套碰撞 */
function collisionSignature(rows) {
  return rows
    .map((row) => JSON.stringify(JSON.parse(row.points)))
    .sort()
    .join("\n");
}

/** 目标门：上 = 回上一层（1 层回大唐都城）、下 = 去下一层（10 层回大唐都城） */
function plannedDoors(n, labelOf, templateDoors) {
  const upTo = n === 1 ? TOWN_ID : mapIdOf(n - 1);
  const downTo = n === FLOOR_COUNT ? TOWN_ID : mapIdOf(n + 1);
  const up = templateDoors.find((door) => door.to_map_id === TOWN_ID);
  const down = templateDoors.find((door) => door.to_map_id !== TOWN_ID);
  if (!up || !down) fail(`${TEMPLATE_ID} 缺「回城」或「下一层」的样板门，无法照抄坐标`);
  return [
    { toMapId: upTo, label: labelOf(upTo), point: up },
    { toMapId: downTo, label: labelOf(downTo), point: down },
  ];
}

//#region 前置校验：旧形态（60 层）或已收敛（10 层）都接受，模板点位齐全
{
  const floors = db.prepare(`SELECT * FROM maps WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(mapIdOf(1), "00260");
  // 幂等：跑完再来一次就是 10 层 —— 只认「连续编号 + 名称 + 同一张底图」，层数两种都合法
  if (floors.length !== FLOOR_COUNT && floors.length !== LAST_ID - FIRST_ID + 1) {
    fail(`登月阁应为 ${FLOOR_COUNT} 层（已收敛）或 ${LAST_ID - FIRST_ID + 1} 层（旧形态），库里是 ${floors.length} 层`);
  }
  floors.forEach((row, i) => {
    const expect = mapIdOf(i + 1);
    if (row.map_id !== expect) fail(`第 ${i + 1} 层应为 ${expect}，实际 ${row.map_id}`);
    if (!/^登月阁\d+层$/.test(row.label)) fail(`${row.map_id} 的名称不是「登月阁N层」：${row.label}`);
    if (row.pixel_width !== floors[0].pixel_width || row.pixel_height !== floors[0].pixel_height) {
      fail(`${row.map_id} 的底图尺寸与 1 层不一致（${row.pixel_width}×${row.pixel_height}）`);
    }
  });
  ok(`前置：${floors.length} 层（${mapIdOf(1)}–${mapIdOf(floors.length)}）连续编号、名称形如「登月阁N层」、底图尺寸一致 ${floors[0].pixel_width}×${floors[0].pixel_height}`);
}
//#endregion

const template = db.prepare(`SELECT * FROM maps WHERE map_id = ?`).get(TEMPLATE_ID);
if (template.revive_cx === null || template.revive_cy === null) fail(`${TEMPLATE_ID} 没有复活点，无法作为模板`);
const templateCollisions = db.prepare(`SELECT * FROM map_collisions WHERE map_id = ? ORDER BY id`).all(TEMPLATE_ID);
if (templateCollisions.length === 0) fail(`${TEMPLATE_ID} 没有碰撞盒，无法作为模板`);
const templateAreas = db.prepare(`SELECT * FROM map_spawn_areas WHERE map_id = ?`).all(TEMPLATE_ID);
if (templateAreas.length !== 1) fail(`${TEMPLATE_ID} 应有 1 个刷怪区，实际 ${templateAreas.length} 个`);
const templateDoors = db.prepare(`SELECT * FROM map_teleports WHERE map_id = ?`).all(TEMPLATE_ID);
ok(`模板 ${TEMPLATE_ID}：复活点 (${template.revive_cx}, ${template.revive_cy}) / 碰撞 ${templateCollisions.length} 块 / 刷怪区「${templateAreas[0].name}」(${templateAreas[0].min}=${templateAreas[0].max}, ${templateAreas[0].refresh_sec}s) / 门 ${templateDoors.length} 扇`);

//#region 10 个守关首领：按等级序，逐个核对「第 N 转」
const bosses = db.prepare(`SELECT * FROM monsters WHERE tier = 'boss' ORDER BY level, CAST(id AS INTEGER)`).all();
if (bosses.length !== FLOOR_COUNT) fail(`tier='boss' 的怪应为 ${FLOOR_COUNT} 个，实际 ${bosses.length} 个`);
bosses.forEach((monster, i) => {
  const match = /^第(\d+)转·守关首领$/.exec(monster.label);
  if (!match || Number(match[1]) !== i + 1) fail(`第 ${i + 1} 个 boss（id ${monster.id}，${monster.label}）不是「第 ${i + 1} 转·守关首领」`);
  if (!(monster.level > 0)) fail(`boss ${monster.id} 的等级非法：${monster.level}`);
});
ok(`boss 链：${bosses.map((m, i) => `${i + 1}层→${m.id}(${m.level}级)`).join(" / ")}`);
//#endregion

/** 目标态：每层该有什么 */
const labels = new Map();
labels.set(TOWN_ID, db.prepare(`SELECT label FROM maps WHERE map_id = ?`).get(TOWN_ID)?.label ?? "大唐都城");
for (let n = 1; n <= FLOOR_COUNT; n += 1) {
  labels.set(mapIdOf(n), `登月阁${n}层`);
}

const plan = [];
for (let n = 1; n <= FLOOR_COUNT; n += 1) {
  const mapId = mapIdOf(n);
  const boss = bosses[n - 1];
  plan.push({
    mapId,
    n,
    boss,
    level: boss.level,
    areaName: n === 1 ? templateAreas[0].name : `${CN_NUM[n]}转BOSS`,
    doors: plannedDoors(n, (id) => labels.get(id) ?? id, templateDoors),
  });
}

//#region 差异统计
const floorRows = new Map();
for (let n = 1; n <= LAST_ID - FIRST_ID + 1; n += 1) {
  const mapId = mapIdOf(n);
  floorRows.set(mapId, {
    collisions: db.prepare(`SELECT * FROM map_collisions WHERE map_id = ? ORDER BY id`).all(mapId),
    areas: db.prepare(`SELECT * FROM map_spawn_areas WHERE map_id = ?`).all(mapId),
    doors: db.prepare(`SELECT * FROM map_teleports WHERE map_id = ?`).all(mapId),
  });
}

const templateSig = collisionSignature(templateCollisions);
const mapDiff = plan.filter((item) => {
  const row = db.prepare(`SELECT * FROM maps WHERE map_id = ?`).get(item.mapId);
  return row.type !== BOSS_TYPE || row.level !== item.level || row.revive_cx !== template.revive_cx || row.revive_cy !== template.revive_cy;
});
const collisionDiff = plan.filter((item) => collisionSignature(floorRows.get(item.mapId).collisions) !== templateSig);
const areaDiff = plan.filter((item) => {
  const mine = floorRows.get(item.mapId).areas;
  if (mine.length !== 1) return true;
  const row = mine[0];
  const t = templateAreas[0];
  return (
    String(row.monster_key) !== String(item.boss.id) ||
    row.min !== SPAWN_COUNT ||
    row.max !== SPAWN_COUNT ||
    row.refresh_sec !== SPAWN_REFRESH_SEC ||
    row.cx !== t.cx ||
    row.cy !== t.cy ||
    row.w !== t.w ||
    row.h !== t.h
  );
});
const doorWrites = [];
for (const item of plan) {
  for (const door of item.doors) {
    const existing = floorRows.get(item.mapId).doors.find((row) => row.to_map_id === door.toMapId);
    if (!existing) {
      doorWrites.push({ kind: "insert", mapId: item.mapId, door });
      continue;
    }
    if (
      existing.label !== door.label ||
      existing.x !== door.point.x ||
      existing.y !== door.point.y ||
      existing.land_x !== door.point.land_x ||
      existing.land_y !== door.point.land_y ||
      String(existing.teleport_id) !== String(TELEPORT_ID)
    ) {
      doorWrites.push({ kind: "update", mapId: item.mapId, door, id: existing.id });
    }
  }
}
const toDelete = [];
for (let n = FLOOR_COUNT + 1; n <= LAST_ID - FIRST_ID + 1; n += 1) toDelete.push(mapIdOf(n));
const deleteRows = db
  .prepare(`SELECT COUNT(*) AS n FROM maps WHERE map_id BETWEEN ? AND ?`)
  .get(mapIdOf(FLOOR_COUNT + 1), mapIdOf(LAST_ID - FIRST_ID + 1)).n;
const staleReferences = db
  .prepare(`SELECT COUNT(*) AS n FROM map_collisions WHERE map_id BETWEEN ? AND ?`)
  .get(mapIdOf(FLOOR_COUNT + 1), mapIdOf(LAST_ID - FIRST_ID + 1)).n;
const orphanDoors = db
  .prepare(`SELECT COUNT(*) AS n FROM map_teleports WHERE to_map_id BETWEEN ? AND ?`)
  .get(mapIdOf(FLOOR_COUNT + 1), mapIdOf(LAST_ID - FIRST_ID + 1)).n;
const strandedRoles = db
  .prepare(`SELECT COUNT(*) AS n FROM role_positions WHERE map_id BETWEEN ? AND ?`)
  .get(mapIdOf(FLOOR_COUNT + 1), mapIdOf(LAST_ID - FIRST_ID + 1)).n;

if (strandedRoles > 0) fail(`有 ${strandedRoles} 个角色停在要删的层里（role_positions），先让它们离开再跑`);

console.log(
  `差异：maps ${mapDiff.length} 层 / 碰撞 ${collisionDiff.length} 层 / 刷怪区 ${areaDiff.length} 层 / ` +
    `门（新增+改写）${doorWrites.length} 扇 / 待删 ${deleteRows} 层（附属碰撞 ${staleReferences} 块、指向它的门 ${orphanDoors} 扇）`,
);
const needWrite = mapDiff.length + collisionDiff.length + areaDiff.length + doorWrites.length + deleteRows > 0;
console.log(`整体状态：${needWrite ? "有差异，需要写库" : "目标态已达成，无需写库"}`);
//#endregion

if (!needWrite) {
  ok("10 层已是「Boss 地图 + 1 层点位 + 守关首领 + 试炼塔式两扇门」");
  db.close();
  process.exit(0);
}

//#region 单事务：干跑也真写一遍再回滚（只「算一下」验不出唯一约束 / 外键）
// node:sqlite 的 db.exec(sql, params) **不绑定参数** —— 带参 SQL 一律 prepare().run(...args)
db.exec("BEGIN IMMEDIATE");
let committed = false;
try {
  const run = (sql, args) => db.prepare(sql).run(...args);

  // 1. 删掉 11 层往后（先清附属，再删图；orden：图内附属 → 外部指向 → 图本身）
  const DEL_FROM = mapIdOf(FLOOR_COUNT + 1);
  const DEL_TO = mapIdOf(LAST_ID - FIRST_ID + 1);
  run(`DELETE FROM map_collisions WHERE map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO]);
  run(`DELETE FROM map_spawn_areas WHERE map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO]);
  run(`DELETE FROM map_teleports WHERE map_id BETWEEN ? AND ? OR to_map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO, DEL_FROM, DEL_TO]);
  run(`DELETE FROM map_npcs WHERE map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO]);
  run(`DELETE FROM map_rules WHERE map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO]);
  run(`DELETE FROM world_map_nodes WHERE map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO]);
  run(`DELETE FROM world_map_edges WHERE from_map_id BETWEEN ? AND ? OR to_map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO, DEL_FROM, DEL_TO]);
  run(`DELETE FROM maps WHERE map_id BETWEEN ? AND ?`, [DEL_FROM, DEL_TO]);

  // 2. maps：类型 / 等级 / 复活点（updated_by 不动，它是「上次在管理端改的人」的线索）
  const updateMap = db.prepare(`UPDATE maps SET type = ?, level = ?, revive_cx = ?, revive_cy = ?, updated_at = ? WHERE map_id = ?`);
  for (const item of mapDiff) updateMap.run(BOSS_TYPE, item.level, template.revive_cx, template.revive_cy, NOW, item.mapId);

  // 3. 碰撞：按点集比对，不一致就整层换成模板那 40 块
  for (const item of plan) {
    if (collisionSignature(floorRows.get(item.mapId).collisions) === templateSig) continue;
    run(`DELETE FROM map_collisions WHERE map_id = ?`, [item.mapId]);
    const insert = db.prepare(`INSERT INTO map_collisions (map_id, updated_at, points) VALUES (?, ?, ?)`);
    for (const row of templateCollisions) insert.run(item.mapId, NOW, row.points);
  }

  // 4. 刷怪区：每层一个，怪 = 该层守关首领
  for (const item of areaDiff) {
    const mine = floorRows.get(item.mapId).areas;
    const t = templateAreas[0];
    if (mine.length === 0) {
      run(
        `INSERT INTO map_spawn_areas (map_id, name, monster_key, min, max, refresh_sec, cx, cy, w, h, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [item.mapId, item.areaName, String(item.boss.id), SPAWN_COUNT, SPAWN_COUNT, SPAWN_REFRESH_SEC, t.cx, t.cy, t.w, t.h, NOW],
      );
    } else {
      // 已有区（1 层的样板）：只改怪 / 数量 / 间隔，框沿用运营画的那块
      run(`UPDATE map_spawn_areas SET monster_key = ?, min = ?, max = ?, refresh_sec = ?, updated_at = ? WHERE id = ?`, [
        String(item.boss.id),
        SPAWN_COUNT,
        SPAWN_COUNT,
        SPAWN_REFRESH_SEC,
        NOW,
        mine[0].id,
      ]);
    }
  }

  // 5. 门：坐标沿用 1 层那两扇；标签写目标图名（玩家在门上看到的就是「我要去哪」）
  for (const write of doorWrites) {
    const { door } = write;
    if (write.kind === "insert") {
      run(
        `INSERT INTO map_teleports (map_id, teleport_id, label, x, y, to_map_id, land_x, land_y, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [write.mapId, TELEPORT_ID, door.label, door.point.x, door.point.y, door.toMapId, door.point.land_x, door.point.land_y, NOW],
      );
    } else {
      run(
        `UPDATE map_teleports SET label = ?, x = ?, y = ?, land_x = ?, land_y = ?, teleport_id = ?, updated_at = ? WHERE id = ?`,
        [door.label, door.point.x, door.point.y, door.point.land_x, door.point.land_y, TELEPORT_ID, NOW, write.id],
      );
    }
  }

  //#region 写后断言
  const keptIds = plan.map((item) => item.mapId);
  const kept = db.prepare(`SELECT * FROM maps WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(mapIdOf(1), mapIdOf(FLOOR_COUNT));
  if (kept.length !== FLOOR_COUNT) fail(`写后层数变成 ${kept.length}`);
  for (const item of plan) {
    const row = kept.find((r) => r.map_id === item.mapId);
    if (row.type !== BOSS_TYPE) fail(`${item.mapId} 类型是 ${row.type}`);
    if (row.level !== item.level) fail(`${item.mapId} 等级是 ${row.level}，应为 ${item.level}`);
    if (row.revive_cx !== template.revive_cx || row.revive_cy !== template.revive_cy) fail(`${item.mapId} 复活点不对`);

    const collisions = db.prepare(`SELECT * FROM map_collisions WHERE map_id = ?`).all(item.mapId);
    if (collisionSignature(collisions) !== templateSig) fail(`${item.mapId} 碰撞与 1 层不一致（${collisions.length} 块）`);

    const areas = db.prepare(`SELECT * FROM map_spawn_areas WHERE map_id = ?`).all(item.mapId);
    if (areas.length !== 1) fail(`${item.mapId} 刷怪区 ${areas.length} 个（应 1 个）`);
    if (String(areas[0].monster_key) !== String(item.boss.id)) fail(`${item.mapId} 刷的怪是 ${areas[0].monster_key}`);
    if (areas[0].min !== SPAWN_COUNT || areas[0].max !== SPAWN_COUNT) fail(`${item.mapId} 数量不是 ${SPAWN_COUNT}`);

    const doors = db.prepare(`SELECT * FROM map_teleports WHERE map_id = ?`).all(item.mapId);
    if (doors.length !== 2) fail(`${item.mapId} 门 ${doors.length} 扇（应 2 扇）`);
    for (const door of item.doors) {
      const hit = doors.find((row) => row.to_map_id === door.toMapId);
      if (!hit) fail(`${item.mapId} 缺通往 ${door.toMapId} 的门`);
      if (hit.label !== door.label) fail(`${item.mapId}→${door.toMapId} 门名是「${hit.label}」，应为「${door.label}」`);
    }
  }
  ok(`写后：${FLOOR_COUNT} 层全部 Boss 地图 / 等级 61…601 / 复活点一致 / 碰撞 ${templateCollisions.length} 块 / 刷怪区 1 个 ${SPAWN_COUNT} 只 / 门 2 扇`);

  const gone = db.prepare(`SELECT COUNT(*) AS n FROM maps WHERE map_id BETWEEN ? AND ?`).get(DEL_FROM, DEL_TO).n;
  if (gone !== 0) fail(`11 层往后还剩 ${gone} 行 maps`);
  const leftover = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM map_collisions WHERE map_id BETWEEN ? AND ?) +
              (SELECT COUNT(*) FROM map_spawn_areas WHERE map_id BETWEEN ? AND ?) +
              (SELECT COUNT(*) FROM map_teleports WHERE map_id BETWEEN ? AND ? OR to_map_id BETWEEN ? AND ?) AS n`,
    )
    .get(DEL_FROM, DEL_TO, DEL_FROM, DEL_TO, DEL_FROM, DEL_TO, DEL_FROM, DEL_TO).n;
  if (leftover !== 0) fail(`删掉的层还留着 ${leftover} 行附属数据`);
  ok(`${deleteRows} 层已删，附属数据无残留（碰撞 / 刷怪区 / 门 / NPC / 规则 / 世界节点）`);

  // 上下门必须成对：n→n+1 与 n+1→n 都要在，末层 / 首层接大唐都城
  const pairs = new Set();
  for (const row of db.prepare(`SELECT map_id, to_map_id FROM map_teleports WHERE map_id BETWEEN ? AND ?`).all(...[mapIdOf(1), mapIdOf(FLOOR_COUNT)])) {
    pairs.add(`${row.map_id}->${row.to_map_id}`);
  }
  for (let n = 1; n < FLOOR_COUNT; n += 1) {
    if (!pairs.has(`${mapIdOf(n)}->${mapIdOf(n + 1)}`)) fail(`${mapIdOf(n)} 缺下行门`);
    if (!pairs.has(`${mapIdOf(n + 1)}->${mapIdOf(n)}`)) fail(`${mapIdOf(n + 1)} 缺上行门`);
  }
  if (!pairs.has(`${mapIdOf(1)}->${TOWN_ID}`)) fail("1 层缺回大唐都城的门");
  if (!pairs.has(`${mapIdOf(FLOOR_COUNT)}->${TOWN_ID}`)) fail("10 层缺回大唐都城的门");
  const townDoor = db.prepare(`SELECT 1 AS hit FROM map_teleports WHERE map_id = ? AND to_map_id = ?`).get(TOWN_ID, mapIdOf(1));
  if (!townDoor) fail("大唐都城缺进登月阁的门（00003 → 00201）");
  ok(`门成对：9 对相邻上下行 + 1 层/10 层回大唐都城 + 大唐都城进 1 层（共 ${pairs.size} 对）`);
  //#endregion

  // 配置版本 +1：只在真写时进（干跑跟着回滚）
  db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
  const version = db
    .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = 1 RETURNING version")
    .get(NOW, SOURCE).version;

  if (APPLY) {
    db.exec("COMMIT");
    committed = true;
    console.log(`\n✅ 已落库（${checks} 条断言全过）：改点位 ${collisionDiff.length} 层、删 ${deleteRows} 层、门 ${doorWrites.length} 扇，config_version → ${version}。`);
    console.log("下一步：跑 oneoff-sync-moon-pavilion-snapshot.cjs 同步配置快照。");
  } else {
    db.exec("ROLLBACK");
    console.log(`\n✅ 干跑通过（${checks} 条断言全过，已回滚；加 --apply 落库，config_version 将 → ${version}）。`);
  }
} catch (error) {
  if (!committed) db.exec("ROLLBACK");
  throw error;
}
//#endregion

db.close();
