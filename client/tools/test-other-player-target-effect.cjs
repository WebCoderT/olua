#!/usr/bin/env node
/**
 * 远端玩家「目标伴随特效」守点（#2117）：别人放技能，两条特效都要在围观者屏幕上播
 *
 * 背景：技能特效有**两条**（`EffectManager` 的口径）——
 * - `skills.effect_id`（动作伴随特效，贴施法者）；
 * - `skills.target_effect_id`（目标伴随特效，单体贴被打的怪、区域 / 群体贴落点）。
 *
 * 出手者本地由 `SkillManager.tryCast` 连着调 `play` + `playTarget`，两条都有；
 * 而围观者只有一个入口 `OtherPlayerManager.playActionNow`，原来**只播了第一条**。
 * 线上 7 条技能里有 4 条只有 `target_effect_id`（火雨 1005 / 地钉 1006 / 基础道术 1013 /
 * 基础法术 1014 的第二条），于是在别人屏幕上「一点特效都没有」。
 *
 * 守六件事：
 * 1. `EffectManager` 有 `playTargetAt`，且 `playTarget` 委托给它（本地出手与远端观看同一份装配）；
 * 2. 全类只有**一处** `createSkillEffect`（两条特效不许各写一份建节点代码）；
 * 3. `OtherPlayerManager.playActionNow` 先 `EffectManager.play(`、后 `EffectManager.playTargetAt(`；
 * 4. 延迟路径与立即路径都传 `action`（落点靠它，延迟播的那一次不能丢）；
 * 5. `targetEffectPointOf` 优先用自己场上的目标怪节点、其次回落服务端下发的 x / y；
 * 6. `PlayerActionEntry` 有 `x` / `y`（与 `RealtimePlayerAction` 逐字段一致，另有 e2e-protocol-slim 钉）。
 *
 * 附带三条反证（删掉目标特效那一行 / 落点丢掉服务端坐标 / 再写一份建节点），`audit()` 必须判红
 * —— 否则本守点只是「永远绿」。只守职责与顺序，不锁注释文案。
 *
 * 用法：node client/tools/test-other-player-target-effect.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MANAGER = path.join(ROOT, "assets/ui/core/OtherPlayerManager.ts");
const EFFECT = path.join(ROOT, "assets/ui/core/EffectManager.ts");
const CHANNEL = path.join(ROOT, "assets/ui/utils/net/CombatChannel.ts");

const MARK_SELF_EFFECT = "EffectManager.play(config";
const MARK_TARGET_EFFECT = "EffectManager.playTargetAt(";

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) {
    console.log(`  [OK] ${label}`);
    return;
  }
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 取一个方法 / 函数的函数体（按花括号配平；找不到返回空串，由调用方判红） */
function bodyOf(source, signature) {
  const head = source.indexOf(signature);
  if (head < 0) return "";
  const open = source.indexOf("{", head);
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

/** 取一个方法 / 函数的签名（从标记处到第一个 `{`；找不到返回空串） */
function signatureOf(source, marker) {
  const head = source.indexOf(marker);
  if (head < 0) return "";
  const open = source.indexOf("{", head);
  return open < 0 ? "" : source.slice(head, open);
}

/** 取一个 interface 的字段区（按花括号配平） */
function interfaceBodyOf(source, name) {
  return bodyOf(source, `interface ${name} {`);
}

/**
 * 职责与顺序（反证复用同一份判断）
 * @returns 问题清单：空数组 = 通过
 */
function audit(sources) {
  const problems = [];
  const { manager, effect, channel } = sources;

  // —— EffectManager：本地 / 远端共用同一个 spawn ——
  const playTargetBody = bodyOf(effect, "static playTarget(");
  const playTargetAtBody = bodyOf(effect, "static playTargetAt(");
  if (!playTargetAtBody) problems.push("EffectManager 没有 playTargetAt（远端观看没有目标特效入口）");
  if (!playTargetBody) problems.push("EffectManager 没有 playTarget（本地出手那条路变了？）");
  // #2389：playTarget 委托时多带一个动作速度参数（可选尾参），这里按前缀 + 可选尾参判
  if (playTargetBody && playTargetAtBody && !/this\.playTargetAt\(config, position, context\.role(?:,[^)]*)?\)/.test(playTargetBody)) {
    problems.push("playTarget 没委托给 playTargetAt —— 两条特效各自装配，口径迟早漂开");
  }
  if (playTargetAtBody && !playTargetAtBody.includes("this.spawn(")) problems.push("playTargetAt 没走 spawn（绕开了统一的层 / 偏移 / 时长口径）");
  const spawnCount = effect.split("createSkillEffect(").length - 1;
  if (spawnCount !== 1) problems.push(`EffectManager 里有 ${spawnCount} 处 createSkillEffect（只该有一处建节点）`);

  // —— OtherPlayerManager：两条特效都要播，顺序先自己后目标 ——
  const nowBody = bodyOf(manager, "private static playActionNow(");
  if (!nowBody) {
    problems.push("找不到 OtherPlayerManager.playActionNow（改签名了？同步本守点）");
  } else {
    const selfAt = nowBody.indexOf(MARK_SELF_EFFECT);
    const targetAt = nowBody.indexOf(MARK_TARGET_EFFECT);
    if (selfAt < 0) problems.push("playActionNow 没播动作伴随特效（skills.effect_id）");
    if (targetAt < 0) problems.push("playActionNow 没播目标伴随特效（skills.target_effect_id）—— 只有目标特效的技能在别人屏幕上全空白（#2117）");
    if (selfAt >= 0 && targetAt >= 0 && targetAt < selfAt) problems.push("目标特效排在动作特效之前（先贴自己再贴目标才是既定顺序）");
    if (targetAt >= 0 && !nowBody.includes("targetEffectPointOf(config, action)")) {
      problems.push("playActionNow 没按 targetEffectPointOf(config, action) 取落点（落点该由那一处统一决定）");
    }
    if (!/action\s*:\s*PlayerActionEntry/.test(signatureOf(manager, "private static playActionNow("))) {
      problems.push("playActionNow 没接 action 参数（落点靠它）");
    }
  }

  // 延迟路径与立即路径都要把 action 传下去：落点丢了就等于延迟播的那次不贴目标
  const playBody = bodyOf(manager, "private static playAction(");
  if (!playBody) problems.push("找不到 OtherPlayerManager.playAction");
  else {
    const passed = playBody.split("this.playActionNow(view, config, direction, action)").length - 1;
    if (passed !== 2) problems.push(`playAction 里带 action 的 playActionNow 调用有 ${passed} 处（立即 + 延迟两条路都该有）`);
  }

  // —— 落点口径 ——
  const pointBody = bodyOf(manager, "private static targetEffectPointOf(");
  if (!pointBody) problems.push("没有 targetEffectPointOf（落点没有唯一出处）");
  else {
    if (!pointBody.includes("config.targetType === SkillTargetType.SINGLE")) {
      problems.push("targetEffectPointOf 没按单体 / 区域分流 —— 区域 / 群体帧里的 t 只是「最近的那只怪」，拿它当落点会把火雨砸到旁边的怪身上");
    }
    // `t` 的反查统一走 targetNodeOf（#2121 起它同时认怪物实例与玩家账号）：这里只要求
    // 「落点用的是自己场上的目标节点」，不锁死它内部先查哪一张表 —— 那把尺子在
    // test-player-pvp 的 targetNodeOf 判据里（先怪后人）
    if (!pointBody.includes("this.targetNodeOf(action.t)")) problems.push("targetEffectPointOf 没用自己场上的目标节点（与本地渲染对齐的那一份）");
    if (!pointBody.includes("action.x") || !pointBody.includes("action.y")) {
      problems.push("targetEffectPointOf 没回落服务端下发的 x / y —— 目标倒下 / 在 AOI 外 / 区域技能就没地方贴（#2117）");
    }
  }

  // —— 协议两侧同形 ——
  const entry = interfaceBodyOf(channel, "PlayerActionEntry");
  if (!entry) problems.push("客户端没有 PlayerActionEntry（协议改名了？）");
  else {
    if (!/^\s*x\?:/m.test(entry)) problems.push("PlayerActionEntry 缺 x（服务端广播的特效落点）");
    if (!/^\s*y\?:/m.test(entry)) problems.push("PlayerActionEntry 缺 y（服务端广播的特效落点）");
  }

  return problems;
}

const sources = {
  manager: fs.readFileSync(MANAGER, "utf8"),
  effect: fs.readFileSync(EFFECT, "utf8"),
  channel: fs.readFileSync(CHANNEL, "utf8"),
};

console.log("— 一、远端观看：两条特效都播，落点有唯一出处 —");
const problems = audit(sources);
check(problems.length === 0, "playActionNow 播 play + playTargetAt，落点优先本地目标节点、其次服务端坐标", problems.join("；"));

console.log("— 二、反证（守点自身必须会红） —");
const nowBody = bodyOf(sources.manager, "private static playActionNow(");
const targetLine = nowBody.split("\n").find((line) => line.includes(MARK_TARGET_EFFECT)) || "";
check(!!targetLine, "能在 playActionNow 里定位目标特效那一行（反证前提）");

if (targetLine) {
  // 反证 A：删掉目标特效那一行（= 修复前的写法）
  const withoutTarget = sources.manager.replace(nowBody, nowBody.replace(targetLine, ""));
  const problemA = audit({ ...sources, manager: withoutTarget });
  check(
    problemA.some((item) => item.includes("没播目标伴随特效")),
    "反向：删掉目标特效那一行 → 判红（修复前写法）",
    problemA.join("；") || "居然全绿",
  );
}

const pointBody = bodyOf(sources.manager, "private static targetEffectPointOf(");
if (pointBody) {
  // 反证 B：落点只认本地目标节点，不回落服务端坐标（区域技能 / 目标不在视野时就没得播）
  const nodeOnly = pointBody.replace(/if \(typeof action\.x[\s\S]*?\n\s*\}\r?\n/, "");
  const problemB = audit({ ...sources, manager: sources.manager.replace(pointBody, nodeOnly) });
  check(
    problemB.some((item) => item.includes("没回落服务端下发的 x / y")),
    "反向：落点丢掉服务端坐标 → 判红（区域技能没地方贴）",
    problemB.join("；") || "居然全绿",
  );

  // 反证 D：去掉单体 / 区域分流（区域技能也会去认「最近那只怪」的节点）
  const noBranch = pointBody.replace("if (config.targetType === SkillTargetType.SINGLE) {", "if (true) {");
  const problemD = audit({ ...sources, manager: sources.manager.replace(pointBody, noBranch) });
  check(
    problemD.some((item) => item.includes("没按单体 / 区域分流")),
    "反向：去掉单体 / 区域分流 → 判红（火雨会砸到旁边那只怪身上）",
    problemD.join("；") || "居然全绿",
  );
}

// 反证 C：再写一份建节点（目标特效自己 createSkillEffect，绕开 spawn）
// 用正则容忍 spawn 的可选尾参（如内容中心对齐开关），避免签名一加参数反证就失效
const duplicated = sources.effect.replace(
  /this\.spawn\(record, position, role, config, DIRECTION\.DOWN(?:,[^)]*)?\);/,
  "GameUiHelper.createSkillEffect(name);",
);
const problemC = audit({ ...sources, effect: duplicated });
check(
  problemC.some((item) => item.includes("处 createSkillEffect")),
  "反向：目标特效另写一份建节点 → 判红（口径会漂）",
  problemC.join("；") || "居然全绿",
);

console.log("");
if (failures === 0) {
  console.log("✅ 远端玩家目标伴随特效：全部通过");
  process.exit(0);
}
console.log(`FAIL：${failures} 条未通过`);
process.exit(1);
