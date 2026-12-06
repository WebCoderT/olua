import { EventKeyboard, Input, input, KeyCode } from "cc";
import { inputTimings } from "../../../configs/input";
import { onKeyboardFocusLost } from "./KeyboardFocusGuard";
import { isTextEditing, onTextEditingChange } from "./TextInputState";

/**
 * 修饰键状态（Ctrl/Alt…，消费方：悬停详情用左侧 Ctrl；Alt+Z 挂机用左侧 Alt —— #1991）
 *
 * 为什么是全局单例而不是挂在某个节点上：悬停详情弹窗需要「Ctrl 按下/松开」这种
 * 与焦点无关的全局状态（鼠标停在物品上时按键，节点收不到 KEY_DOWN —— 键盘事件
 * 只派发给 input，不经过节点命中），所以像 utils/input/Pointer 一样在模块层常驻监听。
 *
 * 只认**左侧**修饰键（CTRL_LEFT / ALT_LEFT）：与 RoleKeyboardInput 的 SHIFT_LEFT 同一口径，
 * 右侧修饰键不触发对比，避免与左手操作（移动 WASD）抢键时误触。
 *
 * #2038：这两个状态只能靠 KEY_UP 归位，而 KEY_UP 会丢（切窗口 / EditBox 抢焦点 / 系统弹窗，
 * 见 KeyboardFocusGuard）。丢一次就永久「按着」—— Alt 卡住会让底栏字母快捷键整排静默失效，
 * 只有刷新页面才恢复。所以加两道兜底：失焦时 `resetModifierKeys()`，Alt 另带超窗自愈。
 */

/** Ctrl 当前是否按着 */
let ctrlPressed = false;

/** Alt 当前是否按着（#1991：Alt+Z 开/关挂机的组合键判定） */
let altPressed = false;

/** Alt 按下的时刻（毫秒，0 = 没按着）：超窗自愈用，见 isAltPressed（#2038） */
let altDownAt = 0;

/** Ctrl 状态变化的订阅者（悬停中的详情弹窗用它决定「带对比 / 不带对比」重建） */
const ctrlListeners = new Set<() => void>();

function handleKeyEvent(event: EventKeyboard) {
  // 输入框编辑时键盘属于输入框（#2041）：Ctrl+C / Ctrl+A 是玩家在编辑文字，
  // 不能顺手切悬停对比；Alt 也不该被记成「按着」（后面还会用来判组合键）
  if (isTextEditing()) return;
  const pressed = event.keyCode === KeyCode.CTRL_LEFT;
  // 只在状态真变时通知（按住不松会连发 KEY_DOWN，不能让弹窗跟着狂重建）
  if (pressed !== ctrlPressed) {
    ctrlPressed = pressed;
    ctrlListeners.forEach((listener) => listener());
  }
  // Alt 只做状态追踪（无通知订阅：当前唯一消费方 Alt+Z 在 KEY_DOWN 现场查询）
  if (event.keyCode === KeyCode.ALT_LEFT) {
    altPressed = event.type === Input.EventType.KEY_DOWN;
    altDownAt = altPressed ? Date.now() : 0;
  }
}

input.on(Input.EventType.KEY_DOWN, handleKeyEvent);
input.on(Input.EventType.KEY_UP, handleKeyEvent);

// 失焦清键态（#2038）：切窗口 / EditBox 抢焦点时 KEY_UP 收不到，状态会一直停在「按着」
onKeyboardFocusLost(resetModifierKeys);

// 进入输入框同样清态（#2041）：Alt 若停在「按着」，编辑期间按 Z 会被当成 Alt+Z 开挂机
onTextEditingChange((editing) => {
  if (editing) resetModifierKeys();
});

/** 左侧 Ctrl 是否按着（悬停装备详情的对比开关） */
export function isCtrlPressed(): boolean {
  return ctrlPressed;
}

/**
 * 左侧 Alt 是否按着（Alt+Z 挂机组合键判定，#1991）
 *
 * #2038：带**超窗自愈** —— 收不到 KEY_UP 时状态会永久为 true，而底栏字母快捷键里
 * 「Alt 按住就让路」会静默吞掉 C/B/K/Z/F（技能 1~9 不判 Alt，所以只有字母键全废，
 * 玩家只能刷新页面）。组合键是「按住 Alt 立刻按 Z」，超出 `inputTimings.altStaleMs`
 * 视为早已松开，状态自己好起来。
 */
export function isAltPressed(): boolean {
  if (!altPressed) return false;
  if (Date.now() - altDownAt <= inputTimings.altStaleMs) return true;
  altPressed = false;
  altDownAt = 0;
  return false;
}

/**
 * 清空修饰键状态（键盘失焦时由 KeyboardFocusGuard 调用，#2038）
 *
 * Ctrl 卡住 = 悬停装备详情一直带对比；Alt 卡住 = 底栏字母快捷键整排失效。
 * Ctrl 的订阅方要跟着重画（悬停中的详情据此去掉对比栏），所以只在真变时通知。
 */
export function resetModifierKeys(): void {
  const changed = ctrlPressed || altPressed;
  ctrlPressed = false;
  altPressed = false;
  altDownAt = 0;
  if (changed) ctrlListeners.forEach((listener) => listener());
}

/** 订阅 Ctrl 按下/松开（返回值即取消订阅的函数，悬停关闭时调用，避免弹窗重建已死引用） */
export function onCtrlChange(listener: () => void): () => void {
  ctrlListeners.add(listener);
  return () => ctrlListeners.delete(listener);
}
