#!/usr/bin/env node
/**
 * 单体 / 群体技能「选中目标 + 自动寻路接近 + 挂机自动选中」口径守点
 *
 * 守五件事：
 * 1. 纯函数真行为（真编译 `ui/utils/battle/skill-target.ts`）：
 *    - 要求合法目标（requireTarget 默认 true）的单体 / 群体技能需要选中目标；
 *      自身 / 状态 / 突进、区域（恒跟随鼠标位置释放）、或 requireTarget=false 不要求；
 *    - 单体按碰撞盒边缘间距、群体 / 区域按落点中心距判射程，distance<=0 不限；
 * 2. 手动释放：`SkillManager.tryCast` 无选中且非挂机提示无目标，已选中超距交 AutoBattle 寻路，
 *    不再偷偷 `getNearestMonster`；死亡 / 消失走 `isSelectableTargetAlive` 判据；
 * 3. 挂机：`AutoBattle` 选中目标时同步 `roleDisplay.setTarget(target)`（与手动同一套光圈 / 信息面板），
 *    目标失效立即清选中，走近与出手共用 `inSkillRange`；
 * 4. 合法目标群体技：`skillArea` 在 `needsSelectedTarget(config)` 时取选中目标坐标作落点，
 *    不跟鼠标；区域技能与 `requireTarget=false` 走 `areaPointOf` 鼠标落点；
 * 5. 区域技能不可自动释放：客户端双闸 / 悬停详情 + 服务端归一 / 启动迁移同一口径。
 *
 * 用法：node client/tools/test-skill-target-selection.cjs（找不到 tsc 时用 TSC=/path/to/tsc）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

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

/** 真编译纯函数模块；外部依赖用同口径替身，校验的是这份源码本身 */
function compileSkillTarget() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-skill-target");
  const assetsDir = path.join(sandbox, "assets");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(assetsDir, "ui/utils/battle"), { recursive: true });
  fs.copyFileSync(
    path.join(PROJECT_ROOT, "assets/ui/utils/battle/skill-target.ts"),
    path.join(assetsDir, "ui/utils/battle/skill-target.ts"),
  );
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
        noEmitOnError: false,
        rootDir: assetsDir,
        outDir,
        types: [],
      },
      files: [path.join(assetsDir, "ui/utils/battle/skill-target.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const outFile = path.join(outDir, "ui/utils/battle/skill-target.js");
  if (!fs.existsSync(outFile)) {
    throw new Error(`skill-target 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "./BattleMath") {
      return {
        // 与 BattleMath.canAttackTarget 同式（碰撞盒边缘间距）
        canAttackTarget: (target, self, range = 1) => {
          const t = target.__bounds;
          const s = self.__bounds;
          const horizontalGap = Math.max(t.x - (s.x + s.width), s.x - (t.x + t.width), 0);
          const verticalGap = Math.max(t.y - (s.y + s.height), s.y - (t.y + t.height), 0);
          return Math.hypot(horizontalGap, verticalGap) <= Math.max(1, range);
        },
      };
    }
    if (request === "../../../types/skill") {
      return { SkillTargetType: { PLACE: "0", SINGLE: "1", MUTIPLE: "2", SELF: "3" } };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require(outFile);
  } finally {
    Module._load = originalLoad;
  }
}

const cfg = (targetType, extra = {}) => ({
  id: "1000",
  label: "测试技能",
  behavior: "attack",
  targetType,
  requireTarget: true,
  distance: 100,
  ...extra,
});
const nodeAt = (x, y, w = 20, h = 20) => ({
  getWorldPosition: () => ({ x, y }),
  __bounds: { x: x - w / 2, y: y - h / 2, width: w, height: h },
});

try {
  console.log("— 一、纯函数真行为（编译真实 skill-target.ts）—");
  const { needsSelectedTarget, inSkillRange } = compileSkillTarget();
  check(needsSelectedTarget(cfg("1")), "单体攻击要求选中目标");
  check(needsSelectedTarget(cfg("2")), "群体攻击要求选中目标");
  check(!needsSelectedTarget(cfg("0")), "区域攻击恒不要求选中目标（跟随鼠标位置释放）");
  check(!needsSelectedTarget(cfg("0", { requireTarget: true })), "区域攻击即使 requireTarget=true 也跟鼠标");
  check(!needsSelectedTarget(cfg("0", { behavior: "attack" })), "区域攻击行为不转成选中目标");
  check(!needsSelectedTarget(cfg("1", { requireTarget: false })), "requireTarget=false 时单体不要求目标");
  check(!needsSelectedTarget(cfg("2", { requireTarget: false })), "requireTarget=false 时群体按鼠标落点");
  check(!needsSelectedTarget(cfg("3", { behavior: "status" })), "自身状态技能不要求目标");
  check(!needsSelectedTarget(cfg("0", { behavior: "dash" })), "突进技能不要求目标");

  const self = nodeAt(0, 0, 40, 70);
  const nearMonster = nodeAt(90, 0, 20, 20); // 边缘间距 90-20-10=60 <= 100
  const farMonster = nodeAt(300, 0, 20, 20);
  check(inSkillRange(cfg("1"), nearMonster, self), "单体：边缘间距在射程内");
  check(!inSkillRange(cfg("1"), farMonster, self), "单体：超出射程需走近");
  check(inSkillRange(cfg("2"), nodeAt(90, 0), self), "群体：落点中心距在射程内");
  check(!inSkillRange(cfg("2"), nodeAt(150, 0), self), "群体：落点中心距超出射程（与服务端 areaSpotOf 同式）");
  check(inSkillRange(cfg("2", { distance: 0 }), nodeAt(9999, 0), self), "distance=0 不限距离");

  console.log("— 二、手动释放：无目标提示 / 超距自动寻路 / 死亡失去目标 —");
  const skillManager = stripComments(read("assets/ui/core/SkillManager.ts"));
  const tryCast = methodBody(skillManager, "private static tryCast(");
  check(/needsSelectedTarget\(config\)/.test(tryCast), "tryCast 走 needsSelectedTarget 唯一口径");
  check(!/getNearestMonster\(/.test(tryCast), "tryCast 不再无目标自动找最近怪");
  check(
    /skill_no_target_tip/.test(tryCast) && /AutoBattle\.isHangEnabled\(\)/.test(tryCast),
    "无选中且非挂机提示无目标无法攻击（挂机时静默等自动选目标）",
  );
  check(/isSelectableTargetAlive\(target\)/.test(tryCast), "目标死亡 / 消失按 target-validity 判据失去目标");
  check(
    /inSkillRange\(config, target, context\.caster\.node\)/.test(tryCast) &&
      /AutoBattle\.requestSkill\(skillId, target\)/.test(tryCast),
    "已选中目标超距交给 AutoBattle 自动寻路接近后释放",
  );
  check(
    !/isSkillAutoAllowed\(skillId\)/.test(tryCast),
    "追击已选目标不受 canAuto / 右键自动释放开关限制（双闸只管挂机选怪）",
  );

  console.log("— 三、挂机：自动选中且效果与手动一致 —");
  const autoBattle = stripComments(read("assets/ui/core/AutoBattle.ts"));
  const tick = methodBody(autoBattle, "static tick(");
  const setTarget = methodBody(autoBattle, "private static setTarget(");
  check(/this\.setTarget\(next\)/.test(tick), "挂机用 pickNearestTarget 自动选目标");
  check(
    /this\.roleDisplay\.setTarget\(target\)/.test(setTarget),
    "挂机选中同步主角目标（RoleUIManager.selectMonster 同一套光圈与信息面板）",
  );
  check(
    /this\.roleDisplay\?\.setTarget\(null\)/.test(tick),
    "目标死亡 / 消失时立即清掉主角选中状态",
  );
  check(
    /needsSelectedTarget\(config\) && config\.distance > 0/.test(tick) &&
      /inSkillRange\(config, target, roleDisplay as unknown as Node\)/.test(tick),
    "挂机走近与出手共用 inSkillRange（群体技能也会走到落点射程内）",
  );

  console.log("— 四、区域恒跟鼠标，群体合法目标落点（不再跟鼠标）—");
  const warrior = stripComments(read("assets/skills/warrior.ts"));
  const skillArea = methodBody(warrior, "function skillArea(");
  check(
    /needsSelectedTarget\(config\)[\s\S]*?target\.getWorldPosition\(\)[\s\S]*?: areaPointOf\(config, origin\)/.test(skillArea),
    "要求合法目标时群体落点取选中目标坐标，区域 / 不要求时才退回鼠标落点",
  );
  check(
    skillArea.indexOf("target.getWorldPosition()") < skillArea.indexOf("CombatChannel.sendCast("),
    "目标落点写回 groundPoint 并上报服务端（与伤害圈同点）",
  );

  console.log("— 五、区域技能不可自动释放（客户端双闸 + 服务端归一）—");
  const autoCast = stripComments(read("assets/ui/core/storage/skill-auto-cast.ts"));
  const autoAllowed = methodBody(autoCast, "export function isSkillAutoAllowed(");
  const autoToggle = methodBody(autoCast, "export function toggleSkillAuto(");
  check(
    /config\.targetType === SkillTargetType\.PLACE/.test(autoAllowed) && /return false/.test(autoAllowed),
    "isSkillAutoAllowed 对区域技能恒返回 false（含旧快照 / 老偏好）",
  );
  check(
    /config\.targetType === SkillTargetType\.PLACE/.test(autoToggle) &&
      /skill_auto_area_not_allowed_tip/.test(autoToggle),
    "右键区域技能拒绝自动释放并给出明确提示",
  );
  const detail = stripComments(read("assets/ui/helpers/parts/dialog-builder.ts"));
  check(
    /skill\.targetType === SkillTargetType\.PLACE[\s\S]*?hover_skill_auto_area/.test(detail),
    "悬停详情对区域技能显示不可设置",
  );
  const service = stripComments(readRepo("server/src/modules/game-config/game-config.service.ts"));
  const normalizePlace = methodBody(service, "private normalizePlaceSkill(");
  check(
    /row\.target_type !== "0"\) return/.test(normalizePlace) &&
      /row\.can_auto = 0/.test(normalizePlace) &&
      /row\.require_target = 0/.test(normalizePlace) &&
      /row\.auto_border_key = ""/.test(normalizePlace),
    "服务端写入前把区域技能的 canAuto / requireTarget / autoBorderKey 归一清零",
  );
  check(
    service.indexOf("this.normalizePlaceSkill(next)") > 0 &&
      service.indexOf("this.normalizePlaceSkill(row)") > 0,
    "updateSkill 与 createSkill 都走区域技能归一",
  );
  const dbService = stripComments(readRepo("server/src/database/database.service.ts"));
  check(
    /WHERE target_type = '0'/.test(dbService) &&
      /SET can_auto = 0, require_target = 0, auto_border_key = ''/.test(dbService),
    "启动迁移把存量区域技能行的自动释放与要求目标清零",
  );

  if (failures === 0) {
    console.log("\nPASS：单体/群体选中、超距寻路、挂机自动选中、区域恒跟鼠标与禁止自动释放全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  console.error(error.stack);
  process.exitCode = 1;
}
