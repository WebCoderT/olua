#!/usr/bin/env node
/**
 * 一次性：#2085 把衣服 18 档的素材按「绚丽程度」映射到 14 套资源
 *
 * 规则（issue #2085）：最绚丽 → 最高档；14 套填满后，最低 5 档共用最朴素的一套（016）。
 * 只改 equipments 的 18 行（slot='cloth'）的 icon / in_atlas / out_atlas 三个字段。
 *
 * 用法：
 *   node tools/oneoff-map-cloth-assets.cjs --db <olua.db> --assets <client/assets/resources> [--apply]
 *
 * 默认干跑：在事务里真写一遍再 ROLLBACK（只读一遍验不出唯一约束/拼写错）。
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const MAP = new Map([
  [1, "016"],
  [5, "016"], // 最低 5 档共用最朴素的 016
  [10, "016"],
  [15, "016"],
  [20, "016"],
  [30, "015"],
  [40, "029"],
  [50, "005"],
  [61, "030"],
  [121, "031"],
  [181, "006"],
  [241, "021"],
  [301, "017"],
  [361, "028"],
  [421, "014"],
  [481, "022"],
  [541, "027"],
  [601, "026"],
]);

const ACTIONS = ["stand", "walk", "run", "die", "injured", "attack_crit", "attack_normal", "attack_jump", "attack_remote", "other", "crouch"];

function argOf(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const apply = process.argv.includes("--apply");
const dbPath = argOf("--db");
const assetsDir = argOf("--assets");
if (!dbPath || !assetsDir) {
  console.error("用法: node tools/oneoff-map-cloth-assets.cjs --db <olua.db> --assets <client/assets/resources> [--apply]");
  process.exit(1);
}

/** 素材完整性：icon 图 + in 图集 + out 11 动作，缺任何一项直接中止 */
function assertAssets(code) {
  const problems = [];
  const icon = path.join(assetsDir, "equipment/clothes/icon", `${code}.png`);
  if (!fs.existsSync(icon)) problems.push(`icon/${code}.png`);
  for (const ext of ["plist", "png"]) {
    const f = path.join(assetsDir, "equipment/clothes/in", `${code}.${ext}`);
    if (!fs.existsSync(f)) problems.push(`in/${code}.${ext}`);
  }
  const outDir = path.join(assetsDir, "equipment/clothes/out", code);
  if (!fs.existsSync(outDir)) {
    problems.push(`out/${code}/`);
  } else {
    for (const a of ACTIONS) {
      for (const ext of ["plist", "png"]) {
        const f = path.join(outDir, a, `${a}.${ext}`);
        if (!fs.existsSync(f)) problems.push(`out/${code}/${a}/${a}.${ext}`);
      }
    }
  }
  return problems;
}

const db = new DatabaseSync(dbPath);
try {
  // —— 1. 库里 18 行与映射表必须一一对上 ——
  const rows = db.prepare("SELECT id, level, icon, in_atlas, out_atlas FROM equipments WHERE slot = 'cloth' ORDER BY level").all();
  console.log(`库中 clothes 行数：${rows.length}`);
  const dbLevels = rows.map((r) => Number(r.level));
  const mapLevels = [...MAP.keys()].sort((a, b) => a - b);
  const missing = mapLevels.filter((l) => !dbLevels.includes(l));
  const extra = dbLevels.filter((l) => !mapLevels.includes(l));
  if (missing.length || extra.length) {
    console.error(`中止：等级集合不匹配。映射多出 [${missing}]，库里多出 [${extra}]`);
    process.exitCode = 1;
    return;
  }

  // —— 2. 素材必须齐全（14 套被引用到的编号）——
  const codes = [...new Set([...MAP.values()])];
  console.log(`引用素材编号：${codes.join(" ")}（${codes.length} 套）`);
  const assetProblems = codes.flatMap(assertAssets);
  if (assetProblems.length) {
    console.error(`中止：素材不完整（${assetProblems.length} 项）：\n  ${assetProblems.slice(0, 20).join("\n  ")}`);
    process.exitCode = 1;
    return;
  }
  console.log("素材完整性：OK（icon + in 图集 + out 11 动作 全齐）");

  // —— 3. 真写 + 打印对照 ——
  const updatedAt = Date.now();
  const stmt = db.prepare(
    "UPDATE equipments SET icon = ?, in_atlas = ?, out_atlas = ?, updated_at = ? WHERE id = ?",
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    let changed = 0;
    for (const row of rows) {
      const code = MAP.get(Number(row.level));
      const next = {
        icon: `equipment/clothes/icon/${code}`,
        inAtlas: `equipment/clothes/in/${code}`,
        outAtlas: `equipment/clothes/out/${code}`,
      };
      if (row.icon === next.icon && row.in_atlas === next.inAtlas && row.out_atlas === next.outAtlas) continue;
      stmt.run(next.icon, next.inAtlas, next.outAtlas, updatedAt, row.id);
      changed += 1;
      console.log(
        `  ${row.id}  Lv${String(row.level).padStart(3)}  ${code}  ` +
          `${row.icon.split("/").pop()} -> ${next.icon.split("/").pop()}`,
      );
    }
    console.log(`\n待改 ${changed} 行（共 ${rows.length} 行 clothes）`);

    // 写后自检：18 行的三个字段都必须指向映射表里的编号
    const after = db.prepare("SELECT id, level, icon, in_atlas, out_atlas FROM equipments WHERE slot = 'cloth'").all();
    const bad = after.filter((r) => {
      const code = MAP.get(Number(r.level));
      return (
        r.icon !== `equipment/clothes/icon/${code}` ||
        r.in_atlas !== `equipment/clothes/in/${code}` ||
        r.out_atlas !== `equipment/clothes/out/${code}`
      );
    });
    if (bad.length) throw new Error(`写后自检失败：${bad.map((b) => b.id).join(", ")}`);

    const used = [...new Set(after.map((r) => r.icon.split("/").pop()))];
    if (used.length !== codes.length) throw new Error(`素材覆盖面异常：期望 ${codes.length} 套，实际 ${used.length} 套`);

    if (!apply) {
      db.exec("ROLLBACK");
      console.log("\n干跑结束（已回滚）。加 --apply 真写库。");
      return;
    }

    db.prepare("UPDATE config_version SET version = version + 1, updated_at = ?, updated_by = ? WHERE id = 1").run(
      updatedAt,
      "oneoff-map-cloth-assets",
    );
    db.exec("COMMIT");
    const v = db.prepare("SELECT version FROM config_version WHERE id = 1").get();
    console.log(`\n已提交。config_version = ${v.version}`);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
} finally {
  db.close();
}
