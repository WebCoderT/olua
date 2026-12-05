#!/usr/bin/env node
/**
 * 一次性补数据：18 档分级怪物（#2003 建、#2005 重排）
 *
 *   cd server && node scripts/oneoff-seed-monsters.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-monsters.cjs --apply      # 真写库
 *   node scripts/oneoff-seed-monsters.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-seed-monsters.cjs --apply
 *
 * ## 这刀写什么（#2005 口径）
 *
 * 用户删掉了原始基准怪 id 2（稻草人）与 id 3（镰刀怪），要求不恢复、把现有 112 只
 * 重排成连续 id 1–112，普通怪档内等级由 2/4/6/8/10 改成 1/3/5/7/9：
 *
 * - **保留的 4 只原始怪**：新 id 1 = 鸡(elite lv1)、2 = 钉耙怪(boss lv3)、
 *   3 = 蛤蟆怪(boss lv4)、4 = 石锤骷髅兵(boss lv5)（原 id 1/4/5/6 前移两位）；
 * - **108 只新怪**：新 id 5–112（原 7–114 前移两位），每档 6 只：
 *   5 只普通怪档内 1/3/5/7/9 级（档 1 = 1/3/5/7/9，档 18 = 171/173/175/177/179），
 *   形象依次鸡 / 稻草人 / 镰刀怪 / 钉耙怪 / 蛤蟆怪，tier=normal；
 *   1 只首领档末（10/20/…/180），石锤骷髅兵形象，tier=boss；
 * - 属性以 6 种形象的**内置基准**（从出厂快照抄）为准，按档序翻倍：
 *   档 1 = 原值，档 2 = ×2，…档 18 = ×2^17；hp / 物攻 / 魔攻 / 道攻 / 三系防御全翻倍；
 * - label：原始怪保持原名（"鸡"/"钉耙怪"/…），新怪 = 「形象名 Lv等级」；
 * - presentation 照搬对应形象基准，aggressive 按 tier 定；
 * - monster_drops 显式接表：原始怪保持 `level_up_1_999` 原值（含 picks / bind_drops），
 *   普通怪 → `monster_<档>`，首领 → `boss_<档>`（picks=[1,3]、entries=null、bind_drops=0）。
 *   tier 不影响掉落，服务端只读 monster_drops.table_id。
 *
 * **不动**：map_spawn_areas（用户已清空，本刀不碰）、monster_skills。
 *
 * ## 为什么内置基准而不是读库
 *
 * #2003 版从库里读 id 1–6 当基准；用户删了 id 2/3 后那版脚本会早失败。
 * 现在 6 种形象的基准属性 / presentation 都写死在 BASE_FORMS 里（与出厂快照逐值一致），
 * 重跑不依赖基准怪是否还在库里。
 *
 * ## 幂等
 *
 * 全量重算目标 112 只的状态，与库对比（忽略 updated_at）：一致就零写；有差异则
 * 单事务内先删旧 id 段再插目标态（同时处理 id 前移与多余行 113/114 的清理）。
 * `--apply` 成功后 `config_version` +1。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

/** 等级档：每 10 级一档，18 档覆盖 1~180 级 */
const BANDS = Array.from({ length: 18 }, (_, i) => {
  const lo = i * 10 + 1;
  return [lo, lo + 9];
});

/**
 * 6 种形象的内置基准（值与出厂 config-sync.sql 的 id 1–6 逐值一致）
 *
 * - stats：12 个属性列的基准值
 * - pres：9 个 presentation 列的基准值（aggressive 另按 tier 定）
 */
const BASE_FORMS = {
  鸡: {
    stats: { max_hp: 10, physical_attack_min: 1, physical_attack_max: 1, magic_attack_min: 0, magic_attack_max: 0, taoist_attack_min: 0, taoist_attack_max: 0, physical_defense_min: 0, physical_defense_max: 0, magic_defense_min: 0, magic_defense_max: 0, taoist_defense_min: 0, taoist_defense_max: 0 },
    pres: { icon: "monster/icon/1", out: "monster/out/1", out_offset_x: -2, out_offset_y: -2, content_width: 44, content_height: 49, move_speed: 80, detect_range: 150, speed_rate: "{}" },
  },
  稻草人: {
    stats: { max_hp: 100, physical_attack_min: 10, physical_attack_max: 15, magic_attack_min: 0, magic_attack_max: 0, taoist_attack_min: 0, taoist_attack_max: 0, physical_defense_min: 0, physical_defense_max: 0, magic_defense_min: 0, magic_defense_max: 0, taoist_defense_min: 0, taoist_defense_max: 0 },
    pres: { icon: "monster/icon/3", out: "monster/out/3", out_offset_x: 14, out_offset_y: -8, content_width: 144, content_height: 100, move_speed: 80, detect_range: 150, speed_rate: "{}" },
  },
  镰刀怪: {
    stats: { max_hp: 300, physical_attack_min: 10, physical_attack_max: 30, magic_attack_min: 0, magic_attack_max: 0, taoist_attack_min: 0, taoist_attack_max: 0, physical_defense_min: 0, physical_defense_max: 0, magic_defense_min: 0, magic_defense_max: 0, taoist_defense_min: 0, taoist_defense_max: 0 },
    pres: { icon: "monster/icon/4", out: "monster/out/4", out_offset_x: -4, out_offset_y: 9, content_width: 98, content_height: 80, move_speed: 80, detect_range: 150, speed_rate: "{}" },
  },
  钉耙怪: {
    stats: { max_hp: 1000, physical_attack_min: 50, physical_attack_max: 100, magic_attack_min: 0, magic_attack_max: 0, taoist_attack_min: 0, taoist_attack_max: 0, physical_defense_min: 0, physical_defense_max: 0, magic_defense_min: 0, magic_defense_max: 0, taoist_defense_min: 0, taoist_defense_max: 0 },
    pres: { icon: "monster/icon/5", out: "monster/out/5", out_offset_x: 10, out_offset_y: 6, content_width: 114, content_height: 77, move_speed: 80, detect_range: 150, speed_rate: "{}" },
  },
  蛤蟆怪: {
    stats: { max_hp: 2000, physical_attack_min: 50, physical_attack_max: 150, magic_attack_min: 0, magic_attack_max: 0, taoist_attack_min: 0, taoist_attack_max: 0, physical_defense_min: 0, physical_defense_max: 0, magic_defense_min: 0, magic_defense_max: 0, taoist_defense_min: 0, taoist_defense_max: 0 },
    pres: { icon: "monster/icon/6", out: "monster/out/6", out_offset_x: -20, out_offset_y: 24, content_width: 72, content_height: 64, move_speed: 80, detect_range: 150, speed_rate: "{}" },
  },
  石锤骷髅兵: {
    stats: { max_hp: 5000, physical_attack_min: 100, physical_attack_max: 200, magic_attack_min: 0, magic_attack_max: 0, taoist_attack_min: 0, taoist_attack_max: 0, physical_defense_min: 0, physical_defense_max: 0, magic_defense_min: 0, magic_defense_max: 0, taoist_defense_min: 0, taoist_defense_max: 0 },
    pres: { icon: "monster/icon/7", out: "monster/out/7", out_offset_x: -22, out_offset_y: 22, content_width: 135, content_height: 125, move_speed: 80, detect_range: 150, speed_rate: "{}" },
  },
};

/** 每档的 5 只普通怪形象 + 档内等级偏移（1/3/5/7/9 = lo+0/2/4/6/8） */
const NORMAL_FORMS = [
  { name: "鸡", offset: 0 },
  { name: "稻草人", offset: 2 },
  { name: "镰刀怪", offset: 4 },
  { name: "钉耙怪", offset: 6 },
  { name: "蛤蟆怪", offset: 8 },
];

/** 保留的 4 只原始怪：新 id → 形象 / tier / 等级 / 原掉落值 */
const LEGACY = [
  { id: "1", name: "鸡", tier: "elite", level: 1, drop: { source: "table", table_id: "level_up_1_999", picks: "[1,3]", entries: null, bind_drops: 1 } },
  { id: "2", name: "钉耙怪", tier: "boss", level: 3, drop: { source: "table", table_id: "level_up_1_999", picks: "[1,3]", entries: null, bind_drops: 0 } },
  { id: "3", name: "蛤蟆怪", tier: "boss", level: 4, drop: { source: "table", table_id: "level_up_1_999", picks: "[1,4]", entries: null, bind_drops: 0 } },
  { id: "4", name: "石锤骷髅兵", tier: "boss", level: 5, drop: { source: "table", table_id: "level_up_1_999", picks: "[1,5]", entries: null, bind_drops: 0 } },
];

/** 翻倍的属性列 */
const STAT_COLUMNS = [
  "max_hp",
  "physical_attack_min",
  "physical_attack_max",
  "magic_attack_min",
  "magic_attack_max",
  "taoist_attack_min",
  "taoist_attack_max",
  "physical_defense_min",
  "physical_defense_max",
  "magic_defense_min",
  "magic_defense_max",
  "taoist_defense_min",
  "taoist_defense_max",
];

/** presentation 从形象基准照搬的列（aggressive 另按 tier 定） */
const PRES_COLUMNS = ["icon", "out", "out_offset_x", "out_offset_y", "content_width", "content_height", "move_speed", "detect_range", "speed_rate"];

const MONSTER_COLUMNS = ["id", "label", "tier", "level", ...STAT_COLUMNS];
const PRESENTATION_COLUMNS = ["id", ...PRES_COLUMNS, "aggressive"];
const DROP_COLUMNS = ["monster_key", "source", "table_id", "picks", "entries", "bind_drops"];

/** 只比对业务列，忽略 updated_at —— 保证幂等 */
const same = (a, b, columns) => columns.every((column) => a[column] === b[column]);

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();

    // ---- 掉落表存在性校验（避免把怪接到不存在的表上） ----
    const tableIds = new Set(db.prepare("SELECT id FROM drop_tables").all().map((row) => row.id));
    for (const [lo, hi] of BANDS) {
      for (const id of [`monster_${lo}_${hi}`, `boss_${lo}_${hi}`]) {
        if (!tableIds.has(id))
          throw new Error(`掉落表 ${id} 不存在 —— 先跑 oneoff-seed-monster-drop-tables.cjs 与 oneoff-seed-boss-drop-tables.cjs`);
      }
    }
    if (!tableIds.has("level_up_1_999")) throw new Error("掉落表 level_up_1_999 不存在（原始怪要接它）");

    // ---- 生成目标 112 只怪 ----
    const plans = [];

    // 4 只保留的原始怪（id 1-4）
    for (const legacy of LEGACY) {
      const base = BASE_FORMS[legacy.name];
      plans.push({
        id: legacy.id,
        label: legacy.name,
        tier: legacy.tier,
        level: legacy.level,
        stats: { ...base.stats },
        presentation: { ...base.pres, aggressive: legacy.tier === "boss" ? 1 : 0 },
        drop: legacy.drop,
      });
    }

    // 108 只新怪（id 5-112）：18 档 × 6 只
    let nextId = 5;
    for (let band = 0; band < BANDS.length; band += 1) {
      const [lo, hi] = BANDS[band];
      const multiplier = 2 ** band; // 档1=1、档2=2、…档18=2^17
      for (const form of NORMAL_FORMS) {
        const level = lo + form.offset; // 档内 1/3/5/7/9
        const base = BASE_FORMS[form.name];
        const stats = {};
        for (const column of STAT_COLUMNS) stats[column] = base.stats[column] * multiplier;
        plans.push({
          id: String(nextId++),
          label: `${form.name} Lv${level}`,
          tier: "normal",
          level,
          stats,
          presentation: { ...base.pres, aggressive: 0 },
          drop: { source: "table", table_id: `monster_${lo}_${hi}`, picks: "[1,3]", entries: null, bind_drops: 0 },
        });
      }
      // 首领：档末 10/20/…/180
      const level = hi;
      const base = BASE_FORMS["石锤骷髅兵"];
      const stats = {};
      for (const column of STAT_COLUMNS) stats[column] = base.stats[column] * multiplier;
      plans.push({
        id: String(nextId++),
        label: `石锤骷髅兵 Lv${level}`,
        tier: "boss",
        level,
        stats,
        presentation: { ...base.pres, aggressive: 1 },
        drop: { source: "table", table_id: `boss_${lo}_${hi}`, picks: "[1,3]", entries: null, bind_drops: 0 },
      });
    }
    if (plans.length !== 112 || nextId !== 113) throw new Error(`目标怪数量异常：${plans.length} 只、nextId=${nextId}（应为 112 / 113）`);

    // ---- 差异计算（忽略 updated_at） ----
    const existingMonsters = new Map(db.prepare("SELECT * FROM monsters").all().map((row) => [String(row.id), row]));
    const existingPres = new Map(db.prepare("SELECT * FROM monster_presentation").all().map((row) => [String(row.id), row]));
    const existingDrops = new Map(db.prepare("SELECT * FROM monster_drops").all().map((row) => [String(row.monster_key), row]));

    let needWrite = false;
    const targetIds = new Set(plans.map((plan) => plan.id));
    for (const plan of plans) {
      const monster = { id: plan.id, label: plan.label, tier: plan.tier, level: plan.level, ...plan.stats };
      if (!same(existingMonsters.get(plan.id) ?? {}, monster, MONSTER_COLUMNS)) needWrite = true;
      const pres = { id: plan.id, ...plan.presentation };
      if (!same(existingPres.get(plan.id) ?? {}, pres, PRESENTATION_COLUMNS)) needWrite = true;
      const drop = { monster_key: plan.id, ...plan.drop };
      if (!same(existingDrops.get(plan.id) ?? {}, drop, DROP_COLUMNS)) needWrite = true;
    }
    // 库里多出来的旧 id（如 113/114）也要清掉
    const stale = [...existingMonsters.keys()].filter((id) => !targetIds.has(id) && Number(id) >= 1 && Number(id) <= 114);
    if (stale.length > 0) needWrite = true;

    // ---- 报告 ----
    console.log(`目标 ${plans.length} 只怪（id 1–112）：4 只原始怪 + 18 档 × 6 只。普通怪档内 1/3/5/7/9，首领档末 10/20/…/180。`);
    for (let band = 0; band < BANDS.length; band += 1) {
      const slice = plans.slice(4 + band * 6, 4 + (band + 1) * 6);
      const [lo, hi] = BANDS[band];
      console.log(
        `  ${lo}_${hi}: ${slice.map((p) => `${p.label}[${p.tier}]`).join(" / ")} → 普通 ${slice[0].drop.table_id} / 首领 ${slice[5].drop.table_id}`,
      );
    }
    console.log(`库里待清理的多余 id：${stale.join(",") || "无"}`);
    console.log(`整体状态：${needWrite ? "有差异，需要写库" : "与库逐列一致，无需写库"}`);
    console.log("不动：map_spawn_areas（用户已清空）、monster_skills。");

    if (!needWrite) return;
    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（写完自动 config_version +1）。");
      return;
    }

    // ---- 真写：单事务，先删旧 id 段再插目标态 ----
    const upsert = (table, primaryKey, columns, rows) => {
      if (rows.length === 0) return;
      const allColumns = [...columns, "updated_at"];
      const assignments = allColumns.map((column) => `${column} = excluded.${column}`).join(", ");
      const statement = db.prepare(
        `INSERT INTO ${table} (${allColumns.join(", ")}) VALUES (${allColumns.map(() => "?").join(", ")}) ` +
          `ON CONFLICT(${primaryKey}) DO UPDATE SET ${assignments}`,
      );
      for (const row of rows) statement.run(...allColumns.map((column) => row[column]));
    };

    db.exec("BEGIN");
    try {
      // 删掉目标段内所有旧行（含 id 前移留下的空壳、113/114 等多余行）
      db.exec("DELETE FROM monsters WHERE CAST(id AS INTEGER) BETWEEN 1 AND 114");
      db.exec("DELETE FROM monster_presentation WHERE CAST(id AS INTEGER) BETWEEN 1 AND 114");
      db.exec("DELETE FROM monster_drops WHERE CAST(monster_key AS INTEGER) BETWEEN 1 AND 114");

      const monsterRows = plans.map((plan) => ({ id: plan.id, label: plan.label, tier: plan.tier, level: plan.level, ...plan.stats, updated_at: now }));
      const presRows = plans.map((plan) => ({ id: plan.id, ...plan.presentation, updated_at: now }));
      const dropRows = plans.map((plan) => ({ monster_key: plan.id, ...plan.drop, updated_at: now }));
      upsert("monsters", "id", MONSTER_COLUMNS, monsterRows);
      upsert("monster_presentation", "id", PRESENTATION_COLUMNS, presRows);
      upsert("monster_drops", "monster_key", DROP_COLUMNS, dropRows);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    console.log(`\n已写入：monsters ${plans.length} / monster_presentation ${plans.length} / monster_drops ${plans.length} 行；清理多余 id ${stale.length} 个。`);

    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare(
        "UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-monsters' WHERE id = 1 RETURNING version",
      )
      .get(now).version;
    console.log(`config_version → ${version}（运行中的服务端会在下一次客户端请求时重建快照，无需重启）。`);

    console.log("下一步：在管理端「系统信息」页导出配置快照（#1518 起这是配置同步的唯一入口）。");
  } finally {
    db.close();
  }
}

main();
