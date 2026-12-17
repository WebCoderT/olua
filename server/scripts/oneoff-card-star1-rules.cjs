#!/usr/bin/env node
/**
 * 一次性迁移（#2198）：给所有卡片补 target_star=1 的星级规则，让 1 星卡也有基础加成。
 *
 * 背景：星级规则从 2 星起（1 星是初始态），cumulativeCardValue 累加 target_star<=star 的
 * 规则 —— 1 星卡没有 target_star=1 的规则，加成恒为 0。用户持有大量 1 星卡（1~3 个），
 * 暴击率等属性一直显示 0。补一条 1 星规则即可让「持有即有基础加成」，与 2 星起叠加。
 *
 * - attr_value 按卡片属性类型：整数键（maxHp/hpRecover）100、rate 键（暴击/暴伤/破甲）1。
 * - materials 为空数组（1 星是初始态，没有合成材料）。
 * - 幂等：已有 1 星规则的卡跳过；重算角色 cardAttributes 时值没变就不写库。
 * - 重算所有持卡角色存档，让老号面板立即生效。
 *
 * 用法：node oneoff-card-star1-rules.cjs [--db path] [--dry-run]
 */
"use strict";

const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const RATE_KEYS = new Set(["critRate", "critDamage", "defIgnore"]);
const INT_STAR_VALUE = 100;
const RATE_STAR_VALUE = 1;

function main() {
  const args = process.argv.slice(2);
  const dbArg = args.indexOf("--db");
  const dryRun = args.includes("--dry-run");
  const dbPath = dbArg >= 0 ? path.resolve(args[dbArg + 1]) : path.resolve(__dirname, "..", "data", "olua.db");
  console.log(`补 1 星规则：${dbPath}${dryRun ? "（DRY-RUN）" : ""}`);

  const db = new DatabaseSync(dbPath);
  try {
    const cards = db.prepare("SELECT id, attr_key FROM monster_cards").all();
    const existing = new Set(db.prepare("SELECT card_id FROM monster_card_stars WHERE target_star = 1").all().map((r) => r.card_id));
    const toAdd = [];
    for (const card of cards) {
      if (existing.has(card.id)) continue;
      const value = RATE_KEYS.has(card.attr_key) ? RATE_STAR_VALUE : INT_STAR_VALUE;
      toAdd.push({ id: card.id, attrKey: card.attr_key, value });
    }
    console.log(`需补 1 星规则 ${toAdd.length} 条（共 ${cards.length} 张卡，已有 ${existing.size} 条）`);
    if (!dryRun) {
      const ins = db.prepare(
        "INSERT INTO monster_card_stars (card_id, target_star, materials, attr_value, updated_at) VALUES (?, 1, '[]', ?, ?)",
      );
      const now = Date.now();
      for (const row of toAdd) ins.run(row.id, row.value, now);
    }

    // 重算所有持卡角色 cardAttributes（纯函数从 dist 读，脚本跑在 build 之后）
    const { computeCardAttributes } = require("../dist/common/utils/card-attributes.util.js");
    const configs = db.prepare("SELECT id, attr_key FROM monster_cards").all().map((r) => ({ id: r.id, attrKey: r.attr_key }));
    const rules = db.prepare("SELECT card_id, target_star, attr_value FROM monster_card_stars").all()
      .map((r) => ({ cardId: r.card_id, targetStar: r.target_star, attrValue: r.attr_value }));
    // dry-run 时库还没插 1 星规则，把待补的几条并入预览，才能看到真实效果
    if (dryRun) {
      for (const row of toAdd) rules.push({ cardId: row.id, targetStar: 1, attrValue: row.value });
    }
    const thresholds = db.prepare("SELECT star, required_count FROM card_level_thresholds ORDER BY star").all()
      .map((r) => ({ star: r.star, requiredCount: r.required_count }));

    const roleIds = db.prepare("SELECT DISTINCT role_id FROM role_cards").all().map((r) => r.role_id);
    console.log(`持卡角色 ${roleIds.length} 个，重算 cardAttributes`);
    let refreshed = 0;
    const updRole = db.prepare("UPDATE roles SET data = ?, updated_at = ? WHERE id = ?");
    const now = Date.now();
    for (const roleId of roleIds) {
      const held = db.prepare("SELECT card_id, count FROM role_cards WHERE role_id = ?").all(roleId)
        .map((r) => ({ cardId: r.card_id, count: r.count }));
      const raw = computeCardAttributes(held, configs, rules, thresholds);
      const computed = {};
      for (const [k, v] of Object.entries(raw)) if (v !== 0) computed[k] = v;
      const row = db.prepare("SELECT data FROM roles WHERE id = ?").get(roleId);
      if (!row) continue;
      const data = JSON.parse(row.data);
      if (JSON.stringify(data.cardAttributes ?? {}) === JSON.stringify(computed)) continue;
      data.cardAttributes = computed;
      if (!dryRun) updRole.run(JSON.stringify(data), now, roleId);
      refreshed++;
      console.log(`  ${roleId}: ${JSON.stringify(computed)}`);
    }

    if (dryRun) {
      console.log("DRY-RUN 完成，未写库。");
    } else {
      console.log(`完成：补 1 星规则 ${toAdd.length} 条、刷新角色 ${refreshed} 个（仅数据库）。`);
      console.log("");
      console.log("⚠ 重要：在线角色的内存快照会定期把旧 cardAttributes 写回，覆盖本脚本的直接改库！");
      console.log("  必须再通过服务自身接口触发一次重算（服务进程内执行 refreshCardAttributes），否则在线号看不到新属性：");
      console.log("  用管理员 token 对每个持卡角色的每张卡调 PUT /api/admin/card-levels/role/:roleId/card/:cardId");
      console.log("  （body 传当前 count，幂等），setCount 内部会重算写档并更新服务内存。离线号下次登录自动读取新存档。");
      console.log("  管理端「一键补齐」只补 2..maxStar，不会覆盖 1 星规则。");
    }
  } finally {
    db.close();
  }
}

main();
