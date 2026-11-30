import { EventKeyboard, Input, input, instantiate, KeyCode, Node, Prefab, UITransform } from "cc";
import { Role } from "../../../entities/Role";
import SoundManager from "../../core/SoundManager";
import GameUiHelper, { BottomNavBarButton } from "../../helpers/GameUiHelper";
import { navIconOf } from "../../helpers/parts/role-parts";
import { blockClickThrough } from "../../utils/input/UiHit";
import BottomNavButtonView from "./BottomNavButtonView";

/**
 * 快捷键名 → 键码（configs/bottomNav.shortcutKey 的显示名就是真实按键）：
 * 字母键与 ASCII 对齐（KeyCode.KEY_A = 65），特殊键显式列出；未知名字返回 null（不监听）
 *
 * **刻意不含 ESC**（#1412）：ESC 全权归 Game.onEscKeyDown 一处决策（先关最上层弹窗，
 * 关不掉兜底开设置）。设置入口只负责把 "ESC" 字样画在按钮上；若这里也监听 ESC，
 * 两个全局监听按注册序各自响应同一次按键 —— 入口刚把设置打开、Game 的 closeTopDialog
 * 随后把它关掉，净效果是按 ESC 没反应。
 */
function navKeyCode(name: string): number | null {
  if (name === "Enter") return KeyCode.ENTER;
  if (/^[A-Z]$/.test(name)) return name.charCodeAt(0);
  return null;
}

/**
 * 底部栏功能按钮（自身即一个功能入口图标，作为功能按键区的 flex item）
 *
 * 版式只有一份在 `ui/prefabs/hud/BottomNavButton.prefab`（#1632 批 2）：底板 / 图标槽 /
 * 名称 / 快捷键字样都是 prefab 里的实体节点，图标按入口 key 现画（矢量没有组件载体）。
 * prefab 由 `Game.start` 静态注入；缺注入或缺件时退回旧的「样式工厂现拼」路径。
 *
 * 未解锁时点击只提示所需等级，不触发功能。
 *
 * 快捷键：按配置的 shortcutKey 监听**全局键盘按下**（键盘事件只在全局 input 上派发，
 * 节点上收不到，与 ShortcutKeySlot 同一套做法），命中即走与点击同一条路径
 * （未解锁置灰 → 提示等级；未做 → 「开发中」飘字）—— 键盘与鼠标不会出现两套行为。
 * 场景销毁时移除全局监听，避免重进场景后残留。
 */
export default class BottomNavButton extends Node {
  /** 由 Game 场景在 start 时注入（七个入口共用一份样式 prefab） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    BottomNavButton.prefab = prefab;
  }

  /** 按钮配置（含功能回调与解锁等级） */
  private config: BottomNavBarButton;
  /** 是否未解锁（矢量按钮没有 Sprite 可置灰，解锁语义改为持 flag；样式层已同步灰显） */
  private locked: boolean;

  constructor(config: BottomNavBarButton, role: Role) {
    // 节点名用**稳定的 key**，不用图标路径：图标是外观、会换 —— 按名字找按钮的代码
    // （引导、验收脚本、自动化点击）会命中错的那一个（#486）
    super(`bottom_nav_${config.key}`);
    this.config = config;
    this.locked = this.mount(role);
    this.on(Node.EventType.TOUCH_END, this.onClick, this);
    // 点击音（#685）：只绑点击，快捷键（键盘）不响 —— 那是操作，不是「点了个按钮」
    SoundManager.bindClick(this);
    const keyCode = navKeyCode(config.shortcutKey);
    if (keyCode !== null) {
      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
      this.once(Node.EventType.NODE_DESTROYED, () => input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this));
    }
  }

  /** 挂 prefab（优先）或退回旧样式工厂；返回「是否未解锁」 */
  private mount(role: Role): boolean {
    const locked = this.config.openLevel > role.level;
    const prefab = BottomNavButton.prefab;
    if (prefab) {
      const instance = instantiate(prefab) as Node;
      const view = instance.getComponent(BottomNavButtonView);
      if (view && view.isComplete()) {
        const size = instance.getComponent(UITransform)?.contentSize;
        const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform);
        if (size) transform.setContentSize(size);
        view.setLabel(this.config.label);
        view.setShortcutKey(this.config.shortcutKey);
        view.setLocked(locked, navIconOf(this.config.key));
        this.addChild(instance);
        blockClickThrough(this);
        return locked;
      }
      console.warn("[bottom-nav] prefab 缺 BottomNavButtonView 或零件未绑，退回代码绘制");
      instance.destroy();
    }
    return GameUiHelper.applyBottomNavBarButtonStyle(this, this.config, role).locked;
  }

  /** 全局键盘按下：命中本入口的快捷键时走与点击同一条路（ESC 不在此列，见 navKeyCode 说明） */
  private onKeyDown(event: EventKeyboard) {
    if (event.keyCode === navKeyCode(this.config.shortcutKey)) this.onClick();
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
