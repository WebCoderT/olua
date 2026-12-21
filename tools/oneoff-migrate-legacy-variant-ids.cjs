#!/usr/bin/env node
/**
 * 一次性迁移：角色存档里残留的旧变体装备 id（`<base>_pXsY`）回落成基础件 id
 *
 * #2346 起装备不再生成变体，`equipment_variants` 只剩 p0s0（id 即基础件本身）。
 * 但玩家背包 / 身上还留着以前掉落掷出的 `_pXsY` id —— 客户端快照里查不到这些
 * id，格子就变成「看得见占用、看不见图标」的幽灵物品（计数行照算已用格）。
 *
 * 只改 `roles.data` JSON 里的装备 id 字符串，基础件不存在的一律跳过（不动存档、
 * 不生成幽灵 id）。默认干跑，加 `--apply` 才写库。
 *
 * 用法：
 *   node tools/oneoff-migrate-legacy-variant-ids.cjs --db server/data/olua.db
 *   node tools/oneoff-migrate-legacy-variant-ids.cjs --db server/data/olua.db --apply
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

const db = new DatabaseSync(DB);
const bases = new Set(db.prepare("SELECT id FROM equipments").all().map((r) => r.id));
const roles = db.prepare("SELECT id, data FROM roles").all();
const VARIANT = /_p\d+s\d+"/;
const VARIANT_SUFFIX = /_p\d+s\d+$/;
const ID_FIELD = /("(?:id|goodId|itemId)"\s*:\s*")([^"]+_p\d+s\d+)(")/g;

let rolesChanged = 0;
let idsChanged = 0;
const skipped = new Set();
const updates = [];
for (const row of roles) {
  const raw = row.data;
  if (typeof raw !== "string" || !VARIANT.test(raw)) continue;
  let count = 0;
  const next = raw.replace(ID_FIELD, (full, pre, id, post) => {
    const base = id.replace(VARIANT_SUFFIX, "");
    if (!bases.has(base)) {
      skipped.add(id);
      return full;
    }
    count += 1;
    return pre + base + post;
  });
  if (!count) continue;
  rolesChanged += 1;
  idsChanged += count;
  updates.push([next, row.id]);
}

console.log(`角色 ${roles.length} 个；需迁移 ${rolesChanged} 个 / ${idsChanged} 个 id；基础件缺失跳过 ${skipped.size} 种`);
for (const id of skipped) console.log(`  跳过：${id}`);
if (!APPLY) {
  console.log("干跑（未写库）；确认无误加 --apply");
} else {
  const stmt = db.prepare("UPDATE roles SET data = ? WHERE id = ?");
  db.exec("BEGIN");
  try {
    for (const [data, id] of updates) stmt.run(data, id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  console.log(`已写库：${updates.length} 个角色`);
}
db.close();
