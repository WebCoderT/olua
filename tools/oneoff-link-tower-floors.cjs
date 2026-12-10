#!/usr/bin/env node
/**
 * 一次性改库：把试炼塔 31 层（`00101`–`00131` = 30–60 级）串成一条路（#2079）
 *
 * 干跑：node tools/oneoff-link-tower-floors.cjs --db server/data/olua.db
 * 落库：node tools/oneoff-link-tower-floors.cjs --db server/data/olua.db --apply
 *
 * ## 口径（用户 2026-12-10 定）
 * 1. **每层两扇门**：上方门回上一层、下方门去下一层（按 1、2 层已画好的那两扇照抄位置）；
 * 2. **1 层上方门**回苏杭城（`00002`，已有 id 187）、**31 层下方门**也直接回苏杭城（新增）；
 * 3. **每层一个刷怪区**，怪物按该层等级放：`monster_key` = `maps.level`（30…60），
 *    数量 / 刷新 / 框沿用 1、2 层样板（50~100 只 / 30 秒 / 806.67×668.38 @ (927.33, −704.03)）。
 *
 * 已手工配好的 4 条门（187–190）与 2 个区（00101 / 00102）**不覆盖**：存在就只做
 * 一致性断言（对得上目标图、等级），对不上直接报错停下 —— 免得把运营手调的位置抹了。
 *
 * ## 为什么要成对建
 * #1587 起落点不存库：A→B 的落点 = **B 图里「通向 A」那扇门**的 `land_x / land_y`，
 * 没有就退 B 图复活点、再退图心。单向门不是「差一点」，是**落到复活点**——串联必须两边都建。
 *
 * ## 为什么干跑也真写一遍再回滚
 * 只「算一下」验不出 `uq_map_teleports_pair` 唯一约束、外键、触发器。脚本在事务里走
 * 与 `--apply` 完全相同的写入路径、跑完全部断言，再决定 COMMIT 还是 ROLLBACK。
 *
 * ## 幂等
 * 门按 `(map_id, to_map_id)` 判存在、区按 `(map_id, name)` 判存在 —— 再跑一次只会
 * 「全是已有」并照样过断言，不会插重。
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

if (!fs.existsSync(DB_PATH)) {
  console.error(`库不存在：${DB_PATH}`);
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA busy_timeout = 10000");

const TOWER_TYPE = "2";
const FLOOR_COUNT = 31;
const FIRST_LEVEL = 30;
const TOWN_MAP_ID = "00002";
/** 门模板：1 = 普通地图（与 184 / 187–190 同一枚） */
const TELEPORT_ID = 1;

/**
 * 两扇门的坐标 —— 取自 2 层那对（925.33 / 928），31 层共用同一张底图与同一套碰撞，
 * 所以位置完全可复用。`land_*` 按 `defaultTeleportStand` 的口径（门脚下方 48px）。
 */
const UP_DOOR = { x: 925.33, y: -349.83, landX: 925.33, landY: -397.83 };
const DOWN_DOOR = { x: 928, y: -1031.55, landX: 928, landY: -1079.55 };

/** 刷怪区：照抄 1 层那一个（框、数量、刷新间隔全一致，只换 monster_key） */
const AREA = { name: "刷怪区域", min: 50, max: 100, refreshSec: 30, cx: 927.33, cy: -704.03, w: 806.67, h: 668.38 };

function mapIdOf(n) {
  return "001" + String(n).padStart(2, "0");
}

function fail(msg) {
  console.error("✗ " + msg);
  process.exit(1);
}

let checks = 0;
function ok(msg) {
  checks += 1;
  console.log("  [OK] " + msg);
}

//#region 前置校验：31 层必须在，且等级连续 30–60
{
  const rows = db.prepare(`SELECT map_id, label, level, type FROM maps WHERE type = ? ORDER BY map_id`).all(TOWER_TYPE);
  if (rows.length !== FLOOR_COUNT) fail(`试炼塔应为 ${FLOOR_COUNT} 层，库里是 ${rows.length} 层`);
  rows.forEach((row, i) => {
    const expectId = mapIdOf(i + 1);
    if (row.map_id !== expectId) fail(`第 ${i + 1} 层应为 ${expectId}，实际 ${row.map_id}`);
    if (row.level !== FIRST_LEVEL + i) fail(`${row.map_id} 等级应为 ${FIRST_LEVEL + i}，实际 ${row.level}`);
  });
  ok(`前置：${FLOOR_COUNT} 层齐全，${mapIdOf(1)}–${mapIdOf(FLOOR_COUNT)} 等级 ${FIRST_LEVEL}–${FIRST_LEVEL + FLOOR_COUNT - 1} 连续`);
}

const FLOOR_LEVELS = new Map();
for (let n = 1; n <= FLOOR_COUNT; n += 1) {
  const row = db.prepare(`SELECT level, pixel_width, pixel_height FROM maps WHERE map_id = ?`).get(mapIdOf(n));
  FLOOR_LEVELS.set(mapIdOf(n), { level: row.level, width: row.pixel_width, height: row.pixel_height });
}

/**
 * 计划：每层的两扇门
 *
 * 上方门 = 往回走（1 层回苏杭城）；下方门 = 往下走（31 层出塔回苏杭城）。
 * `label` 写成目标图的名字 —— 玩家在门上看到的就是「我要去哪」。
 */
function plannedDoors() {
  const doors = [];
  for (let n = 1; n <= FLOOR_COUNT; n += 1) {
    const mapId = mapIdOf(n);
    const upTo = n === 1 ? TOWN_MAP_ID : mapIdOf(n - 1);
    const downTo = n === FLOOR_COUNT ? TOWN_MAP_ID : mapIdOf(n + 1);
    doors.push({
      mapId,
      toMapId: upTo,
      label: upTo === TOWN_MAP_ID ? "苏杭城" : `试炼塔${n - 1}层`,
      point: UP_DOOR,
    });
    doors.push({
      mapId,
      toMapId: downTo,
      label: downTo === TOWN_MAP_ID ? "苏杭城" : `试炼塔${n + 1}层`,
      point: DOWN_DOOR,
    });
  }
  return doors;
}

db.exec("BEGIN IMMEDIATE");
try {
  //#region 1. 门：成对补齐
  let inserted = 0;
  let preserved = 0;
  for (const door of plannedDoors()) {
    const existing = db
      .prepare(`SELECT * FROM map_teleports WHERE map_id = ? AND to_map_id = ?`)
      .get(door.mapId, door.toMapId);
    if (existing) {
      if (existing.label !== door.label) {
        fail(`${door.mapId} → ${door.toMapId} 已有门（#${existing.id}）label 是「${existing.label}」，应为「${door.label}」`);
      }
      preserved += 1;
      continue;
    }
    db.prepare(
      `INSERT INTO map_teleports (map_id, teleport_id, label, x, y, to_map_id, land_x, land_y, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      door.mapId,
      TELEPORT_ID,
      door.label,
      door.point.x,
      door.point.y,
      door.toMapId,
      door.point.landX,
      door.point.landY,
      NOW,
    );
    inserted += 1;
  }
  ok(`门：新建 ${inserted} 扇，已有 ${preserved} 扇（未覆盖坐标）`);

  //#region 2. 刷怪区：每层一个，怪物 = 该层等级
  let areasAdded = 0;
  let areasKept = 0;
  for (let n = 1; n <= FLOOR_COUNT; n += 1) {
    const mapId = mapIdOf(n);
    const level = FLOOR_LEVELS.get(mapId).level;
    const existing = db.prepare(`SELECT * FROM map_spawn_areas WHERE map_id = ?`).all(mapId);
    if (existing.length > 0) {
      // 1、2 层已手工配过：只断言「怪就是这层等级的怪」，数量/框不覆盖
      for (const row of existing) {
        if (String(row.monster_key) !== String(level)) {
          fail(`${mapId}（${level} 级）已有刷怪区 #${row.id} 放的是 ${row.monster_key} 号怪，与等级不符`);
        }
      }
      areasKept += existing.length;
      continue;
    }
    db.prepare(
      `INSERT INTO map_spawn_areas
         (map_id, name, monster_key, min, max, refresh_sec, cx, cy, w, h, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(mapId, AREA.name, String(level), AREA.min, AREA.max, AREA.refreshSec, AREA.cx, AREA.cy, AREA.w, AREA.h, NOW);
    areasAdded += 1;
  }
  ok(`刷怪区：新建 ${areasAdded} 个，沿用 ${areasKept} 个（1、2 层手配的）`);

  //#region 3. 断言
  const doorsInTower = db
    .prepare(
      `SELECT * FROM map_teleports WHERE map_id BETWEEN ? AND ? ORDER BY map_id, id`,
    )
    .all(mapIdOf(1), mapIdOf(FLOOR_COUNT));
  if (doorsInTower.length !== FLOOR_COUNT * 2) {
    fail(`塔内门应为 ${FLOOR_COUNT * 2} 扇，实际 ${doorsInTower.length} 扇`);
  }
  ok(`塔内门 ${doorsInTower.length} 扇（${FLOOR_COUNT} 层 × 2）`);

  // 每层恰好两条、且一对 (map_id,to_map_id) 不出两次
  const pairs = new Set();
  for (const row of doorsInTower) {
    const key = `${row.map_id}->${row.to_map_id}`;
    if (pairs.has(key)) fail(`门重复：${key}`);
    pairs.add(key);
  }
  ok("塔内门无重复 (map_id, to_map_id) —— 落点反查唯一");

  // 相邻层双向成对：n → n+1 与 n+1 → n 都要在
  for (let n = 1; n < FLOOR_COUNT; n += 1) {
    const a = mapIdOf(n);
    const b = mapIdOf(n + 1);
    if (!pairs.has(`${a}->${b}`)) fail(`${a} 缺通往 ${b} 的下行门`);
    if (!pairs.has(`${b}->${a}`)) fail(`${b} 缺通往 ${a} 的上行门`);
  }
  ok(`相邻层双向成对：${FLOOR_COUNT - 1} 对全部可反查落点（不退化成复活点）`);

  // 两端：1 层回城、31 层出城、城进 1 层
  if (!pairs.has(`${mapIdOf(1)}->${TOWN_MAP_ID}`)) fail("1 层缺回苏杭城的门");
  if (!pairs.has(`${mapIdOf(FLOOR_COUNT)}->${TOWN_MAP_ID}`)) fail("顶层缺回苏杭城的门");
  const townToTower = db
    .prepare(`SELECT * FROM map_teleports WHERE map_id = ? AND to_map_id = ?`)
    .get(TOWN_MAP_ID, mapIdOf(1));
  if (!townToTower) fail("苏杭城缺进塔的门（00002 → 00101）");
  ok(`两端接通：00101 → 00002（回城）、00131 → 00002（出塔）、00002 → 00101（进塔 #${townToTower.id}）`);

  // 每扇门的目标图必须存在，坐标 / 落点必须在图内
  const mapExists = db.prepare(`SELECT 1 AS hit FROM maps WHERE map_id = ?`);
  for (const row of db.prepare(`SELECT * FROM map_teleports`).all()) {
    if (!mapExists.get(row.to_map_id)) fail(`门 #${row.id}（${row.map_id}）指向不存在的图 ${row.to_map_id}`);
  }
  ok("全库门的目标图都存在");

  for (const row of doorsInTower) {
    const box = FLOOR_LEVELS.get(row.map_id);
    if (!(row.x >= 0 && row.x <= box.width && row.y >= -box.height && row.y <= 0)) {
      fail(`门 #${row.id}（${row.map_id}）坐标 (${row.x}, ${row.y}) 出图`);
    }
    if (!(row.land_x >= 0 && row.land_x <= box.width && row.land_y >= -box.height && row.land_y <= 0)) {
      fail(`门 #${row.id}（${row.map_id}）进门站位 (${row.land_x}, ${row.land_y}) 出图`);
    }
  }
  ok("塔内每扇门的坐标与进门站位都在图内");

  // 刷怪区：每层一个、怪物 = 该层等级
  const areasInTower = db
    .prepare(`SELECT * FROM map_spawn_areas WHERE map_id BETWEEN ? AND ? ORDER BY map_id`)
    .all(mapIdOf(1), mapIdOf(FLOOR_COUNT));
  if (areasInTower.length !== FLOOR_COUNT) {
    fail(`塔内刷怪区应为 ${FLOOR_COUNT} 个，实际 ${areasInTower.length} 个`);
  }
  for (let n = 1; n <= FLOOR_COUNT; n += 1) {
    const mapId = mapIdOf(n);
    const level = FLOOR_LEVELS.get(mapId).level;
    const mine = areasInTower.filter((row) => row.map_id === mapId);
    if (mine.length !== 1) fail(`${mapId} 有 ${mine.length} 个刷怪区（应 1 个）`);
    if (String(mine[0].monster_key) !== String(level)) {
      fail(`${mapId}（${level} 级）刷的是 ${mine[0].monster_key} 号怪，应为 ${level} 号`);
    }
    const monster = db.prepare(`SELECT id, level FROM monsters WHERE id = ?`).get(String(level));
    if (!monster) fail(`怪物 ${level} 号不存在 —— 刷怪区指向空`);
  }
  ok(`塔内刷怪区 ${areasInTower.length} 个，monster_key = 30…60 与层等级一一对应`);

  // 塔里不能有残留的「指向已不存在的层」的门（改号遗留）。
  // 两个方向分开判：塔内的门只能通向塔内另一层或苏杭城；塔外指向 001xx 的必须落在塔区间。
  const stale = [
    ...db
      .prepare(
        `SELECT id, map_id, to_map_id FROM map_teleports
          WHERE map_id BETWEEN ? AND ?
            AND to_map_id <> ?
            AND to_map_id NOT BETWEEN ? AND ?`,
      )
      .all(mapIdOf(1), mapIdOf(FLOOR_COUNT), TOWN_MAP_ID, mapIdOf(1), mapIdOf(FLOOR_COUNT)),
    ...db
      .prepare(
        `SELECT id, map_id, to_map_id FROM map_teleports
          WHERE map_id NOT BETWEEN ? AND ?
            AND to_map_id LIKE '001%'
            AND to_map_id NOT BETWEEN ? AND ?`,
      )
      .all(mapIdOf(1), mapIdOf(FLOOR_COUNT), mapIdOf(1), mapIdOf(FLOOR_COUNT)),
  ];
  if (stale.length > 0) {
    fail("存在指向塔区间外的 001xx 门：" + stale.map((r) => `#${r.id} ${r.map_id}→${r.to_map_id}`).join(" / "));
  }
  ok("无指向塔区间外的 001xx 残留门（塔内门只通邻层 / 苏杭城）");

  if (APPLY) {
    db.exec("COMMIT");
    console.log(`\n✅ 已落库（${checks} 条断言全过）`);
  } else {
    db.exec("ROLLBACK");
    console.log(`\n✅ 干跑通过（${checks} 条断言全过，已回滚；加 --apply 落库）`);
  }
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
}
