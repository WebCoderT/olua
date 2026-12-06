import { EditBox, isValid, Node, sys } from "cc";
import { beginDomInputOverlay, endDomInputOverlay } from "./DomInputOverlay";

/**
 * 文本输入态（#2041）：当前是否有输入框正在编辑
 *
 * 为什么需要这个状态：引擎的键盘事件绑在 `#GameCanvas` 上（`pal/input/web/keyboard-input.js`），
 * 正常情况输入框编辑时 canvas 失焦、键盘事件进 DOM `<input>`，游戏侧收不到。但焦点一旦被抢
 * （见 `KeyboardFocusGuard.restoreCanvasFocus` 的注释），键盘就漏回 canvas —— 打字时会放技能、
 * 开面板、关窗口，而输入框本身打不进字（线上现象 #2041）。
 *
 * 因此所有「全局键盘消费方」（技能槽 / 底栏字母键 / ESC 系列 / WASD / NPC 回车）在按键现场问
 * 一次 `isTextEditing()`，为真就直接早退 —— 不依赖「焦点一定在哪」这种平台相关的推断。
 *
 * 两个来源取并集：
 *  1. `EditBox` 自己的编辑事件（全平台可靠：引擎在 beginEditing 与结束编辑（含 DOM blur）时
 *     在节点上派发 `EDITING_DID_BEGAN` / `EDITING_DID_ENDED`）；
 *  2. Web 端 `document.activeElement`（兜底：万一某个输入框没走 `trackTextInput` 登记）。
 *
 * 状态按**实例**存而不是计数：多个输入框来回切换时（先 began 后 ended 的乱序）不会残留成
 * 「一直算在输入」——那会让快捷键永久失效，比误触发更难排查。
 */

/** 正在编辑的输入框（实例级） */
const editingBoxes = new Set<EditBox>();

/** 已登记的输入框（同一实例只挂一次监听） */
const trackedBoxes = new Set<EditBox>();

/** 编辑态变化的订阅者（KeyboardFocusGuard：编辑结束 → 把键盘还给 canvas） */
const changeListeners = new Set<(editing: boolean) => void>();

/** 取 activeElement 的最小形状（不引 DOM lib：客户端 tsconfig 没有 DOM 类型） */
interface BrowserActiveElementLike {
  tagName?: string;
  isContentEditable?: boolean;
}

/** 取 document 的最小接口 */
interface BrowserDocumentLike {
  activeElement?: BrowserActiveElementLike | null;
}

/**
 * 登记一个输入框（幂等）
 *
 * 两处调用：`UiHelper.createInputBox`（代码建框，含密码框）与 `InputField.onLoad`
 * （`InputField.prefab` 实例）。任一路径漏登记时 Web 端还有 activeElement 兜底。
 */
export function trackTextInput(editBox: EditBox): void {
  if (!editBox || trackedBoxes.has(editBox)) return;
  trackedBoxes.add(editBox);
  const node: Node = editBox.node;
  node.on(EditBox.EventType.EDITING_DID_BEGAN, () => {
    setEditing(editBox, true);
    // DOM 覆盖层（光标）对齐：#2043 —— 引擎的落位在本项目的相机/UI 层结构下会偏到框下方
    beginDomInputOverlay(editBox);
  });
  node.on(EditBox.EventType.EDITING_DID_ENDED, () => {
    setEditing(editBox, false);
    endDomInputOverlay(editBox);
  });
  // 输入框随弹窗销毁时编辑态可能还挂着（弹窗关掉不等于引擎一定派发了 ENDED）
  node.once(Node.EventType.NODE_DESTROYED, () => {
    trackedBoxes.delete(editBox);
    setEditing(editBox, false);
    endDomInputOverlay(editBox);
  });
}

/**
 * 当前是否有输入框正在编辑（全局快捷键闸门）
 *
 * 消费方只判断、不改状态；Web 端 activeElement 兜底保证「没登记过的输入框」也不会漏。
 */
export function isTextEditing(): boolean {
  pruneDestroyed();
  if (editingBoxes.size > 0) return true;
  return domTextInputFocused();
}

/** 订阅编辑态变化（返回值即退订函数；参数 = 是否仍有输入框在编辑） */
export function onTextEditingChange(listener: (editing: boolean) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

/** 记一次编辑态变化（只在真变时广播：BEGAN 可能因重复点击重复派发） */
function setEditing(editBox: EditBox, editing: boolean): void {
  if (editing) {
    if (editingBoxes.has(editBox)) return;
    editingBoxes.add(editBox);
  } else if (!editingBoxes.delete(editBox)) {
    return;
  }
  const active = editingBoxes.size > 0;
  changeListeners.forEach((listener) => listener(active));
}

/** 清掉已销毁的输入框（弹窗直接销毁而没派发 ENDED 的兜底） */
function pruneDestroyed(): void {
  if (editingBoxes.size === 0) return;
  editingBoxes.forEach((editBox) => {
    if (!isValid(editBox, true)) editingBoxes.delete(editBox);
  });
}

/** Web 端兜底：焦点是否落在文本输入元素上（原生 / 小游戏没有 DOM，返回 false） */
function domTextInputFocused(): boolean {
  if (!sys.isBrowser) return false;
  const browserDocument = (globalThis as { document?: BrowserDocumentLike }).document;
  const active = browserDocument?.activeElement;
  if (!active) return false;
  const tag = (active.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA") return true;
  return active.isContentEditable === true;
}
