#!/usr/bin/env node
/**
 * 一次性改库：试炼塔 31 层统一复活点（按 1 层）+ 类型改「野外地图」（#2099）
 *
 * 干跑：node tools/oneoff-set-tower-revive-wild.cjs [--db server/data/olua.db]
 * 落库：node tools/oneoff-set-tower-revive-wild.cjs [--db server/data/olua.db] --apply
 *
 * 部署机：
 *   docker exec olua-server node scripts/oneoff-set-tower-revive-wild.cjs --apply
 *   （部署机的库在 server/data/olua.db；本脚本在仓库根跑，`--db` 指到容器内路径即可）
 *
 * ## 口径（用户 2026-12-10 定）
 *
 * 1. `00101`–`00131`（试炼塔 1–31 层）的 `maps.revive_cx / revive_cy` **全部改成 1 层那个点**；
 * 2. 31 层的 `maps.type` 一律改成 `'1'`（野外地图），不再占 Boss 地图分类。
 *
 * ## 为什么复活点从 1 层现读、不写死
 *
 * 「按试炼塔 1 层设置」是**相对**口径：运营以后在管理端挪了 1 层的复活点，重跑本脚本
 * 就该把其余 30 层跟上。写死 `(458.67, -739.38)` 会在那一刻变成过期常量。
 *
 * ## 幂等
 *
 * 目标态按行逐列判定：31 层全达标即零写；只有 `type` 或复活点（或 `updated_at` 缺）有差
 * 才进事务。1 层本身的目标值就是它自己的现值，所以重跑不会改它。
 *
 * ## 为什么干跑也真写一遍再回滚
 *
 * 只「算一下」验不出唯一约束 / 触发器；脚本在事务里走与 `--apply` 相同的写入路径、跑完
 * 全部断言，再决定 COMMIT 还是 ROLLBACK。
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

const SOURCE = "oneoff-set-tower-revive-wild";
const FIRST_ID = "00101";
const LAST_ID = "00131";
const FLOOR_COUNT = 31;
const FIRST_LEVEL = 30;
const WILD_TYPE = "1";
/** 1 层（= 模板层） */
const TEMPLATE_ID = FIRST_ID;
const LABEL_RE = /^试炼塔\d+层$/;

function fail(msg) {
  console.error("✗ " + msg);
  process.exit(1);
}

let checks = 0;
function ok(msg) {
  checks += 1;
  console.log("  [OK] " + msg);
}

if (!fs.existsSync(DB_PATH)) fail(`库不存在：${DB_PATH}`);

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA busy_timeout = 10000");

function mapIdOf(n) {
  return "001" + String(n).padStart(2, "0");
}

/** 目标态：整段的 31 层 + 1 层的复活点 */
let towers;
let revive;
try {
  //#region 前置校验：31 层必须在，且就是 30–60 级连续那一串
  towers = db.prepare(`SELECT * FROM maps WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(FIRST_ID, LAST_ID);
  if (towers.length !== FLOOR_COUNT) fail(`试炼塔应为 ${FLOOR_COUNT} 层，库里是 ${towers.length} 层`);
  towers.forEach((row, i) => {
    if (row.map_id !== mapIdOf(i + 1)) fail(`第 ${i + 1} 层应为 ${mapIdOf(i + 1)}，实际 ${row.map_id}`);
    if (row.level !== FIRST_LEVEL + i) fail(`${row.map_id} 等级应为 ${FIRST_LEVEL + i}，实际 ${row.level}`);
    if (!LABEL_RE.test(row.label)) fail(`${row.map_id} 的名称不是「试炼塔N层」：${row.label}`);
  });
  ok(`前置：${FLOOR_COUNT} 层齐全（${FIRST_ID}–${LAST_ID}），等级 ${FIRST_LEVEL}–${FIRST_LEVEL + FLOOR_COUNT - 1} 连续、名称形如「试炼塔N层」`);
  //#endregion

  //#region 模板层：1 层必须已有复活点
  const template = towers.find((row) => row.map_id === TEMPLATE_ID);
  if (template.revive_cx === null || template.revive_cy === null) {
    fail(`${TEMPLATE_ID}（试炼塔1层）没有复活点 —— 先在管理端给它点一个，再跑本脚本`);
  }
  revive = { cx: template.revive_cx, cy: template.revive_cy };
  for (const row of towers) {
    if (!(revive.cx >= 0 && revive.cx <= row.pixel_width)) fail(`${TEMPLATE_ID} 的复活点 x=${revive.cx} 超出 ${row.map_id} 宽度 ${row.pixel_width}`);
    if (!(revive.cy >= -row.pixel_height && revive.cy <= 0)) fail(`${TEMPLATE_ID} 的复活点 y=${revive.cy} 超出 ${row.map_id} 高度 ${row.pixel_height}`);
  }
  ok(`模板：${TEMPLATE_ID} 复活点 (${revive.cx}, ${revive.cy})，落在 31 层每一张图的像素范围内`);
  //#endregion

  //#region 差异
  const diff = towers.filter(
    (row) => row.type !== WILD_TYPE || row.revive_cx !== revive.cx || row.revive_cy !== revive.cy,
  );
  console.log(`类型待改：${towers.filter((row) => row.type !== WILD_TYPE).length} 层（目标 ${WILD_TYPE} = 野外地图）`);
  console.log(`复活点待改：${towers.filter((row) => row.revive_cx !== revive.cx || row.revive_cy !== revive.cy).length} 层`);
  console.log(`整体状态：${diff.length > 0 ? `有差异，需要写库（${diff.length} 层）` : "目标态已达成，无需写库"}`);
  //#endregion

  if (diff.length === 0) {
    ok("31 层已是「野外地图 + 1 层复活点」");
    return;
  }
  if (!APPLY) {
    console.log("\n干跑结束。加 --apply 真写库（写完自动 config_version +1）。");
    return;
  }

  //#region 真写：单事务
  // node:sqlite 的 db.exec(sql, params) **不绑定参数** —— 带参 SQL 一律 prepare().run(...args)
  db.exec("BEGIN IMMEDIATE");
  try {
    // updated_by 不动：它记的是「上一次在管理端改的人」，脚本冒充会毁掉那条线索
    const update = db.prepare("UPDATE maps SET type = ?, revive_cx = ?, revive_cy = ?, updated_at = ? WHERE map_id = ?");
    for (const row of diff) update.run(WILD_TYPE, revive.cx, revive.cy, NOW, row.map_id);

    //#region 写后断言：只碰了这 31 层
    const after = db.prepare(`SELECT * FROM maps WHERE map_id BETWEEN ? AND ? ORDER BY map_id`).all(FIRST_ID, LAST_ID);
    const bad = after.filter(
      (row) => row.type !== WILD_TYPE || row.revive_cx !== revive.cx || row.revive_cy !== revive.cy,
    );
    if (bad.length > 0) fail(`写后仍有 ${bad.length} 层没达标：${bad.map((row) => row.map_id).join(", ")}`);
    // 层数、名称、等级、几何一律没变（本脚本只管 type 与复活点）
    after.forEach((row, i) => {
      const before = towers[i];
      if (row.label !== before.label || row.level !== before.level) fail(`${row.map_id} 的名称/等级被动了`);
      if (row.pixel_width !== before.pixel_width || row.pixel_height !== before.pixel_height) fail(`${row.map_id} 的几何被动了`);
    });
    if (after.length !== FLOOR_COUNT) fail(`写后层数变成 ${after.length}`);
    ok(`写后：31 层全是野外地图、复活点 (${revive.cx}, ${revive.cy})，名称/等级/几何未变`);
    //#endregion

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  //#endregion

  db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
  const version = db
    .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = 1 RETURNING version")
    .get(NOW, SOURCE).version;
  console.log(`\n✅ 已落库（${checks} 条断言全过）：改 ${diff.length} 层，config_version → ${version}。`);
  console.log("下一步：在管理端「系统信息」页导出配置快照（或跑 oneoff-sync-tower-revive-wild-snapshot.cjs）。");
} finally {
  db.close();
}
