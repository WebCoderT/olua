import { _decorator, Component, EventTouch, Node } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import { placeAt } from "../../helpers/parts/view-bindings";
const { ccclass } = _decorator;

/**
 * 拖拽行为组件（挂在节点上使其可拖动，拖的是 dragTarget —— 缺省拖自身）
 *
 * **本组件必须挂在对应弹窗 prefab 上**（标题栏拖拽柄，或直接挂在弹窗根节点）：
 * · 挂在标题栏柄上时把 `dragTarget` 指到弹窗根；挂在弹窗根上时 `dragTarget` 留空即拖自身。
 * · `onTouchStart` 只认 `event.target === this.node`：触摸由引擎认领给「按下点的最深带
 *   touch 监听节点」（cocos/2d/event/pointer-event-dispatcher），列表（ScrollView）、背包格、
 *   以及 `cc.Button`（`DialogCloseButton` 按下即 `propagationStopped = true`）都在更深处认领，
 *   不会把整窗拖走，也不会吞掉关闭键的 CLICK。
 */
@ccclass("Draggable")
export class Draggable extends Component {
  /** 被拖动的节点（弹窗根）；不设置则拖自身 */
  dragTarget: Node | null = null;

  /** 按下点是否落在拖拽柄上（只有认领给柄自己的按下才算数） */
  private pressed = false;

  /** 注册触摸监听（拖拽柄同时要在鼠标通道拦截，点它不穿透到下层 UI） */
  start() {
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_START, this.onTouchStart, this);
    this.node.on(Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
    this.node.on(Node.EventType.TOUCH_END, this.onTouchEnd, this);
    this.node.on(Node.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
  }

  /** 移除监听，避免内存泄漏 */
  onDestroy() {
    this.node.off(Node.EventType.TOUCH_START, this.onTouchStart, this);
    this.node.off(Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
    this.node.off(Node.EventType.TOUCH_END, this.onTouchEnd, this);
    this.node.off(Node.EventType.TOUCH_CANCEL, this.onTouchEnd, this);
  }

  /** 按下：认领给柄自己才开始记（子件/兄弟件的按下不拖） */
  private onTouchStart(event: EventTouch) {
    this.pressed = event.target === this.node;
  }

  /** 按屏幕像素级偏移移动目标节点（拖动期间停住冒泡） */
  private onTouchMove(event: EventTouch) {
    event.propagationStopped = true;
    if (!this.pressed) return;
    const target = this.dragTarget ?? this.node;
    const delta = event.getUIDelta();
    placeAt(target, target.position.x + delta.x, target.position.y + delta.y, 0);
  }

  /** 结束拖拽 */
  private onTouchEnd(event: EventTouch) {
    event.propagationStopped = true;
    this.pressed = false;
  }
}
