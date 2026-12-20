#!/usr/bin/env node
/**
 * 远端玩家外观装载顺序守点（#2115）：**先入场景，再装载外观动画**
 *
 * 背景：`OtherPlayerManager.create()` 原来在 `LayerManager.addToActorSortLayer(node)` **之前**
 * 就 `roleAppearance.updateOutShow(...)`。这是 #588 在怪物身上真机验证过的 Cocos 3.8.7 坑
 * （见 `MonsterManager.spawn` 的注释原文）：
 *
 *   「createMonsterBody 在『还没挂进场景』的节点上 play，state 建得出来，但节点启用后
 *     不会自动恢复 —— spriteFrame 一直是 null，站着不动的怪整只不显示，只有等它走起来才看得见。」
 *
 * 远端玩家因此整具身体空白（名字 / 称号 / 军衔 / 血条是独立节点，照常显示），而 `tick()`
 * 只在该玩家的动作 / 朝向**变化**时才 play —— 传送落点站着不动就一直空白，一动就「突然出现」。
 *
 * 守三件事：
 * 1. `create()` 里 `LayerManager.addToActorSortLayer(node)` 必须出现在
 *    `roleAppearance.updateOutShow(` **之前**（与主角 RoleDisplay 逐行同序）；
 * 2. `create()` 里 `updateOutShow` 只出现一次（重复装载 = 重复切片段）；
 * 3. 主角口径交叉验证：`RoleDisplay.ts` 里 `addToActorSortLayer(this)` 也必须早于 `updateOutShow(this.role)`
 *    —— 两条装配路径必须同一个顺序，谁被改坏都要红。
 *
 * 附带反证：把装载块挪回入场景之前、或删掉 `addToActorSortLayer`，`audit()` 必须判红
 * （否则本守点只是「永远绿」）。只守顺序与职责，不锁注释文案。
 *
 * 用法：node client/tools/test-other-player-scene-order.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MANAGER = path.join(ROOT, "assets/ui/core/OtherPlayerManager.ts");
const ROLE_DISPLAY = path.join(ROOT, "assets/ui/components/role/RoleDisplay.ts");
const GAME = path.join(ROOT, "assets/ui/Game.ts");

/** 入场景 / 装载外观两个锚点（改这两行文案时同步这里） */
const MARK_SCENE = "LayerManager.addToActorSortLayer(node)";
const MARK_SHOW = "roleAppearance.updateOutShow(";
/** 装载块（两行一起搬）：反证用它整体挪位 */
const SHOW_BLOCK = /[ \t]*const source = toOutSource\(appearance\);\r?\n[ \t]*roleAppearance\.updateOutShow\(source, ACTION\.STAND, DIRECTION\.DOWN\);\r?\n/;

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

/**
 * 顺序与职责（反证复用同一份判断）
 * @returns 问题清单：空数组 = 通过
 */
function audit(source, roleDisplaySource, gameSource) {
  const problems = [];
  const body = bodyOf(source, "static create(");
  if (!body) return ["找不到 OtherPlayerManager.create 方法体（改签名了？同步本守点）"];

  const sceneAt = body.indexOf(MARK_SCENE);
  const showAt = body.indexOf(MARK_SHOW);
  if (sceneAt < 0) problems.push("create 里没有 addToActorSortLayer（节点根本没落场）");
  if (showAt < 0) problems.push("create 里没有 roleAppearance.updateOutShow（外观从不装载）");
  if (sceneAt >= 0 && showAt >= 0 && showAt < sceneAt) {
    problems.push("updateOutShow 排在 addToActorSortLayer 之前 —— 入场景前 play 的待机动画不会恢复（#588 / #2115），站桩的远端玩家整具身体空白");
  }
  if (showAt >= 0) {
    const count = body.split(MARK_SHOW).length - 1;
    if (count > 1) problems.push(`create 里 updateOutShow 出现 ${count} 次（只需一次，重复装载会重复切片段）`);
  }

  // 主角口径交叉验证（#2174 角色改 prefab 后装配顺序移到 Game.start）：
  // Game.start 里 addToActorSortLayer(spawned.node) 必须早于 display.bind(role)（bind 里才 updateOutShow）
  if (typeof gameSource === "string") {
    const scene = gameSource.indexOf("LayerManager.addToActorSortLayer(spawned.node)");
    const bind = gameSource.indexOf("this.roleDisplay.bind(role)");
    if (scene < 0) problems.push("Game.start 里找不到 addToActorSortLayer(spawned.node)（主角口径变了？）");
    else if (bind < 0) problems.push("Game.start 里找不到 roleDisplay.bind(role)（主角口径变了？）");
    else if (bind < scene) problems.push("主角 bind(role) 排在 addToActorSortLayer 之前（入场景前 play 动画不会恢复，同 #588 坑）");
  }
  // bind 里确实会 updateOutShow（外观装载没被漏掉）
  if (typeof roleDisplaySource === "string" && !roleDisplaySource.includes("updateOutShow(this.role)")) {
    problems.push("RoleDisplay 里找不到 updateOutShow(this.role)（主角外观从不装载？）");
  }
  return problems;
}

const source = fs.readFileSync(MANAGER, "utf8");
const roleDisplaySource = fs.readFileSync(ROLE_DISPLAY, "utf8");
const gameSource = fs.readFileSync(GAME, "utf8");

console.log("— 一、远端玩家：先入场景再装载 —");
const problems = audit(source, roleDisplaySource, gameSource);
check(problems.length === 0, "create() 里 addToActorSortLayer 早于 updateOutShow，且主角同序", problems.join("；"));

console.log("— 二、反证（守点自身必须会红） —");
const body = bodyOf(source, "static create(");
const block = body.match(SHOW_BLOCK);
check(!!block, "能在 create 里定位装载块（反证前提）", "没匹配到 const source + updateOutShow 两行");

if (block) {
  // 反证 A：把装载块挪回入场景之前（= 修复前的写法）
  const swappedBody = body.replace(SHOW_BLOCK, "").replace(MARK_SCENE + ";", block[0] + MARK_SCENE + ";");
  const swappedSource = source.replace(body, swappedBody);
  const swappedProblems = audit(swappedSource, roleDisplaySource, gameSource);
  check(
    swappedProblems.some((item) => item.includes("updateOutShow 排在 addToActorSortLayer 之前")),
    "反向：装载块挪回入场景之前 → 判红（修复前写法）",
    swappedProblems.join("；") || "居然全绿",
  );

  // 反证 B：删掉 addToActorSortLayer（节点没落场）
  const missingSource = source.replace(body, body.replace(MARK_SCENE + ";", ""));
  const missingProblems = audit(missingSource, roleDisplaySource);
  check(
    missingProblems.some((item) => item.includes("没有 addToActorSortLayer")),
    "反向：删掉 addToActorSortLayer → 判红（节点没落场）",
    missingProblems.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {
  console.log("✅ 远端玩家外观装载顺序：全部通过");
  process.exit(0);
}
console.log(`FAIL：${failures} 条未通过`);
process.exit(1);
