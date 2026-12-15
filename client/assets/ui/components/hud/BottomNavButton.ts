import { EventKeyboard, Input, input, KeyCode, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { BottomNavButtonConfig } from "../../helpers/GameUiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import { isAltPressed } from "../../utils/input/ModifierKeys";
import { isTextEditing } from "../../utils/input/TextInputState";
import { onKeyboardFocusLost } from "../../utils/input/KeyboardFocusGuard";

/**
 * 快捷键名 → 键码（#1991 字母快捷键回归：角色 C / 背包 B / 技能 K / 组队 Z / 好友 F）：
 * 单个大写字母 → 对应键码（Cocos 的 KeyCode 就是大写 ASCII 值，charCodeAt 直接对上；
 * web 平台由物理键位 event.code 映射，macOS Alt 特殊字符不影响命中）。Enter 仍是键码；
 * "ESC" 等多字符字样只用于显示（ESC 全权归 Game.onEscKeyDown），M / Tab / // 也只归
 * Game 的全局快捷键决策，避免「一次按键开两个面板」。
 */
function navKeyCode(name: string): number | null {
  if (name === "Enter") return KeyCode.ENTER;
  if (/^[A-Z]$/.test(name)) return name.charCodeAt(0);
  return null;
}

/**
 * 底部栏功能按钮（#1813：不再 new Node / instantiate —— 外观就是 BottomBar.prefab 里
 * 那枚嵌套实例，名称 / 快捷键 / 图标全部烘在 prefab；本类只绑事件（点击 / 全局键盘）。
 * 按钮节点由 `BottomBar` 从 `BottomBarView` 取出后传入。
 *
 * **底栏入口不做等级门槛**：功能没有等级限制，按钮不置灰、没有「N 级开放」的拦截，
 * 点击 / 快捷键一律直接执行回调（还没做的入口按 `comingSoon` 飘字「正在开发中」）。
 *
 * 键盘监听（#1991）：字母快捷键（C/B/K/Z/F）回归底栏全局监听，命中即走与点击同一条
 * 路径；Alt 按住时不响应 Z —— Alt+Z 归 Game 的挂机组合键，不能同时把组队面板也打开。
 * 设置入口的 "ESC" 只显示不监听。场景销毁时移除全局监听，避免重进场景后残留。
 */
export default class BottomNavButton {
  /** prefab 里的实例节点（引导高亮 / 事件绑定的载体，`navNode()` 返回它） */
  public readonly node: Node;
  /** 按钮配置（含功能回调） */
  private config: BottomNavButtonConfig;
  /** 当前按键是否处于「已按下未抬起」（原生长按会连发 KEY_DOWN，只认第一次） */
  private keyHeld = false;
  /** 失焦时清键态的退订（KEY_UP 会丢，不能让键永久卡在按下态） */
  private offFocusLost: (() => void) | null = null;

  constructor(node: Node, config: BottomNavButtonConfig) {
    this.node = node;
    this.config = config;
    node.on(Node.EventType.TOUCH_END, this.onClick, this);
    // 点击音（#685）：只绑点击，快捷键（键盘）不响 —— 那是操作，不是「点了个按钮」
    SoundManager.bindClick(node);
    blockClickThrough(node);
    const keyCode = navKeyCode(config.shortcutKey);
    if (keyCode !== null) {
      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
      input.on(Input.EventType.KEY_UP, this.onKeyUp, this);
      this.offFocusLost = onKeyboardFocusLost(() => (this.keyHeld = false));
      node.once(Node.EventType.NODE_DESTROYED, () => {
        input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
        input.off(Input.EventType.KEY_UP, this.onKeyUp, this);
        this.offFocusLost?.();
        this.offFocusLost = null;
      });
    }
  }

  /**
   * 全局键盘按下：命中本入口的快捷键时走与点击同一条路
   *
   * Alt 让路只针对 `Alt+Z`（#1991 的挂机组合键）—— 早先是「Alt 按着就吞掉所有字母键」，
   * 而 Alt 状态会因丢掉 KEY_UP 永久停在「按着」（切窗口 / EditBox 抢焦点，见 #2038 与
   * KeyboardFocusGuard），于是一按错就把 C/B/K/Z/F 整排静默吞掉、只剩刷新页面能救。
   * 让路范围收窄到 Z：其它字母键不受 Alt 状态影响，即使 Alt 脏了也只影响 Z 那一下。
   */
  private onKeyDown(event: EventKeyboard) {
    // 输入框编辑时整排让路（#2041）：C/B/K/Z/F 是玩家在打字，不能顺手开面板
    if (isTextEditing()) return;
    const keyCode = navKeyCode(this.config.shortcutKey);
    if (keyCode === null || event.keyCode !== keyCode) return;
    // 按下沿：原生长按会连发 KEY_DOWN，重复触发会把「开」立刻翻成「关」——
    // 玩家看到的就是「按了没反应」；只在第一次按下时走回调，抬起后才允许下一次。
    if (this.keyHeld) return;
    this.keyHeld = true;
    if (keyCode === KeyCode.KEY_Z && isAltPressed()) return;
    this.onClick();
  }

  /** 抬起沿：清掉按下态（切窗口丢 KEY_UP 时由 onKeyboardFocusLost 清） */
  private onKeyUp(event: EventKeyboard) {
    const keyCode = navKeyCode(this.config.shortcutKey);
    if (keyCode !== null && event.keyCode === keyCode) this.keyHeld = false;
  }

  /** 点击 / 快捷键共用：直接执行功能回调（不做等级拦截） */
  private onClick() {
    this.config.onClick();
  }
}
