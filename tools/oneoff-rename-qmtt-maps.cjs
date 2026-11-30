#!/usr/bin/env node
/**
 * oneoff-rename-qmtt-maps.cjs — 把 QMTT 批次（map_id 62~371）的占位名称换成 meta.json 的中文名
 *
 * 名称来源：client/assets/resources/map/<id>/meta.json 的 label（转换时的目录名）。
 * 6 组跨组重名（仙缘洞天/冥君圣殿/剑冢圣魂之地/天龙圣殿/水云仙境/画卷幻境）以「·<组>号」后缀区分。
 * 幂等：重跑结果一致。跑完要 admin「系统信息」导出快照（#1520 起没有 make 入口）。
 *
 * 用法：node tools/oneoff-rename-qmtt-maps.cjs [--db server/data/olua.db]
 */
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const REPO = path.resolve(__dirname, "..");
const MAP_DIR = path.join(REPO, "client", "assets", "resources", "map");
const DEFAULT_DB = path.join(REPO, "server", "data", "olua.db");

const dbPath = process.argv.includes("--db")
  ? process.argv[process.argv.indexOf("--db") + 1]
  : DEFAULT_DB;
const db = new DatabaseSync(dbPath);

const START = 62, END = 371;
const rows = db.prepare(
  "SELECT map_id, label FROM maps WHERE CAST(map_id AS INTEGER) BETWEEN ? AND ? ORDER BY CAST(map_id AS INTEGER)",
).all(START, END);
if (rows.length !== END - START + 1) {
  throw new Error(`maps 里 QMTT 段行数 ${rows.length} != ${END - START + 1}，先跑 import-map-resources`);
}

// 读 meta.json 的 label
const labels = new Map();
for (const r of rows) {
  const meta = JSON.parse(fs.readFileSync(path.join(MAP_DIR, r.map_id, "meta.json"), "utf8"));
  labels.set(r.map_id, String(meta.label || ""));
}

// 重名消歧：同 label 的第二张起加 ·组号（meta 里有 group 字段）
const seen = new Map();
for (const r of rows) {
  const label = labels.get(r.map_id);
  const group = JSON.parse(fs.readFileSync(path.join(MAP_DIR, r.map_id, "meta.json"), "utf8")).group;
  if (seen.has(label)) {
    const first = seen.get(label);
    // 两张都加后缀（第一张还没写库，直接改 map 即可）
    if (!labels.get(first).includes("·")) labels.set(first, `${label}·${firstGroup(first)}`);
    labels.set(r.map_id, `${label}·${group}`);
  } else {
    seen.set(label, r.map_id);
  }
}
function firstGroup(mapId) {
  const p = path.join(MAP_DIR, mapId, "meta.json");
  return JSON.parse(fs.readFileSync(p, "utf8")).group;
}

const update = db.prepare("UPDATE maps SET label = ?, updated_by = 'oneoff-rename-qmtt-maps', updated_at = ? WHERE map_id = ?");
const now = Date.now();
let changed = 0;
for (const r of rows) {
  const label = labels.get(r.map_id);
  if (r.label !== label) {
    update.run(label, now, r.map_id);
    changed += 1;
  }
}
console.log(`已回填 ${changed}/${rows.length} 行 label（幂等：重跑 0 行）`);
