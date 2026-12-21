#!/usr/bin/env node
/**
 * 一次性清库：清空所有角色背包 / 穿戴 / 仓库 + 地面掉落与掉落记录
 *
 * 场景：旧版本掉落的 `_pXsY` 变体装备在「装备不再生成变体」后成了客户端认不出的
 * 幽灵物品（占格子但没图标）。运营口径「把所有的背包都清理掉，清理掉所有的掉落」。
 *
 * 只动玩家运行时数据，**不动任何配置表**（drop_tables / monster_drops / equipments
 * 等掉落与装备定义一律保留，下一刀照常按配置掉落）。
 *
 * 清空背包 / 穿戴后按服务端公式重算属性汇总，避免存档里残留装备加成造成虚高。
 *
 * 用法：
 *   node tools/oneoff-clear-bags-and-drops.cjs --db server/data/olua.db          # 干跑
 *   node tools/oneoff-clear-bags-and-drops.cjs --db server/data/olua.db --apply  # 写库
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const ROOT = path.resolve(__dirname, "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const DB = path.resolve(process.cwd(), arg("--db", "server/data/olua.db"));
const APPLY = process.argv.includes("--apply");
if (!fs.existsSync(DB)) {
  console.error(`库不存在：${DB}`);
  process.exit(1);
}

const distAttrs = path.join(ROOT, "server", "dist", "modules", "combat", "role-attributes.js");
if (!fs.existsSync(distAttrs)) {
  console.error(`缺 ${distAttrs} —— 先跑 make server-build（脚本复用服务端属性公式）`);
  process.exit(1);
}
const { roleAttributeSourceOf, summarizeRoleAttributes, applyAttributeSummary } = require(distAttrs);
const rc = require(path.join(ROOT, "server", "dist", "common", "runtime-config-cache.js"));

const db = new DatabaseSync(DB);
// 重算属性要读配置快照：一次性脚本不走 Nest 启动，手动把运行时缓存灌起来
const all = (sql) => db.prepare(sql).all();
rc.applyRoleLevelCurves(all("SELECT * FROM role_level_curves"));
rc.applyEquipmentBases(all("SELECT * FROM equipments"));
rc.applyEquipmentVariants(all("SELECT * FROM equipment_variants"));
rc.applyTitleOverrides(all("SELECT * FROM titles"));
rc.applySoulOverrides(all("SELECT * FROM souls"));
rc.applyRankOverrides(all("SELECT * FROM ranks"));
rc.applyFashionOverrides(all("SELECT * FROM fashions"));
rc.applyGrowthScalars(all("SELECT * FROM growth_scalars"));

const roles = db.prepare("SELECT id, name, level, data FROM roles").all();
const worldDrops = db.prepare("SELECT COUNT(*) AS n FROM world_drops").get().n;
const dropRecords = db.prepare("SELECT COUNT(*) AS n FROM drop_records").get().n;

const plans = [];
for (const row of roles) {
  let data;
  try {
    data = JSON.parse(row.data);
  } catch {
    plans.push({ row, skip: "存档 JSON 解析失败，原样保留" });
    continue;
  }
  const bagCount = Array.isArray(data.bag) ? data.bag.flat().filter(Boolean).length : 0;
  const wearCount = data.equipments && typeof data.equipments === "object"
    ? Object.values(data.equipments).filter(Boolean).length : 0;
  const storeCount = Array.isArray(data.warehouse) ? data.warehouse.flat().filter(Boolean).length : 0;
  if (!bagCount && !wearCount && !storeCount) continue;

  // 保留格子形状，只把每格置空
  if (Array.isArray(data.bag)) data.bag = data.bag.map((r) => (Array.isArray(r) ? r.map(() => null) : r));
  if (Array.isArray(data.warehouse)) data.warehouse = data.warehouse.map((r) => (Array.isArray(r) ? r.map(() => null) : r));
  if (data.equipments && typeof data.equipments === "object") {
    for (const key of Object.keys(data.equipments)) data.equipments[key] = null;
  }

  // 属性汇总重算：去掉装备加成，避免清空后数值虚高
  let attrNote = "";
  try {
    const summary = summarizeRoleAttributes(roleAttributeSourceOf(row.level, data));
    if (summary) {
      applyAttributeSummary(data, summary);
      data.hp = summary.maxHp;
      data.mp = summary.maxMp;
      attrNote = " 属性已重算";
    } else {
      attrNote = " 属性汇总返回 null，未重算";
    }
  } catch (error) {
    attrNote = ` 属性重算失败（${error.message}）`;
  }

  plans.push({ row, data: JSON.stringify(data), bagCount, wearCount, storeCount, attrNote });
}

console.log(`角色 ${roles.length} 个；需清空 ${plans.filter((p) => !p.skip).length} 个`);
for (const p of plans) {
  if (p.skip) {
    console.log(`  ${p.row.name || p.row.id}：跳过（${p.skip}）`);
    continue;
  }
  console.log(`  ${p.row.name || p.row.id}：背包 ${p.bagCount} / 穿戴 ${p.wearCount} / 仓库 ${p.storeCount}${p.attrNote}`);
}
console.log(`地面掉落 ${worldDrops} 行、掉落记录 ${dropRecords} 行 → 清空（配置表不动）`);
if (!APPLY) {
  console.log("干跑（未写库）；确认无误加 --apply");
} else {
  db.exec("BEGIN");
  try {
    const stmt = db.prepare("UPDATE roles SET data = ? WHERE id = ?");
    for (const p of plans) {
      if (!p.skip) stmt.run(p.data, p.row.id);
    }
    db.exec("DELETE FROM world_drops");
    db.exec("DELETE FROM drop_records");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  console.log("已写库");
}
db.close();
