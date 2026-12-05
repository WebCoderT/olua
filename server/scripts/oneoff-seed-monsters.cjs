#!/usr/bin/env node
/**
 * 一次性补数据：18 档 × 6 只分级怪物（#2003）
 *
 *   cd server && node scripts/oneoff-seed-monsters.cjs              # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-monsters.cjs --apply      # 真写库
 *   node scripts/oneoff-seed-monsters.cjs --db /path/to/olua.db     # 换一个库（默认 DB_PATH / data/olua.db）
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-seed-monsters.cjs --apply
 *
 * ## 这刀写什么
 *
 * 用户 2026-12-05 拍板：用现有 6 种形象新增 108 只怪，按 18 档（每 10 级一档）铺满
 * 1~180 级。每档 6 只：
 *
 * - 5 只普通怪：档内 2/4/6/8/10 级（如档 1 = 2/4/6/8/10，档 18 = 172/174/176/178/180），
 *   形象依次鸡 / 稻草人 / 镰刀怪 / 钉耙怪 / 蛤蟆怪，tier=normal；
 * - 1 只首领：档内 10 级（10/20/…/180），石锤骷髅兵形象，tier=boss；
 * - 属性以对应现有形象怪为基准，按档序翻倍：档 1 = 原值，档 2 = ×2，…档 18 = ×2^17；
 *   hp / 物攻 / 魔攻 / 道攻 / 三系防御全部翻倍；
 * - label = 「形象名 Lv等级」，便于管理端区分同形象不同档；
 * - presentation 照搬基准形象（icon/out/偏移/尺寸/移速/警戒距离/速度），aggressive 按 tier 定；
 * - monster_drops 显式接表（**tier 不影响掉落**，服务端只读 monster_drops.table_id）：
 *   普通怪 → monster_<档>，首领 → boss_<档>；picks=[1,3]、entries=null、bind_drops=0。
 *
 * **不动**：现有 6 只怪（id 1~6）、map_spawn_areas、monster_skills 一概不改。
 * 新怪 id 固定 7~114；重跑按同一套规则重算，零 diff（不依赖 max(id)+1，避免重跑漂移）。
 *
 * ## 前置
 *
 * 18 张 monster_* 与 18 张 boss_* 掉落表必须已存在（先跑
 * oneoff-seed-monster-drop-tables.cjs 与 oneoff-seed-boss-drop-tables.cjs）。
 *
 * ## 快照可见性
 *
 * `--apply` 成功后 `config_version` +1（同其它 oneoff 口径）。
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
 * 形象基准：复用现有 6 只怪的 monsters + monster_presentation 行
 * sourceId = 基准怪 id；offsetInBand = 档内第几级（level = lo + offsetInBand）
 */
const FORMS = [
  { sourceId: "1", name: "鸡", offsetInBand: 1, tier: "normal" }, // 2/12/…/172
  { sourceId: "2", name: "稻草人", offsetInBand: 3, tier: "normal" }, // 4/14/…/174
  { sourceId: "3", name: "镰刀怪", offsetInBand: 5, tier: "normal" }, // 6/16/…/176
  { sourceId: "4", name: "钉耙怪", offsetInBand: 7, tier: "normal" }, // 8/18/…/178
  { sourceId: "5", name: "蛤蟆怪", offsetInBand: 9, tier: "normal" }, // 10/20/…/180
  { sourceId: "6", name: "石锤骷髅兵", offsetInBand: 9, tier: "boss" }, // 10/20/…/180 首领
];

/** 新怪固定 id 起点（现有 6 只保留，新怪 7~114） */
const START_ID = 7;

/** 翻倍的属性列（基准怪三系防御都是 0，翻倍后仍是 0） */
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

/** presentation 从基准形象照搬的列（aggressive 按 tier 另算） */
const PRESENTATION_COLUMNS = [
  "icon",
  "out",
  "out_offset_x",
  "out_offset_y",
  "content_width",
  "content_height",
  "move_speed",
  "detect_range",
  "speed_rate",
];

const MONSTER_COLUMNS = ["id", "label", "tier", "level", ...STAT_COLUMNS];
const PRES_COLUMNS = ["id", ...PRESENTATION_COLUMNS, "aggressive"];
const DROP_COLUMNS = ["monster_key", "source", "table_id", "picks", "entries", "bind_drops"];

/** 只比对业务列，忽略 updated_at —— 保证重跑零 diff */
const same = (a, b, columns) => columns.every((column) => a[column] === b[column]);

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();
    const baseIds = FORMS.map((form) => form.sourceId);

    // ---- 基准怪 + 基准形象：6 只必须齐全，缺一只就早失败 ----
    const baseMonsters = new Map(
      db
        .prepare("SELECT * FROM monsters")
        .all()
        .filter((row) => baseIds.includes(String(row.id)))
        .map((row) => [String(row.id), row]),
    );
    const basePresentations = new Map(
      db
        .prepare("SELECT * FROM monster_presentation")
        .all()
        .filter((row) => baseIds.includes(String(row.id)))
        .map((row) => [String(row.id), row]),
    );
    for (const form of FORMS) {
      if (!baseMonsters.has(form.sourceId))
        throw new Error(`基准怪 id=${form.sourceId}（${form.name}）在 monsters 里不存在`);
      if (!basePresentations.has(form.sourceId))
        throw new Error(`基准形象 id=${form.sourceId}（${form.name}）在 monster_presentation 里不存在`);
    }

    // ---- 掉落表存在性校验（避免把怪接到不存在的表上） ----
    const tableIds = new Set(db.prepare("SELECT id FROM drop_tables").all().map((row) => row.id));
    for (const [lo, hi] of BANDS) {
      for (const id of [`monster_${lo}_${hi}`, `boss_${lo}_${hi}`]) {
        if (!tableIds.has(id))
          throw new Error(`掉落表 ${id} 不存在 —— 先跑 oneoff-seed-monster-drop-tables.cjs 与 oneoff-seed-boss-drop-tables.cjs`);
      }
    }

    // ---- 生成 108 只怪的计划 ----
    const plans = [];
    let nextId = START_ID;
    for (let band = 0; band < BANDS.length; band += 1) {
      const [lo, hi] = BANDS[band];
      const multiplier = 2 ** band; // 档1=1、档2=2、…档18=2^17
      for (const form of FORMS) {
        const level = lo + form.offsetInBand;
        const base = baseMonsters.get(form.sourceId);
        const basePres = basePresentations.get(form.sourceId);
        const stats = {};
        for (const column of STAT_COLUMNS) stats[column] = base[column] * multiplier;
        const presentation = {};
        for (const column of PRESENTATION_COLUMNS) presentation[column] = basePres[column];
        presentation.aggressive = form.tier === "boss" ? 1 : 0;
        plans.push({
          id: String(nextId++),
          label: `${form.name} Lv${level}`,
          tier: form.tier,
          level,
          stats,
          presentation,
          tableId: form.tier === "boss" ? `boss_${lo}_${hi}` : `monster_${lo}_${hi}`,
        });
      }
    }

    // ---- 差异计算（忽略 updated_at，保证幂等） ----
    const existingMonsters = new Map(
      db.prepare("SELECT * FROM monsters").all().map((row) => [String(row.id), row]),
    );
    const existingPres = new Map(
      db.prepare("SELECT * FROM monster_presentation").all().map((row) => [String(row.id), row]),
    );
    const existingDrops = new Map(
      db.prepare("SELECT * FROM monster_drops").all().map((row) => [String(row.monster_key), row]),
    );

    const monsterDiffs = [];
    const presDiffs = [];
    const dropDiffs = [];
    for (const plan of plans) {
      const monster = {
        id: plan.id,
        label: plan.label,
        tier: plan.tier,
        level: plan.level,
        ...plan.stats,
        updated_at: now,
      };
      if (!same(existingMonsters.get(plan.id) ?? {}, monster, MONSTER_COLUMNS)) monsterDiffs.push(monster);

      const pres = { id: plan.id, ...plan.presentation, updated_at: now };
      if (!same(existingPres.get(plan.id) ?? {}, pres, PRES_COLUMNS)) presDiffs.push(pres);

      const drop = {
        monster_key: plan.id,
        source: "table",
        table_id: plan.tableId,
        picks: "[1,3]",
        entries: null,
        bind_drops: 0,
        updated_at: now,
      };
      if (!same(existingDrops.get(plan.id) ?? {}, drop, DROP_COLUMNS)) dropDiffs.push(drop);
    }

    console.log(`基准怪 6 只 × 18 档 → ${plans.length} 只新怪（id ${START_ID}~${nextId - 1}），每档倍率 1/2/4/…/131072：`);
    for (let band = 0; band < BANDS.length; band += 1) {
      const slice = plans.slice(band * FORMS.length, (band + 1) * FORMS.length);
      const [lo, hi] = BANDS[band];
      console.log(
        `  ${lo}_${hi}: ${slice.map((p) => `${p.label}[${p.tier}]`).join(" / ")} → 普通 ${slice[0].tableId} / 首领 ${slice[5].tableId}`,
      );
    }
    console.log(
      `待写：monsters ${monsterDiffs.length} / monster_presentation ${presDiffs.length} / monster_drops ${dropDiffs.length}`,
    );
    console.log("不动：现有 6 只怪、map_spawn_areas、monster_skills。");

    const totalDiffs = monsterDiffs.length + presDiffs.length + dropDiffs.length;
    if (totalDiffs === 0) {
      console.log("没有缺口，无需写库。");
      return;
    }
    if (!apply) {
      console.log("\n干跑结束。加 --apply 真写库（写完自动 config_version +1）。");
      return;
    }

    // ---- 真写：单事务，坏一半就整体回滚 ----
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
      upsert("monsters", "id", MONSTER_COLUMNS, monsterDiffs);
      upsert("monster_presentation", "id", PRES_COLUMNS, presDiffs);
      upsert("monster_drops", "monster_key", DROP_COLUMNS, dropDiffs);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }

    console.log(
      `\n已写入：monsters ${monsterDiffs.length} / monster_presentation ${presDiffs.length} / monster_drops ${dropDiffs.length} 行。`,
    );

    // 推配置版本（直接改库绕过管理端写接口的版本拦截器）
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
