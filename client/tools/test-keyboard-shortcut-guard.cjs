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
 * 反证方式（改完必须红，否则守点是空壳）：
 *  - 把 `BottomNavButton.onKeyDown` 的「只让 Z」改回 `if (isAltPressed()) return;` → 一·四条红；
 *  - 删掉 `ModifierKeys` 的 `onKeyboardFocusLost(resetModifierKeys)` → 一·五条红；
 *  - 删掉 `isAltPressed` 的超窗复位分支 → 二·二条红；
 *  - 删掉 `RoleKeyboardInput.destroy` 里的 `offFocusLost?.()` → 三·三条红。
 *
 * 用法：node client/tools/test-keyboard-shortcut-guard.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const GUARD = "assets/ui/utils/input/KeyboardFocusGuard.ts";
const MODIFIERS = "assets/ui/utils/input/ModifierKeys.ts";
const ROLE_KEYS = "assets/ui/components/input/RoleKeyboardInput.ts";
const NAV_BUTTON = "assets/ui/components/hud/BottomNavButton.ts";
const NAV_BAR = "assets/ui/components/hud/BottomNavBar.ts";
const BOTTOM_BAR = "assets/ui/components/hud/BottomBar.ts";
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
  check("解锁态可按最新等级重算", /this\.config\.openLevel > role\.level/.test(refreshLock));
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

  if (failures > 0) {
    console.log(`键盘快捷键守卫守点 —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log("键盘快捷键守卫守点全部通过（失焦清态 / Alt 超窗自愈 / 让路收窄 / 解锁跟随等级 / 焦点回收）");
}

main();
