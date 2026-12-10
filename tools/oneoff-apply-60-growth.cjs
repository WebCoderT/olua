#!/usr/bin/env node
/**
 * 一次性落库：0–60 级成长曲线 + 怪物 60 只 + 转生累计等级口径（#2073）
 *
 * 干跑：node tools/oneoff-apply-60-growth.cjs --db server/data/olua.db
 * 落库：node tools/oneoff-apply-60-growth.cjs --db server/data/olua.db --apply
 *
 * ## 前置
 * `make server-build` —— 脚本要 require `server/dist` 里的属性汇总（装备 / 战魂 / 称号 /
 * 军阶 / 时装 / 属性点全在那份纯函数里），不自己抄第二套公式。
 *
 * ## 改什么
 * 1. `role_level_curves`：4 条曲线各 1 段（1 级 → 60 级），参数见 `docs/40`。
 * 2. `growth_scalars.roleMaxLevel` = 60（原来的 100 万级口径收回）。
 * 3. `rebirths`：10 行，门槛 60 × N（累计等级）。
 * 4. `monsters` + `monster_presentation`：1–60 级各一只；1–14 保留原名与已有素材映射，
 *    15–60 用占位名与 `monster/icon/N` / `monster/out/N`（几何先写 0，随后跑
 *    `client/tools/gen-monster-config.cjs` 实测）。
 * 5. `world_monsters`：清空（服务端按新配置重新刷怪）。
 * 6. 角色：等级上限压回 60；转生历史按新门槛重写（60/120/…）；属性用服务端公式重算。
 *
 * ## 为什么属性要在这里重算
 * 服务端只在**写档**路径重算属性（升级 / 转生 / 用药 / 管理端改档）。压级之后如果只改
 * `roles.level`，存档里那 8 项属性还是旧曲线的值（1500 级的血量配 60 级的等级），
 * 玩家登进去看到的就是一份自相矛盾的档。
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");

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

const distCache = path.join(ROOT, "server", "dist", "common", "runtime-config-cache.js");
const distAttrs = path.join(ROOT, "server", "dist", "modules", "combat", "role-attributes.js");
const distCurve = path.join(ROOT, "server", "dist", "common", "constants", "role-level-curve.js");
for (const file of [distCache, distAttrs, distCurve]) {
  if (!fs.existsSync(file)) {
    console.error(`缺 ${file} —— 先跑 make server-build（脚本复用服务端的属性公式）`);
    process.exit(1);
  }
}
const rc = require(distCache);
const { roleAttributeSourceOf, summarizeRoleAttributes, applyAttributeSummary } = require(distAttrs);
const { buildRoleLevelRow, ROLE_LEVEL_CURVES } = require(distCurve);

const db = new DatabaseSync(DB_PATH);
const all = (sql, params = []) => db.prepare(sql).all(...params);
const one = (sql, params = []) => db.prepare(sql).get(...params);
const run = (sql, params = []) => db.prepare(sql).run(...params);

//#region 一、目标配置
/** 曲线参数（docs/40 第四节） */
const CURVES = {
  exp: { start: 120, per: 62, accel: 2 },
  hp: { start: 240, per: 55, accel: 21 },
  attack_max: { start: 44, per: 10, accel: 4 },
  defense_max: { start: 14, per: 3, accel: 1 },
};

const MAX_LEVEL = 60;
const REBIRTH_TURNS = 10;
const REBIRTH_LEVEL_STEP = 60;

/** 曲线段（`role_level_curves` 行形状；`to_level` 就是运营上限 60） */
function curveRow(curve) {
  const p = CURVES[curve];
  return {
    curve,
    seq: 1,
    from_level: 1,
    to_level: MAX_LEVEL,
    start_value: p.start,
    per_level: p.per,
    accel: p.accel,
    updated_at: NOW,
  };
}
const CURVE_ROWS = ROLE_LEVEL_CURVES.map(curveRow);

/** 按曲线算某一级的裸属性（与服务端 `buildRoleLevelRow` 同一份，含派生列） */
function levelRow(level) {
  const grouped = {};
  for (const row of CURVE_ROWS) grouped[row.curve] = [row];
  return buildRoleLevelRow(grouped, level);
}

/** 怪物数值（docs/40 第五节）：同级角色面板的固定比例 */
function monsterStatsOf(level) {
  const role = levelRow(level);
  const hp = Math.round(role.max_hp * 1.2);
  const attackMax = Math.round(role.max_hp * 0.12);
  const defenseMax = Math.round(role.physical_attack_max * 0.3);
  const attackMin = Math.round(attackMax * 0.7);
  const defenseMin = Math.round(defenseMax * 0.7);
  return { hp, attackMin, attackMax, defenseMin, defenseMax };
}
//#endregion

//#region 二、装载运行时配置（属性汇总要读它，不自己抄第二套公式）
// 曲线用**目标值**而不是库里的旧值：干跑时库还没改，装载旧曲线算出来的就是旧属性。
rc.applyRoleLevelCurves(CURVE_ROWS);
rc.applyEquipmentBases(all("SELECT * FROM equipments"));
rc.applyEquipmentVariants(all("SELECT * FROM equipment_variants"));
rc.applyTitleOverrides(all("SELECT * FROM titles"));
rc.applySoulOverrides(all("SELECT * FROM souls"));
rc.applyRankOverrides(all("SELECT * FROM ranks"));
rc.applyFashionOverrides(all("SELECT * FROM fashions"));
rc.applyGrowthScalars(all("SELECT * FROM growth_scalars"));
//#endregion

//#region 三、干跑输出
/** 抽查行：与 docs/40 的两张表逐值对齐 */
const CHECK_LEVELS = [1, 10, 20, 30, 40, 50, 60];
console.log(`库：${DB_PATH}${APPLY ? "" : "（干跑，加 --apply 落库）"}\n`);
console.log("角色（级 / 经验 / 生命 / 魔 / 回血 / 物攻 / 物防）");
for (const level of CHECK_LEVELS) {
  const r = levelRow(level);
  console.log(
    `  ${String(level).padStart(2)}  ${String(r.exp).padStart(6)}  ${String(r.max_hp).padStart(6)}  ` +
      `${String(r.max_mp).padStart(5)}  ${String(r.hp_recover).padStart(3)}  ` +
      `${r.physical_attack_min}~${r.physical_attack_max}`.padStart(11) +
      `  ${r.physical_defense_min}~${r.physical_defense_max}`.padStart(9),
  );
}
const at1 = levelRow(1);
const at60 = levelRow(60);
assertEqual("1 级生命", at1.max_hp, 240);
assertEqual("1 级物攻上限", at1.physical_attack_max, 44);
assertEqual("60 级生命", at60.max_hp, 39416);
assertEqual("60 级物攻上限", at60.physical_attack_max, 7478);
assertEqual("60 级物防上限", at60.physical_defense_max, 1902);

console.log("\n怪物（级 / 生命 / 攻击 / 防御 / 同名经验）");
for (const level of CHECK_LEVELS) {
  const m = monsterStatsOf(level);
  console.log(
    `  ${String(level).padStart(2)}  ${String(m.hp).padStart(6)}  ` +
      `${m.attackMin}~${m.attackMax}`.padStart(11) +
      `  ${m.defenseMin}~${m.defenseMax}`.padStart(9) +
      `  ${(level + 1) * 5}`.padStart(4),
  );
}
const mob1 = monsterStatsOf(1);
const mob60 = monsterStatsOf(60);
assertEqual("1 级怪生命", mob1.hp, 288);
assertEqual("60 级怪生命", mob60.hp, 47299);
assertEqual("60 级怪攻击上限", mob60.attackMax, 4730);

function assertEqual(label, actual, expected) {
  if (actual !== expected) {
    console.error(`\n✗ ${label}：算出 ${actual}，docs/40 写的是 ${expected}`);
    process.exit(1);
  }
}
//#endregion

//#region 四、当前库里的存量
const existingCurves = all("SELECT * FROM role_level_curves ORDER BY curve, seq");
const existingMonsters = all("SELECT * FROM monsters ORDER BY CAST(id AS INTEGER)");
const existingPresentation = all("SELECT * FROM monster_presentation");
const existingRoles = all("SELECT id, name, level, reborn, reborn_offset, data, revision FROM roles");
const existingRebirths = all("SELECT * FROM rebirths ORDER BY times");
const worldMonsterCount = one("SELECT COUNT(1) AS c FROM world_monsters").c;

console.log(`\n存量：曲线 ${existingCurves.length} 段 / 转生 ${existingRebirths.length} 转 / ` +
  `怪物 ${existingMonsters.length} 只 / 表现行 ${existingPresentation.length} 行 / ` +
  `刷怪 ${worldMonsterCount} 只 / 角色 ${existingRoles.length} 个`);
//#endregion

//#region 五、落库
/** 按新口径重写一个角色的等级 / 转生历史，并用服务端公式重算属性 */
function rebuildRole(row) {
  let data;
  try {
    data = JSON.parse(row.data);
  } catch {
    return { skip: "存档不是合法 JSON" };
  }
  const turns = Math.min(REBIRTH_TURNS, Math.max(0, Math.floor(Number(row.reborn) || 0)));
  const before = {
    level: Number(row.level) || 1,
    offset: Number(row.reborn_offset) || 0,
    history: Array.isArray(data.rebirths) ? data.rebirths.length : 0,
  };
  // 门槛按新口径重写：第 N 转 = 60 × N，历史只留条数与顺序
  data.rebirths = Array.from({ length: turns }, (_, i) => ({
    times: i + 1,
    levelNeed: REBIRTH_LEVEL_STEP * (i + 1),
  }));
  const level = Math.max(1, Math.min(MAX_LEVEL, Math.floor(before.level)));
  data.level = level;
  const offset = turns > 0 ? REBIRTH_LEVEL_STEP * turns : 0;

  const summary = summarizeRoleAttributes(roleAttributeSourceOf(level, data));
  if (!summary) return { skip: "属性汇总返回 null（曲线缺这一级）" };
  applyAttributeSummary(data, summary);
  // 压级后上限变小：血蓝按升级惯例补满，别让血条停在旧上限
  data.hp = summary.maxHp;
  data.mp = summary.maxMp;

  return {
    data,
    level,
    offset,
    before,
    after: { level, offset, total: level + offset, maxHp: summary.maxHp, maxMp: summary.maxMp, combat: summary.combat },
  };
}

const rolePlans = [];
for (const row of existingRoles) {
  const plan = rebuildRole(row);
  rolePlans.push({ row, plan });
}
console.log("\n角色处置：");
for (const { row, plan } of rolePlans) {
  if (plan.skip) {
    console.log(`  ${row.name || row.id}：跳过（${plan.skip}）`);
    continue;
  }
  const b = plan.before;
  const a = plan.after;
  console.log(
    `  ${String(row.name || row.id).padEnd(10)} ${b.level} 级 → ${a.level} 级 · ` +
      `转 ${b.history} · 累计 ${b.level + b.offset} → ${a.total} · 生命 ${a.maxHp}`,
  );
}

if (!APPLY) {
  console.log("\n干跑结束。确认无误后加 --apply 落库（先备份 server/data/olua.db）。");
  process.exit(0);
}

db.exec("BEGIN");
try {
  // 1) 曲线：整组替换（seq 从 1 起，不留旧段）
  run(`DELETE FROM role_level_curves WHERE curve IN (${ROLE_LEVEL_CURVES.map(() => "?").join(",")})`, ROLE_LEVEL_CURVES);
  for (const row of CURVE_ROWS) {
    run(
      `INSERT INTO role_level_curves (curve, seq, from_level, to_level, start_value, per_level, accel, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.curve, row.seq, row.from_level, row.to_level, row.start_value, row.per_level, row.accel, row.updated_at],
    );
  }

  // 2) 等级上限 60
  run(
    `INSERT INTO growth_scalars (key, value, description, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ["roleMaxLevel", MAX_LEVEL, "角色等级上限（1..1000000；每级数值由「等级曲线」4 条决定）", NOW],
  );

  // 3) 转生：门槛 = 60 × N（累计等级）
  run("DELETE FROM rebirths");
  for (let times = 1; times <= REBIRTH_TURNS; times += 1) {
    run("INSERT INTO rebirths (times, level_need, label, updated_at) VALUES (?, ?, ?, ?)", [
      times,
      REBIRTH_LEVEL_STEP * times,
      `第 ${times} 转`,
      NOW,
    ]);
  }

  // 4) 怪物 1–60
  const keepLabel = new Map(existingMonsters.map((row) => [String(row.id), row.label]));
  for (let level = 1; level <= MAX_LEVEL; level += 1) {
    const id = String(level);
    const s = monsterStatsOf(level);
    run(
      `INSERT INTO monsters (id, label, tier, level, max_hp,
         physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max,
         physical_defense_min, physical_defense_max, magic_defense_min, magic_defense_max,
         taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         level = excluded.level, max_hp = excluded.max_hp,
         physical_attack_min = excluded.physical_attack_min, physical_attack_max = excluded.physical_attack_max,
         magic_attack_min = excluded.magic_attack_min, magic_attack_max = excluded.magic_attack_max,
         taoist_attack_min = excluded.taoist_attack_min, taoist_attack_max = excluded.taoist_attack_max,
         physical_defense_min = excluded.physical_defense_min, physical_defense_max = excluded.physical_defense_max,
         magic_defense_min = excluded.magic_defense_min, magic_defense_max = excluded.magic_defense_max,
         taoist_defense_min = excluded.taoist_defense_min, taoist_defense_max = excluded.taoist_defense_max,
         updated_at = excluded.updated_at`,
      [
        id,
        keepLabel.get(id) ?? `怪物 ${level}`,
        level,
        s.hp,
        s.attackMin,
        s.attackMax,
        s.attackMin,
        s.attackMax,
        s.attackMin,
        s.attackMax,
        s.defenseMin,
        s.defenseMax,
        s.defenseMin,
        s.defenseMax,
        s.defenseMin,
        s.defenseMax,
        NOW,
      ],
    );
  }

  // 5) 怪物表现：只补缺的（1–14 的素材映射是美术既有口径，不动）
  const presented = new Set(existingPresentation.map((row) => String(row.id)));
  for (let level = 1; level <= MAX_LEVEL; level += 1) {
    const id = String(level);
    if (presented.has(id)) continue;
    run(
      `INSERT INTO monster_presentation (id, icon, out, out_offset_x, out_offset_y, content_width, content_height,
         move_speed, aggressive, detect_range, speed_rate, updated_at)
       VALUES (?, ?, ?, 0, 0, 0, 0, 80, 0, 150, '{}', ?)`,
      [id, `monster/icon/${id}`, `monster/out/${id}`, NOW],
    );
  }

  // 6) 刷怪清空：服务端按新配置重新铺（旧血量快照不会自己变）
  run("DELETE FROM world_monsters");

  // 7) 角色：压级 + 历史重写 + 属性重算
  for (const { row, plan } of rolePlans) {
    if (plan.skip) continue;
    run("UPDATE roles SET level = ?, reborn = ?, reborn_offset = ?, data = ?, revision = ?, updated_at = ? WHERE id = ?", [
      plan.after.level,
      Math.min(REBIRTH_TURNS, Math.max(0, Math.floor(Number(row.reborn) || 0))),
      plan.after.offset,
      JSON.stringify(plan.data),
      Number(row.revision || 0) + 1,
      NOW,
      row.id,
    ]);
  }

  db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  throw err;
}
//#endregion

console.log("\n已落库。后续：");
console.log("  1. node client/tools/gen-monster-config.cjs   ← 实测 15–60 的几何四列");
console.log("  2. 重启服务端（启动迁移会删掉 rebirths.attr_rate 列）");
console.log("  3. 重导配置快照 server/data/config-sync.sql");
