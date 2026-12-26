/**
 * 技能编辑页的呈现纪律 + 旧版单特效下线的回潮守点（#1680 / #1691）
 *
 * 跑法：`node --experimental-strip-types tools/test-skill-editor.ts`（`make admin-test` 会带上）
 *
 * 这一份盯的是**删掉的东西会不会被抄回来**。每一条都验证过「改坏了就红」，不做纯存在性检查：
 *
 * 1. **状态技能没有伤害系数这一块**：隐藏 UI 只是一半，另一半是保存时整份清空 ——
 *    残留系数会让 `skillMaxLevelOf` 按系数档数封顶（有系数就不看状态档数），
 *    玩家花技能点升到「状态表允许的等级」之后再点就是 20036「已到顶」。
 * 2. **旧版单特效整体下线**：`skills` 的六列、DTO 五个字段、客户端的回落分支，
 *    任何一处漏删都会让「管理端看不见、库里还留着、客户端还在播」重新出现。
 * 3. **伴随特效仍是唯一口径**：别把下线做成「把整块特效区删了」—— 那是另一个方向的错。
 *    #1742 起四个槽位合并成一个「动作伴随特效」（`skills.effect_id`），客户端也只有一条播放路径。
 * 4. **释放限制只有三项，特殊效果按需勾选**（#1691）：击退 / 拉人 / 暴击 / 破防 / 连击
 *    不许再混回「释放限制」块；状态技能整段不渲染且七项提交为 0
 *    （技能只负责释放，属性在状态页配）。
 *
 * 源码断言按**函数体切片**做（不是整文件正则）：整文件里注释提到旧字段名很常见，
 * 拿它当判据会得到「注释里写了一句历史就被判红」的假 FAIL，而假 FAIL 会让人学会无视守点。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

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
  // 统一行尾（#2177）：SkillsPage.tsx 等是 CRLF，断言里的 "\n}\n" 切片会匹配 0 次导致误红。
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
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

/** 切一个 interface 的声明体（开头到顶格收尾的 `}` 之前） */
function interfaceBody(source: string, name: string): string {
  const start = source.indexOf(`interface ${name}`);
  assert.ok(start >= 0, `找不到 interface ${name}`);
  // interface 的成员缩进 2 空格，顶格 `}` 是它的结尾；内部嵌套的对象类型都更深
  const end = source.indexOf("\n}", start);
  assert.ok(end > start, `interface ${name} 没有顶格收尾`);
  return source.slice(start, end);
}

/**
 * 切一个**顶格 function**的声明体（到下一个顶格 `function ` 为止）
 *
 * `methodBody` 认的是 `\n  }` 收尾（类内方法），顶格的函数组件收尾是 `}` 顶格，
 * 用它切会切在第一个 2 空格缩进的块上 —— 对带解构参数的组件（`function X({ a, b }: {...})`）
 * 尤其容易切碎，切出来的片段少一半还照样能跑出一条「看起来通过」的假断言。
 */
function topLevelFunction(source: string, marker: string): string {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `找不到 ${marker}`);
  const rest = source.slice(start + marker.length);
  const next = rest.search(/\n(?:export )?function /);
  return next < 0 ? rest : rest.slice(0, next);
}

//#region 一、状态技能：系数表隐藏 + 保存时清空

const skillsPage = read("admin/src/pages/SkillsPage.tsx");

check(
  /\{isStatusSkill \? null : \(/.test(skillsPage),
  "伤害系数列被 isStatusSkill 包住（状态技能的等级表里只留冷却与耗蓝两列）",
);
check(
  /const isStatusSkill = form\.category === "2";/.test(skillsPage),
  "判据是分类 = 状态（\"2\"），与行为 status 由校验绑成一一对应",
);
// 系数载荷（#1691 / #1743）：提交前统一算一次，三条分支各管一类技能。
// 与冷却 / 蓝耗同源于 tierRows —— 合并成一张等级表后三条数组必然等长。
const payloadStart = skillsPage.indexOf("const coefficientPayload");
const payloadEnd = skillsPage.indexOf("const submit = async", payloadStart);
check(
  payloadStart > 0 && payloadEnd > payloadStart,
  "系数载荷在提交前统一算一次（散在各字段里就会出现「改了一处漏了另一处」）",
);
const payloadBlock = skillsPage.slice(payloadStart, payloadEnd);
check(
  /isStatusSkill\s*\n\s*\?\s*\[\]/.test(payloadBlock),
  "保存时状态技能整份清空系数（只隐藏 UI 不够：残留系数会把等级上限压在那几档）",
);
check(
  !/isStatusSkill\s*\n\s*\?\s*\[\]\s*\n\s*:\s*locked/.test(payloadBlock) &&
    /:\s*tierRows\.map\(\(row\) => \(\{ baseType: row\.baseType, baseTypeRate: Number\(row\.baseTypeRate\) \}\)\)/.test(payloadBlock),
  "基础攻击的系数也走整张等级表（不再截成 1 档，升级所需的多档倍率能提交）",
  payloadBlock,
);
check(
  /if \(!isStatusSkill\) \{\s*\n\s*if \(!row\.baseType\)/.test(skillsPage),
  "系数校验也跳过（否则改分类后会卡在「第 N 级的倍率」这种与本次改动无关的红字上）",
);

//#endregion

//#region 二、旧版单特效：管理端入口彻底不在

check(!/form\.effectOnSelf/.test(skillsPage), "编辑页不再有「特效播在自己身上」的旧勾选（#1652 的 effect_on_self）");
check(!/set\("effectOnSelf"/.test(skillsPage), "表单里也没有 effectOnSelf 的 setter");
check(!/form\.effect\b/.test(skillsPage), "编辑页不再有旧版单特效选择器（form.effect；form.effectId 是新字段，不在此列）");
check(!/SkillEffectPlacement/.test(skillsPage), "SkillEffectPlacement（#1652 的挂点工作台）已整体删除");
check(!/旧版特效（兼容存量/.test(skillsPage), "「旧版特效」折叠区不再存在（那是给迁移漏了时对照的，列已删）");
// #1964 起两栏特效是可视化关联字段：组件仍叫 EffectField，内部用 AssociationField
// （动画预览 + 服务端翻页弹窗），不再有纯文字 <select> 下拉
check(/\bEffectField\b/.test(skillsPage), "「动作伴随特效」字段组件仍在 —— 下线旧版不等于把整块特效区删掉");
check(/<AssociationField\b/.test(skillsPage), "特效两栏走可视化关联字段（AssociationField，#1964：动画预览 + 服务端翻页）");
check(!/<select[\s>]/.test(skillsPage), "技能页不再有裸 <select> 下拉（关联要可视化，纯文字背编号的下拉已下线）");
check(!/SLOT_FORM_KEYS/.test(skillsPage), "四个槽位的表单映射已删（#1742 合并成一列）");
check(!/skillEffectSlotValue/.test(read("server/src/modules/game-config/game-config.service.ts")), "服务端不再有按槽位取值的校验（只查记录存在）");

//#endregion

//#region 三、客户端：EffectManager 只有槽位一条路

const effectManager = read("client/assets/ui/core/EffectManager.ts");

check(!/playLegacy/.test(effectManager), "EffectManager 不再有 playLegacy（旧版单特效的播放实现）");
check(!/legacyScaleOf/.test(effectManager), "也没有旧版缩放的兜底函数");

const playBody = methodBody(effectManager, "static play(");
check(/const record = config\.effect;/.test(playBody), "play：只读一条伴随特效（config.effect）");
check(/if \(!record\) return;/.test(playBody), "play：没配就直接返回（只播动作，不回落任何旧字段）");
check(/caster\.getWorldPosition\(\)/.test(playBody), "play：永远贴在施法者身上（不再按目标 / 落点换宿主）");

check(!/static playAt\(/.test(effectManager), "playAt 整条下线（#1742：突进不再单播落点特效）");
check(!/HOST_SLOTS/.test(effectManager), "HOST_SLOTS（攻击 / 技能 / 目标三槽）已删");

const skillType = read("client/assets/types/skill.ts");
check(!/effectIsOnSelf\??: boolean/.test(skillType), "SkillConfig 不再声明 effectIsOnSelf");
check(!/effectOffsetX\??: number/.test(skillType), "SkillConfig 不再声明 effectOffsetX / effectOffsetY / effectScale");

const clientConfig = read("client/assets/configs/game-config.ts");
const skillSeed = interfaceBody(clientConfig, "SkillSeedLike");
check(!/effectOnSelf/.test(skillSeed), "SkillSeedLike 不再声明 effectOnSelf（旧快照多带的键也不认）");
check(!/effectOffsetX/.test(skillSeed), "SkillSeedLike 不再声明 effectOffsetX");
check(!/^\s*effect: string;/m.test(skillSeed), "SkillSeedLike 不再声明 effect（旧特效资源路径）");

//#endregion

//#region 四、服务端：六列下线、迁移删掉、DTO 不再收

const dbSource = read("server/src/database/database.service.ts");

check(!/private migrateSkillEffects\(/.test(dbSource), "旧 effect 的启动迁移已删（列没了，迁移也没意义）");
check(/this\.dropLegacyEffectColumns\(\);/.test(dbSource), "启动时确实调用了删列（只写函数不调用 = 列还在库里）");

const dropBody = methodBody(dbSource, "private dropLegacyEffectColumns(");
for (const column of ["effect", "effect_on_self", "effect_offset_x", "effect_offset_y", "effect_scale", "effect_migrated"]) {
  check(dropBody.includes(`"${column}"`), `删列清单包含 ${column}`);
}
check(!/^\s*effect_on_self\s+INTEGER/m.test(dbSource), "建表语句里不再有 effect_on_self 列（新库不该长出它）");
check(!/^\s*effect_scale\s+REAL/m.test(dbSource.split("CREATE TABLE IF NOT EXISTS statuses")[0]), "skills 建表段不再有 effect_scale");

const dtoSource = read("server/src/modules/game-config/dto/skill.dto.ts");
check(!/effectOnSelf\??:/.test(dtoSource), "SkillDto / UpdateSkillDto 不再有 effectOnSelf");
check(!/effectOffsetX\??:/.test(dtoSource), "SkillDto / UpdateSkillDto 不再有 effectOffsetX");
check(!/effect\?: string;/.test(dtoSource), "UpdateSkillDto 不再接 effect 字符串");

const runtimeCache = read("server/src/common/runtime-config-cache.ts");
check(!/effect_on_self/.test(runtimeCache), "运行时缓存的 SkillSource 不再读 effect_on_self");
check(!/^\s*effect: row\.effect,/m.test(runtimeCache), "运行时缓存不再把旧 effect 塞进技能行");

//#endregion

//#region 五、释放限制只有三项，特殊效果按需勾选（#1691）

/** 七个「这个技能做了什么」的字段：全部属于特殊效果，不属于释放限制 */
const SPECIAL_FIELDS = [
  "pushDistance",
  "pushChance",
  "critRate",
  "critDamage",
  "defIgnore",
  "secondHitRatio",
  "pullDistance",
] as const;

/** 五组特殊效果：勾选开关 → 组内字段 */
const SPECIAL_GROUPS = [
  ["push", ["pushDistance", "pushChance"]],
  ["pull", ["pullDistance"]],
  ["crit", ["critRate", "critDamage"]],
  ["defIgnore", ["defIgnore"]],
  ["secondHit", ["secondHitRatio"]],
] as const;

const releaseStart = skillsPage.indexOf("释放限制（动作锁一律跟随动画");
const releaseEnd = skillsPage.indexOf("释放前提");
check(releaseStart > 0 && releaseEnd > releaseStart, "「释放限制」与「释放前提」两块都在（顺序不能反）");
const releaseBlock = skillsPage.slice(releaseStart, releaseEnd);
for (const field of ["distance", "levelReq"]) {
  check(releaseBlock.includes(`set("${field}"`), `释放限制块里保留 ${field}`);
}
// #1749：动作锁不再是可配项 —— 释放限制块里不该再有它的输入框
check(!releaseBlock.includes("castLockMs"), "释放限制块里没有动作锁输入（#1749：全技能一律跟随动画）");
for (const field of SPECIAL_FIELDS) {
  check(!releaseBlock.includes(`set("${field}"`), `${field} 不许再出现在释放限制块里（它属于特殊效果）`);
}

const prerequisiteStart = releaseEnd;
const prerequisiteEnd = skillsPage.indexOf("特殊效果（按需勾选");
check(prerequisiteEnd > prerequisiteStart, "「释放前提」后面才是特殊效果段");
const prerequisiteBlock = skillsPage.slice(prerequisiteStart, prerequisiteEnd);
check(
  prerequisiteBlock.includes("要求有合法目标") && prerequisiteBlock.includes("可被自动战斗释放"),
  "释放前提块里是那两个复选（从释放限制块搬出来的）",
);

const statusHint = skillsPage.indexOf("状态型技能只负责释放");
check(statusHint > 0, "状态技能给了一句「只负责释放、属性在状态页配」的说明");
check(
  skillsPage.slice(Math.max(0, statusHint - 2000), statusHint).includes("{isStatusSkill ? ("),
  "整段特殊效果包在 isStatusSkill 分支里（状态技能根本看不到那五组）",
);

for (const [flag, fields] of SPECIAL_GROUPS) {
  const marker = `on={form.special.${flag}}`;
  const start = skillsPage.indexOf(marker);
  check(start > 0, `特殊效果里有「${flag}」组`);
  const end = skillsPage.indexOf("</SpecialEffectGroup>", start);
  check(end > start, `「${flag}」组按 SpecialEffectGroup 收尾`);
  const group = skillsPage.slice(start, end);
  for (const field of fields) {
    check(group.includes(`set("${field}"`), `「${flag}」组里是 ${field}`);
  }
  check(group.includes(`toggleSpecial("${flag}")`), `「${flag}」组的勾选走 toggleSpecial("${flag}")`);
}

const validationStart = skillsPage.indexOf("const numberChecks");
const validationEnd = skillsPage.indexOf("for (const message of numberChecks)");
check(validationStart > 0 && validationEnd > validationStart, "常规校验段可以切片");
const validation = skillsPage.slice(validationStart, validationEnd);
check(/if \(!isStatusSkill\) \{/.test(validation), "特殊效果的校验整段在「非状态技能」条件里");
for (const [flag, fields] of SPECIAL_GROUPS) {
  check(validation.includes(`if (form.special.${flag}) {`), `校验按「${flag}」是否勾选分岔`);
  for (const field of fields) {
    check(validation.includes(`form.${field}`), `勾了「${flag}」才校验 ${field}`);
  }
}

const submitStart = skillsPage.indexOf("const submit = async");
const submitEnd = skillsPage.indexOf("setSubmitting(false);", submitStart);
check(submitStart > 0 && submitEnd > submitStart, "提交段可以切片");
const submitBody = skillsPage.slice(submitStart, submitEnd);
// 新建技能弹窗的提交是第二个 `const submit = async`（第一个是编辑弹窗）。
// 它刻意比编辑弹窗窄：锁死项直接不渲染，但**该归一的值仍要发**（#1748）。
const createSubmitStart = skillsPage.indexOf("const submit = async", submitEnd);
const createSubmitEnd = skillsPage.indexOf("setSubmitting(false);", createSubmitStart);
check(createSubmitStart > submitEnd && createSubmitEnd > createSubmitStart, "新建弹窗的提交段可以切片");
const createSubmitBody = skillsPage.slice(createSubmitStart, createSubmitEnd);
check(
  /damageCoefficients: coefficientPayload,/.test(submitBody),
  "提交的系数就是那份载荷（与冷却 / 蓝耗同源于 tierRows，不是另外两张表各攒一份）",
);
for (const field of SPECIAL_FIELDS) {
  check(
    new RegExp(`\\b${field}: specialValue\\(form\\.special\\.`).test(submitBody),
    `${field} 提交时过 specialValue（状态技能 / 未勾选一律 0）`,
  );
}
check(
  /const specialValue = \(on: boolean, text: string\): number => \(!isStatusSkill && on \? Number\(text\) : 0\);/.test(skillsPage),
  "specialValue 的唯一判据：非状态技能 + 已勾选，否则 0（只隐藏 UI 不抹值 = 库里还留着击退）",
);
check(
  /push: \(Number\(item\.pushDistance\) \|\| 0\) > 0,/.test(skillsPage),
  "打开页面时按「配了值」决定勾选（0 = 没配，不该凭空多出五个已勾选的组）",
);
check(
  /\{on \? <div className="mt-3 grid[^>]*>\{children\}<\/div> : null\}/.test(skillsPage),
  "SpecialEffectGroup 未勾选时不渲染组内输入（看不见却还提交 = 又踩回老路）",
);

//#endregion

//#region 六、基础攻击技能：身份字段固定、等级表放开升级（#1743 / 2026-12-26）

/**
 * 勾选「基础攻击技能」后，表单里那些**本该固定**的身份字段由 `lockBasicAttack` 一次压平。
 *
 * 等级表不再压成 1 级：冷却 / 蓝耗 / 动作速度 / 伤害系数与普通技能共用同一张表，
 * 可以「加一级 / 删除」并随存档升级。服务端 `normalizeBasicAttack` 同一口径。
 */
const lockStart = skillsPage.indexOf("function lockBasicAttack");
const lockEnd = skillsPage.indexOf("\n}\n", lockStart);
check(lockStart > 0 && lockEnd > lockStart, "基础攻击的固定值收在一个函数里（别散在 JSX 的 disabled 上）");
const lockBlock = skillsPage.slice(lockStart, lockEnd);

for (const [token, label] of [
  ['category: "0"', "分类永远主动"],
  ['targetType: "1"', "目标永远单体"],
  ['behavior: "attack"', "释放行为永远单体攻击"],
  ['levelReq: "1"', "需求等级永远是 1"],
  ['requireTarget: true', "永远要求有合法目标"],
  ['canAuto: true', "永远可被自动战斗释放（#1748：普攻就是自动出手的那一发）"],
  ['statusId: ""', "永远不挂载状态"],
] as const) {
  check(lockBlock.includes(token), `基础攻击：${label}（缺了就是「管理端看不出、库里却不同」）`);
}
// 两条特效都不再被压平或清空（#1755 动作伴随 / #1752 目标伴随）：普攻也是主动技，
// 配不配特效是表现选择。这里反向钉住 —— 别把「不配特效」当成归一项抄回来
check(
  !/effectId: "0"/.test(lockBlock) && !/targetEffectId: "0"/.test(lockBlock),
  "基础攻击不再强制清空两条特效（勾一次标记不该丢掉已配的特效）",
);
// 按标签切（不能用 `[^>]*`：`onChange={(value) => …}` 里的 `>` 会让正则提前收尾，
// 那样「把 disabled 加回去」也照样判绿 —— 守点自己假绿比漏守点更糟）
const effectFieldTags: string[] = [];
for (let from = 0; ; ) {
  const start = skillsPage.indexOf("<EffectField", from);
  if (start < 0) break;
  const end = skillsPage.indexOf("/>", start);
  effectFieldTags.push(skillsPage.slice(start, end + 2));
  from = end + 2;
}
check(effectFieldTags.length >= 2, "编辑 / 新建两处技能特效字段都找得到", String(effectFieldTags.length));
check(
  // 判据是 ` disabled={`（属性名边界）：`targetDisabled` 是 #1752 的合法属性，
  // 用 includes("disabled") 会把「目标那栏置灰」误判成「整块又锁上了」
  effectFieldTags.every((tag) => !/\sdisabled=\{/.test(tag)),
  "动作伴随那栏不再接受 disabled（#1755：基础攻击也能配）",
);
check(
  !/effectId: form\.isBasicAttack \? 0 :/.test(createSubmitBody),
  "新建提交不再按基础攻击把 effectId 强制写 0",
);
check(
  /const tiers = form\.tiers\.length\s*\?\s*form\.tiers\s*:\s*\[/.test(lockBlock) &&
    /\n\s*tiers,\n/.test(lockBlock) &&
    !/tiers: \[\s*\{\s*cooldown: first\?\./.test(lockBlock),
  "基础攻击保留整张等级表（空表才补一条物攻 ×1 默认档，不再压成唯一 1 级）",
);
// 冷却 / 蓝耗 / 动作速度三格输入可编辑，且「加一级 / 删除」也不再按 locked 隐藏
const tierInputs = skillsPage.slice(
  skillsPage.indexOf('aria-label={`第 ${index + 1} 级冷却`}'),
  skillsPage.indexOf('aria-label={`第 ${index + 1} 级动作速度`}'),
);
check(
  tierInputs.includes("value={row.cooldown}") &&
    tierInputs.includes("value={row.mpCost}") &&
    !/disabled=\{locked\}/.test(tierInputs),
  "编辑弹窗：基础攻击的冷却与耗蓝可编辑（不是把两格也置灰）",
);
check(
  !skillsPage.includes("按等级配置（基础攻击固定：1 级") &&
    !/\{locked \? null : \(\s*<Button[\s\S]*?加一级/.test(skillsPage) &&
    !/\{locked \? null : \(\s*<Button[\s\S]*?删除/.test(skillsPage),
  "「基础攻击固定：1 级 / 不能加档」提示已删，加一级与删除按钮对基础攻击也开放",
);
check(
  /cooldowns: \[Number\(form\.cooldown\)\]/.test(createSubmitBody) &&
    !/cooldowns: \[form\.isBasicAttack \? 1 :/.test(createSubmitBody),
  "新建表单：基础攻击提交用户填的冷却（不再写死 1 秒）",
);
check(
  /<Field label="1 级冷却（秒）"[\s\S]*?<Input value=\{form\.cooldown\} onChange=/.test(skillsPage.slice(skillsPage.indexOf("function SkillCreateDialog"))),
  "新建表单：1 级冷却输入对基础攻击也是启用的",
);
check(
  /special: \{ push: false, pull: false, crit: false, defIgnore: false, secondHit: false \}/.test(lockBlock),
  "七项特殊效果全关（击退 / 拉人 / 暴击 / 破防 / 连击）",
);
check(
  /isBasicAttack \? lockBasicAttack\(next\) : next/.test(skillsPage),
  "打开编辑弹窗时就压平（不是等用户点到某个控件才生效）",
);
check(
  /checked=\{locked \? true : isPlaceSkill \? false : form\.canAuto\}\s+disabled=\{locked \|\| isPlaceSkill\}/.test(skillsPage),
  "「可被自动战斗释放」对基础攻击勾死为开、对区域技能勾死为关（#1748 + 2026-12-27：checked 归一 + disabled，两条缺一条都能改回去）",
);
check(
  /checked=\{locked \? true : isPlaceSkill \? false : form\.requireTarget\}\s+disabled=\{locked \|\| isPlaceSkill\}/.test(skillsPage),
  "「要求有合法目标」对区域技能勾死为关（区域恒跟随鼠标位置释放）",
);
check(
  /canAuto: form\.isBasicAttack \? true : isPlaceSkill \? false : undefined/.test(createSubmitBody),
  "新建表单：基础攻击提交 canAuto = true，区域技能提交 false（此前根本没提交这个字段，落库变 0）",
);
// 归属按配置原样（#1753）：基础攻击不按 owner 设限 —— 归属是谁就是谁。
// 客户端 `rebuildBasicAttacks` 收不收怪物行是**数据怎么配**的问题，不是管理端该拦的。
check(
  !/disabled=\{form\.owner !== "role"\}/.test(skillsPage),
  "「基础攻击」复选框不按归属禁用（#1753 已撤掉归属限制）",
);
check(
  !/if \(form\.owner !== "role"\) return;/.test(skillsPage),
  "勾选处理里没有归属守卫",
);
check(
  !/if \(owner !== "role"\) next\.isBasicAttack = false;/.test(skillsPage),
  "切换归属不清掉基础攻击标记（归属改了标记跟着走）",
);
check(
  /isBasicAttack: form\.isBasicAttack,/.test(submitBody),
  "提交时带上标记（否则勾了保存下去还是 0）",
);

// #1749：动作锁整个下线 —— 不是「基础攻击才锁」，而是全技能都不配（服务端列已删）
check(
  !skillsPage.includes("castLockMs"),
  "技能表单里彻底没有 castLockMs（动作锁一律跟随动画，不再手填）",
);

// 技能表格要能「完整区分」（#1753）：归属放开后，列表就是唯一的分辨手段 ——
// 归属 / 等级 / 特效 / 自动释放四列都得在，否则「谁在放、几级学、带不带特效、能不能挂机」
// 不一样的技能在列表里长得一模一样
for (const [token, label] of [
  ['<th className={thClass}>归属</th>', "归属"],
  ['<th className={thClass}>等级</th>', "等级需求"],
  // #2177：特效列已与音效合并显示为「特效 / 音效」，仍是同一条 effect_id 口径。
  ['<th className={thClass}>特效 / 音效</th>', "动作伴随特效（含音效）"],
  ['<th className={thClass}>自动</th>', "自动释放"],
] as const) {
  check(skillsPage.includes(token), `技能表格有「${label}」列`);
}

//#endregion

//#region 七、目标伴随特效：第二条槽位（#1752）

// 这一段的判据都是「配了会不会静默失效」：特效配错不报错、只是不播，只能靠静态钉住。
// 两栏的字段名必须一路对上（表单 → 提交 → DTO → 客户端 SkillConfig），少一环就是静默丢弃。
const targetEffectField = topLevelFunction(skillsPage, "function EffectField(");
check(!!targetEffectField, "EffectField 仍在（两栏共用同一个组件，#1957 改名）");
check(
  (targetEffectField.match(/<AssociationField\b/g) || []).length === 2,
  "两条可视化关联字段：动作伴随 + 目标伴随（不是把旧槽位删了了事）",
);
check(
  /effectAssociationLoader/.test(targetEffectField) && /resolveEffectById/.test(targetEffectField),
  "两栏共用特效候选源与当前值解析（服务端翻页 + 可视化预览，#1964）",
);
check(
  /targetValue: string/.test(targetEffectField) && /onTargetChange/.test(targetEffectField),
  "目标那栏有独立的值与 setter（两栏互不影响，可以只配一条）",
);
check(
  /disabled=\{targetDisabled\}/.test(targetEffectField),
  "目标那栏的禁用以 targetDisabled 为准（自身 / 怪物两类；基础攻击已不再整块锁，#1755）",
);

// 提交口径：禁用不等于不提交 —— 禁用的控件里残留的旧值照样会发出去，所以必须压 0
const editSubmit = methodBody(skillsPage, "const submit = async");
check(
  /targetEffectId: selfTargeted \|\| form\.owner !== "role" \? 0 :/.test(editSubmit),
  "编辑提交：自身 / 怪物技能一律压 0（禁用不禁提交 = 残留旧值照样发）",
);
check(
  /targetEffectId: selfTargeted \|\| form\.owner !== "role" \? 0 : Number\(form\.targetEffectId\)/.test(skillsPage),
  "新建提交：同一判据压 0（基础攻击不在其中 —— #1755 起两条特效都可配）",
);
check(
  (skillsPage.match(/targetDisabled=\{selfTargeted \|\| form\.owner !== "role"\}/g) || []).length === 2,
  "两处调用都把「怪物技能」算进禁用条件（服务端 400 不该等到保存才发现）",
);

// 归属 / 目标类型变了要能看见即时反馈，否则运营改完目标类型还以为目标那栏配着
check(
  /const selfTargeted = form\.targetType === "3" \|\| isStatusSkill;/.test(skillsPage) &&
    /const selfTargeted = form\.targetType === "3" \|\| stateful;/.test(skillsPage),
  "编辑与新建都按「目标类型 3 或状态技能」派生禁用条件（两处口径一致）",
);

//#endregion

//#region 八、冷却 / 蓝耗 / 伤害系数共用一张等级表

/**
 * 三条数组（cooldowns / mpCosts / damageCoefficients）在服务端本就是同一套下标口径
 * （下标 + 1 = 技能等级），此前管理端拆成两张独立表各自「加一级 / 删除」，很容易配出
 * 系数 8 档、冷却 5 档、蓝耗 11 档的错位数据。现在收成一张表、一个等级、一个上限。
 */
const levelRow = interfaceBody(skillsPage, "SkillLevelRow");
for (const col of ["cooldown: string", "mpCost: string", "actionSpeed: string", "baseType: string", "baseTypeRate: string"]) {
  check(levelRow.includes(col), `等级行包含 ${col}（五列共用同一个等级）`);
}
check(
  /actionSpeeds:\s*tierRows\.map\(\(row\) => \(row\.actionSpeed\.trim\(\) === "" \? 0 : Number\(row\.actionSpeed\)\)\)/.test(skillsPage),
  "提交时动作速度也从同一份 tierRows 派生（留空 = 0 = 继承角色基础倍率，#2389）",
);
check(
  /actionSpeed: index < actionSpeeds\.length \? String\(actionSpeeds\[index\]\) : ""/.test(skillsPage),
  "回填旧技能缺 actionSpeeds 档位时留空（留空按继承处理，不拦住保存）",
);
const formBody = interfaceBody(skillsPage, "SkillForm");
check(/tiers: SkillLevelRow\[\]/.test(formBody), "表单只有一份等级表 tiers，不再另存 coefficients");
check(!/^\s*coefficients:/m.test(formBody), "表单没有第二份系数表（两份表就会各自加档、各自删档）");

check(
  /const SKILL_LEVEL_MAX_LEVELS = Math\.min\(\s*SKILL_COOLDOWN_MAX_LEVELS,\s*SKILL_MP_COST_MAX_LEVELS,\s*SKILL_ACTION_SPEED_MAX_LEVELS,\s*SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS,\s*20,\s*\)/.test(skillsPage),
  "等级上限取五条数组上限的最小值（只按 50 档放行，加到 21 级会被服务端系数 ArrayMaxSize(20) 拒掉）",
);
const mergeBody = topLevelFunction(skillsPage, "function mergeSkillLevels(");
check(
  /Math\.max\(\s*cooldowns\.length,\s*mpCosts\.length,\s*actionSpeeds\.length,\s*upgradeLevelReqs\.length,\s*coefficients\.length,\s*\)/.test(mergeBody) &&
    /upgradeLevelReq: index < upgradeLevelReqs\.length \? String\(upgradeLevelReqs\[index\]\) : ""/.test(mergeBody) &&
    mergeBody.includes("baseType:") &&
    mergeBody.includes("baseTypeRate:"),
  "回填时五条数组拼成同一行、长度取最长（截断会静默丢掉最长的那条表最后一档）",
);
check(!/mergeSkillTiers|setCoefficient/.test(skillsPage), "旧的两表拼接与系数 setter 已彻底移除");

const levelStart = skillsPage.indexOf("按等级配置：冷却 / 蓝耗 / 动作速度 / 升级需角色等级 / 伤害系数共用同一张表");
const levelEnd = skillsPage.indexOf("<DescriptionField", levelStart);
check(levelStart > 0 && levelEnd > levelStart, "合并等级表的 UI 段可以切片");
const levelBlock = skillsPage.slice(levelStart, levelEnd);
check(
  (levelBlock.match(/>\s*加一级\s*<\/Button>/g) ?? []).length === 1,
  "全弹窗只有一个「加一级」按钮（两个按钮 = 等级又分叉成两张表）",
);
check(
  /disabled=\{form\.tiers\.length >= SKILL_LEVEL_MAX_LEVELS\}/.test(levelBlock),
  "「加一级」只按等级表长度封顶（不是各自按冷却 / 系数长度判）",
);
check(
  /cooldown: last\?\.cooldown \?\? "1"[\s\S]*mpCost: last\?\.mpCost \?\? "0"[\s\S]*baseType: last\?\.baseType \|\| "physicalAttack"[\s\S]*baseTypeRate: last\?\.baseTypeRate\?\.trim\(\) \? last\.baseTypeRate : "1"/.test(levelBlock),
  "点「加一级」一次补齐四列（复制上一行，缺省物攻 ×1），新级不会漏配成本或伤害",
);
check(
  /aria-label=\{`第 \$\{index \+ 1\} 级冷却`\}[\s\S]*aria-label=\{`第 \$\{index \+ 1\} 级耗蓝`\}[\s\S]*aria-label=\{`第 \$\{index \+ 1\} 级收益基数`\}[\s\S]*aria-label=\{`第 \$\{index \+ 1\} 级倍率`\}/.test(levelBlock),
  "同一行里依次排冷却 / 耗蓝 / 收益基数 / 倍率，共用 index + 1 这个等级",
);
check(
  (levelBlock.match(/>\s*删除\s*<\/Button>/g) ?? []).length === 1 &&
    /tiers: form\.tiers\.filter\(\(_, i\) => i !== index\)/.test(levelBlock),
  "每行只有一个删除按钮，一次删掉这一级的全部四列（不会留下三条错位数组）",
);
check(
  /\{isStatusSkill \? null : \([\s\S]*row\.baseType[\s\S]*row\.baseTypeRate/.test(levelBlock),
  "状态技能只隐藏系数两列，冷却 / 耗蓝仍在同一张等级表里",
);
check(
  levelBlock.includes("状态技能没有伤害系数：收益写在「状态配置」的等级调整表里"),
  "状态技能保留说明：为什么这一页不配伤害系数",
);
check(
  /cooldowns:\s*tierRows\.map\(\(row\) => Number\(row\.cooldown\)\)/.test(skillsPage) &&
    /mpCosts:\s*tierRows\.map\(\(row\) => Number\(row\.mpCost\)\)/.test(skillsPage) &&
    /: tierRows\.map\(\(row\) => \(\{ baseType: row\.baseType, baseTypeRate: Number\(row\.baseTypeRate\) \}\)\)/.test(skillsPage),
  "提交时三条数组全部从同一份 tierRows 派生 —— 等级数天然一致",
);

//#endregion

console.log(`技能编辑页守点全部通过（共 ${passed} 条断言）`);
