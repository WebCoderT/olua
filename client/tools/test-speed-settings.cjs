#!/usr/bin/env node
/**
 * 动作速度 / 移动速度客户端配置（#2391，`configs/speed.ts`）单测
 *
 * 盯的是「客户端把速度配置读对、没本地兜底副本」：
 * 1. 真编译 `configs/speed.ts` 测行为：初始全 0（#724 无本地出厂值）；`applySpeedSettings`
 *    原地覆写（对象引用恒定）、只认有限正数（坏值保留当前）、缺字段不波及；
 * 2. 快照契约的形状校验 `collectSpeedSettingsProblems`：合法 = 空、缺动作 / 越界 / 非数 / 非对象逐项点名；
 * 3. 两端常量同值：6 个上下限数值与角色 11 键 / 怪物 5 键顺序分别 == 服务端
 *    `common/constants/role-actions.ts` / `monster-actions.ts`（经 `speed-settings.ts` 派生）；
 *    中文名由快照 `roleActionLabels` / `monsterActionLabels` 下发，客户端不写死；
 * 4. 消费点接线：`applyConfigSnapshot` 先校验再落 `applySpeedSettings`（且在怪物表现合成前）；
 *    怪物兜底读 `speedSettings.monsterSpeedRate`；`Role` 的 `speedRate` 是读全局配置的 getter；
 *    `RoleDisplay` / `RoleAppearance` / `AutoBattle` / `OtherPlayerManager` 全部改读 `speedSettings`；
 *    本地旧表 `defaultRoleSpeedRate` / `monsterDefaultSpeedRate` 与互见帧 `sr` 均已清除。
 *
 * 用法：TSC=<tsc> node client/tools/test-speed-settings.cjs（make client-test 自动设 TSC）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8").replace(/\r\n/g, "\n");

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

function stripComments(source) {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function findTsc() {
  const candidates = [process.env.TSC, path.join(REPO_ROOT, "admin/node_modules/typescript/bin/tsc")];
  for (const root of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(root)) continue;
    for (const version of fs.readdirSync(root)) {
      const base = path.join(root, version, "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin");
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

const SANDBOX = path.join(os.tmpdir(), "olua-speed-settings");
const OUT = path.join(SANDBOX, "out");
const COMPILED = path.join(OUT, "compiled/configs/speed.js");

function compileSpeed(speedSource) {
  fs.rmSync(OUT, { recursive: true, force: true });
  for (const dir of ["configs", "types"]) fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, "configs/speed.ts"), speedSource);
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

/** 角色 / 怪物两套键集（唯一权威：服务端 role-actions.ts / monster-actions.ts） */
const ROLE_ACTIONS = ["stand", "walk", "run", "other", "attack_crit", "attack_normal", "attack_jump", "attack_remote", "crouch", "injured", "die"];
const MONSTER_ACTIONS = ["stand", "walk", "attack", "injured", "die"];

const rateOf = (keys, value) => Object.fromEntries(keys.map((key) => [key, value]));
const roleRate = (value) => rateOf(ROLE_ACTIONS, value);
const monsterRate = (value) => rateOf(MONSTER_ACTIONS, value);

/** 纯函数行为判据；返回不满足项（空数组 = 全绿） */
function pureProblems(speed) {
  const problems = [];
  const expect = (actual, expected, label) => {
    if (actual !== expected) problems.push(`${label}（实际：${JSON.stringify(actual)}）`);
  };
  const { speedSettings, applySpeedSettings, collectSpeedSettingsProblems } = speed;

  //—— 初始全 0（没有本地出厂值）——
  expect(speedSettings.walkSpeed, 0, "初始 walkSpeed 应为 0（快照没到）");
  expect(speedSettings.runSpeed, 0, "初始 runSpeed 应为 0");
  for (const action of ROLE_ACTIONS) expect(speedSettings.roleSpeedRate[action], 0, `初始 roleSpeedRate.${action} 应为 0`);
  for (const action of MONSTER_ACTIONS) expect(speedSettings.monsterSpeedRate[action], 0, `初始 monsterSpeedRate.${action} 应为 0`);
  expect(Object.keys(speedSettings.roleActionLabels).length, 0, "初始 roleActionLabels 应为空（客户端不写中文名）");
  expect(Object.keys(speedSettings.monsterActionLabels).length, 0, "初始 monsterActionLabels 应为空（客户端不写中文名）");
  expect(speed.ROLE_ACTION_KEYS.join(","), ROLE_ACTIONS.join(","), "ROLE_ACTION_KEYS 应 11 键同序");
  expect(speed.MONSTER_ACTION_KEYS.join(","), MONSTER_ACTIONS.join(","), "MONSTER_ACTION_KEYS 应 5 键同序");

  //—— 正常覆写 + 引用恒定 ——
  const ref = speedSettings;
  applySpeedSettings({
    roleSpeedRate: roleRate(2),
    monsterSpeedRate: monsterRate(3),
    roleActionLabels: { stand: "站立", attack_remote: "远程攻击" },
    monsterActionLabels: { stand: "待机", attack: "攻击" },
    walkSpeed: 64,
    runSpeed: 128,
  });
  expect(speedSettings === ref, true, "applySpeedSettings 必须原地改字段（消费方持有引用）");
  expect(speedSettings.roleSpeedRate.attack_crit, 2, "roleSpeedRate 覆写生效");
  expect(speedSettings.roleSpeedRate.attack, undefined, "角色倍率表不含怪物专用 attack");
  expect(speedSettings.monsterSpeedRate.attack, 3, "monsterSpeedRate 覆写生效");
  expect(speedSettings.monsterSpeedRate.run, undefined, "怪物倍率表不含角色专用 run");
  expect(speedSettings.roleActionLabels.attack_remote, "远程攻击", "角色中文名由快照下发");
  expect(speedSettings.monsterActionLabels.stand, "待机", "怪物中文名由快照下发（与角色不同）");
  expect(speedSettings.walkSpeed, 64, "walkSpeed 覆写生效");
  expect(speedSettings.runSpeed, 128, "runSpeed 覆写生效");

  //—— 坏值保留当前值（不把倍率 / 速度洗成 0 / NaN）——
  applySpeedSettings({
    roleSpeedRate: { ...roleRate(2), stand: Number.NaN, walk: -1, run: 0, other: "abc" },
    monsterSpeedRate: { ...monsterRate(3), die: 0 },
    roleActionLabels: { stand: "", attack_remote: 123 },
    walkSpeed: -10,
    runSpeed: 0,
  });
  expect(speedSettings.roleSpeedRate.stand, 2, "NaN 动作倍率保留旧值");
  expect(speedSettings.roleSpeedRate.walk, 2, "负动作倍率保留旧值");
  expect(speedSettings.roleSpeedRate.run, 2, "0 动作倍率保留旧值");
  expect(speedSettings.roleSpeedRate.other, 2, "非数动作倍率保留旧值");
  expect(speedSettings.monsterSpeedRate.die, 3, "怪物 0 倍率保留旧值");
  expect(speedSettings.roleActionLabels.stand, "站立", "空 / 非字符串中文名保留旧值");
  expect(speedSettings.roleActionLabels.attack_remote, "远程攻击", "非字符串中文名保留旧值");
  expect(speedSettings.walkSpeed, 64, "负走速保留旧值");
  expect(speedSettings.runSpeed, 128, "0 跑速保留旧值");

  //—— 缺字段只动给出的键；非对象不抛 ——
  applySpeedSettings({ roleSpeedRate: { ...roleRate(2), stand: 5 } });
  expect(speedSettings.roleSpeedRate.stand, 5, "只改给出的动作键");
  expect(speedSettings.monsterSpeedRate.attack, 3, "没给的怪物表不动");
  expect(speedSettings.walkSpeed, 64, "没给的走速不动");
  applySpeedSettings(null);
  applySpeedSettings(undefined);
  applySpeedSettings("坏数据");
  expect(speedSettings.walkSpeed, 64, "非对象输入不抛且不改值");

  //—— 快照契约形状校验 ——
  const good = { roleSpeedRate: roleRate(1), monsterSpeedRate: monsterRate(2), walkSpeed: 64, runSpeed: 128 };
  const goodList = [];
  collectSpeedSettingsProblems(good, goodList);
  expect(goodList.length, 0, "合法 speedSettings → 无问题");
  const run = (mutate) => {
    const list = [];
    collectSpeedSettingsProblems({ ...good, ...mutate }, list);
    return list;
  };
  expect(
    run({ roleSpeedRate: { ...roleRate(1), attack_normal: undefined } }).some((item) => item.reason.includes("attack_normal")),
    true,
    "角色缺动作键 → 点名 attack_normal（丢键会没有动作倍率）",
  );
  expect(
    run({ roleSpeedRate: { ...roleRate(1), attack_crit: 0.05 } }).some((item) => item.reason.includes("attack_crit")),
    true,
    "角色动作倍率 0.05 → 低于下限 0.1",
  );
  expect(
    run({ monsterSpeedRate: { ...monsterRate(2), die: 21 } }).some((item) => item.reason.includes("die")),
    true,
    "怪物倍率 21 → 超上限 20",
  );
  expect(
    run({ monsterSpeedRate: monsterRate(1) }).some((item) => item.reason.includes("monsterSpeedRate")),
    false,
    "怪物 5 键齐全 → 不误报角色专用键",
  );
  expect(
    run({ walkSpeed: 10 }).some((item) => item.reason.includes("walkSpeed")),
    true,
    "走速 10 → 低于下限 20",
  );
  expect(
    run({ runSpeed: 401 }).some((item) => item.reason.includes("runSpeed")),
    true,
    "跑速 401 → 超上限 400",
  );
  expect(
    run({ runSpeed: "128" }).some((item) => item.reason.includes("runSpeed")),
    true,
    "跑速字符串 → 不是数字（契约层只认 number）",
  );
  expect(
    run({ roleSpeedRate: null }).some((item) => item.reason.includes("roleSpeedRate")),
    true,
    "roleSpeedRate 非对象 → 报不是对象",
  );

  return problems;
}

/** 结构判据（可变异，供反证复用） */
function audit(sources) {
  const problems = [];
  const need = (label, ok) => {
    if (!ok) problems.push(label);
  };
  const gameConfig = stripComments(sources.gameConfig);
  const applySnapshot = stripComments(sources.applySnapshot);

  need("SNAPSHOT_SECTIONS 列了 speedSettings（object）", /\{ key: "speedSettings", label: "[^"]+", kind: "object" \}/.test(sources.gameConfig));
  need("checkSnapshotContract 调 collectSpeedSettingsProblems", /if \(spec\.key === "speedSettings"\) collectSpeedSettingsProblems\(/.test(gameConfig));
  need("applyMonsterPresentation 用 speedSettings.monsterSpeedRate 兜底 + 逐怪覆盖优先", /speedRate: \{ \.\.\.speedSettings\.monsterSpeedRate, \.\.\.\(row\.speedRate \?\? \{\}\) \}/.test(gameConfig));
  need("game-config 不再有本地怪物默认倍率表 monsterDefaultSpeedRate", !/\bmonsterDefaultSpeedRate\b/.test(gameConfig));
  need("apply-snapshot 从 ./speed 引入 applySpeedSettings", /import \{ applySpeedSettings \} from "\.\/speed";/.test(applySnapshot));
  const applyAt = applySnapshot.indexOf("applySpeedSettings(snapshot.speedSettings);");
  const contentAt = applySnapshot.indexOf("applyContentSnapshot(snapshot);");
  need("applyConfigSnapshot 先 applySpeedSettings 再 applyContentSnapshot", applyAt >= 0 && contentAt >= 0 && applyAt < contentAt);
  const contractAt = applySnapshot.indexOf("checkSnapshotContract(snapshot)");
  need("applyConfigSnapshot 第一段校验后才落 speedSettings", contractAt >= 0 && applyAt > contractAt);

  need("configs/role.ts 不再有 defaultRoleSpeedRate（本地速度表移除）", !/defaultRoleSpeedRate/.test(stripComments(sources.roleConfig)));
  need("Role.speedRate 改为读全局配置的 getter", /get speedRate\(\): SpeedRate \{[\s\S]*?return speedSettings\.roleSpeedRate;[\s\S]*?\}/.test(stripComments(sources.roleEntity)));
  need("role-cache 缓存对象带 speedRate: speedSettings.roleSpeedRate", /speedRate: speedSettings\.roleSpeedRate,/.test(stripComments(sources.roleCache)));

  const display = stripComments(sources.roleDisplay);
  need("RoleDisplay 兜底锁用 speedSettings.roleSpeedRate[action]", /resolveActionRate\(actionSpeed, speedSettings\.roleSpeedRate\[action\]\)/.test(display));
  need("RoleDisplay 移动速度读 speedSettings.walkSpeed/runSpeed", /intent\.run \? speedSettings\.runSpeed : speedSettings\.walkSpeed/.test(display) && /this\.autoRun \? speedSettings\.runSpeed : speedSettings\.walkSpeed/.test(display));
  need("RoleDisplay 不再从 autoBattle 取走 / 跑速度", !/autoBattle\.(?:runSpeed|walkSpeed)/.test(display));

  const appearance = stripComments(sources.roleAppearance);
  need("RoleAppearance 两层动作倍率用 speedSettings.roleSpeedRate[action]", (appearance.match(/actionSpeedFactor\(actionSpeed, speedSettings\.roleSpeedRate\[action\]\)/g) || []).length >= 2);
  need("RoleAppearance 按全局倍率烘焙片段（clipsReady）", /AnimationHelper\.clipsReady\(src, "role", speedSettings\.roleSpeedRate\)/.test(appearance));
  need("RoleAppearance 不再自存 speedRate / source.speedRate", !/this\.speedRate|source\.speedRate|private speedRate/.test(appearance));

  need("AutoBattle frameStep 读 speedSettings 走 / 跑速度", /frameStep = Math\.max\(1, \(run \? speedSettings\.runSpeed : speedSettings\.walkSpeed\) \/ 60\)/.test(stripComments(sources.autoBattle)));

  const other = stripComments(sources.otherPlayer);
  need("OtherPlayerManager 远端特效 actor 用 speedSettings.roleSpeedRate", /const actor = \{ speedRate: speedSettings\.roleSpeedRate \};/.test(other));
  need("OtherPlayerManager 删除 sanitizeSpeedRate / appearance.sr", !/sanitizeSpeedRate/.test(other) && !/appearance\.sr\b/.test(other));
  need("OtherPlayerManager 外观键不再拼 speed 段", !/\bspeed\b/.test(appearanceKeyBody(other)));

  need("types/autoBattle.ts 不再含走 / 跑速度", !/walkSpeed|runSpeed/.test(stripComments(sources.autoBattleType)));
  need("CombatChannel.PlayerEntry 不再有 sr 字段", !/\bsr\?:/.test(stripComments(sources.combatChannel)));
  need("PreloadManager 角色预载走 role.speedRate（getter）/ 怪物 resource.speedRate（合成后）", /speedRate: role\.speedRate/.test(stripComments(sources.preload)) && /speedRate: resource\.speedRate/.test(stripComments(sources.preload)));

  return problems;
}

function appearanceKeyBody(source) {
  const head = source.indexOf("function appearanceKey(");
  if (head < 0) return "";
  const open = source.indexOf("{", head);
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return "";
}

const sources = {
  gameConfig: read("client/assets/configs/game-config.ts"),
  applySnapshot: read("client/assets/configs/apply-snapshot.ts"),
  roleConfig: read("client/assets/configs/role.ts"),
  roleEntity: read("client/assets/entities/Role.ts"),
  roleCache: read("client/assets/ui/core/storage/role-cache.ts"),
  roleDisplay: read("client/assets/ui/features/role/RoleDisplay.ts"),
  roleAppearance: read("client/assets/ui/features/role/RoleAppearance.ts"),
  autoBattle: read("client/assets/ui/core/AutoBattle.ts"),
  otherPlayer: read("client/assets/ui/core/OtherPlayerManager.ts"),
  autoBattleType: read("client/assets/types/autoBattle.ts"),
  combatChannel: read("client/assets/ui/utils/net/CombatChannel.ts"),
  preload: read("client/assets/ui/core/PreloadManager.ts"),
};

const speedSource = read("client/assets/configs/speed.ts");

//#region 一、真编译行为

const speedModule = compileSpeed(speedSource);
const pure = pureProblems(speedModule);
check(pure.length === 0, "configs/speed.ts 行为判据（初始 0 / 原地覆写 / 坏值保留 / 契约校验）", pure.join("；"));
//#endregion

//#region 二、三端同值

const serverText = read("server/src/common/constants/speed-settings.ts");
const serverNum = (name) => Number(new RegExp(`${name} = ([0-9.]+)`).exec(serverText)?.[1]);
for (const name of ["ACTION_SPEED_MIN", "ACTION_SPEED_MAX", "WALK_SPEED_MIN", "WALK_SPEED_MAX", "RUN_SPEED_MIN", "RUN_SPEED_MAX"]) {
  check(speedModule[name] === serverNum(name), `客户端常量 ${name} 与服务端同值`, `${speedModule[name]} vs ${serverNum(name)}`);
}
const parseActions = (text) =>
  [...text.matchAll(/\{\s*key:\s*"([a-z0-9_]+)",\s*label:\s*"([^"]+)"/g)].map((item) => ({ key: item[1], label: item[2] }));
const roleActions = parseActions(read("server/src/common/constants/role-actions.ts"));
const monsterActions = parseActions(read("server/src/common/constants/monster-actions.ts"));
check(roleActions.map((item) => item.key).join(",") === ROLE_ACTIONS.join(","), "服务端角色 11 键与客户端同序", roleActions.map((item) => item.key).join(","));
check(monsterActions.map((item) => item.key).join(",") === MONSTER_ACTIONS.join(","), "服务端怪物 5 键与客户端同序", monsterActions.map((item) => item.key).join(","));
check(/export const ROLE_SPEED_RATE_ACTIONS = ROLE_ACTION_KEYS;/.test(serverText), "服务端角色速率键由 role-actions.ts 派生");
check(/export const MONSTER_SPEED_RATE_ACTIONS = MONSTER_ACTION_KEYS;/.test(serverText), "服务端怪物速率键由 monster-actions.ts 派生");
// 中文名唯一权威在服务端两份常量：通过快照下发，客户端源码不许写死
const speedCode = stripComments(speedSource);
const hardcodedLabels = [...roleActions, ...monsterActions].map((item) => item.label).filter((label) => speedCode.includes(label));
check(hardcodedLabels.length === 0, "客户端 configs/speed.ts 代码里不写死动作中文名（中文名由快照下发）", hardcodedLabels);
const actionEnum = /export enum ACTION \{([\s\S]*?)\n\}/.exec(read("client/assets/types/animation.ts"))?.[1] ?? "";
const enumKeys = [...actionEnum.matchAll(/=\s*"([a-z0-9_]+)"/g)].map((item) => item[1]);
check(
  enumKeys.join(",") === [...ROLE_ACTIONS, ...MONSTER_ACTIONS.filter((key) => !ROLE_ACTIONS.includes(key))].join(","),
  "客户端 ACTION 枚举 = 角色 11 键 + 怪物专用 attack",
  enumKeys.join(","),
);
//#endregion

//#region 三、消费点接线

const wiring = audit(sources);
check(wiring.length === 0, "客户端快照 / 消费点接线判据", wiring.join("；"));
//#endregion

//#region 四、反证（判据自身必须判红）

{
  // 删掉 walkSpeed 覆写 → 纯行为判据应报「walkSpeed 覆写生效」或「没给的走速不动」
  const mutated = speedSource.replace("if (Number.isFinite(walk) && walk > 0) speedSettings.walkSpeed = walk;", "");
  const broken = pureProblems(compileSpeed(mutated));
  check(broken.length > 0, "反向：删 walkSpeed 覆写 → 判红", broken.join("；") || "居然全绿");
  compileSpeed(speedSource); // 复原
}
{
  // 删掉坏值保护（直接赋 NaN）→ 「NaN 动作倍率保留旧值」应判红
  const mutated = speedSource.replace("if (Number.isFinite(value) && value > 0) target[action] = value;", "target[action] = value;");
  const broken = pureProblems(compileSpeed(mutated));
  check(broken.length > 0, "反向：坏动作倍率直接写入 → 判红", broken.join("；") || "居然全绿");
  compileSpeed(speedSource);
}
{
  // game-config 契约去掉 speedSettings 段的形状校验 → 判红
  const mutated = { ...sources, gameConfig: sources.gameConfig.replace('if (spec.key === "speedSettings") collectSpeedSettingsProblems(raw as Record<string, unknown>, problems);', "") };
  check(audit(mutated).some((item) => item.includes("collectSpeedSettingsProblems")), "反向：契约不做 speedSettings 形状校验 → 判红");
}
{
  // apply-snapshot 把 applySpeedSettings 挪到 applyContentSnapshot 之后 → 判红
  const moved = sources.applySnapshot
    .replace("  applySpeedSettings(snapshot.speedSettings);\n", "")
    .replace("  applyContentSnapshot(snapshot);\n", "  applyContentSnapshot(snapshot);\n  applySpeedSettings(snapshot.speedSettings);\n");
  check(audit({ ...sources, applySnapshot: moved }).some((item) => item.includes("applyConfigSnapshot")), "反向：speedSettings 排在怪物表现合成之后 → 判红");
}
{
  // RoleAppearance 又保留 source.speedRate → 判红
  const mutated = { ...sources, roleAppearance: sources.roleAppearance.replace("this.reloadClothAnimation(source);", "this.speedRate = source.speedRate;\n    this.reloadClothAnimation(source);") };
  check(audit(mutated).some((item) => item.includes("RoleAppearance")), "反向：RoleAppearance 又读 source.speedRate → 判红");
}
{
  // game-config 又写回本地默认倍率表 → 判红
  const mutated = {
    ...sources,
    gameConfig: sources.gameConfig.replace(
      "export function applyMonsterPresentations",
      "export const monsterDefaultSpeedRate = {};\nexport function applyMonsterPresentations",
    ),
  };
  check(audit(mutated).some((item) => item.includes("monsterDefaultSpeedRate")), "反向：本地怪物默认倍率表复活 → 判红");
}
{
  // 不接快照下发的中文名 → 判红
  const mutated = speedSource.replace("  applyLabels(speedSettings.roleActionLabels, raw.roleActionLabels);\n", "");
  const broken = pureProblems(compileSpeed(mutated));
  check(broken.length > 0, "反向：不接角色中文名下发 → 判红", broken.join("；") || "居然全绿");
  compileSpeed(speedSource);
}
{
  // 契约只校验角色键、漏怪物键 → 判红
  const mutated = speedSource.replace('  checkRate("monsterSpeedRate", "怪物默认动作倍率", MONSTER_ACTION_KEYS);\n', "");
  const broken = pureProblems(compileSpeed(mutated));
  check(broken.length > 0, "反向：契约漏怪物 5 键校验 → 判红", broken.join("；") || "居然全绿");
  compileSpeed(speedSource);
}
//#endregion

if (fail > 0) {
  console.error(`\n动作速度与移动速度（客户端）：失败 ${fail} 项`);
  process.exit(1);
}
console.log(`✅ 动作速度与移动速度（客户端）：${pass} 项全过（真编译行为 + 两端同值 + 消费点接线 + 反证）`);
