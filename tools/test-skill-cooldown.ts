/**
 * 技能「按等级冷却」的单测（#1674；#1684 起单值下线）
 *
 * 跑法：`node --experimental-strip-types tools/test-skill-cooldown.ts`（`make ci-static` 会带上）
 *
 * 这一份盯的是**不会报错、只会悄悄错**的五处：
 *
 * 1. **落库是 TEXT、调用方手里是数组**：`Array.isArray("[]")` 为假 —— 少了这一步解析，
 *    「配了按等级冷却」被当成「没配」= 冷却 0，页面上一切正常而游戏里技能可以无限放。
 * 2. **脏值不能变成 0**：0 在这一列里的语义是「没有冷却」。`Number(null)` / `Number("")`
 *    都是 0 —— 一格脏数据被读成 0 = 这个技能可以无限放。宁可丢掉这一档。
 * 3. **越档取最后一档**：客户端可能拿着旧等级发一次出手（升级与施法是两条时序），
 *    取最后一档最坏多等一会儿；取 0 就是**无限放**。
 * 4. **写进去的与读出来的同一套夹取**：不一致就会出现「管理端存了 3 档、闸门只看到 2 档」。
 * 5. **两端取档规则逐条一致**：客户端 `configs/skill.cooldownSecondsOf` 是**另一份实现**
 *    （Cocos 工程不引服务端代码），它只用于悬停提示展示 —— 展示与服务端闸门对不上时，
 *    玩家看到「8 秒」实际 3 秒就放得出来，是最难解释的一类工单。
 * 6. **冷却不折算攻速**（#1769）：`skills.cooldowns` 的秒数就是闸门等的毫秒数 ÷ 1000。
 *    旧口径除过一次 `speedRate[action]`（角色 `attack_normal = 4` → 填 30 秒实际 7.5 秒），
 *    而客户端悬停显示的是原值 —— 读数与手感对不上。攻速只决定动作动画播多快。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  cooldownLevelCountOf,
  cooldownSecondsOf,
  parseCooldownsJson,
  serializeCooldowns,
  SKILL_COOLDOWN_LIMIT,
  SKILL_COOLDOWN_MAX_LEVELS,
  skillLevelOf,
} from "../server/src/common/constants/skill-cooldown.ts";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

/** 读仓库里的源文件（源码守点用；路径相对仓库根，与其它 tools/test-*.ts 同口径） */
function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

/** 去注释：守点只认代码，不认注释里提到的旧常量/旧拒因 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * 切一段「缩进 2 空格收尾」的类方法体（`\n  }`）
 *
 * 不用大括号配对：模板字符串里的 `${...}` 也算花括号，配着配着就串到下一个方法了。
 * 这里的方法体内部缩进都 ≥ 4 空格，所以第一个 `\n  }` 就是它的结尾。
 */
function methodBody(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到 ${marker}`);
  const end = source.indexOf("\n  }", start);
  assert.ok(end > start, `${marker} 的方法体没有按 2 空格缩进收尾`);
  return source.slice(start, end);
}

//#region 一、解析：落库 TEXT 与 DTO 数组两种形态都要吃

check(parseCooldownsJson("[10,8,6]").join(",") === "10,8,6", '落库的 TEXT（"[10,8,6]"）能读成数组', parseCooldownsJson("[10,8,6]"));
check(parseCooldownsJson([10, 8, 6]).join(",") === "10,8,6", "DTO 里已经是数组时原样读（不 JSON.parse 一次）", parseCooldownsJson([10, 8, 6]));
check(parseCooldownsJson("[]").length === 0, '"[]" = 没配（= 0，不限制冷却）', parseCooldownsJson("[]"));
check(parseCooldownsJson("").length === 0, "空串当没配（DAO 里 DEFAULT '[]'，但老库可能是 ''）", parseCooldownsJson(""));
check(parseCooldownsJson("{坏 JSON").length === 0, "坏 JSON → 空数组（不抛错：这条路径在结算热路径上）");
check(parseCooldownsJson(null).length === 0, "null → 空数组");
check(parseCooldownsJson(undefined).length === 0, "undefined → 空数组");
check(parseCooldownsJson('{"a":1}').length === 0, "是对象不是数组 → 空数组");
check(parseCooldownsJson(8).length === 0, "裸数字（不是数组）→ 空数组");

// 单档坏值逐个丢、不裁长度：宁可让后面几档提前生效，也不让一格坏值把整条曲线废掉
check(parseCooldownsJson("[10,-1,6]").join(",") === "10,6", "负数那一档丢掉", parseCooldownsJson("[10,-1,6]"));
check(
  parseCooldownsJson(`[10,${SKILL_COOLDOWN_LIMIT + 1},6]`).join(",") === "10,6",
  `超过 ${SKILL_COOLDOWN_LIMIT} 秒的那一档丢掉`,
  parseCooldownsJson(`[10,${SKILL_COOLDOWN_LIMIT + 1},6]`),
);
check(parseCooldownsJson(`[10,${SKILL_COOLDOWN_LIMIT}]`).length === 2, `${SKILL_COOLDOWN_LIMIT} 秒本身是合法的（闭区间）`);
check(parseCooldownsJson("[10,0,6]").join(",") === "10,0,6", "0 是合法值（该级没有冷却），不能被当成脏值丢掉", parseCooldownsJson("[10,0,6]"));
check(parseCooldownsJson('[10,"8",6]').join(",") === "10,8,6", '数字字符串（"8"）能吃', parseCooldownsJson('[10,"8",6]'));

// 这几个是「脏值变 0 = 无限放」的入口：必须是丢掉，而不是读成 0
check(parseCooldownsJson("[10,null,6]").join(",") === "10,6", "null 那一档丢掉（读成 0 就是「没有冷却」）", parseCooldownsJson("[10,null,6]"));
check(parseCooldownsJson('[10,"",6]').join(",") === "10,6", "空串那一档丢掉（Number('') = 0，直接放行就是无冷却）", parseCooldownsJson('[10,"",6]'));
check(parseCooldownsJson("[10,true,6]").join(",") === "10,6", "布尔那一档丢掉（Number(true) = 1 = 冷却 1 秒）", parseCooldownsJson("[10,true,6]"));
check(parseCooldownsJson('[10,"abc",6]').join(",") === "10,6", "非数字字符串那一档丢掉", parseCooldownsJson('[10,"abc",6]'));

//#endregion

//#region 二、落库压缩：写进去的和读出来的同一套夹取

check(serializeCooldowns([10, 8, 6]) === "[10,8,6]", "正常数组压成 JSON 文本", serializeCooldowns([10, 8, 6]));
check(serializeCooldowns([10, -1, 6]) === "[10,6]", "写侧同样丢掉负数档（写读规则不一致 = 查不出来的漂移）", serializeCooldowns([10, -1, 6]));
check(serializeCooldowns(undefined) === "[]", "没传 → '[]'（= 0，不限制冷却）", serializeCooldowns(undefined));
check(serializeCooldowns("坏值") === "[]", "不是数组 → '[]'", serializeCooldowns("坏值"));
check(serializeCooldowns([]) === "[]", "空数组 → '[]'", serializeCooldowns([]));

const roundTrip = [12, 9.5, 0, 6];
check(
  parseCooldownsJson(serializeCooldowns(roundTrip)).join(",") === roundTrip.join(","),
  "写进去再读出来逐档一致（含 0 与小数）",
  parseCooldownsJson(serializeCooldowns(roundTrip)),
);

//#endregion

//#region 三、取档：空表 = 0（单值已下线），越档取最后一档

check(cooldownSecondsOf({ cooldowns: "[]" }, 3) === 0, "表空 → 0（#1684 起不再回落到单值：那一列已经删了）", cooldownSecondsOf({ cooldowns: "[]" }, 3));
check(cooldownSecondsOf({}, 1) === 0, "连 cooldowns 键都没有 → 0（不抛错）", cooldownSecondsOf({}, 1));
check(cooldownSecondsOf(null, 1) === 0, "skill 为 null → 0", cooldownSecondsOf(null, 1));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 2) === 8, "第 2 级取第 2 档", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 2));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 1) === 10, "第 1 级取第 1 档", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 1));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 9) === 6, "等级超出档数 → 取最后一档（不是 0：0 就是无限放）", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 9));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 0) === 10, "等级 0 → 按 1 级（第一档）", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 0));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, -5) === 10, "负等级 → 按 1 级", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, -5));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, Number.NaN) === 10, "NaN 等级 → 按 1 级（不抛错、不落空）", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, Number.NaN));
check(cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 2.9) === 8, "小数等级向下取整（2.9 → 第 2 档）", cooldownSecondsOf({ cooldowns: "[10,8,6]" }, 2.9));
check(cooldownSecondsOf({ cooldowns: "[10,0,6]" }, 2) === 0, "某一档配 0 = 该级没有冷却（合法语义，不是脏值）", cooldownSecondsOf({ cooldowns: "[10,0,6]" }, 2));
check(cooldownSecondsOf({ cooldowns: [10, 8, 6] }, 3) === 6, "DTO 的数组形态同样能取档", cooldownSecondsOf({ cooldowns: [10, 8, 6] }, 3));
check(cooldownSecondsOf({ cooldowns: "[10,null,6]" }, 2) === 6, "坏档被丢掉后下标前移（第 3 档变成第 2 档，最坏是多等一会儿）", cooldownSecondsOf({ cooldowns: "[10,null,6]" }, 2));

//#endregion

//#region 四、档数：只喂给等级上限，不参与取档

check(cooldownLevelCountOf({ cooldowns: "[10,8,6]" }) === 3, "3 档 → 3", cooldownLevelCountOf({ cooldowns: "[10,8,6]" }));
check(cooldownLevelCountOf({ cooldowns: [10, 8, 6] }) === 3, "数组形态同样算 3 档", cooldownLevelCountOf({ cooldowns: [10, 8, 6] }));
check(cooldownLevelCountOf({}) === 0, "没有这一列 → 0（不参与等级上限）", cooldownLevelCountOf({}));
check(cooldownLevelCountOf(null) === 0, "skill 为 null → 0", cooldownLevelCountOf(null));

//#endregion

//#region 五、技能等级：读不到按 1 级（最保守 = 最长的那一档）

check(skillLevelOf({ skills: { "1001": 3 } }, "1001") === 3, "正常读等级", skillLevelOf({ skills: { "1001": 3 } }, "1001"));
check(skillLevelOf({ skills: { "1001": 3 } }, "1002") === 1, "没学这个技能 → 1 级（不是 0：0 会取到不存在的第 0 档）", skillLevelOf({ skills: { "1001": 3 } }, "1002"));
check(skillLevelOf({ skills: {} }, "1001") === 1, "skills 空表 → 1 级", skillLevelOf({ skills: {} }, "1001"));
check(skillLevelOf(null, "1001") === 1, "roleData 为 null → 1 级", skillLevelOf(null, "1001"));
check(skillLevelOf({ skills: { "1001": "3" } }, "1001") === 1, "等级是字符串（脏档）→ 1 级，不猜", skillLevelOf({ skills: { "1001": "3" } }, "1001"));
check(skillLevelOf({ skills: { "1001": 0 } }, "1001") === 1, "等级 0 → 1 级", skillLevelOf({ skills: { "1001": 0 } }, "1001"));
check(skillLevelOf({ skills: { "1001": 2.9 } }, "1001") === 2, "小数等级向下取整", skillLevelOf({ skills: { "1001": 2.9 } }, "1001"));

//#endregion

//#region 六、接起来的四处（源码守点：改一处漏三处也是「不报错的错」）

const databaseSource = read("server/src/database/database.service.ts");
check(/cooldowns\s+TEXT\s+NOT NULL DEFAULT '\[\]'/.test(databaseSource), "建表带 cooldowns 列且 DEFAULT '[]'（存量行零迁移）");
check(/ensureColumn\(\s*"skills",\s*"cooldowns"/.test(databaseSource), "老库走 ensureColumn 补列（不加就整列读不到）");

const repositorySource = read("server/src/database/repositories/skill.repository.ts");
check(/\[\s*"cooldowns",/.test(repositorySource), "SKILL_COLUMNS 里登记 cooldowns（漏了就是「管理端存了、读回来还是空」）");

const rowsSource = read("server/src/database/rows.ts");
check(/cooldowns:\s*string;/.test(rowsSource), "SkillRow 类型带 cooldowns（TEXT）");

const cacheSource = read("server/src/common/runtime-config-cache.ts");
check(
  /cooldowns:\s*parseCooldownsJson\(row\.cooldowns\)/.test(cacheSource),
  "运行时缓存里把 TEXT 解析成数组（闸门读的是缓存，漏了这一步就永远回落单值）",
);

const guardSource = read("server/src/modules/realtime/cast-guard.service.ts");
check(/cooldownSecondsOf\(/.test(guardSource), "冷却闸门按等级取秒数（不是 Number(skill.cooldown)）");
check(!/Number\(skill\.cooldown\)/.test(guardSource), "闸门里不再残留「单值冷却」的老写法");
check(
  /cooldownMsOf\(input\.skill,\s*input\.roleData,\s*input\.skillId\)/.test(guardSource),
  "出手闸把 skillId 传下去（不传就不知道玩家练到几级）",
);
check(
  /cooldownMsOf\(skill,\s*roleData,\s*key\.slice\(/.test(guardSource),
  "冷却快照（推给客户端的剩余时间）同样按等级算 —— 两边口径不一致客户端的读秒会是错的",
);

const monsterAiSource = read("server/src/modules/realtime/monster-ai.service.ts");
check(
  /cooldown: cooldownOverride \?\? cooldownSecondsOf\(skill, 1\)/.test(monsterAiSource),
  "怪物 AI 的兜底冷却也走按等级取档（裸 skill.cooldown 会让怪物技能配了「按等级冷却」却不生效）",
);

const adminSource = read("admin/src/pages/SkillsPage.tsx");
check(
  adminSource.includes('from "../../../server/src/common/constants/skill-cooldown"'),
  "管理端**直引**服务端常量，不自己写一份档数上限",
);
check(/SKILL_COOLDOWN_MAX_LEVELS/.test(adminSource) && /SKILL_COOLDOWN_LIMIT/.test(adminSource), "档数上限与单档限界都用常量");
check(!/max:\s*3600/.test(adminSource), "管理端没有残留裸 3600（改限界时只改一处）");
check(
  /cooldowns:\s*tierRows\.map\(\(row\) => Number\(row\.cooldown\)\)/.test(adminSource),
  "提交时带上 cooldowns（漏了就是「编辑别的字段把按等级冷却清空」）",
);
// 单值输入框必须彻底消失（#1684）：留着它就会出现「页面上还有一个冷却，改了没生效」
check(!/label="冷却（秒）"/.test(adminSource), "管理端不再有「冷却（秒）」单值输入");
check(!/label="耗蓝"/.test(adminSource), "管理端不再有「耗蓝」单值输入");

const clientSkillSource = read("client/assets/configs/skill.ts");
check(/export function cooldownSecondsOf\(/.test(clientSkillSource), "客户端有一份取档实现（悬停提示用）");
check(
  /tiers\[Math\.min\(safeLevel,\s*tiers\.length\) - 1\]/.test(clientSkillSource),
  "客户端越档取最后一档，与服务端同一式（写成 tiers[level - 1] 会展示成 undefined）",
);
check(
  !/skill\.cooldown\b/.test(clientSkillSource),
  "客户端取档不再读单值 cooldown（#1684 已下线）",
);

const hoverSource = read("client/assets/ui/helpers/parts/dialog-builder.ts");
check(
  /cooldownSecondsOf\(skill,\s*level\)/.test(hoverSource) && /const level = StorageManager\.findOnlineRole\(\)\?\.skills\[skillId\] \?\? 1/.test(hoverSource),
  "技能悬停详情按**当前等级**显示冷却（不传等级就是永远显示第 1 档）",
);

//#endregion

//#region 七、冷却不折算攻速（#1769）

// 这一组盯的是「不报错、只让数字悄悄变小」的那一类：闸门里再出现一次 `speedRate` 就说明
// 有人把「动作动画播多快」和「多久能再放一次」又搅在一起了 —— 玩家读数（客户端悬停）不变、
// 实际冷却变短，只能靠玩家报「写的 8 秒实际 2 秒」才发现
const cooldownGateBody = methodBody(guardSource, "private cooldownMsOf(");
check(
  !/speedRate/.test(cooldownGateBody),
  "冷却取秒函数**不读** speedRate（攻速只决定动作动画，不影响多久能再放）",
  (cooldownGateBody.match(/.*speedRate.*/) || ["（无）"])[0].trim(),
);
check(
  /return seconds \* 1000;/.test(cooldownGateBody),
  "冷却毫秒 = 配置秒数 × 1000（原样返回，不乘也不除）",
  (cooldownGateBody.match(/return seconds[^;]*;/) || ["（无）"])[0],
);

// 频率闸已彻底去掉（2026-12-26）：不再有令牌桶 / CAST_TOKENS_PER_SEC / rejected: "rate"，
// 出手频率完全由各技能自己的配置冷却决定，管理端可配到 0 = 不限制
const guardCode = stripComments(guardSource);
check(
  !/takeBucket|CAST_TOKENS_PER_SEC|CAST_BUCKET_CAPACITY|buckets|rejected: "rate"/.test(guardCode),
  "出手判定链已无令牌桶 / 频率闸 / rate 拒因（不设代码层速度上限）",
  (guardCode.match(/.*(takeBucket|CAST_TOKENS_PER_SEC|CAST_BUCKET_CAPACITY|rejected: "rate").*/) || ["（无）"])[0].trim(),
);
check(
  !/CAST_TOKENS_MAX_PER_SEC/.test(guardCode),
  "「1 ÷ 冷却」时代的上限常量已下线（留着会让人以为速率还跟着技能走）",
);

// 客户端那一半：兜底动作锁曾经把「每秒循环数」当秒数 → attack_normal=4 锁 5 秒，
// 而那段锁排在冷却判定之前、同动作技能共用，表现就是「所有技能都像有几秒冷却」
const roleDisplaySource = read("client/assets/ui/features/role/RoleDisplay.ts");
const attackLockBody = methodBody(roleDisplaySource, "startAttack(");
const lockLine = (attackLockBody.match(/const animationLockMs = [^;]+;/) || ["（找不到 animationLockMs）"])[0];
check(
  /1 \//.test(lockLine) && /actionFinishTimeoutMarginSeconds/.test(lockLine),
  "动作锁兜底 = `1 / 速度倍率 + 余量`（速度倍率是每秒循环数，一段动作时长就是它的倒数）",
  lockLine,
);
check(
  !/\(this\.role\.speedRate\[action\] \?\? 1\) \+ actionFinishTimeoutMarginSeconds/.test(attackLockBody),
  "兜底锁不再写成 `(速度倍率 + 余量) × 1000`（attack_normal=4 会锁 5 秒）",
);

// 动画侧的另一半：sample 是**帧率**，`sample = 帧数 × 每秒循环数` 才让整段时长 = 1/每秒循环数
const animationHelperSource = read("client/assets/ui/helpers/AnimationHelper.ts");
check(
  /createWithSpriteFrames\(spriteFrames, spriteFrames\.length \* loopRate\)/.test(animationHelperSource),
  "片段 sample = 帧数 × 每秒循环数（直接传循环数会让 6 帧动作播 6 秒）",
);
check(
  !/getFrameTime/.test(animationHelperSource),
  "`getFrameTime` 已改名 `loopRateOf`（旧名让人以为返回值是「每帧秒数」）",
);

//#endregion

console.log(`按等级冷却单测全绿（${passed} 条断言）`);
