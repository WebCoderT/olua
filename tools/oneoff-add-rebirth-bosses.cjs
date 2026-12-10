#!/usr/bin/env node
/**
 * 一次性别脚本：新增 10 只转生 BOSS（1–10 转，#2077）
 *
 * 口径（用户 2026-12-10 拍板）：
 * - 对应关系：资源目录**升序**对应 1 转–10 转；
 * - `level` = **61 / 121 / … / 601**（= 第 N 转后角色累计等级 `1 + 门槛`，
 *   与 `expGain.maxLevelGap = 6` 的经验判定天然匹配）；
 * - 数值 = 60 级普通怪基准 × **BOSS 档**（docs/40 第六节：生命 ×4 / 攻 ×1.6 / 防 ×1.4），
 *   10 只**统一**——等级曲线只到 60 级，转生玩家属性按 `totalLevelOf` 取值时同样取到
 *   60 级末档，逐转变强会直接变成打不动的墙（docs/40 第九节）；
 * - `tier = 'boss'`；`label` = 「第N转·守关首领」（占位，管理端可改）；
 * - **只写 `monsters` + `monster_presentation`**，不进刷怪区、不建掉落行。
 *
 * 几何四列这里写 0，随后跑 `node client/tools/gen-monster-config.cjs` 实测 ——
 * 它与服务端「管理端保存素材」同一个量法（`measureMonsterGeometry`），
 * 本脚本不抄第二套测量公式。
 *
 * 用法：
 *   node tools/oneoff-add-rebirth-bosses.cjs --db <path>          # 干跑（事务里真写一遍再 ROLLBACK）
 *   node tools/oneoff-add-rebirth-bosses.cjs --db <path> --apply  # 落库
 */

const path = require("node:path");
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const dbArg = args.indexOf("--db");
const DB_PATH = dbArg >= 0 ? args[dbArg + 1] : path.resolve(__dirname, "../server/data/olua.db");
if (!fs.existsSync(DB_PATH)) {
  console.error(`找不到库：${DB_PATH}`);
  process.exit(1);
}

/** 资源目录（按升序对应 1 转–10 转；id 即是 `monster/out/<id>` 与 `monster/icon/<id>`） */
const BOSS_DIRS = [127, 133, 134, 135, 142, 146, 149, 151, 152, 153];
/** 第 N 转后角色累计等级 = 1 + 门槛（rebirths.level_need = 60 × N） */
const LEVEL_OF_REBIRTH = (times) => 1 + 60 * times;
/** docs/40 第六节档位倍率（在普通怪基准上乘） */
const BOSS_RATIO = { hp: 4, attack: 1.6, defense: 1.4 };
/** 表现默认值（与 #2073 建的 60 只一致；`aggressive` 按 boss 置 1） */
const PRESENTATION_DEFAULTS = {
  move_speed: 80,
  detect_range: 150,
  speed_rate: "{}",
  aggressive: 1,
};
/** docs/40 第六节 BOSS 档 60 级实算值（断言用） */
const EXPECTED = {
  max_hp: 189196,
  attack_min: 5298,
  attack_max: 7568,
  defense_min: 2198,
  defense_max: 3140,
};

let failed = 0;
const ok = (msg) => console.log(`  ✓ ${msg}`);
const fail = (msg) => {
  failed += 1;
  console.error(`  ✗ ${msg}`);
};
const check = (msg, actual, expected) => (actual === expected ? ok(`${msg} = ${actual}`) : fail(`${msg}：${actual} ≠ ${expected}`));

const db = new DatabaseSync(DB_PATH);
const now = Date.now();
const one = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);

console.log(`库：${DB_PATH}${APPLY ? "（落库）" : "（干跑，加 --apply 才写）"}\n`);

//#region 一、基准：60 级普通怪（BOSS 档是在它上面乘）
const base = one("SELECT * FROM monsters WHERE id = '60'");
if (!base) {
  console.error("找不到 id='60' 的 60 级普通怪 —— 先跑 oneoff-apply-60-growth.cjs");
  process.exit(1);
}
if (String(base.tier) !== "normal") fail(`id=60 的 tier 是 ${base.tier}，应为 normal`);
console.log(`基准（60 级普通怪）：血 ${base.max_hp} / 攻 ${base.physical_attack_min}~${base.physical_attack_max} / 防 ${base.physical_defense_min}~${base.physical_defense_max}\n`);

const statOf = () => {
  const maxHp = Math.round(base.max_hp * BOSS_RATIO.hp);
  const attackMin = Math.round(base.physical_attack_min * BOSS_RATIO.attack);
  const attackMax = Math.round(base.physical_attack_max * BOSS_RATIO.attack);
  const defenseMin = Math.round(base.physical_defense_min * BOSS_RATIO.defense);
  const defenseMax = Math.round(base.physical_defense_max * BOSS_RATIO.defense);
  return { maxHp, attackMin, attackMax, defenseMin, defenseMax };
};
const bossStat = statOf();
console.log("BOSS 档数值（三系同值）：");
console.log(`  生命 ${bossStat.maxHp} / 攻击 ${bossStat.attackMin}~${bossStat.attackMax} / 防御 ${bossStat.defenseMin}~${bossStat.defenseMax}\n`);

//#region 二、断言（写库前）
console.log("断言（写库前）");
check("BOSS 生命", bossStat.maxHp, EXPECTED.max_hp);
check("BOSS 攻击下限", bossStat.attackMin, EXPECTED.attack_min);
check("BOSS 攻击上限", bossStat.attackMax, EXPECTED.attack_max);
check("BOSS 防御下限", bossStat.defenseMin, EXPECTED.defense_min);
check("BOSS 防御上限", bossStat.defenseMax, EXPECTED.defense_max);
for (const id of BOSS_DIRS) {
  const dupM = one("SELECT id FROM monsters WHERE id = ?", String(id));
  const dupP = one("SELECT id FROM monster_presentation WHERE id = ?", String(id));
  if (dupM || dupP) fail(`id=${id} 已存在（monsters ${Boolean(dupM)} / presentation ${Boolean(dupP)}）`);
}
for (const id of BOSS_DIRS) {
  const dir = path.resolve(__dirname, "../client/assets/resources/monster/out", String(id));
  const plist = path.join(dir, "stand", "stand.plist");
  if (!fs.existsSync(plist)) fail(`缺素材图集：${plist}`);
  else ok(`素材在位 monster/out/${id}/stand/stand.plist`);
}
if (failed) {
  console.error(`\n${failed} 条断言未过，未写库。`);
  process.exit(1);
}

//#region 三、写库（干跑也真写一遍，只算不写验不出主键/约束）
const insertMonster = db.prepare(
  `INSERT INTO monsters (id, label, tier, level, max_hp,
     physical_attack_min, physical_attack_max,
     magic_attack_min, magic_attack_max,
     taoist_attack_min, taoist_attack_max,
     physical_defense_min, physical_defense_max,
     magic_defense_min, magic_defense_max,
     taoist_defense_min, taoist_defense_max, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);
const insertPresentation = db.prepare(
  `INSERT INTO monster_presentation (id, icon, out, out_offset_x, out_offset_y, content_width, content_height,
     move_speed, aggressive, detect_range, speed_rate, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

const rows = BOSS_DIRS.map((dir, index) => {
  const times = index + 1;
  return {
    id: String(dir),
    label: `第${times}转·守关首领`,
    tier: "boss",
    level: LEVEL_OF_REBIRTH(times),
    dir,
  };
});

db.exec("BEGIN IMMEDIATE");
try {
  for (const row of rows) {
    insertMonster.run(
      row.id,
      row.label,
      row.tier,
      row.level,
      bossStat.maxHp,
      bossStat.attackMin,
      bossStat.attackMax,
      bossStat.attackMin,
      bossStat.attackMax,
      bossStat.attackMin,
      bossStat.attackMax,
      bossStat.defenseMin,
      bossStat.defenseMax,
      bossStat.defenseMin,
      bossStat.defenseMax,
      bossStat.defenseMin,
      bossStat.defenseMax,
      now,
    );
    insertPresentation.run(
      row.id,
      `monster/icon/${row.dir}`,
      `monster/out/${row.dir}`,
      0, 0, 0, 0, // 几何随后由 gen-monster-config.cjs 实测
      PRESENTATION_DEFAULTS.move_speed,
      PRESENTATION_DEFAULTS.aggressive,
      PRESENTATION_DEFAULTS.detect_range,
      PRESENTATION_DEFAULTS.speed_rate,
      now,
    );
  }

  console.log("\n断言（写库后）");
  const monsterCount = one("SELECT COUNT(1) AS n FROM monsters").n;
  check("monsters 总行数", monsterCount, 70);
  const presentationCount = one("SELECT COUNT(1) AS n FROM monster_presentation").n;
  check("monster_presentation 总行数", presentationCount, 70);
  const bossCount = one("SELECT COUNT(1) AS n FROM monsters WHERE tier = 'boss'").n;
  check("tier='boss' 行数", bossCount, 10);
  const orphan = one(
    "SELECT COUNT(1) AS n FROM monsters m LEFT JOIN monster_presentation p ON p.id = m.id WHERE p.id IS NULL",
  ).n;
  check("有数值没资源的怪", orphan, 0);
  const orphan2 = one(
    "SELECT COUNT(1) AS n FROM monster_presentation p LEFT JOIN monsters m ON m.id = p.id WHERE m.id IS NULL",
  ).n;
  check("有资源没数值的怪", orphan2, 0);

  const levels = all("SELECT id, level, label FROM monsters WHERE tier = 'boss' ORDER BY level").map((r) => r.level);
  check("boss 等级序列", levels.join(","), "61,121,181,241,301,361,421,481,541,601");
  const agg = one("SELECT COUNT(1) AS n FROM monster_presentation WHERE id IN (SELECT id FROM monsters WHERE tier = 'boss') AND aggressive = 1").n;
  check("boss aggressive=1 的行数", agg, 10);

  console.log("\n明细：");
  for (const r of all("SELECT id, label, level, max_hp, physical_attack_min, physical_attack_max, physical_defense_min, physical_defense_max FROM monsters WHERE tier = 'boss' ORDER BY level")) {
    console.log(
      `  ${String(r.id).padStart(3)}  ${r.label}  lv${String(r.level).padStart(3)}  ` +
        `血 ${r.max_hp}  攻 ${r.physical_attack_min}~${r.physical_attack_max}  防 ${r.physical_defense_min}~${r.physical_defense_max}`,
    );
  }

  if (failed) throw new Error(`${failed} 条断言未过`);
  if (APPLY) {
    db.exec("COMMIT");
    console.log("\n已 COMMIT。下一步：node client/tools/gen-monster-config.cjs  ← 实测几何四列");
  } else {
    db.exec("ROLLBACK");
    console.log("\n干跑：已 ROLLBACK（加 --apply 才写）。");
  }
} catch (error) {
  db.exec("ROLLBACK");
  console.error(`\n已回滚：${error.message}`);
  process.exit(1);
}
