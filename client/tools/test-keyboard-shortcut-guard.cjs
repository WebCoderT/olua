#!/usr/bin/env node
/**
 * 键盘快捷键「静默失效」守点（#2038）
 *
 * 线上现象：底栏字母快捷键（角色 C / 背包 B / 技能 K / 组队 Z / 好友 F）会偶发全部失效，
 * 点击正常、技能 1~9 正常，只有刷新页面才恢复。根因链（三处结构性缺陷，缺一条都不会复发）：
 *
 *  A. `Alt` / `Ctrl` 状态只靠 KEY_UP 归位，而切窗口 / EditBox 抢焦点会丢掉 KEY_UP →
 *     状态永久「按着」；`BottomNavButton` 早先是「Alt 按住就吞掉所有字母键」→ 整排静默失效。
 *     只有刷新页面（模块重新求值）才归 false，与「重进场景不恢复」的表现一致。
 *  B. `Alt` 让路本应只针对 `Alt+Z`（挂机组合键），不该一票否决所有字母键。
 *  C. Web 端引擎的键盘事件挂在 `#GameCanvas` 上，EditBox 编辑结束只 blur DOM input，
 *     焦点回 body → 键盘事件整段断流；项目零补救，玩家打完字再按键就「没反应」。
 *
 * 钉住的四件事：
 *  1. KeyboardFocusGuard 装了「页面隐藏 / 窗口失焦 / 焦点回到 body」三条监听，且焦点回收的是 canvas；
 *  2. ModifierKeys 失焦清态 + Alt 超窗自愈（阈值来自 configs，不写死）；
 *  3. RoleKeyboardInput 失焦清 WASD / Shift，销毁时退订；
 *  4. BottomNavButton 的 Alt 让路只对 Z 生效、解锁态跟随等级刷新（BottomBar.update 驱动）。
 *
 * #2041 追加的两件事（同一处焦点的另一面：输入框打字时快捷键反而全活着）：
 *  5. TextInputState 按**实例**跟踪 EditBox 编辑态（含 DOM activeElement 兜底），并有登记点
 *     （createInputBox / InputField.onLoad）；
 *  6. 六个全局键盘消费方都在按键现场 `isTextEditing()` 早退（技能 / 底栏字母 / ESC 系列 /
 *     WASD / NPC 回车 / 修饰键），且 KeyboardFocusGuard 的焦点回收「延一拍 + 输入中绝不抢」。
 *
 * 反证方式（改完必须红，否则守点是空壳）：
 *  - 把 `BottomNavButton.onKeyDown` 的「只让 Z」改回 `if (isAltPressed()) return;` → 一·四条红；
 *  - 删掉 `ModifierKeys` 的 `onKeyboardFocusLost(resetModifierKeys)` → 一·五条红；
 *  - 删掉 `isAltPressed` 的超窗复位分支 → 二·二条红；
 *  - 删掉 `RoleKeyboardInput.destroy` 里的 `offFocusLost?.()` → 三·三条红；
 *  - 删掉任一消费点（技能槽 / 底栏 / ESC 系列 / WASD / NPC / 修饰键）的 `isTextEditing()` 早退
 *    或 `restoreCanvasFocus` 的「输入中不抢」→ 七 / 八段红。
 *
 * 用法：node client/tools/test-keyboard-shortcut-guard.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const GUARD = "assets/ui/utils/input/KeyboardFocusGuard.ts";
const TEXT_STATE = "assets/ui/utils/input/TextInputState.ts";
const MODIFIERS = "assets/ui/utils/input/ModifierKeys.ts";
const ROLE_KEYS = "assets/ui/components/input/RoleKeyboardInput.ts";
const NAV_BUTTON = "assets/ui/components/hud/BottomNavButton.ts";
const NAV_BAR = "assets/ui/components/hud/BottomNavBar.ts";
const BOTTOM_BAR = "assets/ui/components/hud/BottomBar.ts";
const SHORTCUT_SLOT = "assets/ui/components/hud/ShortcutKeySlot.ts";
const GAME = "assets/ui/Game.ts";
const NPC_DIALOG = "assets/ui/components/dialogs/NpcDialog.ts";
const UI_HELPER = "assets/ui/helpers/UiHelper.ts";
const INPUT_FIELD = "assets/ui/components/common/InputField.ts";
const INPUT_CONFIG = "assets/configs/input.ts";

const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** 按大括号配对切出一个方法/函数的函数体（含签名行到闭合括号） */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start);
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

function main() {
  //#region 一、KeyboardFocusGuard：三条失焦监听 + 焦点还给 canvas
  const guardSrc = stripComments(read(GUARD));
  check("KeyboardFocusGuard 模块存在", guardSrc.length > 0);

  const install = methodBody(guardSrc, "export function installKeyboardFocusGuard(");
  check("install 装了引擎的页面隐藏事件（Web 切标签 / 切窗口）", /game\.on\(Game\.EVENT_HIDE,\s*notifyFocusLost\)/.test(install));
  check("install 补了 window blur（同屏切窗口时页面仍可见，EVENT_HIDE 不触发）", /addEventListener\("blur",\s*notifyFocusLost\)/.test(install));
  check("install 补了 focusout → 焦点回收", /addEventListener\("focusout",\s*restoreCanvasFocus\)/.test(install));
  check("install 幂等（多消费方订阅只装一次）", /if \(installed\) return;/.test(install));

  const restore = methodBody(guardSrc, "function restoreCanvasFocus(");
  check("restoreCanvasFocus 存在", !!restore);
  check("焦点还停在别的输入框时不抢（否则玩家没法连续输入）", /activeElement\s*!==\s*browserDocument\.body/.test(restore));
  check("焦点回到 body 时把键盘还给 canvas（引擎键盘事件挂在 #GameCanvas 上）", /canvas\?\.focus\?\.\(\)/.test(restore));
  check("非浏览器平台不碰 DOM（sys.isBrowser 门禁）", /sys\.isBrowser/.test(guardSrc) && /browserWindowOf\(\)/.test(guardSrc));
  // #2041：同步抢焦点会把输入框刚拿到的焦点抢掉 → 必须延一拍再判断
  check("焦点回收延一拍（点击输入框时 canvas 先失焦，activeElement 还是 body）", /setTimeout\(\(\) => \{/.test(restore) && /\}, 0\);/.test(restore));
  check("正在输入时绝不抢焦点（抢了字就打不进输入框）", /if \(isTextEditing\(\)\)/.test(restore));
  check("抢不到焦点时顺手清游戏键态（否则按着 W 点输入框会一直走）", /notifyFocusLost\(\)/.test(restore));
  check("编辑结束（ENDED）后把键盘还给游戏", /onTextEditingChange\(\(editing\) => \{/.test(install));

  const subscribe = methodBody(guardSrc, "export function onKeyboardFocusLost(");
  check("订阅入口自动装监听（消费方只 import 即可）", /installKeyboardFocusGuard\(\)/.test(subscribe));
  check("退订返回函数（销毁时能摘掉，避免攥住已销毁实例）", /focusLostListeners\.delete\(listener\)/.test(subscribe));
  //#endregion

  //#region 二、ModifierKeys：失焦清态 + Alt 超窗自愈
  const modifierSrc = stripComments(read(MODIFIERS));
  check("Alt 按下时刻被记录（超窗自愈的前提）", /altDownAt\s*=\s*altPressed\s*\?\s*Date\.now\(\)\s*:\s*0/.test(modifierSrc));

  const isAlt = methodBody(modifierSrc, "export function isAltPressed(");
  check("isAltPressed 仍在（Alt+Z 组合键与底栏让路共用）", !!isAlt);
  check(
    "isAltPressed 带超窗复位（收不到 KEY_UP 时状态自己好起来）",
    /inputTimings\.altStaleMs/.test(isAlt) && /altPressed = false/.test(isAlt) && /altDownAt = 0/.test(isAlt),
  );
  check("超窗阈值来自 configs（不写死数字）", /from "\.\.\/\.\.\/\.\.\/configs\/input"/.test(modifierSrc));

  const reset = methodBody(modifierSrc, "export function resetModifierKeys(");
  check("resetModifierKeys 清 Alt 与 Ctrl 两个状态", /ctrlPressed = false/.test(reset) && /altPressed = false/.test(reset));
  check("resetModifierKeys 通知 Ctrl 订阅方（悬停详情要去掉对比栏）", /ctrlListeners\.forEach/.test(reset));
  check("失焦时清修饰键（顶层订阅，进游戏前就生效）", /onKeyboardFocusLost\(resetModifierKeys\)/.test(modifierSrc));
  //#endregion

  //#region 三、RoleKeyboardInput：失焦清 WASD / Shift
  const roleKeysSrc = stripComments(read(ROLE_KEYS));
  const roleCtor = methodBody(roleKeysSrc, "constructor(host: Node, onKeysChanged: () => void)");
  check("主角键盘输入订阅失焦", /onKeyboardFocusLost\(\(\) => this\.resetKeys\(\)\)/.test(roleCtor));
  const resetKeys = methodBody(roleKeysSrc, "private resetKeys(");
  check("resetKeys 清全部五个键（WASD + Shift）", /this\.up = false/.test(resetKeys) && /this\.sprint = false/.test(resetKeys));
  check("resetKeys 状态没变就不回调（失焦是高频事件）", /if \(!this\.up && !this\.down && !this\.left && !this\.right && !this\.sprint\) return;/.test(resetKeys));
  const roleDestroy = methodBody(roleKeysSrc, "destroy() {");
  check("destroy 退订失焦监听（全局表是强引用）", /this\.offFocusLost\?\.\(\)/.test(roleDestroy));
  //#endregion

  //#region 四、BottomNavButton / BottomNavBar / BottomBar：让路收窄 + 解锁跟随等级
  const navSrc = stripComments(read(NAV_BUTTON));
  const navKeyDown = methodBody(navSrc, "private onKeyDown(event: EventKeyboard)");
  check("底栏键盘入口仍走点击同一条路", /this\.onClick\(\)/.test(navKeyDown));
  check("不再「Alt 按住就吞掉所有字母键」（#2038 的线上根因）", !/if \(isAltPressed\(\)\) return;/.test(navKeyDown));
  check("Alt 让路收窄到 Alt+Z 一组", /keyCode === KeyCode\.KEY_Z && isAltPressed\(\)/.test(navKeyDown));

  const refreshLock = methodBody(navSrc, "refreshLock(role: Role)");
  // #2047：解锁态比的是**累计等级**（转生后当前等级掉回 1，比 role.level 会把已解锁的入口重新上锁）
  check("解锁态可按最新等级重算（累计等级口径）", /this\.config\.openLevel > judgeLevelOf\(role\)/.test(refreshLock));
  check("解锁态不再比当前等级（转生不自废武功）", !/openLevel > role\.level/.test(refreshLock));
  check("只有真的变了才重画（避免每拍刷 prefab 组件）", /if \(locked === this\.locked\) return;/.test(refreshLock) && /this\.applyLock\(\)/.test(refreshLock));

  const navBarSrc = stripComments(read(NAV_BAR));
  const refreshLocks = methodBody(navBarSrc, "refreshLocks(role: Role)");
  check("BottomNavBar 把刷新下发到各入口", /this\.buttons\.forEach\(\(button\) => button\.refreshLock\(role\)\)/.test(refreshLocks));

  const bottomBarSrc = stripComments(read(BOTTOM_BAR));
  check("BottomBar 持有设置入口的按钮引用（独立一颗，不在 NavBar 那排）", /private settingsButton: BottomNavButton \| null = null;/.test(bottomBarSrc));
  const bottomUpdate = methodBody(bottomBarSrc, "update(role: Role)");
  check("角色数据变化时刷新入口解锁态", /this\.navBar\?\.refreshLocks\(role\)/.test(bottomUpdate) && /this\.settingsButton\?\.refreshLock\(role\)/.test(bottomUpdate));
  //#endregion

  //#region 五、阈值本身
  const configSrc = stripComments(read(INPUT_CONFIG));
  const stale = /altStaleMs:\s*(\d+)/.exec(configSrc);
  check("configs/input.ts 定义了 altStaleMs", !!stale);
  const staleMs = stale ? Number(stale[1]) : NaN;
  check(
    "altStaleMs 落在合理区间（1 秒以上、1 分钟以内：太短会把真组合键切掉，太长脏状态恢复慢）",
    staleMs >= 1000 && staleMs <= 60000,
    `当前 ${staleMs}`,
  );
  check("新配置文件带 meta（Cocos 才会导入）", fs.existsSync(path.join(CLIENT_ROOT, `${INPUT_CONFIG}.meta`)));
  check("KeyboardFocusGuard 带 meta", fs.existsSync(path.join(CLIENT_ROOT, `${GUARD}.meta`)));
  //#endregion

  //#region 六、TextInputState：按实例跟踪编辑态（#2041）
  const stateSrc = stripComments(read(TEXT_STATE));
  check("TextInputState 模块存在", stateSrc.length > 0);
  check(
    "按实例存编辑态（Set<EditBox>，不用计数器：输入框切换时 began/ended 乱序不会残留成永久输入态）",
    /const editingBoxes = new Set<EditBox>\(\)/.test(stateSrc) && !/editingCount/.test(stateSrc),
  );

  const track = methodBody(stateSrc, "export function trackTextInput(");
  check("登记幂等（同一输入框只挂一次监听）", /trackedBoxes\.has\(editBox\)/.test(track));
  check(
    "编辑开始 / 结束都挂（引擎在节点上派发，全平台可靠）",
    /EditBox\.EventType\.EDITING_DID_BEGAN/.test(track) && /EditBox\.EventType\.EDITING_DID_ENDED/.test(track),
  );
  check("输入框销毁时清掉编辑态（弹窗直接销毁不一定派发 ENDED）", /NODE_DESTROYED/.test(track) && /setEditing\(editBox, false\)/.test(track));

  const isEditing = methodBody(stateSrc, "export function isTextEditing(");
  check("isTextEditing 用实例集合判定", /editingBoxes\.size > 0/.test(isEditing));
  check("isTextEditing 带 DOM 兜底（漏登记的输入框也不放过）", /domTextInputFocused\(\)/.test(isEditing));
  check("isTextEditing 先清已销毁实例（防残留成永久输入态 → 快捷键永久失效）", /pruneDestroyed\(\)/.test(isEditing));

  const domFocus = methodBody(stateSrc, "function domTextInputFocused(");
  check(
    "DOM 兜底认 INPUT / TEXTAREA（tagName 转大写后比较）",
    /tag === "INPUT"/.test(domFocus) && /tag === "TEXTAREA"/.test(domFocus) && /toUpperCase\(\)/.test(domFocus),
  );
  check("DOM 兜底认 contentEditable", /isContentEditable === true/.test(domFocus));
  check("非浏览器平台不碰 DOM（原生 / 小游戏没有 activeElement）", /sys\.isBrowser/.test(domFocus));
  check("编辑态变化可订阅（Guard 还给键盘 / 键态清空都用它）", /export function onTextEditingChange\(/.test(stateSrc));
  check("TextInputState 带 meta（Cocos 才会导入）", fs.existsSync(path.join(CLIENT_ROOT, `${TEXT_STATE}.meta`)));
  //#endregion

  //#region 七、编辑态闸门：六个全局键盘消费方 + 两处登记（#2041）
  const slotSrc = stripComments(read(SHORTCUT_SLOT));
  check(
    "技能槽（1~9/0）输入时让路（数字是玩家在打字）",
    /private onKeyDown\(event: EventKeyboard\) \{\s*\/\*[^]*?\*\/\s*if \(isTextEditing\(\)\) return;/.test(slotSrc)
      || /private onKeyDown\(event: EventKeyboard\) \{\s*if \(isTextEditing\(\)\) return;/.test(slotSrc),
  );
  check(
    "底栏字母键（C/B/K/Z/F）输入时让路",
    /private onKeyDown\(event: EventKeyboard\) \{\s*\/\*[^]*?\*\/\s*if \(isTextEditing\(\)\) return;/.test(navSrc)
      || /private onKeyDown\(event: EventKeyboard\) \{\s*if \(isTextEditing\(\)\) return;/.test(navSrc),
  );
  const gameSrc = stripComments(read(GAME));
  check(
    "ESC 系列（ESC / M / Tab / // / Alt+Z）输入时让路",
    /private onEscKeyDown\(event: EventKeyboard\) \{\s*\/\*[^]*?\*\/\s*if \(isTextEditing\(\)\) return;/.test(gameSrc)
      || /private onEscKeyDown\(event: EventKeyboard\) \{\s*if \(isTextEditing\(\)\) return;/.test(gameSrc),
  );
  check(
    "WASD 移动输入时让路（打字不能带着角色走）",
    /private onKeyDown\(event: EventKeyboard\) \{\s*\/\*[^]*?\*\/\s*if \(isTextEditing\(\)\) return;/.test(roleKeysSrc)
      || /private onKeyDown\(event: EventKeyboard\) \{\s*if \(isTextEditing\(\)\) return;/.test(roleKeysSrc),
  );
  const npcSrc = stripComments(read(NPC_DIALOG));
  check(
    "NPC 对话回车输入时让路（回车是发送聊天，不翻页）",
    /private static onKeyDown\(event: EventKeyboard\): void \{\s*\/\*[^]*?\*\/\s*if \(isTextEditing\(\)\) return;/.test(npcSrc)
      || /private static onKeyDown\(event: EventKeyboard\): void \{\s*if \(isTextEditing\(\)\) return;/.test(npcSrc),
  );
  check(
    "修饰键（Ctrl/Alt）输入时不记录（Ctrl+C 复制不该切对比、Alt 不该被记成按着）",
    /function handleKeyEvent\(event: EventKeyboard\) \{\s*\/\*[^]*?\*\/\s*if \(isTextEditing\(\)\) return;/.test(modifierSrc)
      || /function handleKeyEvent\(event: EventKeyboard\) \{\s*if \(isTextEditing\(\)\) return;/.test(modifierSrc),
  );

  const helperSrc = stripComments(read(UI_HELPER));
  const createInput = methodBody(helperSrc, "static createInputBox(");
  check("代码建框统一登记编辑态（含密码框：登记在分支之前）", /trackTextInput\(editBox\)/.test(createInput));
  check(
    "密码框也覆盖（登记不写在 keepLabelVisibleWhileEditing 里，密码框不走那条路）",
    !/trackTextInput\(editBox\)/.test(methodBody(helperSrc, "static keepLabelVisibleWhileEditing(")),
  );
  const fieldLoad = methodBody(stripComments(read(INPUT_FIELD)), "protected onLoad(");
  check("prefab 建框也登记（InputField 实例里的 EditBox 不走 createInputBox）", /trackTextInput\(editBox\)/.test(fieldLoad));

  const roleCtorText = methodBody(roleKeysSrc, "constructor(host: Node, onKeysChanged: () => void)");
  check("按着 W 点输入框也清键态（原生平台没有 DOM 失焦，靠编辑态通知）", /onTextEditingChange\(/.test(roleCtorText));
  check("编辑态订阅销毁时退订", /this\.offTextEditing\?\.\(\)/.test(roleDestroy));
  check("修饰键也订阅编辑开始清态（Alt 卡住会误开挂机）", /onTextEditingChange\(\(editing\) => \{\s*if \(editing\) resetModifierKeys\(\);/.test(modifierSrc));
  //#endregion

  //#region 八、反证：改回旧形态必红
  const restoreOld = restore.replace("setTimeout(() => {", "(() => {");
  check(
    "反证：焦点回收改回同步执行会被拦（会把输入框焦点抢掉）",
    restoreOld !== restore && !/setTimeout\(\(\) => \{/.test(restoreOld),
  );
  const restoreNoGuard = restore.replace("if (isTextEditing()) {", "if (false) {");
  check(
    "反证：去掉「输入中不抢」会被拦",
    restoreNoGuard !== restore && !/if \(isTextEditing\(\)\)/.test(restoreNoGuard),
  );
  const slotOld = slotSrc.replace("if (isTextEditing()) return;", "");
  check(
    "反证：技能槽删掉编辑态早退会被拦（数字键会放技能）",
    slotOld !== slotSrc && !/isTextEditing\(\)/.test(methodBody(slotOld, "private onKeyDown(event: EventKeyboard)")),
  );
  //#endregion

  if (failures > 0) {
    console.log(`键盘快捷键守卫守点 —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log("键盘快捷键守卫守点全部通过（失焦清态 / Alt 超窗自愈 / 让路收窄 / 解锁跟随等级 / 焦点回收）");
}

main();
