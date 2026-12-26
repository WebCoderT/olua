#!/usr/bin/env node
/**
 * 基础攻击可绑快捷栏（#2125，放开 #1743 的「左键专用、不占键位」口径）守点
 *
 * 背景：当时为「普攻 = 左键」在**三处**都拦了拖拽设键 —— 任意一处漏改，玩家看到的现象都是
 * 「拖过去只弹一句提示」或「设好了切图重进就没了」。这个守点把三处一起钉住，并顺带钉住
 * 「按数字键真的放得出去」所需的那条施法路径（`SkillManager.release` → `tryCast` 的无目标回落）。
 *
 * 守五件事：
 * 1. `SkillRow` 的拖拽落点不再有 `dragBlocked` 分支，`dragSkillId` 恒为行内技能（含基础攻击）；
 * 2. `StorageManager.changeShortcutKey` 不再按 `isBasicAttack` 早退（仍是服务端权威写入）；
 * 3. `role-cache` 读档不再把基础攻击从槽位里清掉（#2019 之后本地清空 = 「设好重进就没了」）；
 * 4. 按键释放走得通：`release` → `tryCast`，要求合法目标的攻击技能无选中且非挂机时提示
 *    「无目标无法攻击」、已选中但超距时交给 `AutoBattle` 自动寻路接近 —— 且 `SkillManager`
 *    全文**没有**针对基础攻击的拒绝分支；
 * 5. 死文案已删：`skill_basic_no_shortcut_tip` 不再存在于 `texts`，也没有别处引用。
 *
 * 附带五条反证（拖拽加回拦截 / 设键加回早退 / 读档加回清空 / 去掉超距自动接近 / 改回自动找最近怪），
 * `audit()` 必须判红 —— 否则本守点只是「永远绿」。
 *
 * 用法：node client/tools/test-basic-attack-shortcut.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

const FILES = {
  row: path.join(ROOT, "assets/ui/components/dialogs/SkillRow.ts"),
  list: path.join(ROOT, "assets/ui/components/dialogs/SkillListDialog.ts"),
  storage: path.join(ROOT, "assets/ui/core/StorageManager.ts"),
  cache: path.join(ROOT, "assets/ui/core/storage/role-cache.ts"),
  skillManager: path.join(ROOT, "assets/ui/core/SkillManager.ts"),
  texts: path.join(ROOT, "assets/configs/texts.ts"),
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

/** 本守点的全部判据；返回不满足项（空数组 = 全绿） */
function audit(sources) {
  const problems = [];

  // ——① 拖拽落点：不再有「基础攻击不给绑」的分支 ——
  const row = stripComments(sources.row);
  if (/dragBlocked/.test(row)) problems.push("SkillRow 还有 dragBlocked（拖拽仍按基础攻击分流）");
  if (/basicAttack \? null : skillId/.test(row)) problems.push("SkillRow 的 dragSkillId 仍排除了基础攻击");
  const dragEnd = bodyOf(row, "private onIconDragEnd(");
  if (!dragEnd) problems.push("找不到 SkillRow.onIconDragEnd");
  else {
    if (!/StorageManager\.changeShortcutKey\(slot, this\.dragSkillId\)/.test(dragEnd)) {
      problems.push("拖拽松手没有走 changeShortcutKey（设键入口断了）");
    }
    if (/onOpenShortcut/.test(dragEnd) || /dragBlocked/.test(dragEnd)) {
      problems.push("拖拽松手仍有基础攻击的提示分支（拖过去不落子）");
    }
  }
  if (/onOpenShortcut/.test(row)) problems.push("SkillRow 仍持有 onOpenShortcut 回调位（基础攻击被排除）");

  // ——② 设键写入：不再按基础攻击早退 ——
  const storage = stripComments(sources.storage);
  const changeBody = bodyOf(storage, "static async changeShortcutKey(");
  if (!changeBody) problems.push("找不到 StorageManager.changeShortcutKey");
  else {
    if (/isBasicAttack/.test(changeBody)) problems.push("changeShortcutKey 仍按 isBasicAttack 早退（拖了不写）");
    if (!/RoleApi\.setShortcutKey\(/.test(changeBody)) {
      problems.push("changeShortcutKey 没走 RoleApi.setShortcutKey（#2019 的服务端权威写入被改了）");
    }
  }

  // ——③ 读档：不再把基础攻击从槽位里清掉 ——
  const cache = stripComments(sources.cache);
  if (!/alignShortcutKeys\(role\.shortcutKeys\)/.test(cache)) {
    problems.push("role-cache 没再对齐 shortcutKeys（槽位口径断了）");
  }
  if (/isBasicAttackSkill/.test(cache)) {
    problems.push("role-cache 仍把基础攻击从槽位里清掉（设好键切图重进就没了）");
  }

  // ——④ 按键释放：普攻走同一条施法路径，目标口径按「要求有合法目标」——
  const manager = stripComments(sources.skillManager);
  const releaseBody = bodyOf(manager, "static release(");
  if (!releaseBody || !/this\.tryCast\(skillId, false\)/.test(releaseBody)) {
    problems.push("SkillManager.release 没走 tryCast（快捷栏按键释放断了）");
  }
  const castBody = bodyOf(manager, "private static tryCast(");
  if (!castBody) problems.push("找不到 SkillManager.tryCast");
  else {
    if (!/needsSelectedTarget\(config\)/.test(castBody)) {
      problems.push("tryCast 没走 needsSelectedTarget（管理端「要求有合法目标」没生效）");
    }
    if (/getNearestMonster\(/.test(castBody)) {
      problems.push("tryCast 仍偷偷找最近怪（无选中目标时应该提示无目标无法攻击）");
    }
    if (!/skill_no_target_tip/.test(castBody) || !/AutoBattle\.isHangEnabled\(\)/.test(castBody)) {
      problems.push("tryCast 无选中且非挂机时没提示无目标无法攻击");
    }
    if (!/AutoBattle\.requestSkill\(skillId, target\)/.test(castBody)) {
      problems.push("tryCast 已选中目标超距时不交给 AutoBattle 自动寻路接近");
    }
    // 基础攻击在**释放路径上**不许有特判；轮转排序里的 `isBasicAttack === true` 标注是另一回事
    if (/isBasicAttack/.test(castBody) || /isBasicAttack/.test(releaseBody)) {
      problems.push("SkillManager 的释放路径仍对基础攻击有特判（按键释放会被拒）");
    }
  }

  // ——⑤ 死文案：不在了，也没人再引用 ——
  if (/skill_basic_no_shortcut_tip/.test(sources.texts)) {
    problems.push("texts 里还留着「基础攻击不能设快捷键」的文案");
  }
  if (/skill_basic_no_shortcut_tip/.test(sources.list)) {
    problems.push("技能列表仍引用「基础攻击不能设快捷键」提示");
  }

  return problems;
}

const sources = {
  row: fs.readFileSync(FILES.row, "utf8"),
  list: fs.readFileSync(FILES.list, "utf8"),
  storage: fs.readFileSync(FILES.storage, "utf8"),
  cache: fs.readFileSync(FILES.cache, "utf8"),
  skillManager: fs.readFileSync(FILES.skillManager, "utf8"),
  texts: fs.readFileSync(FILES.texts, "utf8"),
};

console.log("基础攻击可绑快捷栏（#2125）");
console.log("");
console.log("— 一、三处拦截都撤了 —");
const problems = audit(sources);
for (const file of ["row", "storage", "cache"]) {
  const label = { row: "SkillRow（拖拽落点）", storage: "StorageManager（设键写入）", cache: "role-cache（读档对齐）" }[file];
  const related = problems.filter((item) => item.includes(file === "row" ? "SkillRow" : file === "storage" ? "changeShortcutKey" : "role-cache"));
  check(related.length === 0, `${label} 不再拦基础攻击`, related.join("；"));
}

console.log("");
console.log("— 二、按键真的放得出去 —");
const castProblems = problems.filter((item) => item.includes("release") || item.includes("tryCast") || item.includes("SkillManager"));
check(castProblems.length === 0, "release → tryCast（无目标提示 / 超距自动寻路接近）", castProblems.join("；"));

console.log("");
console.log("— 三、死文案已清 —");
const textProblems = problems.filter((item) => item.includes("texts") || item.includes("技能列表"));
check(textProblems.length === 0, "「基础攻击不能设快捷键」文案与引用都没了", textProblems.join("；"));

console.log("");
console.log("— 四、反证（判据必须判红）—");
{
  // A：拖拽松手加回「基础攻击」早退（现象 = 拖过去只弹提示）
  const raw = stripComments(sources.row);
  const body = bodyOf(raw, "private onIconDragEnd(");
  const blocked = body.replace(
    /StorageManager\.changeShortcutKey\(slot, this\.dragSkillId\);/,
    "if (this.dragBlocked) { return; }\n    StorageManager.changeShortcutKey(slot, this.dragSkillId);",
  );
  const problemA = audit({ ...sources, row: raw.replace(body, blocked) });
  check(
    problemA.some((item) => item.includes("dragBlocked")),
    "反向：拖拽松手加回基础攻击拦截 → 判红",
    problemA.join("；") || "居然全绿",
  );
}
{
  // B：设键写入加回早退（现象 = 落子回调走完但库里没变）
  const raw = stripComments(sources.storage);
  const body = bodyOf(raw, "static async changeShortcutKey(");
  const blocked = body.replace(
    /const role = RoleCache\.findOnlineRole\(\);/,
    "if (skills.get(skillId)?.isBasicAttack) return false;\n    const role = RoleCache.findOnlineRole();",
  );
  const problemB = audit({ ...sources, storage: raw.replace(body, blocked) });
  check(
    problemB.some((item) => item.includes("isBasicAttack")),
    "反向：changeShortcutKey 加回基础攻击早退 → 判红",
    problemB.join("；") || "居然全绿",
  );
}
{
  // C：读档加回清空（现象 = 设好键切图重进就没了）
  const raw = stripComments(sources.cache);
  const marker = "role.shortcutKeys = alignShortcutKeys(role.shortcutKeys);";
  if (!raw.includes(marker)) check(false, "反向：找不到 alignShortcutKeys 锚点", "本守点需要跟着源码更新");
  else {
    const wiped = raw.replace(
      marker,
      `${marker}\n    for (const config of role.shortcutKeys) {\n      if (config.skillId && isBasicAttackSkill(config.skillId)) config.skillId = null;\n    }`,
    );
    const problemC = audit({ ...sources, cache: wiped });
    check(
      problemC.some((item) => item.includes("role-cache")),
      "反向：读档加回清空 → 判红（设好键重进就没了）",
      problemC.join("；") || "居然全绿",
    );
  }
}
{
  // D：已选中目标超距时不再自动寻路接近（现象 = 选中远怪后站桩打空）
  const raw = stripComments(sources.skillManager);
  const body = bodyOf(raw, "private static tryCast(");
  const withoutApproach = body.replace(/AutoBattle\.requestSkill\(skillId, target\)/g, "false");
  const problemD = audit({ ...sources, skillManager: raw.replace(body, withoutApproach) });
  check(
    problemD.some((item) => item.includes("AutoBattle")),
    "反向：去掉超距自动寻路接近 → 判红（选中目标打不到）",
    problemD.join("；") || "居然全绿",
  );
}
{
  // E：把「无目标提示」改回「自动找最近怪」（现象 = 没选中也能打，选不选中没区别）
  const raw = stripComments(sources.skillManager);
  const body = bodyOf(raw, "private static tryCast(");
  const withNearest = body.replace(
    "if (!target || !isValid(target) || !isSelectableTargetAlive(target)) target = null;",
    "target = context.monsters.getNearestMonster(context.caster.getWorldPosition(), config.distance);",
  );
  const problemE = audit({ ...sources, skillManager: raw.replace(body, withNearest) });
  check(
    problemE.some((item) => item.includes("最近怪")),
    "反向：改回自动找最近怪 → 判红（没选中也会出手）",
    problemE.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {
  console.log("基础攻击可绑快捷栏：全部通过");
} else {
  console.log(`基础攻击可绑快捷栏：${failures} 项不通过`);
  process.exitCode = 1;
}
