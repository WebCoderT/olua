#!/usr/bin/env node
/**
 * 「目标伴随特效」的客户端守点（#1752）
 *
 * 这一栏的特点是**配错了不报错、只是不播**（或者演到别的地方去），所以只能靠静态守点：
 *
 * 1. **位置只认两个来源**：单体取目标怪节点、区域 / 群体取 `SkillContext.groundPoint`。
 *    如果哪天有人在 `playTarget` 里「顺手再算一遍鼠标位置」，特效和伤害圈就会漂成两个地方
 *    —— 而两边都不报错，只能靠肉眼看。
 * 2. **落点必须从释放实现传出来**：`SkillManager` 得把**同一个** context 对象交给
 *    `onClick` 与 `playTarget`。浅拷贝一次（`{...context}`）就把 `skillAttack` 写回的
 *    `groundPoint` 丢了 → 区域技能永远不播目标特效。
 * 3. **AOE 的分流必须在 `if (!target) return` 之前**：`SkillManager` 只在单体时补 target，
 *    顺序反了就是「AOE 整条空转」—— #1752 之前客户端放不出 AOE 正是这个原因。
 * 4. **突进也要写落点**：突进没有怪可贴，但它有一块地。不写就是「配了不播」。
 * 5. **快照到配置的映射不能漏**：`toSkillData` 少一行，管理端配得再对客户端也是 undefined。
 *
 * 用法：node client/tools/test-target-effect.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = (passMessage) => {
  if (failures > 0) {
    console.log(`${passMessage} —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log(passMessage);
};

/** 去掉注释再断言：注释里会提到被替代的写法（「不要在这里再算一遍」这类句子本身带关键字） */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** 按大括号配对切出函数体（返回类型里的 `{}` 会骗人，调用方按需从 `(` 起切） */
function bodyOf(src, signature, from = "(") {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf(from, start + signature.length - 1);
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

function methodBody(src, signature) {
  return bodyOf(src, signature, "{");
}

function main() {
  const effect = stripComments(read("assets/ui/core/EffectManager.ts"));
  const skillManager = stripComments(read("assets/ui/core/SkillManager.ts"));
  const warrior = stripComments(read("assets/skills/warrior.ts"));
  const gameConfig = stripComments(read("assets/configs/game-config.ts"));

  //#region 一、播放层：位置只有两个来源
  const playTarget = methodBody(effect, "static playTarget(");
  // #2117：目标特效有两个入口 —— 本地出手 playTarget（位置从 SkillContext 取）、
  // 远端观看 playTargetAt（位置由服务端广播的落点 / 自己场上的目标节点给），共用同一个 spawn
  check("EffectManager.playTarget 存在（本地出手的目标特效入口）", !!playTarget);
  check("没配就不播（targetEffect 为空直接返回，不建节点）", /const record = config\.targetEffect;[\s\S]*?if \(!record\) return;/.test(playTarget));
  check("拿不到位置也不播（不退回施法者脚下 —— 那会演成「动作特效」）", /if \(!position\) return;/.test(playTarget));
  check("位置交给 targetPositionOf（调用方不许自己算）", /this\.targetPositionOf\(config, context\)/.test(playTarget));
  check(
    "播放走 spawn（与动作伴随特效同一条装配路径：图集 / 偏移 / 形态 / 层级 / 缩放）",
    // #2117 起 playTarget 把「建节点」的那一半交给 playTargetAt（远端观看也走它），
    // 所以既接受「自己 spawn」，也接受「委托 playTargetAt 且那一处走 spawn」——
    // 但不能两边都不 spawn（自己另建节点），那会绕开统一的层 / 偏移 / 时长口径
    /this\.spawn\(record, position,/.test(playTarget) ||
      (/this\.playTargetAt\(config, position, context\.role(?:,[^)]*)?\)/.test(playTarget) &&
        /this\.spawn\(record, position,/.test(methodBody(effect, "static playTargetAt("))),
  );
  check(
    "playTarget 里不出现 CursorManager / screenToWorld（落点只在释放实现里算一次）",
    !/CursorManager|screenToWorld/.test(playTarget),
    "位置重算会让特效与伤害圈漂开",
  );

  const targetPosition = methodBody(effect, "private static targetPositionOf(");
  check("targetPositionOf 存在", !!targetPosition);
  check(
    "单体（SINGLE）取目标节点的世界坐标 —— 打谁演谁",
    /config\.targetType === SkillTargetType\.SINGLE/.test(targetPosition) &&
      /context\.target/.test(targetPosition) &&
      /getWorldPosition\(\)/.test(targetPosition),
  );
  check("目标节点已销毁时不播（isValid 守卫同其它演出路径）", /isValid\(target\)/.test(targetPosition));
  check(
    "区域 / 群体取 groundPoint（就是 skillAttack 上报服务端的那个点）",
    /context\.groundPoint/.test(targetPosition),
  );
  check("没有落点就返回 null（不是退回 (0,0)）", /groundPoint \?\? null/.test(targetPosition));
  //#endregion

  //#region 二、释放流程：同一个 context 对象
  const tryCast = methodBody(skillManager, "static tryCast(");
  check("SkillManager.tryCast 存在（释放流程的唯一入口）", !!tryCast);
  check(
    "把同一个 context 对象交给技能实现（浅拷贝会丢掉实现写回的 groundPoint）",
    /const castContext: SkillContext = \{ \.\.\.context, target, config, level \};/.test(tryCast) &&
      /config\.onClick\(castContext\)/.test(tryCast),
  );
  // #2389：playTarget 多带一个动作速度参数（可选尾参）
  check("目标伴随特效读的是同一个对象", /EffectManager\.playTarget\(config, castContext(?:,[^)]*)?\)/.test(tryCast));
  check(
    "放在技能实现之后播（先贴自己再贴目标，目标那一条压在上面）",
    tryCast.indexOf("config.onClick(castContext)") < tryCast.indexOf("EffectManager.playTarget("),
  );
  // 实现里写回、流程里读回：两端的字段名必须是同一个（改一边就是静默不播）
  check("实现写回的字段名与 SkillContext.groundPoint 一致", /context\.groundPoint = /.test(warrior) && /groundPoint\?: Vec3;/.test(read("assets/types/skill.ts")));
  //#endregion

  //#region 三、skillAttack：AOE 分流在「没有目标就返回」之前
  const skillAttack = methodBody(warrior, "export function skillAttack(");
  check("skillAttack 存在", !!skillAttack);
  const areaGate = skillAttack.indexOf("SkillTargetType.PLACE");
  const earlyReturn = skillAttack.indexOf("if (!target) return;");
  check(
    "区域 / 群体在 `if (!target) return` 之前分流（反了就是 AOE 整条空转）",
    areaGate >= 0 && earlyReturn >= 0 && areaGate < earlyReturn,
    `area=${areaGate} early=${earlyReturn}`,
  );
  check(
    "两条判据都认（区域 0 与群体 2 在服务端是同一条代码路径）",
    /SkillTargetType\.PLACE/.test(skillAttack) && /SkillTargetType\.MUTIPLE/.test(skillAttack),
  );

  const skillArea = methodBody(warrior, "function skillArea(");
  check("skillArea 存在（区域 / 群体的释放实现）", !!skillArea);
  check("先播动作再上报（表现不等服务端往返）", /playSkillAttack\(/.test(skillArea) && /CombatChannel\.sendCast\(/.test(skillArea));
  check(
    "落点上报给服务端（不带目标：目标就是一块地）",
    /sendCast\(config\.id, "", "", \{ x: point\.x, y: point\.y \}\)/.test(skillArea),
  );
  check("落点写回 context（目标特效与上报是同一份坐标）", /context\.groundPoint = point;/.test(skillArea));
  check(
    "写回发生在播动作之后、上报之前（同一拍内完成，不留半截状态）",
    skillArea.indexOf("context.groundPoint") > skillArea.indexOf("playSkillAttack(") &&
      skillArea.indexOf("context.groundPoint") < skillArea.indexOf("sendCast("),
  );

  const areaPoint = methodBody(warrior, "function areaPointOf(");
  check("areaPointOf 存在（落点换算只此一处）", !!areaPoint);
  check(
    "#2216 起落点不夹取：上报真实鼠标世界坐标（施法距离改由 skillArea 硬闸判定）",
    /screenToWorld/.test(areaPoint) && /return worldVec3\(pointerWorld\.x, pointerWorld\.y/.test(areaPoint) &&
      !/Math\.min\(distance/.test(areaPoint),
  );
  check(
    "distance 配 0 / 没有鼠标时退回脚下（与服务端兜底口径一致，不赌「不限距离」）",
    /!\(config\.distance > 0\) \|\| !HAS_MOUSE/.test(areaPoint),
  );
  //#endregion

  //#region 四、突进：也有落点
  const skillDash = methodBody(warrior, "export function skillDash(");
  check("skillDash 存在", !!skillDash);
  check(
    "突进也写 groundPoint（否则给突进配的目标特效就是「配了不播」）",
    /context\.groundPoint = /.test(skillDash),
  );
  check(
    "取的是落地点的副本（landing 被 setWorldPositionByTransfer 传过，共用会让特效跟着人走）",
    /context\.groundPoint = worldVec3\(landing\.x, landing\.y\)/.test(skillDash),
  );
  check(
    "worldVec3 每次返回独立实例（clone().set()，不是共享暂存向量）",
    /function worldVec3\([\s\S]*?return Vec3\.ZERO\.clone\(\)\.set\(/.test(warrior),
  );
  //#endregion

  //#region 五、配置链路：快照 → SkillData
  // 这一处不做方法体切片：`toSkillData` 的返回类型是 `SkillData & { id: SkillId }`，
  // 按大括号配对会切在返回类型上（写守点时踩过一次）。判据本身就够独特，整文件匹配即可
  check("toSkillData 存在（快照行 → 客户端技能配置）", /function toSkillData\(/.test(gameConfig));
  check(
    "映射 targetEffect（漏了这行管理端配得再对也是 undefined）",
    /targetEffect: toSkillEffect\(row\.targetEffect\)/.test(gameConfig),
  );
  check(
    "SkillSeedLike 声明了 targetEffect（展开成完整记录的契约）",
    /interface SkillSeedLike \{[\s\S]*?targetEffect\?: SkillEffectSeedLike \| null;/.test(gameConfig),
  );
  //#endregion

  finish("目标伴随特效客户端守点通过");
}

main();
