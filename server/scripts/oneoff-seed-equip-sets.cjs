#!/usr/bin/env node
/**
 * 一次性补数据：18 套装名的 7 配饰部位落库（#1995）
 *
 *   cd server && node scripts/oneoff-seed-equip-sets.cjs                          # 干跑：只打印要写什么
 *   cd server && node scripts/oneoff-seed-equip-sets.cjs --apply                  # 真写库
 *   node scripts/oneoff-seed-equip-sets.cjs --db /path/to/olua.db --apply         # 指定库
 *
 * 部署机上：
 *   docker exec olua-server node scripts/oneoff-seed-equip-sets.cjs --apply
 *
 * ## 这刀写什么
 *
 * 用户给 `client/assets/resources/equipment/` 下 7 个配饰目录各放了 18 张 PNG（编号连续），
 * 按序号对应 18 套装备（武器 / 衣服各只有 1 套素材、不在套装内）。本脚本把这些素材落成
 * `equipments` 表里的行：
 *
 * - **18 套**：赤焰/玄冰/雷霆/幽冥/圣光/龙鳞 × 轻甲/战神/焚天等三档（顺序 = 目录里第 N 张图）；
 * - **套 N 等级** = 1 + (N-1)×10 → 1 / 11 / … / 171（第 18 套覆盖 171-180，合计 180 级）；
 * - **主属性区间** = [10×(N-1), 10×N] → 第 1 套 [0,10]，第 18 套 [170,180]；
 * - **攻击部位**（戒指 / 项链 / 饰品）：每套 3 职业版（战士 1 / 法师 2 / 道士 3）——
 *   主攻 = 该职业对应攻、区间 [lo, hi]；另两攻 = 主属性 1/10（[⌊lo/10⌋, ⌊hi/10⌋]）；
 *   三防全平铺 = [lo, hi]；共 18×3×3 = 162 件；
 * - **防具部位**（头盔 / 护腕 / 腰带 / 鞋）：每套 1 件全职业（occupation=4）——
 *   六项攻防全平铺 = [lo, hi]；共 18×4 = 72 件；
 * - **合计 234 件**。图标 = 各目录第 N 张（去 .png）；label = 套装名 + 部位（攻击版加 ·职业）；
 *   tags = [套装名]；装备 id = `<slot>_<序号>`（攻击部位按 套→职业 顺序排号）。
 *
 * ## 幂等
 *
 * 只插**不存在的 id**：已存在的行（含管理端调过的属性）原样保留、不覆盖；重跑零 diff。
 * 素材不在本脚本职责内（随 PR 入库），图标断链由 `audit-resource-refs` 守点断言。
 *
 * ## 快照可见性
 *
 * `--apply` 成功后 `config_version` +1（同其它 oneoff 口径）：客户端快照按这个版本缓存，
 * 不推版本的话运行中的服务端会一直发旧数据。
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const { resolveDbPath } = require("./lib/db-tooling.cjs");

/** 18 套名（顺序 = 各目录第 N 张图，N=1..18） */
const SET_NAMES = [
  "赤焰轻甲", "赤焰战神", "赤焰焚天",
  "玄冰凝霜", "玄冰寒魄", "玄冰封龙",
  "雷霆厉电", "雷霆裂空", "雷霆天罚",
  "幽冥鬼影", "幽冥噬魂", "幽冥魔君",
  "圣光虔信", "圣光审判", "圣光裁决",
  "龙鳞锐甲", "龙鳞破军", "龙鳞帝尊",
];

/** 职业码（与 OCCUPATION_LABELS 一致）与对应主攻字段 */
const CLASSES = [
  { code: "1", label: "战士", attack: "physical_attack" },
  { code: "2", label: "魔法师", attack: "magic_attack" },
  { code: "3", label: "道士", attack: "taoist_attack" },
];
const ATTACK_FIELDS = ["physical_attack", "magic_attack", "taoist_attack"];
const DEFENSE_FIELDS = ["physical_defense", "magic_defense", "taoist_defense"];

/**
 * 部位定义：slot = 服务端槽位键；dir = 素材目录；base = 编号起点（目录里第 1 张）；
 * cn = 名称后缀；attack = 是否攻击部位（攻击部位出 3 职业版，防具 1 件全职业）。
 */
const PARTS = [
  { slot: "helmet", dir: "helmets", base: 842, cn: "头盔", attack: false },
  { slot: "ring", dir: "rings", base: 950, cn: "戒指", attack: true },
  { slot: "wristband", dir: "wristbands", base: 1113, cn: "护腕", attack: false },
  { slot: "necklace", dir: "necklaces", base: 1192, cn: "项链", attack: true },
  { slot: "belt", dir: "belts", base: 1300, cn: "腰带", attack: false },
  { slot: "shoes", dir: "shoes", base: 1408, cn: "鞋子", attack: false },
  { slot: "accessories", dir: "accessories", base: 1561, cn: "饰品", attack: true },
];

const COLUMNS = [
  "id", "slot", "level", "sell_price", "label", "occupation", "sex", "description",
  "icon", "in_atlas", "out_atlas", "tags", "in_pos_x", "in_pos_y", "in_scale_x",
  "in_scale_y", "in_rotate", "out_scale", "out_positions", "max_hp", "hp_recover",
  "physical_attack_min", "physical_attack_max", "magic_attack_min", "magic_attack_max",
  "taoist_attack_min", "taoist_attack_max", "physical_defense_min", "physical_defense_max",
  "magic_defense_min", "magic_defense_max", "taoist_defense_min", "taoist_defense_max",
  "updated_at", "bind_on_drop",
];

/** 生成全部 234 件目标行 */
function buildRows(now) {
  const rows = [];
  // 每个 slot 独立序号（该 slot 现有 id 最大序号 + 1；出厂库这几个 slot 都是 0 件）
  const seq = {};
  for (const part of PARTS) {
    for (let n = 1; n <= SET_NAMES.length; n += 1) {
      const level = 1 + (n - 1) * 10;
      const lo = (n - 1) * 10;
      const hi = n * 10;
      const minorLo = Math.floor(lo / 10); // 另两攻 = 主属性 1/10
      const minorHi = Math.floor(hi / 10);
      const setName = SET_NAMES[n - 1];
      const iconNum = String(part.base + n - 1).padStart(5, "0");
      const icon = `equipment/${part.dir}/${iconNum}`;
      const variants = part.attack
        ? CLASSES.map((c) => ({ code: c.code, label: c.label, attack: c.attack }))
        : [{ code: "4", label: "", attack: null }];

      for (const v of variants) {
        seq[part.slot] = (seq[part.slot] || 0) + 1;
        const id = `${part.slot}_${seq[part.slot]}`;
        const label = `${setName}${part.cn}${v.label ? `·${v.label}` : ""}`;
        const row = {
          id,
          slot: part.slot,
          level,
          sell_price: level * 10,
          label,
          occupation: v.code,
          sex: "3",
          description: `${setName}套装 · ${part.cn}`,
          icon,
          in_atlas: "",
          out_atlas: "",
          tags: JSON.stringify([setName]),
          in_pos_x: 0,
          in_pos_y: 0,
          in_scale_x: 1,
          in_scale_y: 1,
          in_rotate: 0,
          out_scale: 1,
          out_positions: "[]",
          max_hp: 0,
          hp_recover: 0,
          updated_at: now,
          bind_on_drop: 1,
        };
        for (const field of ATTACK_FIELDS) {
          // 防具（v.attack=null）：六项攻防全平铺 = [lo, hi]；
          // 攻击部位：主攻 = [lo, hi]，另两攻 = 1/10；三防见下方 DEFENSE_FIELDS 一律全平铺。
          if (v.attack === null || v.attack === field) {
            row[`${field}_min`] = lo;
            row[`${field}_max`] = hi;
          } else {
            row[`${field}_min`] = minorLo;
            row[`${field}_max`] = minorHi;
          }
        }
        for (const field of DEFENSE_FIELDS) {
          row[`${field}_min`] = lo;
          row[`${field}_max`] = hi;
        }
        rows.push(row);
      }
    }
  }
  return rows;
}

function main() {
  const apply = process.argv.includes("--apply");
  const dbIndex = process.argv.indexOf("--db");
  const dbPath = resolveDbPath(dbIndex >= 0 ? process.argv[dbIndex + 1] : undefined);
  const db = new DatabaseSync(dbPath);

  try {
    const now = Date.now();
    const rows = buildRows(now);
    const exists = new Set(db.prepare("SELECT id FROM equipments").all().map((r) => r.id));
    const missing = rows.filter((r) => !exists.has(r.id));

    console.log(`目标 ${rows.length} 件（18 套 ×〔3 攻击部位×3 职业 + 4 防具部位×1〕）：`);
    const bySlot = {};
    for (const r of rows) bySlot[r.slot] = (bySlot[r.slot] || 0) + 1;
    console.log("  按部位:", JSON.stringify(bySlot));
    console.log(`库内已存在 ${exists.size} 件，待新增 ${missing.length} 件。`);
    for (const r of missing.slice(0, 6)) {
      console.log(`  ${r.id}: ${r.label} | lv${r.level} | ${r.icon} | 物攻 ${r.physical_attack_min}-${r.physical_attack_max}`);
    }
    if (missing.length > 6) console.log(`  …（其余 ${missing.length - 6} 件同理）`);

    if (missing.length === 0) {
      console.log("全部已存在，无需写库（幂等重跑零 diff）。");
      return;
    }
    if (!apply) {
      console.log(`\n干跑结束：以上 ${missing.length} 件待写。加 --apply 真写库（写完自动 config_version +1）。`);
      return;
    }

    const placeholders = COLUMNS.map(() => "?").join(", ");
    const insert = db.prepare(`INSERT INTO equipments (${COLUMNS.join(", ")}) VALUES (${placeholders})`);
    db.exec("BEGIN");
    try {
      for (const row of missing) insert.run(...COLUMNS.map((c) => row[c]));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    console.log(`\n已写入：${missing.length} 件装备。`);

    db.exec("INSERT OR IGNORE INTO config_version (id, version, updated_at, updated_by) VALUES (1, 0, 0, '')");
    const version = db
      .prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = 'oneoff-equip-sets' WHERE id = 1 RETURNING version")
      .get(now).version;
    console.log(`config_version → ${version}（运行中的服务端下一次客户端请求重建快照，无需重启）。`);
    console.log("下一步：管理端「系统信息」页导出配置快照后提交 config-sync.sql。");
  } finally {
    db.close();
  }
}

main();
