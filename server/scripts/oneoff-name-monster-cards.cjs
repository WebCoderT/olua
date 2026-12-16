#!/usr/bin/env node
/**
 * 一次性命名：按卡面内容给 3302~3407 写 label（只改 label / updated_at）。
 * 名字是按图像特征人工归纳的短名，不声称是官方角色名；可在管理端继续改。
 * 幂等：重复执行只会把 label 改成同一份表里的值。
 */
"use strict";

const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const NAMES = {
  3302: "骸骨巨像", 3303: "虎纹兽将", 3304: "牛头蛮兵", 3305: "棕熊巨兽", 3306: "赤甲魔将",
  3307: "绿皮巫酋", 3308: "兽人斧手", 3309: "青牛妖将", 3310: "甲壳巨虫", 3311: "玄铁龙兽",
  3312: "黑熊精", 3313: "赤面熊妖", 3314: "岩甲石魔", 3315: "荒原狼人", 3316: "狮首力士",
  3317: "金鳞机关龙", 3318: "虎首战将", 3319: "蛮荒力士", 3320: "苍翼飞龙", 3321: "玄甲虎卫",
  3322: "金角牛魔", 3323: "赤炎牛妖", 3324: "双首魔兽", 3325: "炼狱魔龙", 3326: "黄金蝎王",
  3327: "幽冥毒蛛", 3328: "赤蜂妖", 3329: "骨翼妖兽", 3330: "暗铠魔卫", 3331: "兽潮统领",
  3332: "冥甲骷髅", 3333: "碧鳞巨魔", 3334: "青角牛妖", 3335: "玄龟灵甲", 3336: "青羽女将",
  3337: "赤甲女卫", 3338: "绯霞战姬", 3339: "红袖刀客", 3340: "朱裳仙子", 3341: "碧海战姬",
  3342: "云裳剑姬", 3343: "朱雀女将", 3344: "金翎女将", 3345: "霜羽仙姬", 3346: "紫霞仙子",
  3347: "玄金女将", 3348: "紫电仙姬", 3349: "雪羽灵姬", 3350: "金发圣女", 3351: "紫宸战姬",
  3352: "沧澜女侠", 3353: "碧波仙子", 3354: "烈焰长剑", 3355: "赤金战甲", 3356: "苍蓝法印",
  3357: "碧眼灵戒", 3358: "鎏金护符", 3359: "玄蓝灵戒", 3360: "鎏金冠冕", 3361: "双灵宝环",
  3362: "金龙纹章", 3363: "赤焰灵珠", 3364: "龙纹宝匣", 3365: "凤羽灵珠", 3366: "紫电飞剑",
  3367: "玄金战铠", 3368: "紫翼宝冠", 3369: "紫金灵环", 3370: "紫晶护符", 3371: "赤金宝饰",
  3372: "紫金宝冠", 3373: "双灵护符", 3374: "金龙图腾", 3375: "赤炎灵珠", 3376: "鎏金宝匣",
  3377: "紫凤灵珠", 3378: "青锋灵剑", 3379: "碧玉战铠", 3380: "青翼宝冠", 3381: "碧玉灵环",
  3382: "碧玉护符", 3383: "青金宝饰", 3384: "碧玉宝冠", 3385: "双碧护符", 3386: "碧龙图腾",
  3387: "碧炎灵珠", 3388: "碧玉宝匣", 3389: "青凤灵珠", 3390: "玄甲战魂", 3391: "赤鳞魔骑",
  3392: "金焰帝君", 3393: "紫冥龙君", 3394: "苍蓝冰龙", 3395: "赤霞仙子", 3396: "紫绡仙姬",
  3397: "碧鳞凶兽", 3398: "赤铠战神", 3399: "玄铁战将", 3400: "霜狼骑士", 3401: "绯月仙姬",
  3402: "烈焰狮王", 3403: "青龙", 3404: "碧鳞苍龙", 3405: "金甲狮王", 3406: "烈焰凤凰",
  3407: "赤焰虎王",
};

function main() {
  const args = process.argv.slice(2);
  const dbArg = args.indexOf("--db");
  const dryRun = args.includes("--dry-run");
  const dbPath = dbArg >= 0 ? path.resolve(args[dbArg + 1]) : path.resolve(__dirname, "..", "data", "olua.db");
  const entries = Object.entries(NAMES);
  if (entries.length !== 106) throw new Error(`命名表应有 106 条，实际 ${entries.length} 条`);
  console.log(`命名 ${entries.length} 张卡：${dbPath}${dryRun ? "（DRY-RUN）" : ""}`);
  if (dryRun) { console.log(entries.slice(0, 3).map(([id, name]) => `card_${id} → ${name}`).join("\n")); return; }

  const db = new DatabaseSync(dbPath);
  try {
    const update = db.prepare("UPDATE monster_cards SET label = ?, updated_at = ? WHERE id = ?");
    let changed = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [id, name] of entries) {
        changed += update.run(name, Date.now(), `card_${id}`).changes;
      }
      db.exec("COMMIT");
    } catch (err) { db.exec("ROLLBACK"); throw err; }
    const missing = db.prepare("SELECT COUNT(*) AS c FROM monster_cards WHERE label LIKE '卡片·%'").get().c;
    console.log(`更新 ${changed} 行；仍为占位名的卡片 ${missing} 行`);
  } finally { db.close(); }
}

main();
