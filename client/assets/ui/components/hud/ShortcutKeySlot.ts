import { EventKeyboard, Input, input, instantiate, Label, Node, Prefab, Sprite, UITransform } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import HoverTipManager from "../../core/HoverTipManager";
import SkillManager from "../../core/SkillManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { SkillId } from "../../../types/skill";
import ShortcutKeySlotView from "./ShortcutKeySlotView";

/**
 * 技能快捷键槽组件（自身即一个快捷键格子，作为快捷键栏的 flex item）
 *
 * 版式只有一份在 `ui/prefabs/hud/ShortcutKeySlot.prefab`（#1632 批 2）：底板 / 图标 / 空槽占位 /
 * 按键名 / 冷却字都是 prefab 里的实体节点；五格共用，按键名在调用处给。
 * 本组件只负责图标更新、点击 / 键盘监听与冷却显示；prefab 由 `Game.start` 静态注入，
 * 缺注入或缺件时退回旧的「样式工厂现拼」路径。
 *
 * 键盘事件只在全局 input 上派发（节点上监听不到），因此监听全局键盘按下并按按键码过滤
 * 冷却显示由外部每帧驱动 updateCooldown()：冷却中图标置灰并居中显示剩余秒数（最多 2 位小数）
 */
export default class ShortcutKeySlot extends Node {
  /** 由 Game 场景在 start 时注入（五格共用一份样式 prefab） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ShortcutKeySlot.prefab = prefab;
  }

  /** 监听的键盘输入 */
  private listenKey: number;
  /** 图标 */
  private spriteSrc?: string;
  /** 触发回调 */
  private onClick?: Function;
  /** 绑定的技能 id（冷却查询用，未绑定无冷却显示） */
  private skillId?: SkillId;
  /** 技能图标（矢量底板之上的独立 Sprite 子节点；冷却置灰改它，不动底板） */
  private iconSprite: Sprite;
  /** 冷却倒计时文字 */
  private cooldownLabel: Label;
  /** 空槽占位字（未绑技能时显示，绑上后隐藏） */
  private emptyLabel: Label;

  constructor(label: string, listenKey: number, spriteSrc?: string, onClick?: Function, skillId?: SkillId) {
    super(`shortcut_key_${label}`);
    this.listenKey = listenKey;
    const style = this.mount(label);
    this.cooldownLabel = style.cooldownLabel;
    this.iconSprite = style.iconSprite;
    this.emptyLabel = style.emptyLabel;
    this.updateIcon(spriteSrc, onClick, skillId);
    // 场景销毁时移除全局键盘监听，避免重进场景后残留
    this.once(Node.EventType.NODE_DESTROYED, () => this.offKeyDown());
  }

  /** 挂 prefab（优先）或退回旧样式工厂 */
  private mount(label: string): { cooldownLabel: Label; iconSprite: Sprite; emptyLabel: Label } {
    const prefab = ShortcutKeySlot.prefab;
    if (prefab) {
      const instance = instantiate(prefab) as Node;
      const view = instance.getComponent(ShortcutKeySlotView);
      if (view && view.isComplete()) {
        const size = instance.getComponent(UITransform)?.contentSize;
        const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform);
        if (size) transform.setContentSize(size);
        view.setKeyLabel(label);
        this.addChild(instance);
        blockClickThrough(this);
        return { cooldownLabel: view.cooldownLabel!, iconSprite: view.icon!, emptyLabel: view.emptyLabel! };
      }
      console.warn("[shortcut-slot] prefab 缺 ShortcutKeySlotView 或零件未绑，退回代码绘制");
      instance.destroy();
    }
    return GameUiHelper.applyShortcutKeyStyle(this, label);
  }

  /** 修改图标（同时更新点击回调、悬停详情与绑定技能） */
  public updateIcon(spriteSrc?: string, onClick?: Function, skillId?: SkillId) {
    this.spriteSrc = spriteSrc;
    this.onClick = onClick;
    this.skillId = skillId;
    // 先移除旧的监听，避免重复注册
    this.off(Node.EventType.TOUCH_END);
    this.off(Node.EventType.MOUSE_ENTER, this.onHoverEnter, this);
    this.off(Node.EventType.MOUSE_LEAVE, HoverTipManager.hide, HoverTipManager);
    this.offKeyDown();
    // 空槽显示占位字（稿 .sslot.is-empty），绑上技能后隐藏并换成技能图标
    this.emptyLabel.node.active = !this.spriteSrc;
    if (!this.spriteSrc) return;
    GameUiHelper.updateNodeIcon(this.iconSprite.node, this.spriteSrc);
    if (this.onClick) {
      this.on(Node.EventType.TOUCH_END, this.onClick, this);
      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    }
    // 悬停技能图标弹出技能详情（skillId 为空说明槽位没绑技能，不弹）
    if (this.skillId) {
      this.on(Node.EventType.MOUSE_ENTER, this.onHoverEnter, this);
      this.on(Node.EventType.MOUSE_LEAVE, HoverTipManager.hide, HoverTipManager);
    }
  }

  /** 鼠标移入：弹出绑定技能的详情弹窗 */
  private onHoverEnter() {
    if (this.skillId) HoverTipManager.showSkill(this.skillId, this);
  }

  /** 刷新冷却显示（由外部每帧驱动）：冷却中图标置灰并居中显示剩余秒数 */
  public updateCooldown() {
    if (!this.skillId) return;
    const remaining = SkillManager.getCooldownRemaining(this.skillId);
    if (remaining > 0) {
      this.iconSprite.grayscale = true;
      this.cooldownLabel.node.active = true;
      // 最多保留 2 位小数
      this.cooldownLabel.string = remaining.toFixed(2);
    } else {
      this.iconSprite.grayscale = false;
      this.cooldownLabel.node.active = false;
    }
  }

  /** 全局键盘按下：命中监听的按键码时触发回调 */
  private onKeyDown(event: EventKeyboard) {
    if (event.keyCode === this.listenKey) this.onClick?.();
  }

  /** 移除全局键盘监听（幂等） */
  private offKeyDown() {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
  }
}
