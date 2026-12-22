#!/usr/bin/env node
/**
 * 「拖技能到快捷栏 → 立刻就能按」的守点（#2129）
 *
 * 现场：技能拖进快捷栏，图标换了、列表的「快捷键」列也更新了，但按数字键 / 点那一格
 * **毫无反应**；切换一次地图之后就好了。
 *
 * 根因（两条出口不一致 + 一条附带隐患）：
 * 1. 槽位的施法回调有两个来源 ——
 *    - `ShortcutKeyBar` 构造（进图 / 切图重建）：`() => SkillManager.release(id)`，直连；
 *    - `StorageManager.changeShortcutKey`（拖拽设键后即时刷新）：`() => StorageManager.shortcutReleaseHandler?.(id)`；
 *    而 `shortcutReleaseHandler` 只在 `SkillManager.release()` 里**惰性注册**。
 *    新号快捷栏全空、本次会话从没调过 `release`（左键普攻走 `releaseBasicAttack`，不注册）
 *    → 刚设的键按下去是 `undefined?.()` → 静默；切图重建走了直连那条 → 突然全好。
 * 2. `ShortcutKeySlot.updateIcon` 把键盘监听注册放在 `if (!this.spriteSrc) return;` 之后，
 *    技能没配图标时回调更新了但监听没装；点击判据 `if (this.spriteSrc && this.onClick)` 同病。
 *
 * 守六件事：
 * 1. `setContextProvider`（进图、任何玩家操作之前）就把 handler 注册好；
 * 2. 设键成功路径**即时**刷新快捷栏（不等切图），四段链路都在；
 * 3. `ShortcutKeySlot` 的键盘注册只看 `onClick`，不受「有没有图标」影响；
 * 4. 点击判据同样只看 `onClick`；
 * 5. 设键后同批刷新技能列表的「快捷键」列（与快捷栏同一份结果）；
 * 6. 五条反证（删进图注册 / 删即时刷新 / 键盘注册挪回早退之后 / 点击判据加回 spriteSrc / 删列表刷新）
 *    全部真实判红 —— 否则本守点只是「永远绿」。
 *
 * 用法：node client/tools/test-shortcut-live-bind.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const FILES = {
  skill: path.join(ROOT, "assets/ui/core/SkillManager.ts"),
  storage: path.join(ROOT, "assets/ui/core/StorageManager.ts"),
  roleUi: path.join(ROOT, "assets/ui/core/RoleUIManager.ts"),
  bottomBar: path.join(ROOT, "assets/ui/components/hud/BottomBar.ts"),
  bar: path.join(ROOT, "assets/ui/components/hud/ShortcutKeyBar.ts"),
  slot: path.join(ROOT, "assets/ui/components/hud/ShortcutKeySlot.ts"),
  listDialog: path.join(ROOT, "assets/ui/components/dialogs/SkillListDialog.ts"),
};

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) {
    failures += 1;
    console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
  }
};

/** 去掉块注释与行注释（注释里出现同名字样不算数） */
function stripComments(source) {
  return source
    .replace(/\r\n/g, "\n") // CRLF 归一化：否则 \r 让 //.*$ 的行尾匹配失效，注释残留误判
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

/** 按大括号配对切方法体（返回含花括号的整段） */
function bodyOf(source, signature) {
  const head = source.indexOf(signature);
  if (head < 0) return "";
  const open = source.indexOf("{", head + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return "";
}

/** 判据集（反证时对替换后的文本重跑同一份） */
function audit(sources) {
  const problems = [];

  // ① 进图即注册：setContextProvider 里调注册（不能只留在 release 里）
  const setProvider = stripComments(sources.skill);
  const providerBody = bodyOf(setProvider, "static setContextProvider(");
  if (!providerBody) problems.push("找不到 SkillManager.setContextProvider");
  else if (!/ensureShortcutHandlerRegistered\s*\(\s*\)/.test(providerBody)) {
    problems.push("setContextProvider 没注册快捷键 handler（新号首次设键按下去是空调用）");
  }
  if (!/function ensureShortcutHandlerRegistered\s*\(/.test(setProvider)) {
    problems.push("SkillManager 里没有幂等的 handler 注册函数");
  }
  if (!/StorageManager\.setShortcutReleaseHandler\s*\(/.test(setProvider)) {
    problems.push("handler 没注入 StorageManager（回调永远是 null）");
  }

  // ② 设键成功 → 即时刷新快捷栏（四段链路）
  const storage = stripComments(sources.storage);
  const changeBody = bodyOf(storage, "static async changeShortcutKey(");
  if (!changeBody) problems.push("找不到 StorageManager.changeShortcutKey");
  else {
    const failEarly = changeBody.indexOf("if (!result)");
    const refreshAt = changeBody.indexOf("RoleUIManager.updateShortcutIcon(");
    if (refreshAt < 0) {
      problems.push("changeShortcutKey 没即时刷新快捷栏（要切图重建才生效）");
    } else if (failEarly >= 0 && refreshAt < failEarly) {
      problems.push("changeShortcutKey 在请求结果判定之前就刷新快捷栏");
    }
    if (!/shortcutReleaseHandler\?\.\s*\(\s*skillId\s*\)/.test(changeBody)) {
      problems.push("changeShortcutKey 的槽位回调没接到注入的释放 handler");
    }
  }
  if (!/bottomBar\?\.updateShortcutIcon\s*\(/.test(stripComments(sources.roleUi))) {
    problems.push("RoleUIManager.updateShortcutIcon 没转发给底栏");
  }
  if (!/shortcutKeyBar\?\.updateSlotIcon\s*\(/.test(stripComments(sources.bottomBar))) {
    problems.push("BottomBar.updateShortcutIcon 没转发给快捷栏");
  }
  if (!/this\.slots\[key\]\?\.updateIcon\s*\(/.test(stripComments(sources.bar))) {
    problems.push("ShortcutKeyBar.updateSlotIcon 没写到对应槽位");
  }

  // ③ 键盘监听只看回调，不受图标影响
  const slot = stripComments(sources.slot);
  const updateBody = bodyOf(slot, "public updateIcon(");
  if (!updateBody) problems.push("找不到 ShortcutKeySlot.updateIcon");
  else {
    const keyAt = updateBody.indexOf("input.on(Input.EventType.KEY_DOWN");
    const emptyReturn = updateBody.indexOf("if (!this.spriteSrc) return");
    if (keyAt < 0) problems.push("updateIcon 没注册键盘监听（数字键按了没反应）");
    else if (emptyReturn >= 0 && keyAt > emptyReturn) {
      problems.push("键盘监听在「没图标就早退」之后（缺图标的技能按键无效）");
    }
    if (!/this\.onClick\s*=\s*onClick/.test(updateBody)) {
      problems.push("updateIcon 没更新槽位回调（按键会打上一次的技能）");
    }
  }

  // ④ 点击只看回调
  const clickBody = bodyOf(slot, "private onSlotClick(");
  if (!clickBody) problems.push("找不到 ShortcutKeySlot.onSlotClick");
  else if (/this\.spriteSrc\s*&&/.test(clickBody)) {
    problems.push("onSlotClick 仍按「有没有图标」判点击（缺图标时点不动）");
  } else if (!/this\.onClick\?\.\s*\(\)/.test(clickBody)) {
    problems.push("onSlotClick 没走槽位回调");
  }

  // ⑤ 技能列表的「快捷键」列同批刷新（与快捷栏是同一份设键结果）
  if (!/RoleUIManager\.refreshSkillList\s*\(\s*\)/.test(stripComments(sources.storage))) {
    problems.push("设键后没刷新技能列表（那一行还写着旧键位，要关掉重开）");
  }
  if (!/static refreshSkillList\s*\(/.test(stripComments(sources.roleUi))) {
    problems.push("RoleUIManager 没有 refreshSkillList 转发口");
  }
  if (!/registerSkillList\s*\(\s*this\.skillListDialog\s*\)/.test(stripComments(sources.bottomBar))) {
    problems.push("BottomBar 没注册技能列表视图（refreshSkillList 恒为空转）");
  }
  if (!/public refresh\s*\(\s*\)/.test(stripComments(sources.listDialog))) {
    problems.push("SkillListDialog 没有对外 refresh 入口");
  }

  return problems;
}

function main() {
  const sources = {
    skill: fs.readFileSync(FILES.skill, "utf8"),
    storage: fs.readFileSync(FILES.storage, "utf8"),
    roleUi: fs.readFileSync(FILES.roleUi, "utf8"),
    bottomBar: fs.readFileSync(FILES.bottomBar, "utf8"),
    bar: fs.readFileSync(FILES.bar, "utf8"),
    slot: fs.readFileSync(FILES.slot, "utf8"),
    listDialog: fs.readFileSync(FILES.listDialog, "utf8"),
  };

  console.log("— 一、进图即注册施法回调（setContextProvider）—");
  const problems = audit(sources);
  for (const item of problems) check(item, false);
  if (problems.length === 0) check("", true);

  console.log("— 二、反证：五条都必须判红 —");

  // 反证 A：setContextProvider 里不再注册（回到「只有 release 惰性注册」）
  {
    const raw = stripComments(sources.skill);
    const body = bodyOf(raw, "static setContextProvider(");
    const bad = body.replace(/\n\s*ensureShortcutHandlerRegistered\s*\(\s*\)\s*;/, "");
    const result = audit({ ...sources, skill: raw.replace(body, bad) });
    check(
      "反证 A：删掉进图注册 → 判红（新号首次设键按不动）",
      result.some((item) => item.includes("setContextProvider 没注册")),
      result.join("；") || "居然全绿",
    );
  }

  // 反证 B：设键成功后不即时刷新（只能等切图重建）
  {
    const raw = stripComments(sources.storage);
    const body = bodyOf(raw, "static async changeShortcutKey(");
    const bad = body.replace(/^\s*RoleUIManager\.updateShortcutIcon\([^;]*\);\s*$/m, "");
    const result = audit({ ...sources, storage: raw.replace(body, bad) });
    check(
      "反证 B：删掉即时刷新 → 判红（拖完必须切图才生效）",
      result.some((item) => item.includes("没即时刷新快捷栏")),
      result.join("；") || "居然全绿",
    );
  }

  // 反证 C：键盘注册挪回「没图标就早退」之后
  // 当前实现已删掉早退（缺图标技能也要能按），所以这里先还原那条早退，
  // 再把键盘注册块挪到它后面，验证判据仍能抓到「注册被清槽/早退挡住」。
  {
    const raw = stripComments(sources.slot);
    const body = bodyOf(raw, "public updateIcon(");
    const keyBlock = /if \(this\.onClick\) \{\s*input\.on\(Input\.EventType\.KEY_DOWN, this\.onKeyDown, this\);\s*\}/.exec(body);
    let bad = body;
    if (keyBlock) {
      const moved = body.slice(0, keyBlock.index) + body.slice(keyBlock.index + keyBlock[0].length);
      bad = moved.replace(
        /(this\.offKeyDown\(\);)/,
        "$1\n    if (!this.spriteSrc) return;\n    if (this.onClick) {\n      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);\n    }",
      );
    }
    const result = audit({ ...sources, slot: raw.replace(body, bad) });
    check(
      "反证 C：键盘监听挪到早退之后 → 判红（缺图标的技能按键无效）",
      result.some((item) => item.includes("键盘监听在")),
      result.join("；") || "居然全绿",
    );
  }

  // 反证 D：点击判据加回「必须要有图标」
  {
    const raw = stripComments(sources.slot);
    const body = bodyOf(raw, "private onSlotClick(");
    const bad = body.replace(/this\.onClick\?\.\s*\(\)/, "if (this.spriteSrc && this.onClick) this.onClick()");
    const result = audit({ ...sources, slot: raw.replace(body, bad) });
    check(
      "反证 D：点击判据加回 spriteSrc → 判红（缺图标点不动）",
      result.some((item) => item.includes("onSlotClick 仍按")),
      result.join("；") || "居然全绿",
    );
  }

  // 反证 E：设键后不刷新技能列表（那一列要关掉重开才对）
  // 全局替换：changeShortcutKey 与换位 moveShortcutKey 两处都会刷新列表，删一处不够（另一处还在会假绿）。
  {
    const raw = stripComments(sources.storage);
    const bad = raw.replace(/^\s*RoleUIManager\.refreshSkillList\(\);\s*$/gm, "");
    const result = audit({ ...sources, storage: bad });
    check(
      "反证 E：删掉列表刷新 → 判红（行里还写着旧键位）",
      result.some((item) => item.includes("没刷新技能列表")),
      result.join("；") || "居然全绿",
    );
  }

  console.log("");
  if (failures === 0) {
    console.log("PASS：快捷栏设键即时生效（进图注册 + 设键刷新 + 列表同步 + 回调不依赖图标 + 反证）全部通过。");
  } else {
    console.log(`失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
