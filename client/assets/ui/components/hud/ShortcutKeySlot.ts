import { EventKeyboard, Input, input, Node } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import HoverTipManager from "../../core/HoverTipManager";
import SkillManager from "../../core/SkillManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { isTextEditing } from "../../utils/input/TextInputState";
import { SkillId } from "../../../types/skill";
import ShortcutKeySlotView from "./ShortcutKeySlotView";

/**
 * 技能快捷键槽（#1813：不再 new Node / instantiate —— 外观就是 BottomBar.prefab 里
 * ShortcutBar 锚点下的那格嵌套实例，本类只对它传数据（按键名 / 图标 / 冷却）与绑事件
 * （点击 / 全局键盘 / 悬停详情）。槽节点由 `ShortcutKeyBar` 从 prefab 取出后传入。
 *
 * 键盘事件只在全局 input 上派发（节点上监听不到），因此监听全局键盘按下并按按键码过滤
 * 冷却显示由外部每帧驱动 updateCooldown()：冷却中图标置灰并居中显示剩余秒数（最多 2 位小数）
 */
export default class ShortcutKeySlot {
  /** prefab 里的实例节点（事件绑定的载体） */
  public readonly node: Node;
  /** 外观数据接口（缺件时是 null：只绑事件） */
  private view: ShortcutKeySlotView | null;
  /** 监听的键盘输入 */
  private listenKey: number;
  /** 图标 */
  private spriteSrc?: string;
  /** 触发回调 */
  private onClick?: Function;
  /** 绑定的技能 id（冷却查询用，未绑定无冷却显示） */
  private skillId?: SkillId;

  constructor(node: Node, label: string, listenKey: number, spriteSrc?: string, onClick?: Function, skillId?: SkillId) {
    this.node = node;
    this.listenKey = listenKey;
    const view = node.getComponent(ShortcutKeySlotView);
    if (view && view.isComplete()) {
      // 按键名已烘进 prefab（真相源 = prefab 序列化；改键功能未做，键位恒为 1~9/0，
      // #1911 起不再构造期幂等覆写；updateIcon 的占位/图标是动态语义照常走 View 接口）
      this.view = view;
    } else {
      console.warn("[shortcut-slot] 实例缺 ShortcutKeySlotView 或零件未绑，样式停在 prefab 缺省");
      this.view = null;
    }
    node.on(Node.EventType.TOUCH_END, this.onSlotClick, this);
    blockClickThrough(node);
    // 场景销毁时移除全局键盘监听，避免重进场景后残留
    node.once(Node.EventType.NODE_DESTROYED, () => this.offKeyDown());
    this.updateIcon(spriteSrc, onClick, skillId);
  }

  /** 修改图标（同时更新点击回调、悬停详情与绑定技能） */
  public updateIcon(spriteSrc?: string, onClick?: Function, skillId?: SkillId) {
    this.spriteSrc = spriteSrc;
    this.onClick = onClick;
    this.skillId = skillId;
    // 先移除旧的监听，避免重复注册（TOUCH_END 常驻，见构造函数）
    this.node.off(Node.EventType.MOUSE_ENTER, this.onHoverEnter, this);
    this.node.off(Node.EventType.MOUSE_LEAVE, HoverTipManager.hide, HoverTipManager);
    this.offKeyDown();
    // 键盘监听只看「有没有回调」，与图标无关（#2129）：技能没配图标（`skills.icon` 为空，
    // DB icon 表并非全量）时，原先 `if (!this.spriteSrc) return` 会连监听都一起跳过 ——
    // 回调明明更新了，按数字键却静默无反应。图标只负责显示，不该决定能不能释放
    if (this.onClick) {
      input.on(Input.EventType.KEY_DOWN, this.onKeyDown, this);
    }
    // 空槽显示占位字（稿 .sslot.is-empty），绑上技能后隐藏并换成技能图标
    const view = this.view;
    if (view) view.emptyLabel!.node.active = !this.spriteSrc;
    if (!this.spriteSrc) return;
    if (view) GameUiHelper.updateNodeIcon(view.icon!.node, this.spriteSrc);
    // 悬停技能图标弹出技能详情（skillId 为空说明槽位没绑技能，不弹）
    if (this.skillId) {
      this.node.on(Node.EventType.MOUSE_ENTER, this.onHoverEnter, this);
      this.node.on(Node.EventType.MOUSE_LEAVE, HoverTipManager.hide, HoverTipManager);
    }
  }

  /** 鼠标移入：弹出绑定技能的详情弹窗 */
  private onHoverEnter() {
    if (this.skillId) HoverTipManager.showSkill(this.skillId, this.node);
  }

  /** 槽位点击：走绑定时给的回调（未绑技能 = 空槽，onClick 为空，点了没反应） */
  private onSlotClick() {
    // 判据只认回调（#2129）：图标缺失不该让点击也失效，与键盘同一条口径
    this.onClick?.();
  }

  /** 刷新冷却显示（由外部每帧驱动）：冷却中图标置灰并居中显示剩余秒数 */
  public updateCooldown() {
    const view = this.view;
    if (!view || !this.skillId) return;
    const remaining = SkillManager.getCooldownRemaining(this.skillId);
    if (remaining > 0) {
      view.icon!.grayscale = true;
      view.cooldownLabel!.node.active = true;
      // 最多保留 2 位小数
      view.cooldownLabel!.string = remaining.toFixed(2);
    } else {
      view.icon!.grayscale = false;
      view.cooldownLabel!.node.active = false;
    }
  }

  /** 全局键盘按下：命中监听的按键码时触发回调（输入框编辑时让路，数字是玩家在打字：#2041） */
  private onKeyDown(event: EventKeyboard) {
    if (isTextEditing()) return;
    if (event.keyCode === this.listenKey) this.onClick?.();
  }

  /** 移除全局键盘监听（幂等） */
  private offKeyDown() {
    input.off(Input.EventType.KEY_DOWN, this.onKeyDown, this);
  }
}
