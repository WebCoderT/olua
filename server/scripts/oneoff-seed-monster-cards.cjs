#!/usr/bin/env node
/**
 * 一次性导入：把 client/assets/resources/card/*.jpg 写进卡片库
 *
 * 口径（用户 2026-12-16 拍板）：
 * - 卡片 id        = card_<文件名>，如 card_3302
 * - monster_id    = <文件名>（仅展示来源，无外键；当前 monsters 表没有这些 id，展示用）
 * - label         = 卡片·<文件名>
 * - icon          = card/<文件名>（相对 client/assets/resources）
 * - quality       = 1
 * - max_star      = 10
 * - 星级规则      = 2..10，每条 materials=[{star:上一星,count:5}]，attr_bonus={}
 *
 * 幂等：INSERT OR IGNORE；已存在的卡片/规则不覆盖，管理端手工改过的名称不会被冲掉。
 * 用法：node scripts/oneoff-seed-monster-cards.cjs [--db /path/to/olua.db] [--dry-run]
 */
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function parseArgs(argv) {
  const out = { db: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--db") out.db = argv[++i];
    else if (argv[i] === "--dry-run") out.dryRun = true;
    else throw new Error(`未知参数：${argv[i]}`);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = path.resolve(__dirname, "..", "..");
  const cardDir = path.join(repoRoot, "client", "assets", "resources", "card");
  const dbPath = args.db
    ? path.resolve(args.db)
    : path.join(repoRoot, "server", "data", "olua.db");
  if (!fs.existsSync(cardDir)) throw new Error(`找不到卡片目录：${cardDir}`);
  if (!fs.existsSync(dbPath)) throw new Error(`找不到数据库：${dbPath}`);

  const names = fs
    .readdirSync(cardDir)
    .filter((f) => /^\d+\.jpg$/i.test(f))
    .map((f) => path.basename(f, ".jpg"))
    .sort((a, b) => Number(a) - Number(b));
  if (!names.length) throw new Error(`卡片目录没有数字命名的 jpg：${cardDir}`);

  const now = Date.now();
  const cards = names.map((name) => ({
    id: `card_${name}`,
    monsterId: name,
    label: `卡片·${name}`,
    icon: `card/${name}`,
    quality: 1,
    maxStar: 10,
    updatedAt: now,
  }));
  const stars = cards.flatMap((card) =>
    Array.from({ length: 9 }, (_, i) => ({
      cardId: card.id,
      targetStar: i + 2,
      materials: JSON.stringify([{ star: i + 1, count: 5 }]),
      attrBonus: "{}",
      updatedAt: now,
    })),
  );

  console.log(`目录：${cardDir}`);
  console.log(`数据库：${dbPath}`);
  console.log(`卡片：${cards.length} 张；星级规则：${stars.length} 条`);
  if (args.dryRun) {
    console.log("DRY-RUN，不写库。样例：", JSON.stringify(cards[0]), JSON.stringify(stars[0]));
    return;
  }

  const db = new DatabaseSync(dbPath);
  try {
    const insertCard = db.prepare(
      `INSERT OR IGNORE INTO monster_cards
        (id, monster_id, label, icon, quality, max_star, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertStar = db.prepare(
      `INSERT OR IGNORE INTO monster_card_stars
        (card_id, target_star, materials, attr_bonus, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    let addedCards = 0;
    let addedStars = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const card of cards) {
        addedCards += insertCard.run(
          card.id, card.monsterId, card.label, card.icon,
          card.quality, card.maxStar, card.updatedAt,
        ).changes;
      }
      for (const star of stars) {
        addedStars += insertStar.run(
          star.cardId, star.targetStar, star.materials, star.attrBonus, star.updatedAt,
        ).changes;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    const cardCount = db.prepare("SELECT COUNT(*) AS c FROM monster_cards").get().c;
    const starCount = db.prepare("SELECT COUNT(*) AS c FROM monster_card_stars").get().c;
    console.log(`新增卡片 ${addedCards} 行、星级规则 ${addedStars} 行`);
    console.log(`库内合计：monster_cards=${cardCount}，monster_card_stars=${starCount}`);
  } finally {
    db.close();
  }
}

main();
