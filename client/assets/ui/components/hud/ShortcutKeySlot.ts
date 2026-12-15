import { EventKeyboard, EventTouch, Input, input, Node, Vec2, isValid } from "cc";
import GameUiHelper from "../../helpers/GameUiHelper";
import HoverTipManager from "../../core/HoverTipManager";
import SkillManager from "../../core/SkillManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import { notePointerWindowId } from "../../utils/input/Pointer";
import { isTextEditing } from "../../utils/input/TextInputState";
import ShortcutSlotDragVisual from "../../utils/input/ShortcutSlotDragVisual";
import StorageManager from "../../core/StorageManager";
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

  // ── 从快捷栏往外拖（#快捷栏移除/换位）──
  /** 槽位在 role.shortcutKeys / ShortcutKeyBar.dropTargets 中的下标（换位与移除的 from 口径） */
  private readonly index: number;
  /** 拖动视觉（幽灵 + 落点高亮），只在拖拽期间存在 */
  private dragVisual = new ShortcutSlotDragVisual();
  /** 按下时的屏幕点；只有绑定了技能才起拖（空槽点击无意义） */
  private dragStart: Vec2 | null = null;
  /** 是否已越过拖拽阈值 */
  private dragging = false;
  /** 拖动距离阈值（屏幕像素，与 SkillRow 同口径：小于它按点击处理） */
  private static readonly DRAG_THRESHOLD = 12;
  /** 落点解析（由 ShortcutKeyBar 注入，避免本类 import bar 成环）：返回落点槽下标与节点，栏外为 null */
  private dropResolver: ((point: Vec2) => { index: number; node: Node } | null) | null;

  /**
   * @param index 槽位下标（= role.shortcutKeys 顺序 = ShortcutKeyBar.dropTargets 下标）
   * @param dropResolver 落点解析回调；未注入时槽位只响应点击，不参与拖拽
   */
  constructor(
    node: Node,
    label: string,
    listenKey: number,
    spriteSrc?: string,
    onClick?: Function,
    skillId?: SkillId,
    index = 0,
    dropResolver?: (point: Vec2) => { index: number; node: Node } | null,
  ) {
    this.dropResolver = dropResolver ?? null;
    this.node = node;
    this.listenKey = listenKey;
    this.index = index;
    const view = node.getComponent(ShortcutKeySlotView);
    if (view && view.isComplete()) {
      // 按键名已烘进 prefab（真相源 = prefab 序列化；改键功能未做，键位恒为 1~9/0，
      // #1911 起不再构造期幂等覆写；updateIcon 的占位/图标是动态语义照常走 View 接口）
      this.view = view;
    } else {
      console.warn("[shortcut-slot] 实例缺 ShortcutKeySlotView 或零件未绑，样式停在 prefab 缺省");
      this.view = null;
    }
    // 点击与「往外拖」共用同一枚槽：四件套手势，松手时按是否越过阈值分流
    node.on(Node.EventType.TOUCH_START, this.onSlotTouchStart, this);
    node.on(Node.EventType.TOUCH_MOVE, this.onSlotTouchMove, this);
    node.on(Node.EventType.TOUCH_END, this.onSlotTouchEnd, this);
    node.on(Node.EventType.TOUCH_CANCEL, this.onSlotTouchEnd, this);
    blockClickThrough(node);
    // 场景销毁时移除全局键盘监听 + 收拖拽视觉（挂在父节点上，不随槽自动收走）
    node.once(Node.EventType.NODE_DESTROYED, () => {
      this.offKeyDown();
      this.dragVisual.end();
    });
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
    // 空槽也要走换图出口清帧：换位 / 移除后源槽 skillId=null，不清帧旧图标就会遗留
    // （切图重建槽位拿到空帧才正常，根因就是这里提前 return 没清帧）
    const view = this.view;
    if (view) {
      view.emptyLabel!.node.active = !this.spriteSrc;
      GameUiHelper.updateNodeIcon(view.icon!.node, this.spriteSrc);
    }
    if (!this.spriteSrc) return;
    // 悬停技能图标弹出技能详情（skillId 为空说明槽位没绑技能，不弹）
    if (this.skillId) {
      this.node.on(Node.EventType.MOUSE_ENTER, this.onHoverEnter, this);
      this.node.on(Node.EventType.MOUSE_LEAVE, HoverTipManager.hide, HoverTipManager);
    }
  }

  // ── 从快捷栏往外拖：拖到别的槽 = 换位，拖到栏外 = 移除 ──
  /** 按下：只有绑定了技能且注入了落点解析才进入拖拽候选（空槽点击无意义） */
  private onSlotTouchStart(event: EventTouch) {
    if (!this.skillId || !this.dropResolver) return;
    notePointerWindowId(event);
    this.dragStart = event.getLocation().clone();
    this.dragging = false;
    // 拖动即收悬停详情（否则详情跟着幽灵飘，挡住落点）
    HoverTipManager.hide();
  }

  /** 移动：越过阈值才建视觉；幽灵跟随指针，高亮只标在命中的其他槽上 */
  private onSlotTouchMove(event: EventTouch) {
    if (!this.dragStart) return;
    notePointerWindowId(event);
    const point = event.getLocation();
    if (!this.dragging) {
      if (point.subtract(this.dragStart).length() <= ShortcutKeySlot.DRAG_THRESHOLD) return;
      this.dragging = true;
      const host = this.node.parent;
      if (host && isValid(host)) this.dragVisual.begin(host, this.spriteSrc ?? "");
    }
    const drop = this.dropResolver?.(point) ?? null;
    // 落到自己这格不算换位目标（保持高亮隐藏 = 放回原处无变化）
    const target = drop && drop.index !== this.index ? drop.node : null;
    this.dragVisual.move(point, target);
  }

  /**
   * 松手 / 取消：先收视觉再结算（结算会触发列表重建 / 图标刷新），避免残留挂错父节点。
   * TOUCH_END 与 TOUCH_CANCEL 共用：快捷栏不在 ScrollView 里，没有滚动假取消；
   * 真松手在节点外引擎改判 CANCEL，正是「拖到栏外移除」的正常落点，getLocation 是最后已知点。
   */
  private onSlotTouchEnd(event: EventTouch) {
    notePointerWindowId(event);
    this.dragVisual.end();
    const wasDragging = this.dragging;
    this.dragging = false;
    this.dragStart = null;
    // 没越过阈值 = 普通点击，走原释放技能回调（保留 #2129 点击口径）
    if (!wasDragging) {
      this.onSlotClick();
      return;
    }
    const drop = this.dropResolver?.(event.getLocation()) ?? null;
    if (!drop || drop.index === this.index) {
      // 栏外 / 落回自己：移除本槽（换位以外的拖出都视为「取下来」）
      void StorageManager.changeShortcutKey(this.index, null);
      return;
    }
    // 落到别的槽：一次请求交换两格，避免两次 revision 冲突
    void StorageManager.moveShortcutKey(this.index, drop.index);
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
