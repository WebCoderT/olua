#!/usr/bin/env node
/**
 * 一次性补数据：武器 / 衣服按 100 级递增补齐到 10001 级（#2025）
 *
 * > ⚠️ 已被 #2083 取代：武器 / 衣服改成 18 档（1/5/10/…/50 + 1–10 转）后，101 档已整体删除。
 * > 本脚本只作历史记录，再跑一次会把 100 档占位 id 全部插回来 —— 不要重跑。
 *
 *   cd server && node scripts/oneoff-seed-weapon-cloth-tiers.cjs                          # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-weapon-cloth-tiers.cjs --apply                  # 真写库 + config_version +1
 *   node scripts/oneoff-seed-weapon-cloth-tiers.cjs --db /path/to/olua.db --apply         # 指定库
 *
 * ## 这刀写什么
 *
 * 武器（weapon_00001）与衣服（clothes_00001）原本只有 level=1 一行（各带 15 变体）。
 * 现在按 100 递增补齐：101 / 201 / 301 / … / 10001，共 100 档：
 *
 * - **id 命名**：5 位补零，等级写进 id —— `weapon_00101` / `clothes_00101` … `weapon_10001` / `clothes_10001`；
 * - **属性**：直接读现有 1 级行的**真实值**逐档乘以等级数值（101 级 = ×101，10001 级 = ×10001）
 *   写死进每一行 —— 基础件 14 个属性列、变体 14 个属性列 + sell_price 都乘；
 *   不引入运行时曲线（#655），也不按倍率二次四舍五入（现有变体已是 round 后的最终值）；
 * - **变体**：每档照搬 1 级的 15 行（prefix 5 × suffix 3），id = `<新基础id>_p<p>s<s>`（p0s0 = 基础件 id 本身）；
 * - **其余字段**（label / 外观 / 描述 / 标签 / 职业 / 性别 / 绑定 / 坐标）沿用 1 级行，不改；
 * - **只加配置**：不动掉落表（用户已拍板暂不接掉落）。
 *
 * ## 幂等
 *
 * 只插不存在的 id，已存在的行（含管理端调过的属性）原样保留、不覆盖；重跑零 diff。
 *
 * ## 快照可见性
 *
 * `--apply` 成功后 config_version +1；随后用 config-export.cjs 重新导出快照并提交。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

/** 要补的两件基础件：id → 新档 id 的前缀 */
const BASES = [
  { id: "weapon_00001", prefix: "weapon" },
  { id: "clothes_00001", prefix: "clothes" },
];

/** 等级档：101 / 201 / … / 10001（100 档） */
const LEVELS = Array.from({ length: 100 }, (_, i) => (i + 1) * 100 + 1);

/** 14 个数值属性列（基础件与变体同名） */
const ATTR_COLUMNS = [
  "max_hp", "hp_recover",
  "physical_attack_min", "physical_attack_max",
  "magic_attack_min", "magic_attack_max",
  "taoist_attack_min", "taoist_attack_max",
  "physical_defense_min", "physical_defense_max",
  "magic_defense_min", "magic_defense_max",
  "taoist_defense_min", "taoist_defense_max",
];

const EQUIP_COLUMNS = [
  "id", "slot", "level", "sell_price", "label", "occupation", "sex", "description",
  "icon", "in_atlas", "out_atlas", "tags", "in_pos_x", "in_pos_y", "in_scale_x",
  "in_scale_y", "in_rotate", "out_scale", "out_positions", ...ATTR_COLUMNS,
  "updated_at", "bind_on_drop",
];

const VARIANT_COLUMNS = [
  "id", "base_id", "hp_recover", "label", "level", "magic_attack_max", "magic_attack_min",
  "magic_defense_max", "magic_defense_min", "max_hp", "physical_attack_max",
  "physical_attack_min", "physical_defense_max", "physical_defense_min", "prefix",
  "sell_price", "suffix", "taoist_attack_max", "taoist_attack_min", "taoist_defense_max",
  "taoist_defense_min", "updated_at",
];

/** 5 位补零：101 → 00101，10001 → 10001 */
function tierId(prefix, level) {
  return `${prefix}_${String(level).padStart(5, "0")}`;
}

/** 变体 id：p0s0 = 基础件 id 本身，其余 `<base>_p<p>s<s>` */
function variantId(baseId, prefix, suffix) {
  return prefix === 0 && suffix === 0 ? baseId : `${baseId}_p${prefix}s${suffix}`;
}

function main() {
  const apply = process.argv.includes("--apply");
  const dbPath = resolveDbPath(argValue("--db"));
  const db = new DatabaseSync(dbPath);
  const now = Date.now();

  try {
    const meta = db.prepare("SELECT prefix_rates, suffix_rates FROM equipment_meta WHERE id = 1").get();
    const prefixCount = JSON.parse(meta.prefix_rates).length;
    const suffixCount = JSON.parse(meta.suffix_rates).length;
    const expectedVariants = prefixCount * suffixCount;

    const equipInsert = db.prepare(
      `INSERT INTO equipments (${EQUIP_COLUMNS.join(", ")}) VALUES (${EQUIP_COLUMNS.map(() => "?").join(", ")})`,
    );
    const variantInsert = db.prepare(
      `INSERT INTO equipment_variants (${VARIANT_COLUMNS.join(", ")}) VALUES (${VARIANT_COLUMNS.map(() => "?").join(", ")})`,
    );

    let newEquips = 0;
    let newVariants = 0;

    for (const base of BASES) {
      const row = db.prepare("SELECT * FROM equipments WHERE id = ?").get(base.id);
      if (!row) throw new Error(`基础件不存在：${base.id}`);
      const variants = db.prepare("SELECT * FROM equipment_variants WHERE base_id = ? ORDER BY prefix, suffix").all(base.id);
      if (variants.length !== expectedVariants) {
        throw new Error(`${base.id} 变体数 ${variants.length} ≠ 预期 ${expectedVariants}（${prefixCount}×${suffixCount}）`);
      }

      for (const level of LEVELS) {
        const id = tierId(base.prefix, level);
        const exists = db.prepare("SELECT 1 FROM equipments WHERE id = ?").get(id);
        if (exists) continue; // 幂等：已存在就不动

        const equip = { ...row, id, level, updated_at: now };
        for (const col of ATTR_COLUMNS) equip[col] = row[col] * level;
        equip.sell_price = row.sell_price * level;

        const tierVariants = variants.map((v) => {
          const vid = variantId(id, v.prefix, v.suffix);
          const out = { ...v, id: vid, base_id: id, level, updated_at: now };
          for (const col of ATTR_COLUMNS) out[col] = v[col] * level;
          out.sell_price = v.sell_price * level;
          return out;
        });

        if (!apply) {
          if (level === 101 || level === 10001) {
            console.log(`  ${id}: lv${level} | 物攻 ${equip.physical_attack_min}-${equip.physical_attack_max} | 变体 ${tierVariants.length} 行`);
            console.log(`     p0s0 物攻 ${tierVariants[0].physical_attack_min}-${tierVariants[0].physical_attack_max} | 卖价 ${tierVariants[0].sell_price}`);
          }
          newEquips += 1;
          newVariants += tierVariants.length;
          continue;
        }

        db.exec("BEGIN");
        try {
          equipInsert.run(...EQUIP_COLUMNS.map((c) => equip[c]));
          for (const v of tierVariants) variantInsert.run(...VARIANT_COLUMNS.map((c) => v[c]));
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
        newEquips += 1;
        newVariants += tierVariants.length;
      }
    }

    if (newEquips === 0) {
      console.log("全部已存在，无需写库（幂等重跑零 diff）。");
      return;
    }
    if (!apply) {
      console.log(`\n干跑结束：待写 ${newEquips} 件基础件 / ${newVariants} 行变体。加 --apply 真写库。`);
      return;
    }

    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-weapon-cloth-tiers' WHERE id = 1 RETURNING version")
      .get(now).version;
    console.log(`\n已写入：${newEquips} 件基础件 / ${newVariants} 行变体。`);
    console.log(`config_version → ${version}。下一步：config-export.cjs 重新导出快照并提交 config-sync.sql。`);
  } finally {
    db.close();
  }
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

main();
