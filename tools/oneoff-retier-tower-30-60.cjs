#!/usr/bin/env node
/**
 * 一次性改库：试炼塔 50 层（11–60 级）→ 31 层（30–60 级）（#2075）
 *
 * 干跑：node tools/oneoff-retier-tower-30-60.cjs --db server/data/olua.db
 * 落库：node tools/oneoff-retier-tower-30-60.cjs --db server/data/olua.db --apply
 *
 * ## 口径（用户 2026-12-10 定）
 * 等级上限已收到 60（#2073），试炼塔从 30 级起就够：
 * - 原 `00120`–`00150`（30–60 级，31 层）→ `00101`–`00131`，`label` 改「试炼塔 N 层」，
 *   `maps.level` = 29 + N（30–60）；
 * - 原 `00101`–`00119`（11–29 级，19 层）删除；
 * - 入口三处（`map_teleports` / `world_map_edges` / `world_map_nodes`）**不用改**，
 *   它们本来就指 `00101` —— 重排后正好是 30 级那层；
 * - 底图 50 层共用 `1_p00.jpg`，资源不动。
 *
 * ## 为什么干跑也真写一遍再回滚
 * 只「算一下」验不出主键冲突、约束、触发器。脚本在事务里照 apply 的路径真插一遍、
 * 跑完全部断言，再按 `--apply` 决定 COMMIT 还是 ROLLBACK。
 *
 * ## 幂等
 * 跑完 `type='2'` 就是 31 层 30–60 级；再跑一次会被前置校验拦下（不是 50 层 11–60 级），
 * 不会把已重排的图再挪一遍。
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
const FIRST_LEVEL = 30;
const LAST_LEVEL = 60;
const NEW_COUNT = LAST_LEVEL - FIRST_LEVEL + 1; // 31
const OLD_COUNT = 50;
const BLOCKS_PER_LAYER = 32;

/** `00101` 这种五位编号 */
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

//#region 前置校验：库里必须是「50 层 11–60 级」的旧形态

const layers = db
  .prepare("select * from maps where type = ? order by map_id")
  .all(TOWER_TYPE);
if (layers.length !== OLD_COUNT) {
  fail(`试炼塔层数不是 ${OLD_COUNT}（实际 ${layers.length}）—— 这条一次性脚本只处理旧形态`);
}
for (let n = 1; n <= OLD_COUNT; n += 1) {
  const row = layers[n - 1];
  if (row.map_id !== mapIdOf(n)) fail(`层号不连续：第 ${n} 行是 ${row.map_id}`);
  const expectedLevel = n + 10;
  if (row.level !== expectedLevel) fail(`${row.map_id} 的 level 是 ${row.level}，期望 ${expectedLevel}`);
  if (row.label !== `试炼塔${n}层`) fail(`${row.map_id} 的 label 是 ${row.label}`);
}
const blockStmt = db.prepare("select map_id, points from map_collisions where map_id = ? order by id");
const blocks = (mapId) => blockStmt.all(mapId);
for (let n = 1; n <= OLD_COUNT; n += 1) {
  const rows = blocks(mapIdOf(n));
  if (rows.length !== BLOCKS_PER_LAYER) fail(`${mapIdOf(n)} 碰撞不是 ${BLOCKS_PER_LAYER} 块（实际 ${rows.length}）`);
}
console.log(`前置校验通过：类型 ${TOWER_TYPE} 共 ${OLD_COUNT} 层（${FIRST_LEVEL - 19}–${LAST_LEVEL} 级）`);

//#endregion

//#region 读源数据（原 20–50 层 → 新 1–31 层）

/** 新层号 → 旧层号：1 → 20、2 → 21 … 31 → 50 */
const oldNumberOf = (next) => next + (FIRST_LEVEL - 1) - 10; // 旧 level = 旧层号 + 10

const sourceRows = new Map();
const sourceBlocks = new Map();
for (let next = 1; next <= NEW_COUNT; next += 1) {
  const oldNumber = oldNumberOf(next);
  const oldId = mapIdOf(oldNumber);
  const row = layers.find((r) => r.map_id === oldId);
  if (!row) fail(`找不到源层 ${oldId}`);
  sourceRows.set(next, row);
  sourceBlocks.set(next, blocks(oldId));
}
if (sourceRows.size !== NEW_COUNT) fail(`源层只有 ${sourceRows.size} 层，期望 ${NEW_COUNT}`);
ok(`源层就位：${mapIdOf(oldNumberOf(1))}–${mapIdOf(oldNumberOf(NEW_COUNT))} 共 ${NEW_COUNT} 层`);

//#endregion

//#region 事务：删旧 50 层、插新 31 层

db.exec("BEGIN IMMEDIATE");
try {
  const allOldIds = [];
  for (let n = 1; n <= OLD_COUNT; n += 1) allOldIds.push(mapIdOf(n));

  //#region 位置表跟着图层改号
  //
  // 这些表记的是「谁 / 哪台机器的监控现在在哪张图」——图重排后必须跟着改，否则在线玩家
  // 和管理端监控会挂在一张已删的层上。反过来 `event_logs` 记的是「历史上谁进过哪张图」，
  // 那是已发生的事实，**不改写**（断言里把它排除）。
  //
  // 改号用两步（先搬临时 id、再搬目标 id）：源层 00120–00150 与新层 00101–00131 有重叠区间，
  // 一步 UPDATE 会撞主键。
  const POSITION_TABLES = [
    ["map_monitor_state", "map_id"],
    ["role_positions", "map_id"],
  ];
  const droppedIds = allOldIds.slice(0, OLD_COUNT - NEW_COUNT); // 00101–00119（11–29 级，整层删掉）
  for (const [table, col] of POSITION_TABLES) {
    const drop = db
      .prepare(`DELETE FROM ${table} WHERE ${col} IN (${droppedIds.map(() => "?").join(",")})`)
      .run(...droppedIds);
    const update = db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${col} = ?`);
    for (let next = 1; next <= NEW_COUNT; next += 1) {
      const oldId = mapIdOf(oldNumberOf(next));
      update.run(`__tmp__${oldId}`, oldId);
    }
    for (let next = 1; next <= NEW_COUNT; next += 1) {
      const oldId = mapIdOf(oldNumberOf(next));
      update.run(mapIdOf(next), `__tmp__${oldId}`);
    }
    if (drop.changes) console.log(`  ! ${table}.${col} 删掉 ${drop.changes} 行（指向被删的 11–29 级层）`);
  }
  ok(`位置表已跟着改号：${POSITION_TABLES.map(([t, c]) => t + "." + c).join(" / ")}`);

  //#endregion

  const placeholders = allOldIds.map(() => "?").join(",");
  const delBlocks = db.prepare(`DELETE FROM map_collisions WHERE map_id IN (${placeholders})`).run(...allOldIds);
  const delMaps = db.prepare(`DELETE FROM maps WHERE map_id IN (${placeholders})`).run(...allOldIds);
  ok(`删除旧层：maps ${delMaps.changes} 行 / 碰撞 ${delBlocks.changes} 行`);

  const insertMap = db.prepare(
    `INSERT INTO maps (map_id, label, type, level, updated_by, updated_at, grid_cols, grid_rows,
       tile_width, tile_height, pixel_width, pixel_height, content, revive_cx, revive_cy,
       src_map_id, is_initial)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const insertBlock = db.prepare("INSERT INTO map_collisions (map_id, updated_at, points) VALUES (?,?,?)");

  for (let next = 1; next <= NEW_COUNT; next += 1) {
    const src = sourceRows.get(next);
    const newId = mapIdOf(next);
    const level = FIRST_LEVEL + next - 1;
    insertMap.run(
      newId,
      `试炼塔${next}层`,
      TOWER_TYPE,
      level,
      src.updated_by,
      NOW,
      src.grid_cols,
      src.grid_rows,
      src.tile_width,
      src.tile_height,
      src.pixel_width,
      src.pixel_height,
      src.content,
      src.revive_cx,
      src.revive_cy,
      src.src_map_id,
      src.is_initial,
    );
    for (const block of sourceBlocks.get(next)) {
      insertBlock.run(newId, NOW, block.points);
    }
  }
  ok(`插入新层：maps ${NEW_COUNT} 行 / 碰撞 ${NEW_COUNT * BLOCKS_PER_LAYER} 行`);

  //#region 断言（仍在事务内，看到的就是写后的状态）

  const after = db
    .prepare("select map_id, label, level, content from maps where type = ? order by map_id")
    .all(TOWER_TYPE);
  if (after.length !== NEW_COUNT) fail(`重排后层数 ${after.length}，期望 ${NEW_COUNT}`);
  ok(`层数 = ${NEW_COUNT}`);

  for (let next = 1; next <= NEW_COUNT; next += 1) {
    const row = after[next - 1];
    if (row.map_id !== mapIdOf(next)) fail(`新层号不连续：第 ${next} 行是 ${row.map_id}`);
    const level = FIRST_LEVEL + next - 1;
    if (row.level !== level) fail(`${row.map_id} 的 level 是 ${row.level}，期望 ${level}`);
    if (row.label !== `试炼塔${next}层`) fail(`${row.map_id} 的 label 是 ${row.label}`);
    const layerBlocks = blocks(mapIdOf(next));
    if (layerBlocks.length !== BLOCKS_PER_LAYER) {
      fail(`${mapIdOf(next)} 碰撞 ${layerBlocks.length} 块，期望 ${BLOCKS_PER_LAYER}`);
    }
    const got = layerBlocks.map((b) => b.points).sort().join("|");
    const want = sourceBlocks.get(next).map((b) => b.points).sort().join("|");
    if (got !== want) fail(`${mapIdOf(next)} 的碰撞块集合与源层 ${mapIdOf(oldNumberOf(next))} 不一致`);
    if (next === 1 && !row.content.includes("1_p00.jpg")) fail("00101 的底图不再是 1_p00.jpg");
  }
  ok(`映射正确：00101 = 30 级 = 试炼塔1层 … 00131 = 60 级 = 试炼塔31层`);
  ok(`碰撞逐层对得上源层：每层 ${BLOCKS_PER_LAYER} 块，块集合全等`);

  // 全库：不允许任何表残留指向已删/已改号的层
  //
  // `event_logs` 排除在外：它记的是「历史上谁进过哪张图」，图被删是后来的事，
  // 改写审计日志会让「某某确实进过 11 级那层」这段历史凭空消失。
  const AUDIT_TABLES = new Set(["event_logs"]);
  const stale = [];
  const tables = db
    .prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'")
    .all();
  for (const { name } of tables) {
    if (AUDIT_TABLES.has(name)) continue;
    const cols = db
      .prepare("PRAGMA table_info(" + name + ")")
      .all()
      .filter((c) => /map/i.test(c.name))
      .map((c) => c.name);
    for (const col of cols) {
      const rows = db
        .prepare(
          `select distinct ${col} as k from ${name} where ${col} like '001%' and ${col} not in (select map_id from maps)`,
        )
        .all();
      if (rows.length) stale.push(`${name}.${col}[${rows.map((r) => r.k).join(",")}]`);
    }
  }
  if (stale.length) fail("存在指向已删地图的引用：" + stale.join(" / "));
  ok("全库（除审计日志）无任何表残留指向已删层（00132–00150）");

  // 入口三处：必须仍指向存在、且等级 30 的图
  const teleport = db.prepare("select to_map_id from map_teleports where label like '试炼塔%'").all();
  if (teleport.length !== 1) fail(`入口传送点应 1 条，实际 ${teleport.length}`);
  const gateId = teleport[0].to_map_id;
  const gate = db.prepare("select map_id, level from maps where map_id = ?").get(gateId);
  if (!gate) fail(`入口传送点指向不存在的图 ${gateId}`);
  if (gate.level !== FIRST_LEVEL) fail(`入口图 ${gateId} 的 level 是 ${gate.level}，期望 ${FIRST_LEVEL}`);
  const edge = db.prepare("select to_map_id from world_map_edges where to_map_id = ?").all(gateId);
  const node = db.prepare("select map_id from world_map_nodes where map_id = ?").all(gateId);
  if (edge.length !== 1) fail(`世界地图边指向 ${gateId} 的应为 1 条，实际 ${edge.length}`);
  if (node.length !== 1) fail(`世界地图节点 ${gateId} 应为 1 条，实际 ${node.length}`);
  ok(`入口三处一致：传送点 / 世界地图边 / 节点都指 ${gateId}（${FIRST_LEVEL} 级）`);

  //#endregion

  if (APPLY) {
    db.exec("COMMIT");
    console.log(`\n✓ 已落库：${NEW_COUNT} 层 ${FIRST_LEVEL}–${LAST_LEVEL} 级`);
  } else {
    db.exec("ROLLBACK");
    console.log(`\n✓ 干跑通过（${checks} 条断言，已回滚）—— 加 --apply 才写库`);
  }
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
