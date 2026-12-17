#!/usr/bin/env node
/**
 * 一次性迁移（#2195）：按品质批量重配卡片属性 + 调大整数键每星加成 + 刷新持卡老号。
 *
 * 1) monster_cards.attr_key 按品质重配（与 common/constants/monster-cards.ts 的
 *    CARD_QUALITY_ATTR 同源）：普通1→maxHp / 稀有2→hpRecover / 传说3→critRate /
 *    珍藏4→critDamage / 特殊5→defIgnore。品质未登记的卡不动 attr_key。
 * 2) 星级规则 attr_value：整数键（maxHp/hpRecover）每星 → 100，
 *    rate 键（critRate/critDamage/defIgnore）保持 1（汇总按 /100 = 0.1%/星）。
 * 3) 重算所有 role_cards 里有卡的角色存档 cardAttributes 并写回 —— 否则老号面板
 *    仍读旧存档值，改了配置也看不到（用户上一轮「看不到属性」的同一个坑）。
 *
 * 幂等：重复执行结果一致（全是赋值，不累加）。支持 --dry-run 预览。
 * 用法：node oneoff-card-attrs-by-quality.cjs [--db path] [--dry-run]
 */
"use strict";

const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

// 品质 → 属性（与服务端 CARD_QUALITY_ATTR 常量一致；改这里前先改那份）
const QUALITY_ATTR = { 1: "maxHp", 2: "hpRecover", 3: "critRate", 4: "critDamage", 5: "defIgnore" };
const RATE_KEYS = new Set(["critRate", "critDamage", "defIgnore"]);
const INT_STAR_VALUE = 100;
const RATE_STAR_VALUE = 1;

function main() {
  const args = process.argv.slice(2);
  const dbArg = args.indexOf("--db");
  const dryRun = args.includes("--dry-run");
  const dbPath = dbArg >= 0 ? path.resolve(args[dbArg + 1]) : path.resolve(__dirname, "..", "data", "olua.db");
  console.log(`卡片属性批量重配：${dbPath}${dryRun ? "（DRY-RUN）" : ""}`);

  const db = new DatabaseSync(dbPath);
  try {
    // —— 1) 按品质改 attr_key ——
    const cards = db.prepare("SELECT id, quality, attr_key FROM monster_cards").all();
    const keyChanges = [];
    for (const card of cards) {
      const want = QUALITY_ATTR[card.quality];
      if (want && want !== card.attr_key) keyChanges.push({ id: card.id, quality: card.quality, from: card.attr_key, to: want });
    }
    console.log(`attr_key 改动 ${keyChanges.length} 张（共 ${cards.length} 张）`);
    if (!dryRun) {
      const upd = db.prepare("UPDATE monster_cards SET attr_key = ?, updated_at = ? WHERE id = ?");
      const now = Date.now();
      for (const c of keyChanges) upd.run(c.to, now, c.id);
    }

    // —— 2) 按改后属性类型改星级 attr_value ——
    const finalAttrOf = new Map(db.prepare("SELECT id, attr_key FROM monster_cards").all().map((r) => [r.id, r.attr_key]));
    // dry-run 时库还没改，用「原本 or 目标」算出最终属性
    const targetAttrOf = new Map(cards.map((r) => [r.id, QUALITY_ATTR[r.quality] ?? r.attr_key]));
    const effectiveAttr = (id) => (dryRun ? targetAttrOf.get(id) : finalAttrOf.get(id));
    const stars = db.prepare("SELECT card_id, target_star, attr_value FROM monster_card_stars").all();
    const valueChanges = [];
    for (const row of stars) {
      const attr = effectiveAttr(row.card_id);
      if (attr === undefined) continue;
      const want = RATE_KEYS.has(attr) ? RATE_STAR_VALUE : INT_STAR_VALUE;
      if (want !== row.attr_value) valueChanges.push({ id: row.card_id, star: row.target_star, from: row.attr_value, to: want });
    }
    console.log(`attr_value 改动 ${valueChanges.length} 条（共 ${stars.length} 条）：整数键→${INT_STAR_VALUE}，rate 键→${RATE_STAR_VALUE}`);
    if (!dryRun) {
      const upd = db.prepare("UPDATE monster_card_stars SET attr_value = ?, updated_at = ? WHERE card_id = ? AND target_star = ?");
      const now = Date.now();
      for (const c of valueChanges) upd.run(c.to, now, c.id, c.star);
    }

    // —— 3) 重算所有持卡角色的 cardAttributes ——
    // 纯函数从 dist 引（脚本跑在 build 之后）；直接读库拼输入，不依赖 Nest 运行时。
    const { computeCardAttributes } = require("../dist/common/utils/card-attributes.util.js");
    const configs = db.prepare("SELECT id, attr_key FROM monster_cards").all();
    const starRules = db.prepare("SELECT card_id, target_star, attr_value FROM monster_card_stars").all();
    const thresholds = db.prepare("SELECT star, required_count FROM card_level_thresholds ORDER BY star").all();
    // dry-run 时用目标值覆盖，预览重算结果
    const effConfigs = dryRun ? configs.map((r) => ({ id: r.id, attr_key: targetAttrOf.get(r.id) ?? r.attr_key })) : configs;
    const effStars = dryRun ? starRules.map((r) => ({ ...r, attr_value: RATE_KEYS.has(targetAttrOf.get(r.card_id)) ? RATE_STAR_VALUE : INT_STAR_VALUE })) : starRules;

    const cfgForFn = effConfigs.map((r) => ({ id: r.id, attrKey: r.attr_key }));
    const rulesForFn = effStars.map((r) => ({ cardId: r.card_id, targetStar: r.target_star, attrValue: r.attr_value }));
    const thForFn = thresholds.map((r) => ({ star: r.star, requiredCount: r.required_count }));

    const roleIds = db.prepare("SELECT DISTINCT role_id FROM role_cards").all().map((r) => r.role_id);
    console.log(`持卡角色 ${roleIds.length} 个，重算 cardAttributes`);
    let refreshed = 0;
    const updRole = db.prepare("UPDATE roles SET data = ?, updated_at = ? WHERE id = ?");
    const now = Date.now();
    for (const roleId of roleIds) {
      const held = db.prepare("SELECT card_id, count FROM role_cards WHERE role_id = ?").all(roleId)
        .map((r) => ({ cardId: r.card_id, count: r.count }));
      const raw = computeCardAttributes(held, cfgForFn, rulesForFn, thForFn);
      // 过滤 0 值键：1 星卡累积加成是 0，写进存档只会让 cardAttributes 看着一片 0；
      // 汇总侧缺键 = 0，语义完全一致，但存档更干净
      const computed = {};
      for (const [k, v] of Object.entries(raw)) if (v !== 0) computed[k] = v;
      const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
      if (!row) continue;
      const data = JSON.parse(row.data);
      // 没变就不写：避免重复执行时无谓推进 updated_at / 制造脏写
      if (JSON.stringify(data.cardAttributes ?? {}) === JSON.stringify(computed)) continue;
      data.cardAttributes = computed;
      if (!dryRun) updRole.run(JSON.stringify(data), now, roleId);
      refreshed++;
      if (!dryRun || roleIds.length <= 5) {
        console.log(`  ${roleId}: ${JSON.stringify(computed)}`);
      }
    }

    if (dryRun) {
      console.log("DRY-RUN 完成，未写库。");
    } else {
      console.log(`完成：改 attr_key ${keyChanges.length} 张、attr_value ${valueChanges.length} 条、刷新角色 ${refreshed} 个。`);
      console.log("注意：服务进程若缓存了角色数据，需重进游戏 / 等下一次 roleUpdate 才会看到新属性。");
    }
  } finally {
    db.close();
  }
}

main();
