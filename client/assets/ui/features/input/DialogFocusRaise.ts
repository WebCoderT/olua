import { _decorator, Component, isValid, Node } from "cc";
import LayerManager from "../../core/LayerManager";
import { HAS_MOUSE } from "../../utils/input/Pointer";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass } = _decorator;

/**
 * 弹窗聚焦置顶（点/按到谁，谁就浮到同屏其它弹窗之上）
 *
 * 挂法：编辑器**直接挂在弹窗根节点**；没有 @property、不按节点名查找、不沿祖先链找宿主。
 * 场景内静态弹窗与 prefab 弹窗都用这同一个组件，不再有代码里自动绑定的旧提层。
 *
 * 为什么走捕获阶段：新形态弹窗把 `Draggable` 挂在根节点，根节点与子件（网格 / 按钮 / 列表）
 * 可能在按下时设 `propagationStopped`。`TOUCH_START` / `MOUSE_DOWN` 在捕获阶段先于同节点与
 * 子件的冒泡截断执行，因此聚焦提层不会丢；只改兄弟序号（z 序逻辑），不动外观与本次触摸归属。
 *
 * 提层两条路径：
 * · 已由 `LayerManager.addDialogToUILayer` 登记的弹窗：走 `LayerManager.raiseDialog`，
 *   只在已登记弹窗之间排序，不越过飘字 / 悬停详情这类临时浮层；
 * · 场景里直接摆好的静态弹窗（如选角页的 `selected_role` / `ConfirmDialog`）：
 *   不在清单里，退化为在同级兄弟中浮到最上。
 */
@ccclass("DialogFocusRaise")
export class DialogFocusRaise extends Component {
  protected onEnable(): void {
    // 鼠标通道登记拦截 + 按压起点（幂等），点面板不穿透到下层 UI
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_START, this.raise, this, true);
    if (HAS_MOUSE) this.node.on(Node.EventType.MOUSE_DOWN, this.raise, this, true);
  }

  protected onDisable(): void {
    this.node.off(Node.EventType.TOUCH_START, this.raise, this, true);
    if (HAS_MOUSE) this.node.off(Node.EventType.MOUSE_DOWN, this.raise, this, true);
  }

  /** 捕获阶段提层：先于同节点 Draggable / stopTouchBubble 与子件的冒泡截断 */
  private raise(): void {
    const root = this.node;
    if (!isValid(root)) return;
    if (LayerManager.raiseDialog(root)) return;
    // 场景内静态弹窗：不在弹窗清单里，只在同级兄弟中浮到最上
    const parent = root.parent;
    if (!parent || !isValid(parent)) return;
    const last = parent.children.length - 1;
    if (root.getSiblingIndex() !== last) root.setSiblingIndex(last);
  }
}
