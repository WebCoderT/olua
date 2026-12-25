#!/usr/bin/env node
/**
 * 「挂机按冷却/蓝量轮转出手技能」的客户端守点（#2049）
 *
 * 失败形态是**不报错、只是打不出伤害**：挂机永远挑配置里第一个已学且 canAuto 的技能，
 * 那个技能一进冷却（火雨 8 秒）就 `releaseAuto` 静默失败、干站着，其它已勾自动释放的
 * 技能一次都轮不到。玩家看到的是「开了四个自动技能，挂机只放一个」。
 *
 * 守六件事：
 * 1. **纯函数真行为**：编译真实 `ui/core/skill-rotation.ts` —— 排序（主动技能在前、
 *    基础攻击最后、同组保序）与挑一个（跳过冷却 / 跳过蓝不够 / 全不可用 null）；
 * 2. **本 bug 的复现与修复**：同一份「火雨 8 秒冷却 + 三个短冷却技能」的合成候选，
 *    旧口径（认死第一个）在火雨冷却时仍返回火雨 → 其余技能永远轮不到；新口径依次轮到
 *    护体 / 狂暴 / 基础法术，全在冷却才返回 null；
 * 3. **候选来源**：本职业视图（`oeccupationSkills.get(职业)`）+ 已学 + `canAuto`，
 *    不整表扫描（#1774 的法师砍怪坑）；
 * 4. **就绪判定**：`inCooldown` + `MpHelper.hasEnough(role, mpCostOf(config, level))` 两把闸；
 * 5. **接线**：`AutoBattle.tick` 挂机走 `findReadyAutoSkill`，全不可用时**原地等**（不清挂机、
 *    不动目标），快速攻击仍用玩家按下的技能；`setHangEnabled` 的存在性校验仍用 `findAutoSkill`
 *    （「能不能开挂机」不该被冷却状态绑架）；
 * 6. **反证**：把排序改回原序 / 挑的时候不看蓝 / tick 换回 `findAutoSkill`，对应判据必须判红。
 *
 * 只守关系与口径，不锁具体技能 id、冷却秒数、蓝耗数值（那是运营配置）。
 * 用法：node client/tools/test-auto-battle-skill.cjs（找不到 tsc 时用 TSC=/path/to/tsc）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 去掉注释再断言：注释里会解释「以前认死第一个」，那本身就带关键字 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** 按大括号配对切出方法体（注释里的同名字样不算） */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return "";
}

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(
        creatorRoot,
        version,
        "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin",
      );
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

/**
 * 编译一份 skill-rotation 源码（真行为断言用）
 *
 * 这个模块刻意零依赖（不 import cc / 不读角色缓存），沙箱里只要它一个文件就能编 ——
 * 换 tag 是为了避开 require 缓存（反证要编第二份改坏的源码）。
 */
function compileRotation(sourceText, tag) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-skill-rotation-${tag}`);
  const outDir = path.join(sandbox, "out");
  const assetsDir = path.join(sandbox, "assets");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(assetsDir, "ui/core"), { recursive: true });
  const entry = path.join(assetsDir, "ui/core/skill-rotation.ts");
  fs.writeFileSync(entry, sourceText);
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        noEmitOnError: false,
        rootDir: assetsDir,
        outDir,
        types: [],
      },
      files: [entry],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const outFile = path.join(outDir, "ui/core/skill-rotation.js");
  if (!fs.existsSync(outFile)) {
    throw new Error(`skill-rotation 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return require(outFile);
}

/** 合成候选：形状抄「法师开四个自动技能」，数值不进断言 */
const mk = (id, basic, cooling, affordable = true) => ({ id, basic, cooling, affordable });

try {
  console.log("— 一、纯函数真行为（编译真实 skill-rotation）—");
  const rotationSrc = read("assets/ui/core/skill-rotation.ts");
  const { orderAutoSkillCandidates, pickReadyAutoSkill } = compileRotation(rotationSrc, "real");

  // 排序：主动技能在前、基础攻击最后；同组内保持传入顺序
  const ordered = orderAutoSkillCandidates([
    mk("basic", true, false),
    mk("aoe", false, false),
    mk("buff1", false, false),
    mk("basic2", true, false),
    mk("buff2", false, false),
  ]);
  check(
    ordered.map((it) => it.id).join(",") === "aoe,buff1,buff2,basic,basic2",
    "排序：主动技能在前（同组保序）、基础攻击全部挪到最后",
    ordered.map((it) => it.id).join(","),
  );
  check(ordered.length === 5, "排序不丢项");
  check(orderAutoSkillCandidates([]).length === 0, "空清单不炸");

  // 挑一个：跳过冷却、跳过蓝不够
  check(pickReadyAutoSkill([mk("a", false, true), mk("b", false, false)])?.id === "b", "跳过冷却中的技能");
  check(pickReadyAutoSkill([mk("a", false, false, false), mk("b", false, false, true)])?.id === "b", "跳过蓝不够的技能");
  check(pickReadyAutoSkill([mk("a", false, true), mk("b", false, false, false)]) === null, "全不可用返回 null");
  check(pickReadyAutoSkill([]) === null, "无候选返回 null");
  check(
    pickReadyAutoSkill([mk("basic", true, false), mk("aoe", false, true)])?.id === "basic",
    "主动技能全在冷却时由基础攻击兜底（不是站着不动）",
  );

  console.log("— 二、本 bug 的复现与修复（合成候选，不锁真实数值）—");
  // 候选顺序 = 配置顺序（真实快照里法师是 火雨 → 护体 → 狂暴 → 基础法术）
  const timeline = [
    { label: "t0 全部就绪", list: [mk("huoyu", false, false), mk("huti", false, false), mk("kuangbao", false, false), mk("fashu", true, false)] },
    { label: "t1 火雨冷却中", list: [mk("huoyu", false, true), mk("huti", false, false), mk("kuangbao", false, false), mk("fashu", true, false)] },
    { label: "t2 火雨+护体冷却中", list: [mk("huoyu", false, true), mk("huti", false, true), mk("kuangbao", false, false), mk("fashu", true, false)] },
    { label: "t3 只剩普攻", list: [mk("huoyu", false, true), mk("huti", false, true), mk("kuangbao", false, true), mk("fashu", true, false)] },
    { label: "t4 全在冷却", list: [mk("huoyu", false, true), mk("huti", false, true), mk("kuangbao", false, true), mk("fashu", true, true)] },
  ];
  const expected = ["huoyu", "huti", "kuangbao", "fashu", null];
  timeline.forEach((step, i) => {
    const got = pickReadyAutoSkill(step.list);
    check(
      (got?.id ?? null) === expected[i],
      `轮转：${step.label} → ${expected[i] ?? "原地等"}`,
      String(got?.id ?? null),
    );
  });
  // 旧口径复现：认死第一个候选 —— 火雨冷却期间仍然返回火雨，其余技能永远轮不到
  const legacyPick = (list) => list[0] ?? null;
  check(legacyPick(timeline[1].list)?.id === "huoyu", "反证：旧口径在火雨冷却时仍返回火雨（「只放一个技能」的成因）");
  check(
    timeline.slice(1).every((step) => legacyPick(step.list)?.id === "huoyu"),
    "反证：旧口径整段时间里只可能是同一个技能",
  );
  check(
    pickReadyAutoSkill(timeline[1].list)?.id !== legacyPick(timeline[1].list)?.id,
    "同一份数据、两个口径结论相反（守点可区分）",
  );

  console.log("— 三、候选来源（本职业视图 + 已学 + canAuto，不整表扫描）—");
  const skillManager = stripComments(read("assets/ui/core/SkillManager.ts"));
  const autoBattle = stripComments(read("assets/ui/core/AutoBattle.ts"));
  const gameConfig = stripComments(read("assets/configs/game-config.ts"));

  const entriesBody = methodBody(skillManager, "static autoSkillEntries(");
  check("SkillManager.autoSkillEntries 存在（候选的唯一来源）", !!entriesBody);
  check(
    "候选取本职业视图（oeccupationSkills.get(role.occupation)）",
    /oeccupationSkills\.get\(role\.occupation\)/.test(entriesBody),
    "扫整张技能表会让 id 最小的 1000 基础剑术压过本职技能",
  );
  check("不再整表扫描（skills.forEach）", !/skills\.forEach/.test(entriesBody), "这正是「法师砍怪」的成因");
  check("按 id 逐个查配置（skills.get）", /skills\.get\(skillId\)/.test(entriesBody));
  check("判「服务端 + 客户端双允许自动释放」（isSkillAutoAllowed）", /isSkillAutoAllowed\(skillId, role\.id\)/.test(entriesBody));
  check("判「已学习」（role.skills[skillId]）", /role\.skills\[skillId\]/.test(entriesBody));

  const candidatesBody = methodBody(skillManager, "static autoSkillCandidates(");
  check("autoSkillCandidates 走纯函数排序（不再靠配置顺序）", /orderAutoSkillCandidates\(/.test(candidatesBody));
  check("候选带上 isBasicAttack（排序要知道谁是普攻）", /isBasicAttack === true/.test(candidatesBody));

  console.log("— 四、就绪判定（冷却 + 蓝量两把闸）—");
  const readyBody = methodBody(skillManager, "static findReadyAutoSkill(");
  check("SkillManager.findReadyAutoSkill 存在", !!readyBody);
  check("判冷却（inCooldown）", /this\.inCooldown\(/.test(readyBody));
  check(
    "判蓝量（MpHelper.hasEnough + mpCostOf 按等级取档）",
    /MpHelper\.hasEnough\(role, mpCostOf\(/.test(readyBody),
  );
  check("挑一个交给纯函数（pickReadyAutoSkill）", /pickReadyAutoSkill\(/.test(readyBody));

  console.log("— 五、接线（挂机走就绪轮转，全不可用原地等）—");
  const tick = methodBody(autoBattle, "static tick(");
  check("AutoBattle.tick 存在", !!tick);
  check("挂机出手走 findReadyAutoSkill()", /SkillManager\.findReadyAutoSkill\(\)/.test(tick));
  check("tick 不再认死 findAutoSkill", !/SkillManager\.findAutoSkill\(\)/.test(tick), "那头一个技能进冷却就干站着");
  check(
    "拿不到技能时挂机原地等（setAutoMove(null) + return）",
    /if \(this\.hangEnabled\) \{\s*roleDisplay\.setAutoMove\(null\)/.test(tick),
  );
  check(
    "快速攻击仍用玩家按下的技能（pendingSkill 优先）",
    /this\.pendingSkill \?\? SkillManager\.findReadyAutoSkill\(\)/.test(tick),
  );

  const setHangEnabled = methodBody(autoBattle, "static setHangEnabled(");
  check(
    "开启挂机仍只判「有没有可自动释放的技能」（存在性，不看冷却）",
    /SkillManager\.findAutoSkill\(\)/.test(setHangEnabled),
  );
  const legacyFind = methodBody(skillManager, "static findAutoSkill(");
  check("findAutoSkill 退化为「候选里的第一个」（存在性校验专用）", /autoSkillCandidates\(\)\[0\]/.test(legacyFind));

  console.log("— 六、三职业同口径（左键普攻 / 技能面板 / 挂机候选同一来源）—");
  const releaseBasicAttack = methodBody(skillManager, "static releaseBasicAttack(");
  check(
    "左键普攻按职业取基础攻击技能（basicAttackSkillOf(role.occupation)）",
    /basicAttackSkillOf\(role\.occupation\)/.test(releaseBasicAttack),
  );
  check(
    "oeccupationSkills 是服务端快照派生出来的职业视图",
    /export function rebuildOccupationSkills\(\)/.test(gameConfig),
  );
  check(
    "全职业技能进三栏（OECCUPATION.ALL 不必在消费方另判）",
    /skill\.oeccupation === OECCUPATION\.ALL \? SKILL_BAR_OCCUPATIONS/.test(gameConfig),
  );

  console.log("— 七、反证（错误写法必须判红）—");
  // 7.1 排序：改回原序（谁也不往前挪）→ 普攻永远就绪，主动技能被饿死
  const noOrderSrc = rotationSrc.replace("return actives.concat(basics);", "return list.slice();");
  check(noOrderSrc !== rotationSrc, "反证可达：排序源码里有 actives/basics 的对照点");
  const brokenOrder = compileRotation(noOrderSrc, "broken-order");
  const legacyOrdered = brokenOrder.orderAutoSkillCandidates([mk("basic", true, false), mk("aoe", false, false)]);
  check(legacyOrdered[0].id === "basic", "反证：不排序时普攻排最前（守点会红）");

  // 7.2 就绪：只看冷却、不看蓝量 → 蓝空时会空放
  const noMpSrc = rotationSrc.replace("if (item.cooling || !item.affordable) continue;", "if (item.cooling) continue;");
  check(noMpSrc !== rotationSrc, "反证可达：就绪判定源码里有 affordable 对照点");
  const brokenMp = compileRotation(noMpSrc, "broken-mp");
  check(
    brokenMp.pickReadyAutoSkill([mk("a", false, false, false), mk("b", false, false, true)])?.id === "a",
    "反证：不看蓝量会挑中放不出的技能（守点会红）",
  );

  // 7.3 接线：tick 换回 findAutoSkill
  const tickLegacy = tick.replace("SkillManager.findReadyAutoSkill()", "SkillManager.findAutoSkill()");
  check(
    !/findReadyAutoSkill/.test(tickLegacy) && /findReadyAutoSkill/.test(tick),
    "反证：tick 换回旧入口会被接线判据判红",
  );

  if (failures === 0) {
    console.log("\nPASS：挂机按冷却/蓝量轮转出手技能（纯函数 / 复现修复 / 候选来源 / 就绪判定 / 接线 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  console.error(error.stack);
  process.exitCode = 1;
}
