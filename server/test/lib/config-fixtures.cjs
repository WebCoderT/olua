#!/usr/bin/env node
/**
 * e2e 配置夹具（#1604）
 *
 * 服务端启动**一行数据都不写**（没有首启自举、没有出厂快照、也没有启动补行），
 * 所以「这套测试需要等级曲线 / 成长标量 / 状态 / 货币」就得自己准备。
 *
 * 这里的数值**刻意取小**（1 → 2 级只要 100 经验、每级 +10 生命），
 * 且只放这套测试真正用得上的行 —— 不复制任何出厂表：运营的出厂值只存在于
 * 管理端导出的配置快照里，测试夹具是测试自己的输入。
 *
 * 用法（在 `startServer(dbPath)` 之前调）：
 *   const { seedGrowthFixture } = require("./lib/config-fixtures.cjs");
 *   seedGrowthFixture(dbPath);
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");

function withDb(dbPath, run) {
  const db = new DatabaseSync(dbPath);
  try {
    return run(db);
  } finally {
    db.close();
  }
}

/**
 * 只建表、不起服（跑一遍 `DatabaseService.onModuleInit` 的建表 + 迁移，随即关闭）
 *
 * 给「同一个进程里起 Nest、但配置行要提前塞进去」的测试用（`e2e-soak`）：
 * 先建表 → 夹具写行 → 再 `NestFactory.create`，服务端启动那一下就能读到这些行。
 *
 * 走的是 `dist/`（与 e2e 全量口径一致，先 `npm run build`）。
 */
function ensureSchema(dbPath) {
  const { DatabaseService } = require("../../dist/database/database.service");
  const service = new DatabaseService({ get: (key) => (key === "dbPath" ? dbPath : undefined) });
  service.onModuleInit();
  service.onApplicationShutdown();
}

/**
 * 四条等级曲线 + 成长标量（线性、小数值）
 *
 * - `exp`：升级所需经验（1 → maxLevel，起点 expBase、每级 +expPerLevel）
 * - `hp` / `attack_max` / `defense_max`：属性随等级线性增长（升级回满 / 点数加成要靠它）
 * - 标量：`roleMaxLevel` 与曲线末段对齐；泡点关闭；属性点系数 0.5%；洗点 500
 */
function seedGrowthFixture(dbPath, options = {}) {
  const {
    maxLevel = 100,
    expBase = 100,
    expPerLevel = 100,
    hpBase = 100,
    hpPerLevel = 10,
    attackBase = 10,
    attackPerLevel = 2,
    defenseBase = 5,
    defensePerLevel = 1,
    scalars = {},
  } = options;
  const now = Date.now();
  const curves = [
    ["exp", expBase, expPerLevel],
    ["hp", hpBase, hpPerLevel],
    ["attack_max", attackBase, attackPerLevel],
    ["defense_max", defenseBase, defensePerLevel],
  ];
  const scalarRows = {
    roleMaxLevel: maxLevel,
    "expGain.expPerLevel": 100,
    "expGain.maxLevelGap": 0,
    mpRecoverPerSecond: 0,
    soakExpPerTick: 0,
    soakTickSeconds: 1,
    critRate: 0,
    critDamage: 1.5,
    attrPointRatio: 0.005,
    attrResetCost: 500,
    levelGapSuppress: 0,
    ...scalars,
  };
  withDb(dbPath, (db) => {
    const curveStmt = db.prepare(
      `INSERT INTO role_level_curves (curve, seq, from_level, to_level, start_value, per_level, accel, updated_at)
       VALUES (?, 1, 1, ?, ?, ?, 0, ?)
       ON CONFLICT(curve, seq) DO UPDATE SET
         from_level = excluded.from_level, to_level = excluded.to_level,
         start_value = excluded.start_value, per_level = excluded.per_level,
         accel = excluded.accel, updated_at = excluded.updated_at`,
    );
    for (const [curve, start, per] of curves) curveStmt.run(curve, maxLevel, start, per, now);
    const scalarStmt = db.prepare(
      `INSERT INTO growth_scalars (key, value, description, updated_at) VALUES (?, ?, '', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    );
    for (const [key, value] of Object.entries(scalarRows)) scalarStmt.run(key, value, now);
  });
}

/** 战斗状态：给「挂状态」类测试用（id / 名称 / 时长由测试自己给） */
function seedStatuses(dbPath, rows) {
  const now = Date.now();
  withDb(dbPath, (db) => {
    const stmt = db.prepare(
      `INSERT INTO statuses (id, owner, label, icon, duration, source, description, effect_id,
                             combat, updated_at, kind, max_stacks, tick_ms, tick_effect, control_flags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET label = excluded.label, duration = excluded.duration, updated_at = excluded.updated_at`,
    );
    for (const row of rows) {
      stmt.run(
        row.id,
        row.owner ?? "all",
        row.label ?? row.id,
        row.icon ?? "",
        row.duration ?? 0,
        row.source ?? "",
        row.description ?? "",
        // 身上特效（#1685）：状态只存「关联的技能特效记录 id」，0 = 没配。
        // 资源 / 偏移 / 缩放全在 `skill_effects` 里 —— 状态侧没有第二套
        row.effectId ?? 0,
        row.combat ?? "{}",
        now,
        row.kind ?? "buff",
        row.maxStacks ?? 1,
        row.tickMs ?? 0,
        row.tickEffect ?? "{}",
        row.controlFlags ?? "{}",
      );
    }
  });
}

/** 货币物品：id / 面值由测试自己给（服务端不再补 8 档） */
function seedMoneyItems(dbPath, rows) {
  const now = Date.now();
  withDb(dbPath, (db) => {
    const stmt = db.prepare(
      `INSERT INTO money_items (id, label, description, icon, currency, amount, max_stack, sell_price, updated_at)
       VALUES (?, ?, '', '', 'bindGold', ?, 999, 0, ?)
       ON CONFLICT(id) DO UPDATE SET amount = excluded.amount, updated_at = excluded.updated_at`,
    );
    for (const row of rows) stmt.run(row.id, row.label ?? row.id, row.amount, now);
  });
}

/** 升级卷轴：id / 等级区间由测试自己给（服务端不再补 7 卷） */
function seedLevelScrolls(dbPath, rows) {
  const now = Date.now();
  withDb(dbPath, (db) => {
    const stmt = db.prepare(
      `INSERT INTO level_scrolls (id, label, description, icon, min_level, max_level, max_stack, sell_price, updated_at)
       VALUES (?, ?, '', '', ?, ?, 999, 0, ?)
       ON CONFLICT(id) DO UPDATE SET min_level = excluded.min_level, max_level = excluded.max_level, updated_at = excluded.updated_at`,
    );
    for (const row of rows) stmt.run(row.id, row.label ?? row.id, row.minLevel ?? 1, row.maxLevel ?? 999, now);
  });
}

/** 区间型属性键（与 ConfigAttributesDto 的六个区间字段同名） */
const RANGE_ATTRIBUTE_KEYS = [
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
];

/** 把 `attributes`（DTO 形状）摊成 `*_min / *_max` 列值；没给的项写 0 */
function attributeColumnValues(attributes = {}) {
  const columns = [attributes.maxHp ?? 0, attributes.hpRecover ?? 0];
  for (const key of RANGE_ATTRIBUTE_KEYS) {
    const range = attributes[key] ?? {};
    columns.push(range.min ?? 0, range.max ?? 0);
  }
  return columns;
}

/**
 * 称号：等级 / 名称 / 渠道 / 顺序号由测试自己给（服务端不再补 34 级）
 *
 * #1643 起等级号是运营手填的，测试要什么序列就写什么序列 —— 这里刻意只给三行，
 * 「新建一档 = 链尾追加」才有 max+1 可断言（37 行全量会把断言变成凑数字）。
 */
function seedTitles(dbPath, rows) {
  const now = Date.now();
  withDb(dbPath, (db) => {
    const stmt = db.prepare(
      `INSERT INTO titles
        (level, label, description, animation, animation_frame_rate, bind_gold, acquire_channel, upgrade_order,
         max_hp, hp_recover, physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      stmt.run(
        row.level,
        row.label ?? `称号 ${row.level}`,
        row.description ?? "",
        row.animation ?? `title/${row.level}`,
        row.animationFrameRate ?? 10,
        row.bindGold ?? 0,
        row.acquireChannel ?? "unavailable",
        row.upgradeOrder ?? null,
        ...attributeColumnValues(row.attributes),
        now,
      );
    }
  });
}

/** 战魂：与称号同构，只少 `acquire_channel` 一列（阶数由测试自己给） */
function seedSouls(dbPath, rows) {
  const now = Date.now();
  withDb(dbPath, (db) => {
    const stmt = db.prepare(
      `INSERT INTO souls
        (level, label, description, animation, animation_frame_rate, bind_gold, upgrade_order,
         max_hp, hp_recover, physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      stmt.run(
        row.level,
        row.label ?? `战魂 ${row.level}`,
        row.description ?? "",
        row.animation ?? `soul/${row.level}`,
        row.animationFrameRate ?? 10,
        row.bindGold ?? 0,
        row.upgradeOrder ?? null,
        ...attributeColumnValues(row.attributes),
        now,
      );
    }
  });
}

module.exports = {
  seedGrowthFixture,
  seedStatuses,
  seedMoneyItems,
  seedLevelScrolls,
  seedTitles,
  seedSouls,
  ensureSchema,
  withDb,
};
