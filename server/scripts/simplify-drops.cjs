const { DatabaseSync } = require("node:sqlite");
const { join } = require("node:path");

/**
 * 一次性迁移：把掉落配置收敛成「条目只有 kind/goodId/weight」。
 *
 * - 稀有度重新定权重：common/uncommon/rare/epic/legend 五档显式落库；
 * - 旧 chance 折进权重（rarityWeight × oldChance），count 全为 1 不再保留；
 * - picks 统一成 [min,max]；
 * - 怪物层旧覆盖全部作废：picks / entries / bind_drops 清空，只保留 table_id 引用。
 *
 * 跑法：node --disable-warning=ExperimentalWarning server/scripts/simplify-drops.cjs
 */
const dbPath = process.env.DB_PATH || join(__dirname, "..", "data", "olua.db");
const db = new DatabaseSync(dbPath);

const TIER_WEIGHT = { common: 100, uncommon: 35, rare: 10, epic: 3, legend: 1 };
const tierCounts = {};

const rowsOf = (sql) => db.prepare(sql).all();
const byId = (table, key = "id") => new Map(rowsOf(`SELECT * FROM ${table}`).map((row) => [row[key], row]));

const equipments = byId("equipments");
const items = byId("items");
const drugs = byId("drugs");
const moneyItems = byId("money_items");
const levelScrolls = byId("level_scrolls");
const cards = byId("monster_cards");

function levelTier(level) {
  const value = Number(level) || 0;
  if (value <= 20) return "common";
  if (value <= 60) return "uncommon";
  if (value <= 120) return "rare";
  if (value <= 240) return "epic";
  return "legend";
}

function rarityOf(kind, goodId) {
  if (kind === "card") {
    const quality = Number(cards.get(goodId)?.quality) || 1;
    return ["common", "uncommon", "rare", "epic", "legend"][Math.min(4, Math.max(0, quality - 1))];
  }

  const variant = /_p(\d+)s(\d+)$/.exec(goodId);
  if (variant) {
    const rank = Math.max(Number(variant[1]), Number(variant[2]));
    return ["common", "uncommon", "rare", "epic", "legend"][Math.min(4, rank)];
  }

  const money = moneyItems.get(goodId);
  if (money) {
    const amount = Number(money.amount) || 0;
    if (amount <= 10) return "common";
    if (amount <= 50) return "uncommon";
    if (amount <= 200) return "rare";
    if (amount <= 1000) return "epic";
    return "legend";
  }

  const scroll = levelScrolls.get(goodId);
  if (scroll) return levelTier(Number(scroll.max_level) || 0);

  const equipment = equipments.get(goodId);
  if (equipment) return levelTier(equipment.level);

  const item = items.get(goodId);
  if (item) return levelTier(item.level ?? 0);

  const drug = drugs.get(goodId);
  if (drug) return levelTier(drug.level ?? 0);

  if (/^red_packet/.test(goodId)) return "epic";
  if (/^return_stone/.test(goodId)) return "rare";
  return "uncommon";
}

function normalizePicks(raw) {
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed) && parsed.length === 2) return [Number(parsed[0]), Number(parsed[1])];
  const value = Number(parsed) || 1;
  return [value, value];
}

const upsertTable = db.prepare("UPDATE drop_tables SET picks = ?, entries = ?, updated_at = ? WHERE id = ?");
const now = Date.now();
let entryCount = 0;

for (const table of rowsOf("SELECT id, picks, entries FROM drop_tables")) {
  const picks = normalizePicks(table.picks);
  let entries;
  try {
    entries = JSON.parse(table.entries);
  } catch {
    entries = [];
  }
  const next = (Array.isArray(entries) ? entries : []).map((entry) => {
    const kind = entry.kind === "card" ? "card" : "item";
    const goodId = String(entry.goodId ?? "");
    const chance = Number.isFinite(Number(entry.chance)) ? Number(entry.chance) : 1;
    const tier = rarityOf(kind, goodId);
    tierCounts[tier] = (tierCounts[tier] ?? 0) + 1;
    entryCount += 1;
    const weight = Math.max(0.01, Math.round(TIER_WEIGHT[tier] * Math.max(0, chance) * 100) / 100);
    return { kind, goodId, weight };
  });
  upsertTable.run(JSON.stringify(picks), JSON.stringify(next), now, table.id);
}

db.exec(`
  UPDATE monster_drops
  SET source = CASE WHEN table_id IS NULL THEN 'none' ELSE 'table' END,
      picks = NULL,
      entries = NULL,
      bind_drops = 0
`);

console.log(`掉落简化迁移完成：${rowsOf("SELECT id FROM drop_tables").length} 张表 / ${entryCount} 条条目`);
console.log("稀有度分布", tierCounts);
console.log("权重档位", TIER_WEIGHT);
db.close();
