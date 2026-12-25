#!/usr/bin/env node
/**
 * 技能「按等级的动作速度」守点（#2389）
 *
 * 需求：不同技能不同动作、同一技能不同等级，动作快慢可配；配在技能配置里一处配完（后台技能编辑页
 * 等级表新增「动作速度（轮/秒）」列，落库 `skills.action_speeds` JSON 数组，下标 + 1 = 技能等级）。
 * 口径：与 `role.speedRate` 同义（每秒循环次数，4 = 0.25s 一轮）；0 / 留空 = 继承角色该动作的基础倍率；
 * 纯演出，不参与冷却 / 伤害结算。
 *
 * 实现要点：角色动画片段是按 `role.speedRate` 烘好的（同一动作多技能共用一段片段，不能改片段），
 * 出手时只设 `AnimationState.speed = 技能速度 / 基础倍率`（衣服 + 武器两层都设），下次普攻 / 继承
 * 时倍率回到 1；动作锁兜底时长与特效时长读同一个 `resolveActionRate`；远端观看靠广播帧里的技能
 * 等级 `l` 按同一份配置现算，不广播速度值。
 *
 * 守七件事：
 * 1. 纯函数真编译 `configs/animation.ts` 行为：取档（空表 / 越档 / 非法等级 / 坏档 / 夹上限）、
 *    `resolveActionRate`（技能速度优先，否则角色基础倍率，兜 1）、`actionSpeedFactor`（继承恒 1）；
 * 2. 本地出手链：`warrior.ts` 四处 `playSkillAttack` 带等级速度 → `RoleDisplay.playSkillAttack`
 *    → `startAttack` 存 `attackSpeed` 并在兜底锁用同一 `resolveActionRate`；`updateAnimationPlay`
 *    每次都把 `attackSpeed` 带给 `RoleAppearance.play`；解锁 / 死亡归零；
 * 3. `RoleAppearance`：`speedRate` 跟 `source.speedRate` 更新；`play` / `playRemoteAction` 攻击分支
 *    硬切 `play()` 之后设两层 `AnimationState.speed`；
 * 4. 特效时长：`EffectManager.play/playTarget/playTargetAt/spawn` 转发 `actionSpeed`，
 *    `actionDuration` 用 `resolveActionRate`；`SkillManager.tryCast` 取同一档并传给两条特效；
 * 5. 远端观看：`OtherPlayerManager.playActionNow` 读 `action.l` 取同一档，传给动作与两条特效；
 *    协议两处 `l?: number`、服务端四处 `recordAction` 带 `l: skillLevel`；
 * 6. 快照：`game-config.toSkillData` 映射 `actionSpeeds`（坏值补 0 保下标，缺省 `[]`）；
 * 7. 反证：取档恒 0 / 删 `RoleAppearance` 设速度 / 删 `RoleDisplay` 存 `attackSpeed` / 锁不用技能速度
 *    → 必须判红。
 *
 * 用法：node client/tools/test-skill-action-speed.cjs
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "../..");
const ASSETS = path.join(ROOT, "client/assets");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
let pass = 0;
let fail = 0;
const check = (cond, label, detail) => {
  if (cond) {
    pass += 1;
    return;
  }
  fail += 1;
  console.error(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 去注释；CRLF 先归一（守点正则不认 \r） */
function stripComments(source) {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

/** 取签名之后的第一个花括号块（按花括号配平；找不到返回空串） */
function bodyOf(source, signature) {
  const head = source.indexOf(signature);
  if (head < 0) return "";
  const open = source.indexOf("{", head + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return "";
}

//#region 一、真编译 configs/animation.ts（纯函数行为）
function findTsc() {
  const candidates = [process.env.TSC, path.join(ROOT, "client/node_modules/typescript/bin/tsc")];
  for (const root of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(root)) continue;
    for (const version of fs.readdirSync(root)) {
      const base = path.join(root, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

const SANDBOX = path.join(os.tmpdir(), "olua-skill-action-speed");
const OUT = path.join(SANDBOX, "out");
const COMPILED = path.join(OUT, "compiled/configs/animation.js");

function compileAnimation(animSource) {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const dir of ["configs", "types"]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, "configs/animation.ts"), animSource);
  fs.writeFileSync(path.join(OUT, "types/animation.ts"), read("client/assets/types/animation.ts"));
  fs.writeFileSync(
    path.join(OUT, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        noEmitOnError: false,
        outDir: "compiled",
        rootDir: ".",
        types: [],
      },
      include: ["configs/**/*.ts", "types/**/*.ts"],
    }),
  );
  const tsc = findTsc();
  if (!tsc) throw new Error("找不到 tsc（用 TSC=/path/to/tsc 指定）");
  const res = spawnSync(process.execPath, [tsc, "-p", path.join(OUT, "tsconfig.json")], { encoding: "utf8" });
  if (!fs.existsSync(COMPILED)) throw new Error(`编译失败：${res.stdout}\n${res.stderr}`);
  delete require.cache[require.resolve(COMPILED)];
  return require(COMPILED);
}

/** 纯函数行为判据；返回不满足项（空数组 = 全绿） */
function pureProblems(anim) {
  const problems = [];
  const expect = (actual, expected, label) => {
    if (actual !== expected) problems.push(`${label}（实际：${JSON.stringify(actual)}）`);
  };
  const { skillActionSpeedOf, resolveActionRate, actionSpeedFactor, MAX_SKILL_ACTION_SPEED } = anim;

  expect(MAX_SKILL_ACTION_SPEED, 20, "MAX_SKILL_ACTION_SPEED 应为 20");
  // 取档
  expect(skillActionSpeedOf({ actionSpeeds: [] }, 1), 0, "空表 → 0（继承）");
  expect(skillActionSpeedOf({}, 1), 0, "没有 actionSpeeds → 0（旧快照/旧配置）");
  expect(skillActionSpeedOf(null, 1), 0, "skill 为 null 不抛错 → 0");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, 1), 4, "第 1 级取第 1 档");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, 2), 6, "第 2 级取第 2 档");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, 9), 8, "等级超出取最后一档");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, 0), 4, "等级 0 按 1 级");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, -5), 4, "负等级按 1 级");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, Number.NaN), 4, "NaN 等级按 1 级");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 6, 8] }, 2.9), 6, "小数等级向下取整");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 0, 8] }, 2), 0, "该级 0 = 继承");
  expect(skillActionSpeedOf({ actionSpeeds: [4, -3, 8] }, 2), 0, "负数脏值 → 0（继承）");
  expect(skillActionSpeedOf({ actionSpeeds: [4, Number.NaN, 8] }, 2), 0, "NaN 脏档 → 0（继承）");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 999, 8] }, 2), 20, "超过上限夹到 20");
  expect(skillActionSpeedOf({ actionSpeeds: [4, 20, 8] }, 2), 20, "上限 20 本身合法");

  // 本次出手的有效速率 / 片段倍率
  expect(resolveActionRate(6, 4), 6, "配了技能速度就用技能速度");
  expect(resolveActionRate(0, 4), 4, "技能速度 0 → 角色该动作基础倍率");
  expect(resolveActionRate(undefined, 4), 4, "未传技能速度 → 基础倍率");
  expect(resolveActionRate(0, 0), 1, "两边都无效 → 1");
  expect(resolveActionRate(0, undefined), 1, "基础倍率缺失 → 1");
  expect(resolveActionRate(0, -2), 1, "负基础倍率 → 1");
  expect(resolveActionRate(Number.NaN, 4), 4, "NaN 技能速度 → 基础倍率");

  expect(actionSpeedFactor(0, 4), 1, "继承基础倍率时倍率恒 1（不改烘焙片段）");
  expect(actionSpeedFactor(6, 4), 1.5, "6 轮/秒 ÷ 基础 4 轮/秒 = 1.5 倍速");
  expect(actionSpeedFactor(2, 4), 0.5, "2 轮/秒 ÷ 4 = 0.5 倍速");
  expect(actionSpeedFactor(4, 4), 1, "与基础相同 → 1");
  expect(actionSpeedFactor(0, undefined), 1, "基础倍率缺失 → 1");
  return problems;
}

const animSource = read("client/assets/configs/animation.ts");
const realAnim = compileAnimation(animSource);
const pureHits = pureProblems(realAnim);
check(pureHits.length === 0, "animation.ts 纯函数行为（取档 / 有效速率 / 片段倍率）", pureHits.join("；"));
//#endregion

//#region 二、接线判据
function audit(sources) {
  const problems = [];

  // ——① warrior.ts：四处出手都带本等级的技能速度 ——
  const warrior = stripComments(sources.warrior);
  const castCalls = warrior.match(/playSkillAttack\([^;]*\);/g) ?? [];
  if (castCalls.length === 0) problems.push("warrior.ts 找不到 playSkillAttack 调用");
  else {
    const withSpeed = castCalls.filter((call) => /skillActionSpeedOf\(config,\s*context\.level\)/.test(call));
    if (withSpeed.length !== castCalls.length) {
      problems.push(`warrior.ts 有 ${castCalls.length - withSpeed.length} 处出手没带本等级的动作速度`);
    }
  }
  if (!/import\s*\{[^}]*\bskillActionSpeedOf\b[^}]*\}\s*from\s*["']\.\.\/configs\/animation["']/.test(warrior)) {
    problems.push("warrior.ts 没从 configs/animation 引入 skillActionSpeedOf");
  }

  // ——② RoleDisplay：存 attackSpeed、播动画带出去、兜底锁同源、解锁/死亡归零 ——
  const display = stripComments(sources.roleDisplay);
  if (!/import\s*\{[^}]*\bresolveActionRate\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/\.\.\/configs\/animation["']/.test(display)) {
    problems.push("RoleDisplay 没从 configs/animation 引入 resolveActionRate");
  }
  const startBody = bodyOf(display, "startAttack(action: ACTION, direction: DIRECTION, onComplete: () => void, actionSpeed = 0)");
  if (!startBody) problems.push("找不到 RoleDisplay.startAttack(action, direction, onComplete, actionSpeed = 0)");
  else {
    const setAt = startBody.indexOf("this.attackSpeed = actionSpeed;");
    const playAt = startBody.indexOf("this.updateAnimationPlay();");
    if (setAt < 0) problems.push("RoleDisplay.startAttack 没存 this.attackSpeed = actionSpeed（重播时会把上次的速度带进来）");
    else if (playAt >= 0 && setAt > playAt) problems.push("RoleDisplay.startAttack 在 updateAnimationPlay 之后才存 attackSpeed（本次出手还是旧速度）");
    if (!/const rate = resolveActionRate\(actionSpeed, speedSettings\.roleSpeedRate\[action\]\)/.test(startBody)) {
      problems.push("RoleDisplay.startAttack 兜底锁没用 resolveActionRate(actionSpeed, speedSettings.roleSpeedRate[action])（动作播得快、锁却还按基础时长，或反过来）");
    }
    if (!/import \{ speedSettings \} from "\.\.\/\.\.\/\.\.\/configs\/speed";/.test(display)) {
      problems.push("RoleDisplay 没从 configs/speed 引入 speedSettings（#2391 动作基础倍率移到全局配置）");
    }
    if (!/const animationLockMs = \(1 \/ rate \+ actionFinishTimeoutMarginSeconds\) \* 1000;/.test(startBody)) {
      problems.push("RoleDisplay.startAttack 兜底锁公式不是 (1 / rate + 余量) × 1000");
    }
  }
  const updatePlayBody = bodyOf(display, "private updateAnimationPlay()");
  if (!updatePlayBody) problems.push("找不到 RoleDisplay.updateAnimationPlay");
  else if (!/this\.appearance\.play\(this\.action, this\.direction, this\.attackSpeed\)/.test(updatePlayBody)) {
    problems.push("RoleDisplay.updateAnimationPlay 没把 attackSpeed 带给 RoleAppearance.play");
  }
  const finishBody = bodyOf(display, "private onAttackFinished()");
  if (!/this\.attackSpeed = 0;/.test(finishBody)) problems.push("RoleDisplay.onAttackFinished 没把 attackSpeed 归零（下次继承的出手会沿用上个技能的速度）");
  const dieBody = bodyOf(display, "die()");
  if (!/this\.attackSpeed = 0;/.test(dieBody)) problems.push("RoleDisplay.die 没把 attackSpeed 归零");
  const playSkillBody = bodyOf(display, "playSkillAttack(action: ACTION, direction: DIRECTION, actionSpeed = 0)");
  if (!/return this\.startAttack\(action, direction, \(\) => \{\}, actionSpeed\);/.test(playSkillBody)) {
    problems.push("RoleDisplay.playSkillAttack 没把 actionSpeed 透传给 startAttack");
  }

  // ——③ RoleAppearance：两层 AnimationState.speed 按 技能速度/基础倍率 设 ——
  const appearance = stripComments(sources.appearance);
  if (!/import\s*\{[^}]*\bactionSpeedFactor\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/\.\.\/configs\/animation["']/.test(appearance)) {
    problems.push("RoleAppearance 没从 configs/animation 引入 actionSpeedFactor");
  }
  // #2391：动作基础倍率改为全局 speed_settings（configs/speed），组件不再自存 speedRate / 不收 source.speedRate
  if (!/import \{ speedSettings \} from "\.\.\/\.\.\/\.\.\/configs\/speed";/.test(appearance)) {
    problems.push("RoleAppearance 没从 configs/speed 引入 speedSettings（倍率要除以全局基础倍率）");
  }
  if (/private speedRate|this\.speedRate|source\.speedRate/.test(appearance)) {
    problems.push("RoleAppearance 还留着本地 speedRate / source.speedRate（#2391 动作基础倍率只在全局 speed_settings 一份）");
  }
  if (!/AnimationHelper\.clipsReady\(src, "role", speedSettings\.roleSpeedRate\)/.test(appearance)) {
    problems.push("RoleAppearance 装载动画没按全局 speedSettings.roleSpeedRate 烘焙片段");
  }
  const EXPECT_CALL = "this.applyActionSpeed(animationName, actionSpeedFactor(actionSpeed, speedSettings.roleSpeedRate[action]));";
  const playBody = bodyOf(appearance, "play(action: ACTION, direction: DIRECTION, actionSpeed = 0)");
  if (!playBody) problems.push("找不到 RoleAppearance.play(action, direction, actionSpeed = 0)");
  else if (!playBody.includes(EXPECT_CALL)) problems.push("RoleAppearance.play 攻击分支没设动作速度");
  const remoteBody = bodyOf(appearance, "playRemoteAction(action: ACTION, direction: DIRECTION, actionSpeed = 0)");
  if (!remoteBody) problems.push("找不到 RoleAppearance.playRemoteAction(action, direction, actionSpeed = 0)");
  else if (!remoteBody.includes(EXPECT_CALL)) problems.push("RoleAppearance.playRemoteAction 攻击分支没设动作速度（远端看到的速度与本机不一致）");
  const applyBody = bodyOf(appearance, "private applyActionSpeed(animationName: string, factor: number)");
  if (!applyBody) problems.push("找不到 RoleAppearance.applyActionSpeed");
  else {
    if (!/\[this\.clothAnimate, this\.weaponAnimate\]/.test(applyBody)) problems.push("RoleAppearance.applyActionSpeed 没同时设衣服与武器两层（错拍）");
    if (!/animate\?\.getState\(animationName\)/.test(applyBody)) problems.push("RoleAppearance.applyActionSpeed 没按状态名取 getState(animationName)");
    if (!/state\.speed = factor;/.test(applyBody)) problems.push("RoleAppearance.applyActionSpeed 没写 state.speed = factor");
  }

  // ——④ 特效时长同源 ——
  const effect = stripComments(sources.effectManager);
  if (!/import\s*\{[^}]*\bresolveActionRate\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/configs\/animation["']/.test(effect)) {
    problems.push("EffectManager 没从 configs/animation 引入 resolveActionRate");
  }
  const effectPlay = bodyOf(effect, "static play(");
  if (!/this\.spawn\(record, caster\.getWorldPosition\(\), role, config, direction, actionSpeed\)/.test(effectPlay)) {
    problems.push("EffectManager.play 没把 actionSpeed 传给 spawn");
  }
  const effectTarget = bodyOf(effect, "static playTarget(config: EffectPlayableConfig, context: SkillContext, actionSpeed = 0)");
  if (!/this\.playTargetAt\(config, position, context\.role, actionSpeed\)/.test(effectTarget)) {
    problems.push("EffectManager.playTarget 没把 actionSpeed 传给 playTargetAt");
  }
  const effectTargetAt = bodyOf(effect, "static playTargetAt(config: EffectPlayableConfig, position: Vec3, role: SkillEffectActor, actionSpeed = 0)");
  if (!/this\.spawn\(record, position, role, config, DIRECTION\.DOWN, actionSpeed\)/.test(effectTargetAt)) {
    problems.push("EffectManager.playTargetAt 没把 actionSpeed 传给 spawn");
  }
  const effectSpawn = bodyOf(effect, "private static spawn(");
  if (!/const actionSeconds = this\.actionDuration\(role, config, actionSpeed\);/.test(effectSpawn)) {
    problems.push("EffectManager.spawn 没把 actionSpeed 传给 actionDuration");
  }
  const durationBody = bodyOf(effect, "private static actionDuration(role: SkillEffectActor, config: EffectPlayableConfig, actionSpeed = 0)");
  if (!/return 1 \/ resolveActionRate\(actionSpeed, role\.speedRate\[config\.action\]\);/.test(durationBody)) {
    problems.push("EffectManager.actionDuration 没用 resolveActionRate(actionSpeed, role.speedRate[config.action])（动作配了 ×2 但特效停留时长还是旧节奏）");
  }

  // ——⑤ 技能管理器 + 远端观看 ——
  const manager = stripComments(sources.skillManager);
  const castBody = bodyOf(manager, "private static tryCast(");
  const speedDecl = "const actionSpeed = skillActionSpeedOf(config, level);";
  const declAt = castBody.indexOf(speedDecl);
  if (declAt < 0) problems.push("SkillManager.tryCast 没按技能等级取 actionSpeed");
  else {
    const cooldownAt = castBody.indexOf("if (this.inCooldown(skillId))");
    if (cooldownAt >= 0 && declAt > cooldownAt) problems.push("SkillManager.tryCast 取动作速度在冷却判定之后（冷却拦截时白算，且应紧跟等级读取）");
  }
  if (!/EffectManager\.play\(config, context\.caster\.node, context\.role, context\.caster\.facing, actionSpeed\)/.test(castBody)) {
    problems.push("SkillManager.tryCast 没把 actionSpeed 传给动作特效");
  }
  if (!/EffectManager\.playTarget\(config, castContext, actionSpeed\)/.test(castBody)) {
    problems.push("SkillManager.tryCast 没把 actionSpeed 传给目标特效");
  }

  const other = stripComments(sources.otherPlayerManager);
  const nowBody = bodyOf(other, "private static playActionNow(");
  if (!/const actionSpeed = action\.l && action\.l >= 1 \? skillActionSpeedOf\(config, action\.l\) : 0;/.test(nowBody)) {
    problems.push("OtherPlayerManager.playActionNow 没按广播帧 action.l 取动作速度");
  }
  if (!/view\.appearance\.playRemoteAction\(config\.action, direction, actionSpeed\)/.test(nowBody)) {
    problems.push("OtherPlayerManager.playActionNow 没把 actionSpeed 传给 playRemoteAction");
  }
  if (!/EffectManager\.play\(config, view\.node, actor, direction, actionSpeed\)/.test(nowBody)) {
    problems.push("OtherPlayerManager.playActionNow 没把 actionSpeed 传给动作特效");
  }
  if (!/EffectManager\.playTargetAt\(config, point, actor, actionSpeed\)/.test(nowBody)) {
    problems.push("OtherPlayerManager.playActionNow 没把 actionSpeed 传给目标特效");
  }

  // ——⑥ 协议 + 服务端广播 ——
  for (const [file, typeName, source] of [
    ["server/src/modules/realtime/realtime.protocol.ts", "RealtimePlayerAction", sources.protocol],
    ["client/assets/ui/utils/net/CombatChannel.ts", "PlayerActionEntry", sources.combatChannel],
  ]) {
    const body = bodyOf(stripComments(source), `interface ${typeName} {`);
    if (!body) problems.push(`${file} 找不到 interface ${typeName}`);
    else if (!/\bl\?: number;/.test(body)) problems.push(`${typeName} 缺技能等级字段 l?: number（远端不知道按哪一级算速度）`);
  }
  const settlement = stripComments(sources.settlement);
  const recordCalls = settlement.match(/recordAction\([\s\S]*?\}\);/g) ?? [];
  if (recordCalls.length !== 4) problems.push(`combat-settlement 应有 4 处 recordAction，实际 ${recordCalls.length} 处`);
  const missingLevel = recordCalls.filter((call) => !/\bl:\s*skillLevel\b/.test(call));
  if (missingLevel.length > 0) problems.push(`combat-settlement 有 ${missingLevel.length} 处 recordAction 没带 l: skillLevel`);
  if (!/const skillLevel = readSkillLevel\(role\.data, cast\.skillId\);/.test(settlement)) {
    problems.push("combat-settlement 没按 cast.skillId 读技能等级（广播的 l 口径要同源）");
  }

  // ——⑦ 客户端快照映射 ——
  const gameConfig = stripComments(sources.gameConfig);
  if (!/actionSpeeds\?: number\[\];/.test(gameConfig)) problems.push("game-config SkillSeedLike 没声明 actionSpeeds?: number[]");
  if (!/actionSpeeds: Array\.isArray\(row\.actionSpeeds\)/.test(gameConfig)) problems.push("game-config toSkillData 没映射 actionSpeeds");
  if (!/return Number\.isFinite\(speed\) && speed > 0 \? speed : 0;/.test(gameConfig)) {
    problems.push("game-config toSkillData 对 actionSpeeds 的坏值没补 0 保下标");
  }
  const skillTypes = stripComments(sources.skillTypes);
  if (!/actionSpeeds: number\[\];/.test(skillTypes)) problems.push("types/skill.ts SkillConfig 没声明 actionSpeeds: number[]");
  if (!/playSkillAttack\(action: ACTION, direction: DIRECTION, actionSpeed\?: number\): boolean;/.test(skillTypes)) {
    problems.push("types/skill.ts SkillCaster.playSkillAttack 没加可选 actionSpeed 参数");
  }

  return problems;
}

const sources = {
  warrior: read("client/assets/skills/warrior.ts"),
  roleDisplay: read("client/assets/ui/components/role/RoleDisplay.ts"),
  appearance: read("client/assets/ui/components/role/RoleAppearance.ts"),
  effectManager: read("client/assets/ui/core/EffectManager.ts"),
  skillManager: read("client/assets/ui/core/SkillManager.ts"),
  otherPlayerManager: read("client/assets/ui/core/OtherPlayerManager.ts"),
  protocol: read("server/src/modules/realtime/realtime.protocol.ts"),
  combatChannel: read("client/assets/ui/utils/net/CombatChannel.ts"),
  settlement: read("server/src/modules/realtime/combat-settlement.service.ts"),
  gameConfig: read("client/assets/configs/game-config.ts"),
  skillTypes: read("client/assets/types/skill.ts"),
};
//#endregion

console.log("技能按等级动作速度（#2389）");
const hits = audit(sources);
const groups = [
  ["warrior.ts", "warrior.ts 四处出手都带本等级动作速度"],
  ["RoleDisplay", "RoleDisplay 存取 attackSpeed / 兜底锁同源 / 解锁与死亡归零"],
  ["RoleAppearance", "RoleAppearance 按 技能速度÷基础倍率 设衣服+武器两层状态倍率"],
  ["EffectManager", "特效时长读同一 resolveActionRate"],
  ["SkillManager", "tryCast 取档并传给两条特效"],
  ["OtherPlayerManager", "远端观看按广播等级取同一档"],
  ["protocol", "广播帧带技能等级 l / 服务端四处 recordAction 同源"],
  ["CombatChannel", "广播帧带技能等级 l / 服务端四处 recordAction 同源"],
  ["settlement", "广播帧带技能等级 l / 服务端四处 recordAction 同源"],
  ["game-config", "客户端快照映射 actionSpeeds"],
  ["skill.ts", "SkillConfig / SkillCaster 声明"],
];
for (const [keyword, label] of groups) {
  const hit = hits.filter((item) => item.includes(keyword));
  check(hit.length === 0, label, hit.join("；"));
}
const others = hits.filter((item) => !groups.some(([keyword]) => item.includes(keyword)));
check(others.length === 0, "其它接线判据", others.join("；"));

console.log("— 反证（判据必须判红）—");
{
  // A：取档恒 0（等于技能动作速度配置完全失效）
  const mutated = animSource.replace("return Math.min(value, MAX_SKILL_ACTION_SPEED);", "return 0;");
  const broken = pureProblems(compileAnimation(mutated));
  check(broken.length > 0, "反向：取档恒 0 → 判红", broken.join("；") || "居然全绿");
  compileAnimation(animSource); // 复原编译产物，不污染后续
}
{
  // B：删掉 RoleAppearance 设速度（相当于只在配置里存着、播动画时不生效）
  const applySpeedCall = "this.applyActionSpeed(animationName, actionSpeedFactor(actionSpeed, speedSettings.roleSpeedRate[action]));";
  const mutated = stripComments(sources.appearance).split(applySpeedCall).join("");
  const mutatedProblems = audit({ ...sources, appearance: mutated });
  check(
    mutatedProblems.some((item) => item.includes("RoleAppearance")),
    "反向：删除 applyActionSpeed 调用 → 判红",
    mutatedProblems.join("；") || "居然全绿",
  );
}
{
  // C：startAttack 不存 attackSpeed（重播与兜底锁拿不到本次速度）
  const mutated = stripComments(sources.roleDisplay).replace("this.attackSpeed = actionSpeed;", "");
  const mutatedProblems = audit({ ...sources, roleDisplay: mutated });
  check(
    mutatedProblems.some((item) => item.includes("RoleDisplay.startAttack 没存")),
    "反向：删除攻击前存 attackSpeed → 判红",
    mutatedProblems.join("；") || "居然全绿",
  );
}
{
  // D：兜底锁不用技能速度（动作播 ×2，锁还是基础时长）
  const mutated = stripComments(sources.roleDisplay).replace(
    "const rate = resolveActionRate(actionSpeed, speedSettings.roleSpeedRate[action]);",
    "const rate = speedSettings.roleSpeedRate[action];",
  );
  const mutatedProblems = audit({ ...sources, roleDisplay: mutated });
  check(
    mutatedProblems.some((item) => item.includes("RoleDisplay.startAttack 兜底锁没用 resolveActionRate")),
    "反向：兜底锁不走技能速度 → 判红",
    mutatedProblems.join("；") || "居然全绿",
  );
}

console.log("");
if (fail === 0) {
  console.log(`技能按等级动作速度：全部通过（${pass} 项）`);
} else {
  console.log(`技能按等级动作速度：${fail} 项不通过`);
  process.exitCode = 1;
}
