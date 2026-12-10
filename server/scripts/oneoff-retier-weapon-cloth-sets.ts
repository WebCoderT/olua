/**
 * 一次性脚本：武器 / 衣服重排 18 档并按角色面板重算属性（#2083）
 *
 *   cd server && DB_PATH=../../server/data/olua.db \
 *     node --disable-warning=ExperimentalWarning -r ts-node/register \
 *     scripts/oneoff-retier-weapon-cloth-sets.ts             # 干跑：事务里真写一遍再 ROLLBACK
 *   同上 + ` --apply`                                        # 真写库（写完再整表重建变体）
 *
 * ## 这刀写什么
 *
 * `equipments` 里 `weapon` / `cloth` 两个部位，原来是 #2025 的 **101 档占位**：
 * `level = 1 / 101 / … / 10001`，属性是「1 级值 × 等级」的线性放大（10001 级武器物攻 10 万）。
 *
 * 重排成 #2081 同一套 18 档：
 *
 * | 档 | `level` | 套装 | 属性基准 |
 * |---:|---:|---|---|
 * | 1–8 | 1 / 5 / 10 / 15 / 20 / 30 / 40 / 50 | 赤焰轻甲 … 雷霆裂空 | 该级角色裸身面板 |
 * | 9–18 | 61 / 121 / … / 601 | 雷霆天罚 … 龙鳞帝尊 | 60 级面板 × 2^(转次−1) |
 *
 * 每档 1 武器 + 1 衣服，通用单件（`occupation=4` / `sex=3`），共 **36 件**；id 仍按
 * 「5 位补零的 level」编码（`weapon_00061` / `clothes_00061`），与 #2025 的命名规则一致。
 * 旧 101 档的 **166 行基础件全部删除**（36 个新 id 里 6 个与原行重合，一并重建）。
 *
 * ## 属性从哪来
 *
 * 面板取 `role_level_curves`（同一个纯函数 `buildRoleLevelRow`），按部位固定占比切：
 *
 * ```
 * 武器：攻 12%（三攻同值，血 0 / 防 0）
 * 衣服：血 8% / 防 10%（三攻 0）
 * → 加上 7 件配饰，9 件合计 血 +38.5% / 攻 +36.5% / 防 +42%
 * ```
 *
 * 转生档同样每转翻倍（`2^(转次−1)`）；`sell_price = level × 10`、`hp_recover = 0`。
 * 素材与几何沿用 1 级行（`icon` / `in_atlas` / `out_atlas` / `out_positions` …），
 * 18 档暂共用同一份资源，等美术替换时再改。
 *
 * ## 连带改动（都在同一个事务里）
 *
 * - **玩家存档迁移**：`roles.data` 里所有 `weapon_/clothes_` id（含 `_pNsM` 变体后缀）按
 *   「旧 level → ≤ 它的最大新档」就近映射，资产不丢、穿戴要求不抬高。
 * - **工作台几何**：`equip_in_aligns` / `equip_aligns` 里指向旧档的行删除（几何是新外观的事）。
 * - **抽奖池**：`lottery_items` 池 2（武器）/ 池 3（衣服）整份替换成 18 条，`sort_order` = 档位下标。
 * - `config_version` +1。
 *
 * ## 变体
 *
 * 基础件改完必须重算 15 行/件。**唯一一份展开实现**在 `GameConfigService.rebuildEquipmentVariants()`，
 * 所以写完基础件后再起一次 Nest 上下文调它（整表 replaceAll，卖价保留原值）。
 * 写库前先数漂移：任何变体行 ≠ 基础件 × 前后缀倍率就中止（否则会覆盖运营逐行调过的值）。
 */

import "reflect-metadata";
import { DatabaseSync } from "node:sqlite";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../src/app.module";
import { GameConfigModule } from "../src/modules/game-config/game-config.module";
import { GameConfigService } from "../src/modules/game-config/game-config.service";
import { buildRoleLevelRow, type RoleLevelCurveSegment } from "../src/common/constants/role-level-curve";
import type { RoleLevelRow } from "../src/database/rows";

const apply = process.argv.includes("--apply");

/** 18 套名（顺序 = 档位顺序，与 #2081 配饰同一套） */
const SET_NAMES = [
  "赤焰轻甲", "赤焰战神", "赤焰焚天",
  "玄冰凝霜", "玄冰寒魄", "玄冰封龙",
  "雷霆厉电", "雷霆裂空", "雷霆天罚",
  "幽冥鬼影", "幽冥噬魂", "幽冥魔君",
  "圣光虔信", "圣光审判", "圣光裁决",
  "龙鳞锐甲", "龙鳞破军", "龙鳞帝尊",
];

interface Tier {
  index: number;
  set: string;
  level: number;
  baseLevel: number;
  rebirth: number;
}

const TIERS: Tier[] = [
  { index: 1, set: "赤焰轻甲", level: 1, baseLevel: 1, rebirth: 0 },
  { index: 2, set: "赤焰战神", level: 5, baseLevel: 5, rebirth: 0 },
  { index: 3, set: "赤焰焚天", level: 10, baseLevel: 10, rebirth: 0 },
  { index: 4, set: "玄冰凝霜", level: 15, baseLevel: 15, rebirth: 0 },
  { index: 5, set: "玄冰寒魄", level: 20, baseLevel: 20, rebirth: 0 },
  { index: 6, set: "玄冰封龙", level: 30, baseLevel: 30, rebirth: 0 },
  { index: 7, set: "雷霆厉电", level: 40, baseLevel: 40, rebirth: 0 },
  { index: 8, set: "雷霆裂空", level: 50, baseLevel: 50, rebirth: 0 },
  { index: 9, set: "雷霆天罚", level: 61, baseLevel: 60, rebirth: 1 },
  { index: 10, set: "幽冥鬼影", level: 121, baseLevel: 60, rebirth: 2 },
  { index: 11, set: "幽冥噬魂", level: 181, baseLevel: 60, rebirth: 3 },
  { index: 12, set: "幽冥魔君", level: 241, baseLevel: 60, rebirth: 4 },
  { index: 13, set: "圣光虔信", level: 301, baseLevel: 60, rebirth: 5 },
  { index: 14, set: "圣光审判", level: 361, baseLevel: 60, rebirth: 6 },
  { index: 15, set: "圣光裁决", level: 421, baseLevel: 60, rebirth: 7 },
  { index: 16, set: "龙鳞锐甲", level: 481, baseLevel: 60, rebirth: 8 },
  { index: 17, set: "龙鳞破军", level: 541, baseLevel: 60, rebirth: 9 },
  { index: 18, set: "龙鳞帝尊", level: 601, baseLevel: 60, rebirth: 10 },
];

if (TIERS.length !== SET_NAMES.length || TIERS.some((tier, index) => tier.set !== SET_NAMES[index])) {
  throw new Error("TIERS 与 SET_NAMES 顺序不一致");
}

/** 两个部位：`slot` 是库里的值，`idPrefix` 是 id 前缀（衣服是 clothes_），`suffix` 是显示名后缀 */
const SLOTS = [
  { slot: "weapon", idPrefix: "weapon", suffix: "兵刃", template: "weapon_00001" },
  { slot: "cloth", idPrefix: "clothes", suffix: "战衣", template: "clothes_00001" },
] as const;

/** 部位占比（占该档角色裸身面板的百分比） */
const RATIO = {
  weapon: { hp: 0, attack: 0.12, defense: 0 },
  cloth: { hp: 0.08, attack: 0, defense: 0.1 },
} as const;

const ALL_NEW_IDS = new Set(
  SLOTS.flatMap((slot) => TIERS.map((tier) => `${slot.idPrefix}_${String(tier.level).padStart(5, "0")}`)),
);
const NEW_LEVELS = TIERS.map((tier) => tier.level);

function multiplierOf(tier: Tier): number {
  return tier.rebirth > 0 ? 2 ** (tier.rebirth - 1) : 1;
}

function group(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 该部位该档的 14 个属性列 */
function attributeColumnsOf(slot: (typeof SLOTS)[number], panel: RoleLevelRow, tier: Tier): Record<string, number> {
  const mult = multiplierOf(tier);
  const ratio = RATIO[slot.slot];
  const hp = Math.round(panel.max_hp * ratio.hp * mult);
  const attackMin = Math.round(panel.physical_attack_min * ratio.attack * mult);
  const attackMax = Math.round(panel.physical_attack_max * ratio.attack * mult);
  const defenseMin = Math.round(panel.physical_defense_min * ratio.defense * mult);
  const defenseMax = Math.round(panel.physical_defense_max * ratio.defense * mult);
  return {
    max_hp: hp,
    hp_recover: 0,
    physical_attack_min: attackMin,
    physical_attack_max: Math.max(attackMin, attackMax),
    magic_attack_min: attackMin,
    magic_attack_max: Math.max(attackMin, attackMax),
    taoist_attack_min: attackMin,
    taoist_attack_max: Math.max(attackMin, attackMax),
    physical_defense_min: defenseMin,
    physical_defense_max: Math.max(defenseMin, defenseMax),
    magic_defense_min: defenseMin,
    magic_defense_max: Math.max(defenseMin, defenseMax),
    taoist_defense_min: defenseMin,
    taoist_defense_max: Math.max(defenseMin, defenseMax),
  };
}

/** 旧 id → 新 id（保持 `_pNsM` 变体后缀）；不需要迁移时返回 null */
function remapId(id: string): string | null {
  const match = /^(weapon|clothes)_(\d{5})(_p\d+s\d+)?$/.exec(id);
  if (!match) return null;
  const level = Number(match[2]);
  if (NEW_LEVELS.includes(level)) return null;
  const target = [...NEW_LEVELS].reverse().find((candidate) => candidate <= level) ?? NEW_LEVELS[0];
  return `${match[1]}_${String(target).padStart(5, "0")}${match[3] ?? ""}`;
}

/** 递归改写存档里的装备 id，返回改动条数 */
function migrateValue(value: unknown, counter: { count: number }): unknown {
  if (typeof value === "string") {
    const next = remapId(value);
    if (next === null) return value;
    counter.count += 1;
    return next;
  }
  if (Array.isArray(value)) return value.map((item) => migrateValue(item, counter));
  if (value && typeof value === "object") {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      (value as Record<string, unknown>)[key] = migrateValue((value as Record<string, unknown>)[key], counter);
    }
    return value;
  }
  return value;
}

type Row = Record<string, unknown>;

function main(): { applied: boolean; dbPath: string } {
  const dbPath = process.env.DB_PATH ?? `${process.cwd()}/data/olua.db`;
  const db = new DatabaseSync(dbPath);
  try {
    // —— 曲线 → 面板 ——
    const curves = db.prepare("SELECT * FROM role_level_curves").all() as unknown as RoleLevelCurveSegment[];
    const grouped: Record<string, RoleLevelCurveSegment[]> = {};
    for (const segment of curves) {
      (grouped[segment.curve] ??= []).push(segment);
    }
    for (const key of ["exp", "hp", "attack_max", "defense_max"]) {
      if (!grouped[key]?.length) throw new Error(`曲线 ${key} 没有段，拒绝继续`);
    }
    const panels = new Map<number, RoleLevelRow>();
    for (const level of [...new Set(TIERS.map((tier) => tier.baseLevel))]) {
      const row = buildRoleLevelRow(grouped, level);
      if (!row) throw new Error(`曲线缺 ${level} 级，算不出面板`);
      panels.set(level, row);
    }

    // —— 模板行（沿用外观与几何）——
    const templates = new Map<string, Row>();
    for (const slot of SLOTS) {
      const row = db.prepare("SELECT * FROM equipments WHERE id = ?").get(slot.template) as Row | undefined;
      if (!row) throw new Error(`模板行 ${slot.template} 不存在`);
      templates.set(slot.slot, { ...row });
    }

    // —— 现有武器 / 衣服行 ——
    const existing = db.prepare("SELECT id, slot, level FROM equipments WHERE slot IN ('weapon','cloth')").all() as Row[];
    const straySlots = db
      .prepare("SELECT id, slot FROM equipments WHERE slot IN ('weapon','cloth') AND id NOT LIKE 'weapon\\_%' ESCAPE '\\' AND id NOT LIKE 'clothes\\_%' ESCAPE '\\'")
      .all() as Row[];
    if (straySlots.length > 0) {
      throw new Error(`武器 / 衣服里有意外的 id 前缀：${straySlots.map((row) => `${row.id}(${row.slot})`).join("、")}`);
    }
    const oldIds = existing.map((row) => String(row.id));
    const keptCount = oldIds.filter((id) => ALL_NEW_IDS.has(id)).length;

    // —— 计划（36 行）——
    const plan: Row[] = [];
    for (const tier of TIERS) {
      const panel = panels.get(tier.baseLevel)!;
      for (const slot of SLOTS) {
        const template = templates.get(slot.slot)!;
        plan.push({
          ...template,
          id: `${slot.idPrefix}_${String(tier.level).padStart(5, "0")}`,
          slot: slot.slot,
          level: tier.level,
          sell_price: tier.level * 10,
          label: `${tier.set}·${slot.suffix}`,
          tags: JSON.stringify([tier.set]),
          occupation: "4",
          sex: "3",
          bind_on_drop: template.bind_on_drop ?? 0,
          ...attributeColumnsOf(slot, panel, tier),
          updated_at: Date.now(),
        });
      }
    }
    if (plan.length !== TIERS.length * SLOTS.length) throw new Error("计划件数不对");

    // —— 变体漂移（改之前数；任何漂移都说明有人逐行调过，整表重建会覆盖）——
    const meta = db.prepare("SELECT prefix_rates, suffix_rates FROM equipment_meta LIMIT 1").get() as
      | { prefix_rates: string; suffix_rates: string }
      | undefined;
    if (!meta) throw new Error("equipment_meta 没有行");
    const prefixRates = JSON.parse(meta.prefix_rates) as number[];
    const suffixRates = JSON.parse(meta.suffix_rates) as number[];
    const baseById = new Map<string, Row>();
    for (const row of db.prepare("SELECT * FROM equipments").all() as Row[]) baseById.set(String(row.id), row);
    let drift = 0;
    const driftSamples: string[] = [];
    for (const variant of db.prepare("SELECT * FROM equipment_variants").all() as Row[]) {
      const base = baseById.get(String(variant.base_id));
      if (!base) continue;
      const scale = (prefixRates[Number(variant.prefix)] ?? 1) * (suffixRates[Number(variant.suffix)] ?? 1);
      const pairs: Array<[string, unknown, unknown]> = [
        ["max_hp", base.max_hp, variant.max_hp],
        ["physical_attack_max", base.physical_attack_max, variant.physical_attack_max],
        ["physical_defense_max", base.physical_defense_max, variant.physical_defense_max],
      ];
      const bad = pairs.some(([, baseValue, rowValue]) => Math.abs(Math.round(Number(baseValue) * scale) - Number(rowValue)) > 1);
      if (!bad) continue;
      drift += 1;
      if (driftSamples.length < 5) driftSamples.push(String(variant.id));
    }

    // —— 打印计划 ——
    console.log(`库：${dbPath}`);
    console.log(`现状：武器 衣服共 ${existing.length} 行（其中 ${keptCount} 个 id 与新 18 档重合，将复用重建）`);
    console.log(`目标：${TIERS.length} 档 × ${SLOTS.length} 部位 = ${plan.length} 件；删除 ${existing.length - keptCount} 行旧档`);
    console.log("\n档  level  套装        倍率   武器（血/三攻/三防）                        衣服（血/三攻/三防）");
    for (const tier of TIERS) {
      const weapon = plan.find((row) => row.level === tier.level && row.slot === "weapon")!;
      const cloth = plan.find((row) => row.level === tier.level && row.slot === "cloth")!;
      const fmt = (row: Row) =>
        `${group(Number(row.max_hp)).padStart(5)} / ${group(Number(row.physical_attack_min))}~${group(Number(row.physical_attack_max))} / ${group(Number(row.physical_defense_min))}~${group(Number(row.physical_defense_max))}`;
      console.log(
        `${String(tier.index).padStart(2)} ${String(tier.level).padStart(5)}  ${tier.set.padEnd(10, " ")} ×${String(multiplierOf(tier)).padEnd(4)} ${fmt(weapon).padEnd(44)} ${fmt(cloth)}`,
      );
    }

    // —— 9 件合计核对 ——
    const sumOf = (level: number) => {
      const weapon = plan.find((row) => row.level === level && row.slot === "weapon")!;
      const cloth = plan.find((row) => row.level === level && row.slot === "cloth")!;
      const accessory = db
        .prepare(
          "SELECT * FROM equipments WHERE level = ? AND slot NOT IN ('weapon','cloth') AND (occupation = '4' OR occupation = '1')",
        )
        .all(level) as Row[];
      const armor = accessory.filter((row) => ["helmet", "wristband", "belt", "shoes"].includes(String(row.slot)));
      const jewels = accessory.filter(
        (row) => ["ring", "necklace", "accessories"].includes(String(row.slot)) && String(row.occupation) === "1",
      );
      const sum = (rows: Row[], key: string) => rows.reduce((total, row) => total + Number(row[key]), 0);
      const all = [...armor, ...jewels, weapon, cloth];
      return { hp: sum(all, "max_hp"), atk: sum(all, "physical_attack_max"), def: sum(all, "physical_defense_max") };
    };
    for (const level of [1, 61, 601]) {
      const total = sumOf(level);
      const tier = TIERS.find((row) => row.level === level)!;
      const panel = panels.get(tier.baseLevel)!;
      const scale = multiplierOf(tier);
      console.log(
        `\n9 件合计（level ${level}，面板 ${group(panel.max_hp * scale)} 血 / ${group(panel.physical_attack_max * scale)} 攻 / ${group(panel.physical_defense_max * scale)} 防）：` +
          `血 ${group(total.hp)}（${((total.hp / (panel.max_hp * scale)) * 100).toFixed(1)}%）· ` +
          `攻 ${group(total.atk)}（${((total.atk / (panel.physical_attack_max * scale)) * 100).toFixed(1)}%）· ` +
          `防 ${group(total.def)}（${((total.def / (panel.physical_defense_max * scale)) * 100).toFixed(1)}%）`,
      );
    }
    console.log(`\n变体漂移：${drift} 行${drift > 0 ? `（如 ${driftSamples.join("、")}）` : "（全部等于 基础件 × 倍率）"}`);
    if (drift > 0) {
      console.error("中止：变体行与「基础件 × 倍率」不一致，整表重建会覆盖运营逐行调过的值。");
      process.exitCode = 1;
      return { applied: false, dbPath };
    }

    // —— 事务：删旧档 → 插新行 → 迁移存档 / 几何 / 抽奖池 → bump 版本 ——
    const columns = Object.keys(templates.get("weapon")!);
    const insertSql = `INSERT INTO equipments (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;

    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM equipments WHERE slot IN ('weapon','cloth')").run();
      const insert = db.prepare(insertSql);
      for (const row of plan) insert.run(...columns.map((column) => row[column] as string | number | null));

      const weaponCount = (db.prepare("SELECT count(*) AS n FROM equipments WHERE slot = 'weapon'").get() as { n: number }).n;
      const clothCount = (db.prepare("SELECT count(*) AS n FROM equipments WHERE slot = 'cloth'").get() as { n: number }).n;
      if (weaponCount !== TIERS.length || clothCount !== TIERS.length) {
        throw new Error(`写完行数不对：武器 ${weaponCount} / 衣服 ${clothCount}`);
      }

      // 工作台几何：指向旧档的行删除
      let alignRemoved = 0;
      for (const table of ["equip_aligns", "equip_in_aligns"]) {
        const rows = db.prepare(`SELECT id FROM ${table} WHERE id LIKE 'weapon:%' OR id LIKE 'cloth:%'`).all() as Row[];
        for (const row of rows) {
          const equipmentId = String(row.id).split(":").slice(1).join(":");
          const isNew = ALL_NEW_IDS.has(equipmentId) || [...ALL_NEW_IDS].some((id) => equipmentId.startsWith(`${id}_p`));
          if (isNew) continue;
          alignRemoved += Number(db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(String(row.id)).changes);
        }
      }

      // 抽奖池 2 / 3：整份替换成 18 条（顺序 = 档位顺序）
      const pools: Array<[number, string]> = [
        [2, "weapon"],
        [3, "clothes"],
      ];
      let lotteryRows = 0;
      for (const [poolId, idPrefix] of pools) {
        const pool = db.prepare("SELECT id FROM lottery_pools WHERE id = ?").get(poolId);
        if (!pool) continue;
        db.prepare("DELETE FROM lottery_items WHERE pool_id = ?").run(poolId);
        const insertItem = db.prepare(
          "INSERT INTO lottery_items (pool_id, good_id, weight, count, sort_order, is_grand) VALUES (?, ?, 1, 1, ?, 0)",
        );
        TIERS.forEach((tier, order) => {
          insertItem.run(poolId, `${idPrefix}_${String(tier.level).padStart(5, "0")}`, order);
          lotteryRows += 1;
        });
      }

      // 玩家存档：id 就近迁移
      const counter = { count: 0 };
      const roleUpdates: Array<[string, string]> = [];
      for (const role of db.prepare("SELECT id, data FROM roles").all() as Row[]) {
        const original = String(role.data);
        const parsed = JSON.parse(original) as unknown;
        const migrated = migrateValue(parsed, counter);
        const next = JSON.stringify(migrated);
        if (next !== original) roleUpdates.push([String(role.id), next]);
      }
      for (const [roleId, data] of roleUpdates) {
        db.prepare("UPDATE roles SET data = ?, updated_at = ? WHERE id = ?").run(data, Date.now(), roleId);
      }

      const version = (db.prepare("SELECT version FROM config_version WHERE id = 1").get() as { version: number }).version;
      db.prepare("UPDATE config_version SET version = ?, updated_at = ?, updated_by = 'script' WHERE id = 1").run(
        version + 1,
        Date.now(),
      );

      console.log(`\n事务内结果：装备 ${plan.length} 件（武器 ${weaponCount} / 衣服 ${clothCount}）· 几何删 ${alignRemoved} 行 · ` +
        `抽奖池写入 ${lotteryRows} 条 · 存档迁移 ${counter.count} 处（${roleUpdates.length} 个角色）· config_version → ${version + 1}`);

      if (!apply) {
        db.exec("ROLLBACK");
        console.log("\n干跑结束（已回滚）。加 --apply 真写库。");
        return { applied: false, dbPath };
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
  return { applied: true, dbPath };
}

async function rebuild(dbPath: string): Promise<void> {
  process.env.DB_PATH = dbPath;
  const app = await NestFactory.createApplicationContext(AppModule.register({ realtime: false }), {
    logger: ["error", "warn"],
  });
  try {
    const svc = app.select(GameConfigModule).get(GameConfigService);
    const result = svc.rebuildEquipmentVariants();
    console.log(`变体重建：${result.bases} 个基础件 × ${result.combos} 组合 = ${result.variants} 行`);
    console.log("--apply 完成。");
  } finally {
    await app.close();
  }
}

try {
  const result = main();
  if (result.applied) {
    // 变体重建（唯一实现，必须起 Nest 上下文）
    void rebuild(result.dbPath);
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
}
