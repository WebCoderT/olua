#!/usr/bin/env node
/**
 * 远端玩家「状态身上特效」同步守点（#2133）
 *
 * 现象：自己放金刚护体 / 嗜血狂暴，图标与身上特效都正常；**别人屏幕上只看得到抬手与
 * 技能伴随特效，状态身上特效永远不出现**（后进图的人反而看得到 —— 他是首见建视图时
 * 无条件装配过一次）。
 *
 * 根因两处：
 * 1. 客户端外观键只比 `sx|c|w|f`（四件套），而服务端增量判据是全字段（含 `st`）。
 *    互见帧每次确实带了新的 `st`，客户端算出来同一个键 → 不 `applyAppearance` → 直接丢掉。
 *    同一处也丢贵族常驻特效 `ne`、称号档 `ti`、军衔阶 `rk` 的在线变化。
 *    （#2391：步频 `sr` 已下线 —— 动作速度改走全局 `speed_settings`，互见帧不再带它）
 * 2. 服务端外观是 5 秒懒刷新：挂状态不改角色行，别人最多要等 5 秒才看到盾亮起来。
 *
 * 守五件事：
 * 1. 客户端外观键覆盖 `st` / `ne` / `ti` / `rk`（与服务端 `appearanceKey` 同口径；不再含 `sr`），
 *    且 `st` 坏形状（旧服务端不带）按空清单兜；
 * 2. 键变了就整份重装配（`upsert` 里 `key !== view.appearanceKey` → `applyAppearance`）；
 * 3. `applyAppearance` 的状态按 id 差集增删（挂上 / 摘掉走同一条，不会只加不减）；
 * 4. `RoleStatusService` 的两个写入口（`apply` / `clearOfRole`）都发 `onChanged`；
 * 5. `PlayerPresenceService` 把 `onChanged` 接到 `invalidateAppearanceOfRole`（下一拍重读，
 *    不等 5 秒懒刷新；实行为由 `e2e-player-presence-appearance` 的时效断言钉）。
 *
 * 附带五条反证（键去掉 st / 键去掉 ne / 状态只加不减 / 清空不发事件 / 互见不接事件），
 * `audit()` 必须判红 —— 否则本守点只是「永远绿」。
 *
 * 用法：node client/tools/test-remote-status-sync.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const MANAGER = path.join(ROOT, "assets/ui/core/OtherPlayerManager.ts");
const PRESENCE = path.join(ROOT, "..", "server/src/modules/realtime/player-presence.service.ts");
const STATUS = path.join(ROOT, "..", "server/src/modules/roles/role-status.service.ts");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) {
    console.log(`  [OK] ${label}`);
    return;
  }
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 去注释（`//` 与块注释）—— 判据只认代码，反证也基于这一份文本替换（含注释原文会命中不到） */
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

/** 外观键必须覆盖的字段（字段缩写见 #768 / #1978；#2391 起不再含 sr） */
const KEY_FIELDS = [
  ["appearance.st", "生效状态 st"],
  ["appearance.ne", "贵族常驻特效 ne"],
  ["appearance.ti", "称号档 ti"],
  ["appearance.rk", "军衔阶 rk"],
];

/**
 * 职责与判据（反证复用同一份判断）
 * @returns 问题清单：空数组 = 通过
 */
function audit(sources) {
  const problems = [];
  const manager = stripComments(sources.manager);
  const presence = stripComments(sources.presence);
  const status = stripComments(sources.status);

  // —— 1. 客户端外观键：全字段 ——
  const keyBody = bodyOf(manager, "function appearanceKey(");
  if (!keyBody) problems.push("找不到客户端 appearanceKey（改名了？同步本守点）");
  else {
    for (const [token, label] of KEY_FIELDS) {
      if (!keyBody.includes(token)) problems.push(`客户端外观键没覆盖${label}（${token}）—— 服务端判「外观变了」而这边判「没变」，条目被静默丢掉`);
    }
    if (!keyBody.includes("Array.isArray(appearance.st)")) {
      problems.push("客户端外观键没兜住 st 的坏形状（旧服务端不带 st 时会抛错）");
    }
    // #2391：sr 已下线（互见帧不再带，速度走全局 speed_settings）—— 键里不许再拼 speed 段
    if (keyBody.includes("appearance.sr")) {
      problems.push("客户端外观键还带着已下线的步频 sr（#2391 互见帧不再带 sr，两端键都不含 speed 段）");
    }
  }

  // —— 1b. 服务端同口径（客户端那份必须与它对得上）——
  const serverKey = bodyOf(presence, "private appearanceKey(");
  if (!serverKey) problems.push("找不到服务端 PlayerPresenceService.appearanceKey（改签名了？）");
  else if (!serverKey.includes("appearance.st.join")) problems.push("服务端外观键没带 st —— 那互见帧永远不会因为状态变化而重发");

  // —— 2. 键变了就整份重装配 ——
  const upsertBody = bodyOf(manager, "private static upsert(");
  if (!upsertBody) problems.push("找不到 OtherPlayerManager.upsert");
  else {
    if (!upsertBody.includes("key !== view.appearanceKey") || !upsertBody.includes("this.applyAppearance(view, appearance)")) {
      problems.push("upsert 不按外观键变化重新装配（st / ne / ti / rk 的变化到不了视图）");
    }
    if (!upsertBody.includes("view.appearanceKey = key")) problems.push("upsert 没记住新的外观键（下一帧会反复重装配）");
  }

  // —— 3. 状态按 id 差集增删 ——
  const applyBody = bodyOf(manager, "private static applyAppearance(");
  if (!applyBody) problems.push("找不到 OtherPlayerManager.applyAppearance");
  else {
    if (!applyBody.includes("view.effects.apply(statusId, null)")) {
      problems.push("applyAppearance 只加不减：状态掉了 / 到期了，别人屏幕上的身上特效不会摘");
    }
    if (!applyBody.includes("view.statusIds = nextIds")) problems.push("applyAppearance 没记录本次状态清单（下一帧无从比较）");
  }

  // —— 4. 状态写入口发事件 ——
  const statusApply = bodyOf(status, "): RoleStatusRow | null {");
  const statusClear = bodyOf(status, "clearOfRole(roleId: string)");
  if (!statusApply) problems.push("找不到 RoleStatusService.apply");
  else if (!statusApply.includes("this.onChanged?.(roleId)")) {
    problems.push("RoleStatusService.apply 不发 onChanged —— 挂 buff 后别人要等 5 秒懒刷新");
  }
  if (!statusClear) problems.push("找不到 RoleStatusService.clearOfRole");
  else if (!statusClear.includes("this.onChanged?.(roleId)")) {
    problems.push("RoleStatusService.clearOfRole 不发 onChanged —— 死亡 / 下线后别人身上的特效还挂着");
  }

  // —— 5. 互见接事件 ——
  const bootBody = bodyOf(presence, "onApplicationBootstrap(): void");
  if (!bootBody) problems.push("找不到 PlayerPresenceService.onApplicationBootstrap");
  else if (!/this\.roleStatuses\.onChanged\s*=\s*\(roleId\)\s*=>\s*this\.invalidateAppearanceOfRole\(roleId\)/.test(bootBody)) {
    problems.push("互见没把状态变化接到 invalidateAppearanceOfRole（事件没人消费 = 还是 5 秒懒刷新）");
  }
  const invalidateBody = bodyOf(presence, "invalidateAppearanceOfRole(roleId: string): void");
  if (!invalidateBody) problems.push("没有 PlayerPresenceService.invalidateAppearanceOfRole");
  else {
    if (!invalidateBody.includes("entry.roleId === roleId")) problems.push("invalidateAppearanceOfRole 没按 roleId 找条目");
    if (!invalidateBody.includes("entry.appearanceAt = Number.NEGATIVE_INFINITY")) {
      problems.push("invalidateAppearanceOfRole 没把外观快照打过期（下一拍不会重读）");
    }
  }

  return problems;
}

const sources = {
  manager: fs.readFileSync(MANAGER, "utf8"),
  presence: fs.readFileSync(PRESENCE, "utf8"),
  status: fs.readFileSync(STATUS, "utf8"),
};

console.log("— 一、远端状态特效：外观键全字段 + 即时失效 + 差集增删 —");
const problems = audit(sources);
check(problems.length === 0, "客户端认 st / ne / ti / rk（sr 已下线 #2391），服务端状态变化即时重发", problems.join("；"));

console.log("— 二、反证（守点自身必须会红） —");
const client = stripComments(sources.manager);
const keyBody = bodyOf(client, "function appearanceKey(");
if (keyBody) {
  // 反证 A：键里去掉生效状态（= 修复前的写法）
  const noStatus = keyBody.replace(/Array\.isArray\(appearance\.st\)[^,\n]*,/, "");
  const problemA = audit({ ...sources, manager: client.replace(keyBody, noStatus) });
  check(
    problemA.some((item) => item.includes("生效状态 st")),
    "反向：外观键去掉 st → 判红（挂 buff 不重装配，修复前就是这个症状）",
    problemA.join("；") || "居然全绿",
  );

  // 反证 B：键里去掉贵族常驻特效
  const noNoble = keyBody.replace(/const noble = [^;]+;/, 'const noble = "-";');
  const problemB = audit({ ...sources, manager: client.replace(keyBody, noNoble) });
  check(
    problemB.some((item) => item.includes("贵族常驻特效 ne")),
    "反向：外观键去掉 ne → 判红（换贵族档别人看不到）",
    problemB.join("；") || "居然全绿",
  );

  // 反证 C：状态只加不减（到期了还不摘）
  const applyBody = bodyOf(client, "private static applyAppearance(");
  const addOnly = applyBody.replace("if (nextIds.indexOf(statusId) < 0) view.effects.apply(statusId, null);", "if (nextIds.indexOf(statusId) < 0) continue;");
  const problemC = audit({ ...sources, manager: client.replace(applyBody, addOnly) });
  check(
    problemC.some((item) => item.includes("只加不减")),
    "反向：状态只加不减 → 判红（到期 / 被清后特效不摘）",
    problemC.join("；") || "居然全绿",
  );
}

const status = stripComments(sources.status);
const clearBody = bodyOf(status, "clearOfRole(roleId: string)");
if (clearBody) {
  // 反证 D：死亡 / 下线清空不发事件
  const quiet = clearBody.replace("this.onChanged?.(roleId);", "");
  const problemD = audit({ ...sources, status: status.replace(clearBody, quiet) });
  check(
    problemD.some((item) => item.includes("clearOfRole 不发 onChanged")),
    "反向：清空状态不发事件 → 判红（死后特效还挂着）",
    problemD.join("；") || "居然全绿",
  );
}

const presence = stripComments(sources.presence);
const bootBody = bodyOf(presence, "onApplicationBootstrap(): void");
if (bootBody) {
  // 反证 E：互见不接事件（回到 5 秒懒刷新）
  const unwired = bootBody.replace("this.roleStatuses.onChanged = (roleId) => this.invalidateAppearanceOfRole(roleId);", "");
  const problemE = audit({ ...sources, presence: presence.replace(bootBody, unwired) });
  check(
    problemE.some((item) => item.includes("没把状态变化接到 invalidateAppearanceOfRole")),
    "反向：互见不接状态事件 → 判红（又回到 5 秒延迟）",
    problemE.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {
  console.log("✅ 远端状态身上特效同步：全部通过");
  process.exit(0);
}
console.log(`FAIL：${failures} 条未通过`);
process.exit(1);
