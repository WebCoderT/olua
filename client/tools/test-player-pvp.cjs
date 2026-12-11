#!/usr/bin/env node
/**
 * 玩家互殴（#2119 PVP）守点：从「点得到人」到「服务端真扣血」这一整条链不许断
 *
 * 背景：`map_rules.allow_pk` 早就有（#1177），但运行时没人读 —— 因为四处都缺：
 * ① 协议没有「目标是玩家」的表达；② 结算只查怪物世界；③ 远端玩家节点没有碰撞体（点不到）；
 * ④ 技能实现只发怪物帧。这个守点按这四段逐一钉住，并且**跨端比对**（客户端形态必须与服务端
 * 协议 / 判定链对得上，两边各写一份是本项目反复踩的坑）。
 *
 * 守六件事：
 * 1. 协议同形：`PlayerHitEntry`（客户端）与服务端 `RealtimePlayerHit` 字段完全一致；
 *    `cast.pk` / `settle.pk` 两端都有；
 * 2. 客户端 `sendCast` 带得出 `pk: true`（不带就永远走打怪那条路）；
 * 3. `skills/warrior.ts` 的 `skillAttack` **先**问「这是不是玩家」，**再**回落怪物；
 * 4. 远端玩家节点有碰撞体（半径 / 偏移来自 `roleBody` 配置）且 `AutoBattle` 认玩家目标；
 *    选中口径「与怪物一致」的两处配套：光圈判据认玩家、按住人不走路；
 * 5. 服务端 `settleOnPlayer` 的判据链齐（自己 / 同房 / 活着 / allow_pk / 队友），
 *    且落账走 `applyMonsterHit` + `markHp` + `pushPlayerHit` + `recordAction`；
 * 6. 广播遍历源包含 `pendingPlayerHits`（没怪的房间也要发得出 PVP 受击）。
 *
 * 附带五条反证（去掉 pk 标记 / 去掉玩家分支 / 去掉 allow_pk 判据 / 遍历源只认怪 / 光圈只认怪），
 * `audit()` 必须判红 —— 否则本守点只是「永远绿」。
 *
 * 用法：node client/tools/test-player-pvp.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SERVER = path.resolve(ROOT, "../server/src/modules/realtime");

const FILES = {
  channel: path.join(ROOT, "assets/ui/utils/net/CombatChannel.ts"),
  skill: path.join(ROOT, "assets/skills/warrior.ts"),
  manager: path.join(ROOT, "assets/ui/core/OtherPlayerManager.ts"),
  combat: path.join(ROOT, "assets/ui/core/AutoBattle.ts"),
  game: path.join(ROOT, "assets/ui/Game.ts"),
  types: path.join(ROOT, "assets/types/skill.ts"),
  disposition: path.join(ROOT, "assets/ui/components/role/RoleDisplay.ts"),
  indicator: path.join(ROOT, "assets/ui/components/hud/MonsterSelectIndicator.ts"),
  pointer: path.join(ROOT, "assets/ui/components/input/RolePointerInput.ts"),
  protocol: path.join(SERVER, "realtime.protocol.ts"),
  settle: path.join(SERVER, "combat-settlement.service.ts"),
  ai: path.join(SERVER, "monster-ai.service.ts"),
};

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) {
    console.log(`  [OK] ${label}`);
    return;
  }
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 去注释（`//` 与块注释）—— 判据只认代码，不认注释里的说明文字 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** 取一个方法 / 函数的函数体（按花括号配平；找不到返回空串） */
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

/** 取两个标记之间的片段（用于签名里带内联对象类型、花括号配平不成立的方法） */
function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  if (start < 0) return "";
  const end = source.indexOf(endMarker, start + startMarker.length);
  return end < 0 ? source.slice(start) : source.slice(start, end);
}

/** 取一个 interface 的字段区 */
function interfaceBodyOf(source, name) {
  return bodyOf(source, `interface ${name} {`);
}

/** interface 里的字段名清单（`a?:` / `a:` 都算） */
function fieldNamesOf(body) {
  const names = [];
  const pattern = /^\s*([A-Za-z_][\w]*)\??\s*:/gm;
  let match;
  while ((match = pattern.exec(body)) !== null) names.push(match[1]);
  return names.sort();
}

/**
 * 职责与判据（反证复用同一份判断）
 * @returns 问题清单：空数组 = 通过
 */
function audit(sources) {
  const problems = [];
  const channel = stripComments(sources.channel);
  const skill = stripComments(sources.skill);
  const manager = stripComments(sources.manager);
  const combat = stripComments(sources.combat);
  const game = stripComments(sources.game);
  const protocol = stripComments(sources.protocol);
  const settle = stripComments(sources.settle);
  const ai = stripComments(sources.ai);

  // ——① 协议两端同形 ——
  const clientHit = interfaceBodyOf(channel, "PlayerHitEntry");
  const serverHit = interfaceBodyOf(protocol, "RealtimePlayerHit");
  if (!clientHit) problems.push("客户端没有 PlayerHitEntry（PVP 受击帧的条目类型）");
  if (!serverHit) problems.push("服务端没有 RealtimePlayerHit（协议改名了？同步本守点）");
  if (clientHit && serverHit) {
    const clientFields = fieldNamesOf(clientHit).join(",");
    const serverFields = fieldNamesOf(serverHit).join(",");
    if (clientFields !== serverFields) {
      problems.push(`PlayerHitEntry 与服务端 RealtimePlayerHit 字段不一致（客户端 [${clientFields}] / 服务端 [${serverFields}]）`);
    }
  }
  if (!/ph\?:\s*PlayerHitEntry\[\]/.test(channel)) problems.push("客户端 MonsterAiFrame 没有 ph（PVP 受击帧没人收）");
  if (!/ph:\s*RealtimePlayerHit\[\]/.test(protocol)) problems.push("服务端 monster-ai 帧没有 ph（受击事件发不出去）");
  if (!/pk\?:\s*true/.test(protocol)) problems.push("服务端 cast 没有 pk 标记（客户端无法表达「打的是人」）");
  if (!/pk\?:\s*true/.test(interfaceBodyOf(protocol, "RealtimeSettleOk"))) {
    problems.push("服务端 settle ok 没有 pk（客户端会拿账号 id 去怪物表里找血条）");
  }
  if (!/pk\?:\s*boolean/.test(interfaceBodyOf(channel, "CombatSettleOk"))) {
    problems.push("客户端 CombatSettleOk 没有 pk（两端口径不一致）");
  }

  // ——② 客户端发得出 pk ——
  // 注意：`sendCast` 的签名里有内联对象类型（`spot?: { x; y }`），花括号配平会截错，
  // 所以按「下一个方法」为界切片
  const sendBody = sliceBetween(channel, "static sendCast(", "static sendWorldJoin(");
  if (!sendBody) problems.push("找不到 CombatChannel.sendCast");
  else {
    if (!/pk\?:\s*boolean/.test(sliceBetween(sendBody, "static sendCast(", "): void"))) {
      problems.push("sendCast 没接 pk 参数（技能实现没法标「打的是人」）");
    }
    if (!/pk\s*\?\s*\{\s*pk:\s*true/.test(sendBody)) problems.push("sendCast 没把 pk 放进帧载荷");
  }

  // ——③ 技能实现：先玩家、后怪物 ——
  const attackBody = bodyOf(skill, "export function skillAttack(");
  if (!attackBody) problems.push("找不到 warriors.skillAttack（技能实现改名了？同步本守点）");
  else {
    const playerAt = attackBody.indexOf("playerAccountIdOf(target)");
    const monsterAt = attackBody.indexOf("monsters.getMonsterData(target)");
    if (playerAt < 0) problems.push("skillAttack 没有玩家分支（点人只会走 getMonsterData → null → 什么都不发）");
    if (monsterAt < 0) problems.push("skillAttack 没有怪物分支（打怪那条路被改坏了？）");
    if (playerAt >= 0 && monsterAt >= 0 && playerAt > monsterAt) {
      problems.push("玩家分支排在怪物分支之后（会先被判成「没有怪物数据」而 return）");
    }
    if (playerAt >= 0 && !/sendCast\(config\.id,\s*playerAccountId,\s*"",\s*undefined,\s*true\)/.test(attackBody)) {
      problems.push("玩家分支没发带 pk 的 cast（服务端只会当打怪处理）");
    }
  }
  if (!/playerAccountIdOf:\s*\(node\)\s*=>\s*OtherPlayerManager\.accountIdOfNode\(node\)/.test(stripComments(sources.disposition))) {
    problems.push("RoleDisplay.buildSkillContext 没注入 playerAccountIdOf（技能实现拿不到「这是不是人」）");
  }

  // ——④ 客户端可选中、可存活判定 ——
  if (!/addComponent\(CircleCollider2D\)/.test(manager)) problems.push("远端玩家节点没有挂碰撞体 —— BattleMath.canAttackTarget 恒 false，点人打不了");
  if (!/collider\.radius\s*=\s*roleBody\.colliderRadius/.test(manager)) problems.push("玩家碰撞体半径没从 roleBody 配置读（写死了就是第二把尺子）");
  if (!/collider\.offset\s*=\s*roleBody\.colliderOffset/.test(manager)) problems.push("玩家碰撞体偏移没从 roleBody 配置读");
  if (!/static accountIdOfNode\(/.test(manager)) problems.push("OtherPlayerManager 没有 accountIdOfNode（节点反查不到账号）");
  if (!/static getClickedPlayer\(/.test(manager)) problems.push("OtherPlayerManager 没有 getClickedPlayer（点击命中不到人）");
  if (!/getClickedMonster\(screenPoint\)\s*\?\?\s*OtherPlayerManager\.getClickedPlayer\(screenPoint\)/.test(stripComments(sources.game ? sources.screenInput : game))) {
    problems.push("ScreenClickInput 的命中顺序里没有玩家（点人不会选中）");
  }
  const aliveBody = bodyOf(combat, "private static isTargetAlive(");
  if (!aliveBody) problems.push("找不到 AutoBattle.isTargetAlive");
  else if (!aliveBody.includes("OtherPlayerManager.isAliveNode(target)")) {
    problems.push("isTargetAlive 不认玩家目标（点人快速攻击第一帧就放弃）");
  }

  // ——④b 选中口径「与怪物一致」的两处配套 ——
  // 光圈：只认怪物数据的话，玩家目标下一帧就被判失效 → 点人没有光圈
  const indicatorBody = bodyOf(stripComments(sources.indicator), "update(): boolean {");
  if (!indicatorBody) problems.push("找不到 MonsterSelectIndicator.update");
  else if (!indicatorBody.includes("OtherPlayerManager.isAliveNode(this.target)")) {
    problems.push("选中光圈不认玩家目标（点人有选中但光圈一帧就消失）");
  }
  // 按住即走：按在人身上若不停手，会先往对方脚下迈一步（与按怪不一致）
  const downBody = bodyOf(stripComments(sources.pointer), "private onMouseDown(");
  if (!downBody) problems.push("找不到 RolePointerInput.onMouseDown");
  else if (!downBody.includes("OtherPlayerManager.getClickedPlayer(screenPoint)")) {
    problems.push("RolePointerInput 按住玩家没拦走路（点人会先迈一步再选中）");
  }

  // ——⑤ 服务端判定链与落账 ——
  const settleBody = bodyOf(settle, "private settleOnPlayer(");
  if (!settleBody) problems.push("服务端没有 settleOnPlayer（PVP 结算缺入口）");
  else {
    for (const [marker, label] of [
      ["targetAccountId === accountId", "「不能打自己」判据"],
      ["roomId !== selfSpot.roomId", "同房判据"],
      ["rulesConfigOf(targetSpot.mapId)", "地图 PK 开关（allow_pk）读库"],
      ["rules.allowPk", "allow_pk 生效判据"],
      ["partyIdOfRole(", "队友免伤判据"],
      ["this.roles.applyMonsterHit(targetAccountId", "落账走角色受伤链（applyMonsterHit）"],
      ["this.presence.markHp(targetAccountId", "权威血量回填在场表（互见血条 / 死亡演出）"],
      ["this.monsterAi.pushPlayerHit(", "受击事件入广播队列"],
      ["this.presence.recordAction(", "出手动作广播（观看者要面向目标）"],
    ]) {
      if (!settleBody.includes(marker)) problems.push(`settleOnPlayer 缺${label}`);
    }
  }
  if (!/if \(cast\.pk\) return this\.settleOnPlayer\(/.test(settle)) problems.push("settleNew 没把 cast.pk 分流到 settleOnPlayer");

  const broadcastBody = bodyOf(ai, "private broadcast(");
  if (!broadcastBody) problems.push("找不到 MonsterAiService.broadcast");
  else if (!/pendingPlayerHits\.keys\(\)/.test(broadcastBody)) {
    problems.push("broadcast 遍历源不含 pendingPlayerHits —— 没怪的图上打人发不出帧");
  }
  if (!/ph\.length\s*===\s*0\)\s*continue/.test(broadcastBody)) problems.push("broadcast 没把 ph 算进「这一帧有没有内容」");

  // ——⑥ 接线：两端都要演 ——
  if (!/MonsterManager\.onPlayerPvpHit\s*=/.test(game)) problems.push("Game 没接线「自己被打」（血球与飘字不会动）");
  if (!/MonsterManager\.onOtherPlayerPvpHit\s*=/.test(game)) problems.push("Game 没接线「别人被打」（受击动作与飘字不演）");
  if (!/getMonsterData\(target\)\)\s*return null/.test(game)) {
    problems.push("怪物信息面板工厂没对玩家返回 null（会拿账号去 monsters 表里取数值）");
  }

  return problems;
}

const sources = {
  channel: fs.readFileSync(FILES.channel, "utf8"),
  skill: fs.readFileSync(FILES.skill, "utf8"),
  manager: fs.readFileSync(FILES.manager, "utf8"),
  combat: fs.readFileSync(FILES.combat, "utf8"),
  game: fs.readFileSync(FILES.game, "utf8"),
  types: fs.readFileSync(FILES.types, "utf8"),
  disposition: fs.readFileSync(FILES.disposition, "utf8"),
  indicator: fs.readFileSync(FILES.indicator, "utf8"),
  pointer: fs.readFileSync(FILES.pointer, "utf8"),
  screenInput: fs.readFileSync(path.join(ROOT, "assets/ui/components/input/ScreenClickInput.ts"), "utf8"),
  protocol: fs.readFileSync(FILES.protocol, "utf8"),
  settle: fs.readFileSync(FILES.settle, "utf8"),
  ai: fs.readFileSync(FILES.ai, "utf8"),
};

console.log("— 一、两端链路：协议同形 + 点得到人 + 服务端真扣血 —");
const problems = audit(sources);
check(problems.length === 0, "PVP 全链路（协议 / 点击 / 技能分流 / 判定 / 落账 / 广播 / 演出）", problems.join("；"));

console.log("— 二、反证（守点自身必须会红） —");

// 反证 A：sendCast 不再带 pk（= 修复前的写法，服务端只会当打怪）
{
  const raw = stripComments(sources.channel);
  const body = sliceBetween(raw, "static sendCast(", "static sendWorldJoin(");
  const withoutPk = body.replace(/\s*\.\.\.\(pk \? \{ pk: true as const \} : \{\}\),?/, "");
  const problemA = audit({ ...sources, channel: raw.replace(body, withoutPk) });
  check(
    problemA.some((item) => item.includes("没把 pk 放进帧载荷")),
    "反向：sendCast 不带 pk → 判红（点人只会被当打怪）",
    problemA.join("；") || "居然全绿",
  );
}

// 反证 B：删掉玩家分支（点人走到 getMonsterData → null → return）
{
  const raw = stripComments(sources.skill);
  const body = bodyOf(raw, "export function skillAttack(");
  const withoutPlayer = body.replace(/const playerAccountId = context\.playerAccountIdOf\(target\);\s*if \(playerAccountId\) \{[\s\S]*?\n\s*\}\r?\n/, "");
  const problemB = audit({ ...sources, skill: raw.replace(body, withoutPlayer) });
  check(
    problemB.some((item) => item.includes("没有玩家分支")),
    "反向：删掉玩家分支 → 判红（点人一个字节都不发）",
    problemB.join("；") || "居然全绿",
  );
}

// 反证 C：服务端不读 allow_pk（安全图也能互相残杀）
{
  const raw = stripComments(sources.settle);
  const body = bodyOf(raw, "private settleOnPlayer(");
  const withoutRules = body.replace(/if \(!rules\.allowPk\)[^\n]*\n/, "");
  const problemC = audit({ ...sources, settle: raw.replace(body, withoutRules) });
  check(
    problemC.some((item) => item.includes("allow_pk 生效判据")),
    "反向：去掉 allow_pk 判据 → 判红（安全区可以杀人了）",
    problemC.join("；") || "居然全绿",
  );
}

// 反证 D：广播遍历源回到只认怪物（没怪的图上打人没有帧）
{
  const raw = stripComments(sources.ai);
  const body = bodyOf(raw, "private broadcast(");
  const runtimesOnly = body.replace(
    /const keys = new Set<string>\(\[\.\.\.this\.runtimes\.keys\(\), \.\.\.this\.pendingPlayerHits\.keys\(\)\]\);/,
    "const keys = new Set<string>([...this.runtimes.keys()]);",
  );
  const problemD = audit({ ...sources, ai: raw.replace(body, runtimesOnly) });
  check(
    problemD.some((item) => item.includes("遍历源不含 pendingPlayerHits")),
    "反向：遍历源只认怪物 → 判红（空图上打人发不出帧）",
    problemD.join("；") || "居然全绿",
  );
}

// 反证 E：光圈判据回到「只认怪物数据」（点人有选中但光圈一帧就没）
{
  const raw = stripComments(sources.indicator);
  const body = bodyOf(raw, "update(): boolean {");
  const monsterOnly = body.replace(
    /const alive = monster \? monster\.hp > 0 : OtherPlayerManager\.isAliveNode\(this\.target\);/,
    "const alive = monster ? monster.hp > 0 : false;",
  );
  const problemE = audit({ ...sources, indicator: raw.replace(body, monsterOnly) });
  check(
    problemE.some((item) => item.includes("选中光圈不认玩家目标")),
    "反向：光圈只认怪物数据 → 判红（点人没有光圈）",
    problemE.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {  console.log("✅ 玩家互殴（PVP）：全部通过");
  process.exit(0);
}
console.log(`FAIL：${failures} 条未通过`);
process.exit(1);
