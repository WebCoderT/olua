import { EventKeyboard, Input, input, KeyCode, Node } from "cc";
import { Role } from "../../../entities/Role";
import SoundManager from "../../core/SoundManager";
import GameUiHelper, { BottomNavBarButton } from "../../helpers/GameUiHelper";
import { navIconOf } from "../../helpers/parts/role-parts";
import { blockClickThrough } from "../../utils/input/UiHit";
import { isAltPressed } from "../../utils/input/ModifierKeys";
import { isTextEditing } from "../../utils/input/TextInputState";
import { judgeLevelOf } from "../../core/level-gate";
import BottomNavButtonView from "./BottomNavButtonView";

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
 * 那枚嵌套实例，本类只对它做两件事：传数据（名称 / 快捷键 / 解锁置灰）+ 绑事件
 * （点击 / 全局键盘）。按钮节点由 `BottomBar` 从 `BottomBarView` 取出后传入。
 *
 * 未解锁时点击只提示所需等级，不触发功能。
 *
 * 键盘监听（#1991）：字母快捷键（C/B/K/Z/F）回归底栏全局监听，命中即走与点击同一条
 * 路径（未解锁置灰 → 提示等级；未做 → 「开发中」飘字）；Alt 按住时不响应 —— Alt+Z 归
 * Game 的挂机组合键，不能同时把组队面板也打开。设置入口的 "ESC" 只显示不监听。
 * 场景销毁时移除全局监听，避免重进场景后残留。
 */
export default class BottomNavButton {
  /** prefab 里的实例节点（引导高亮 / 事件绑定的载体，`navNode()` 返回它） */
  public readonly node: Node;
  /** 外观数据接口（缺件时是 null：只绑事件不画样式，不许半残 prefab 打开后缺件） */
  private view: BottomNavButtonView | null;
  /** 按钮配置（含功能回调与解锁等级） */
  private config: BottomNavBarButton;
  /** 是否未解锁（矢量按钮没有 Sprite 可置灰，解锁语义改为持 flag；样式层已同步灰显） */
  private locked: boolean;

  constructor(node: Node, config: BottomNavBarButton, role: Role) {
    this.node = node;
    this.config = config;
    const view = node.getComponent(BottomNavButtonView);
    if (view && view.isComplete()) {
      // 名称与快捷键已烘进 prefab（真相源 = prefab 序列化；#1911 起不再幂等覆写），
      // 本类只管动态语义：解锁置灰 + 图标随解锁态切换（applyLock）与键盘监听
      this.view = view;
    } else {
      console.warn("[bottom-nav] 实例缺 BottomNavButtonView 或零件未绑，样式停在 prefab 缺省");
      this.view = null;
    }
    this.locked = config.openLevel > judgeLevelOf(role);
    this.applyLock();
    node.on(Node.EventType.TOUCH_END, this.onClick, this);
    // 点击音（#685）：只绑点击，快捷键（键盘）不响 —— 那是操作，不是「点了个按钮」
    SoundManager.bindClick(node);
    blockClickThrough(node);
    const keyCode = navKeyCode(config.shortcutKey);
    if (keyCode !== null) {
      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
      node.once(Node.EventType.NODE_DESTROYED, () => input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this));
    }
  }

  /** 解锁态：名称与图标换色 + 按入口 key 画图标（View 的数据接口） */
  private applyLock() {
    if (this.view) this.view.setLocked(this.locked, navIconOf(this.config.key));
  }

  /**
   * 按最新角色等级刷新解锁态（#2038）
   *
   * 早先 `locked` 只在构造时按当时的 level 算一次：升级跨过门槛（组队 / 好友是 10 级）之后
   * 按钮仍是灰的、按 Z/F 仍提示「需要 N 级」，要重进游戏或刷新页面才解锁。
   * 由 `BottomBar.update(role)` 驱动 —— 角色数据变化（升级、落账）都会走那里。
   * 等级比的是**累计等级**（#2047）：转生后当前等级掉回 1，比 `role.level` 会把
   * 「转生前已解锁」的入口重新上锁（转生不自废武功，功能也一样）。
   */
  refreshLock(role: Role) {
    const locked = this.config.openLevel > judgeLevelOf(role);
    if (locked === this.locked) return;
    this.locked = locked;
    this.applyLock();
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
    if (keyCode === KeyCode.KEY_Z && isAltPressed()) return;
    this.onClick();
  }

  /** 点击 / 快捷键共用：未解锁（样式灰显）时提示解锁等级，否则执行功能回调 */
  private onClick() {
    if (this.locked) {
      GameUiHelper.createErrorTip("feature_locked_tip", { feature: this.config.label, level: this.config.openLevel });
      return;
    }
    this.config.onClick();
  }
}
