import { Game, game, sys } from "cc";

/**
 * 键盘焦点守卫（#2038）
 *
 * Web 端有两个结构性问题，都会让「快捷键有时候全失效、只有刷新页面才恢复」，都在这里收口：
 *
 * 1. **键盘事件绑在 canvas 上**：引擎的 `KeyboardInputSource` 把 `keydown` / `keyup` 挂在
 *    `#GameCanvas`（`pal/input/web/keyboard-input.js`），**只有 canvas 有焦点才收得到**。
 *    EditBox 编辑时引擎把焦点给 DOM `<input>`，编辑结束只 `blur()`（焦点回 body）——
 *    之后键盘事件整段断流：打完字再按技能 / 底栏字母键全无反应，直到玩家点一下画面。
 *    做法：`focusout` 且焦点落回 body 时，把焦点还给 canvas。
 * 2. **修饰键状态靠 KEY_UP 翻转**：切窗口 / DOM 输入框抢焦点 / 系统弹窗都会把 `Alt` 的 KEY_UP
 *    丢掉，状态永久停在「按着」。底栏字母快捷键为了给 `Alt+Z` 让路会静默吞掉所有字母键，
 *    于是 C/B/K/Z/F 一起失效（技能 1~9 不判 Alt，所以还好好的）。做法：页面隐藏 / 窗口失焦时
 *    广播「失焦」，由消费方（`ModifierKeys` / `RoleKeyboardInput`）清空各自的键态。
 *
 * 只在浏览器装监听（`sys.isBrowser`）；原生 / 小游戏平台走引擎自己的 `EVENT_HIDE`。
 * 引擎的 `game.on(EVENT_HIDE)` 在 Web 上对应「页面进入 hidden」（切标签 / 切窗口），
 * 但**同屏切窗口**时页面仍可见、不触发，所以另补一条 `window.blur`。
 */

/** 浏览器 window 的最小接口（只为挂监听，避免依赖 DOM lib 的类型定义） */
interface BrowserWindowLike {
  addEventListener: (type: string, listener: () => void) => void;
}

/** 浏览器 document 的最小接口（只看「焦点现在在谁身上」） */
interface BrowserDocumentLike {
  activeElement: unknown;
  body: unknown;
}

/** 失焦订阅者（消费方 = ModifierKeys 的修饰键、RoleKeyboardInput 的 WASD / Shift） */
const focusLostListeners = new Set<() => void>();

/** 是否已装过全局监听（幂等：多个消费方各自订阅，只装一次） */
let installed = false;

/**
 * 订阅「键盘失焦」（返回取消订阅函数；消费方销毁时必须调用，否则监听表会攥住已销毁的实例）
 *
 * 首次订阅顺手装全局监听 —— 消费方只 import 本模块即可，不需要另找初始化点。
 */
export function onKeyboardFocusLost(listener: () => void): () => void {
  installKeyboardFocusGuard();
  focusLostListeners.add(listener);
  return () => focusLostListeners.delete(listener);
}

/** 安装全局失焦监听（幂等） */
export function installKeyboardFocusGuard(): void {
  if (installed) return;
  installed = true;
  // 引擎口径：页面 hidden（Web）/ 应用切后台（原生、小游戏）
  game.on(Game.EVENT_HIDE, notifyFocusLost);
  const browserWindow = browserWindowOf();
  if (!browserWindow) return;
  // 同屏切窗口时页面仍可见，visibilitychange 不触发 —— 补一条 window blur
  browserWindow.addEventListener("blur", notifyFocusLost);
  // 输入框编辑结束（引擎只 blur DOM input，焦点回 body）→ 把键盘还给游戏
  browserWindow.addEventListener("focusout", restoreCanvasFocus);
}

/** 广播失焦：各消费方清空自己的按键状态 */
function notifyFocusLost(): void {
  focusLostListeners.forEach((listener) => listener());
}

/**
 * 焦点离开输入框后还给 canvas
 *
 * `focusout` 触发时 `activeElement` 已经指向新的焦点元素（规范如此），所以直接判断即可：
 *  - 还停在别的输入框 / 可编辑元素上 → 玩家在继续输入，不抢；
 *  - 焦点落在 body（输入框被关闭 / 编辑结束）→ 抢回来，键盘快捷键立即恢复。
 */
function restoreCanvasFocus(): void {
  const browserDocument = browserDocumentOf();
  if (!browserDocument) return;
  if (browserDocument.activeElement && browserDocument.activeElement !== browserDocument.body) return;
  const canvas = game.canvas as unknown as { focus?: () => void } | null;
  canvas?.focus?.();
}

/** 取浏览器 window（非浏览器平台返回 null） */
function browserWindowOf(): BrowserWindowLike | null {
  if (!sys.isBrowser) return null;
  return (globalThis as { window?: BrowserWindowLike }).window ?? null;
}

/** 取浏览器 document（非浏览器平台返回 null） */
function browserDocumentOf(): BrowserDocumentLike | null {
  if (!sys.isBrowser) return null;
  return (globalThis as { document?: BrowserDocumentLike }).document ?? null;
}
