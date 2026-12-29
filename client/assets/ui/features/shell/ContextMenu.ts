import { placeNode } from "../../helpers/parts/dialog-primitives";
import { EventKeyboard, EventMouse, EventTouch, Input, input, isValid, KeyCode, Layout, Node, UITransform } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import { getHitWindowId, notePointerWindowId } from "../../utils/input/Pointer";
import LayerManager from "../../core/LayerManager";
import { designResolution } from "../../utils/layout/ScreenLayout";
import { buildContextMenu } from "../../../configs/context-menu";
import type { ContextMenuAction, ContextMenuItem } from "../../../configs/context-menu";
import type { Goods } from "../../../types/good";
import ContextMenuBody from "./ContextMenuBody";

/** 一次菜单展示的回调：action + 物品 + 来源格（控制器只报事件，执行语义归调用方） */
export interface ContextMenuHandler {
  (action: ContextMenuAction, good: Goods, row: number, col: number): void;
}

/**
 * 菜单摆位常量（2026-12-20 收敛）：菜单尺寸不再手算，直接读根节点 Layout 收拢后的
 * UITransform.contentSize（与 hitTest 同一个真相，修「点外部关不掉」）。
 * 这里只剩两个纯交互参数：离锚点格的间距、离屏幕边缘的最小距离。
 */
const ANCHOR_GAP = 8;
const SCREEN_MARGIN = 12;

/**
 * 通用右键菜单**门面**（#2058 建，#2061 改为只渲染可用项 + 行式）
 *
 * · 本体是 `ContextMenuDialog.prefab`（根即菜单：九宫格底板 + 纵向收拢 Layout）；
 *   本类只创建一次实例、摆位、绑回调。
 * · 内容来自 `configs/context-menu.buildContextMenu`：一处表看全所有物品的可用项。
 * · 输入归属：菜单本体 blockClickThrough 拦鼠标穿透 + TOUCH_* 停冒泡；
 *   点菜单外 / 按 ESC 关闭；关闭时解绑全局监听，不留悬挂回调。
 *
 * 为什么不用 `extends Node`：prefab 实例化出来的是 Node，内容挂在 Body 组件里，继承拿不到实例。
 */
export default class ContextMenu {
  public readonly node: Node;
  private readonly body: ContextMenuBody;
  private readonly handler: ContextMenuHandler;
  private readonly good: Goods;
  private readonly row: number;
  private readonly col: number;
  /** 本次渲染的项（只含可用项，顺序即上下顺序） */
  private readonly visibleItems: ContextMenuItem[];
  /** 三路全局监听共用的哨兵 target：只作 `off` 的键，**绝不能**当 `this` 传（见 onOutsidePress） */
  private readonly outsideTarget = {};
  /** 挂了捕获阶段「点外部关闭」监听的既有 UI 节点（关闭时逐一摘除） */
  private readonly outsideWatchers: Node[] = [];
  /** ESC 关（键盘监听是全局 input，只在菜单活着时挂） */
  private readonly escHandler = (event: EventKeyboard) => {
    if (event.keyCode === KeyCode.ESCAPE) this.destroy();
  };

  constructor(good: Goods, count: number, row: number, col: number, handler: ContextMenuHandler) {
    this.visibleItems = buildContextMenu(good, count);
    const mounted = ContextMenuBody.mount(this.visibleItems);
    if (!mounted) {
      throw new Error(
        ContextMenuBody.getPrefab()
          ? "[context-menu] ContextMenuDialog.prefab @property refs incomplete: rowPrefab（把 MenuRow.prefab 拖进根上的 ContextMenuBody.rowPrefab）"
          : "[context-menu] ContextMenuDialog.prefab not injected: Game.scene contextMenuPrefab unbound (#2058 fail fast)",
      );
    }
    this.node = mounted.node;
    this.body = mounted.body;
    this.handler = handler;
    this.good = good;
    this.row = row;
    this.col = col;
    this.node.name = "context_menu_body";
    // 输入归属：自身命中即独占鼠标通道；触摸通道四件套停冒泡（与 ConfirmDialog 同一套）
    blockClickThrough(this.node);
    for (const type of ["TOUCH_START", "TOUCH_MOVE", "TOUCH_END", "TOUCH_CANCEL"] as const) {
      this.node.on(Node.EventType[type], (event: { propagationStopped: boolean }) => { event.propagationStopped = true; }, this);
    }
    // 按可用项逐行绑点击（行由 ContextMenuBody 按 items 实例化）
    this.visibleItems.forEach((item, i) => {
      this.body.itemRow(i)?.onTap(() => {
        this.destroy(); // 先关菜单，再做动作（动作可能刷新背包 → 菜单节点随即失效）
        this.handler(item.action, this.good, this.row, this.col);
      }, this);
    });
    // 全局「菜单外按下」：点空白（没有 UI 节点命中）时 GLOBAL 派发器会收到
    input.on(Input.EventType.MOUSE_DOWN, this.onOutsidePress, this.outsideTarget);
    input.on(Input.EventType.TOUCH_START, this.onOutsidePress, this.outsideTarget);
    input.on(Input.EventType.KEY_DOWN, this.escHandler, this.outsideTarget);
    LayerManager.addToUILayer(this.node);
    // 点在其他 UI 元素（背包格 / 按钮 / HUD）上时，引擎 UI 派发器命中即中断，
    // 上面的全局监听收不到 —— 给「已在引擎指针监听列表里的 UI 节点」挂捕获阶段监听补上
    this.watchOutsidePress();
  }

  /**
   * 点其他任何 UI 都能关菜单：捕获阶段先于目标节点的冒泡截断执行。
   *
   * 只挑 `shouldHandleEventTouch || shouldHandleEventMouse` 为真的节点挂捕获：
   * 它们本来就在引擎 `_pointerEventProcessorList` 里，注册捕获不会改变派发列表构成，
   * 因此不会让空白区域的点击被多出来的大尺寸节点吞掉（否则世界侧点击 / 按住走路会失效）。
   * 菜单自身及其子树排除，点菜单行不会误关。
   */
  private watchOutsidePress(): void {
    type PointerProcessor = { shouldHandleEventMouse?: boolean; shouldHandleEventTouch?: boolean };
    const root = LayerManager.UILayer;
    if (!isValid(root)) return;
    const visit = (node: Node): void => {
      if (node === this.node || node.isChildOf(this.node)) return;
      if (!node.activeInHierarchy) return;
      if (node.getComponent(UITransform)) {
        const proc = (node as unknown as { eventProcessor?: PointerProcessor }).eventProcessor;
        if (proc && (proc.shouldHandleEventTouch || proc.shouldHandleEventMouse)) {
          node.on(Node.EventType.TOUCH_START, this.onOutsidePress, this.outsideTarget, true);
          node.on(Node.EventType.MOUSE_DOWN, this.onOutsidePress, this.outsideTarget, true);
          this.outsideWatchers.push(node);
        }
      }
      for (const child of node.children) visit(child);
    };
    visit(root);
  }

  /**
   * 菜单外按下 = 关。
   *
   * **必须是箭头属性**：`input.on(type, cb, target)` 的第三参是 `this` 绑定，而这里传的是
   * 「只给 `off` 精确摘除用」的哨兵 —— 写成普通方法的话回调里的 `this` 就是那个空对象，
   * `this.destroy()` 直接 TypeError（#2093：右键菜单一按就满屏 `this.destroy is not a function`）。
   *
   * 判命中为什么不用 `event.target`：它只在**节点派发**时由 `dispatchEvent` 赋值，而全局
   * `input.on` 是在 `Input._dispatchEventTouch` 里**先 `_emitEvent`、后派发节点**——触摸通道上
   * 连「按在菜单自己身上」也照样进到这里，`target` 却是空的（点菜单行会被误判成菜单外）。
   * 所以按屏幕坐标自己打一次 hitTest，窗口 id 必须带上（裸调在原生包永远 miss，见 #1328）。
   */
  private readonly onOutsidePress = (event: EventMouse | EventTouch): void => {
    if (!isValid(this.node)) return;
    notePointerWindowId(event); // 命中检测要跟本次事件同一个窗口 id（#1328）
    const transform = this.node.getComponent(UITransform);
    if (transform && transform.hitTest(event.getLocation(), getHitWindowId())) return;
    this.destroy();
  };

  /**
   * 摆在锚点（背包格）旁边：优先右侧、放不下左侧、水平夹屏；垂直夹屏。
   * 坐标是 UI 层中心系 —— 锚点世界坐标减 UI 层世界坐标（与 GoodDetailDialog 同口径）。
   *
   * 尺寸读根节点 Layout 收拢后的真实 contentSize，不再手算：
   * 构造当帧 Layout 还没收拢，先 `updateLayout(true)` 强制刷新一次，随后摆位与 onOutsidePress
   * 的 hitTest 用的是同一个 UITransform 尺寸 —— 这是「点菜单外关不掉」的根因修复。
   */
  placeByAnchor(anchor: Node): void {
    if (!isValid(anchor) || !isValid(this.node)) return;
    // 强制 Layout 按当前可见行收拢根节点（CONTAINER 模式默认下一帧才更新）
    this.node.getComponent(Layout)?.updateLayout(true);
    const transform = this.node.getComponent(UITransform);
    const menuSize = transform?.contentSize;
    if (!menuSize) return;
    const layer = LayerManager.UILayer.getWorldPosition();
    const world = anchor.getWorldPosition();
    const anchorX = world.x - layer.x;
    const anchorY = world.y - layer.y;
    const halfW = designResolution.width / 2;
    const halfH = designResolution.height / 2;
    const anchorHalf = (anchor.getComponent(UITransform)?.contentSize.width ?? 40) / 2;
    const halfMenuW = menuSize.width / 2;
    const halfMenuH = menuSize.height / 2;
    const right = anchorX + anchorHalf + ANCHOR_GAP + halfMenuW;
    const left = anchorX - anchorHalf - ANCHOR_GAP - halfMenuW;
    const maxX = halfW - SCREEN_MARGIN - halfMenuW;
    const minX = -halfW + SCREEN_MARGIN + halfMenuW;
    const x = right <= maxX ? right : Math.max(minX, Math.min(maxX, left));
    const y = Math.max(-halfH + SCREEN_MARGIN + halfMenuH, Math.min(halfH - SCREEN_MARGIN - halfMenuH, anchorY));
    placeNode(this.node, x, y, 0);
  }

  /** 关闭（幂等）：摘全部监听 + 销毁本体节点 */
  destroy(): void {
    if (!isValid(this.node)) return;
    for (const node of this.outsideWatchers) {
      if (!isValid(node)) continue;
      node.off(Node.EventType.TOUCH_START, this.onOutsidePress, this.outsideTarget, true);
      node.off(Node.EventType.MOUSE_DOWN, this.onOutsidePress, this.outsideTarget, true);
    }
    this.outsideWatchers.length = 0;
    input.off(Input.EventType.MOUSE_DOWN, this.onOutsidePress, this.outsideTarget);
    input.off(Input.EventType.TOUCH_START, this.onOutsidePress, this.outsideTarget);
    input.off(Input.EventType.KEY_DOWN, this.escHandler, this.outsideTarget);
    this.node.destroy();
  }

  /** 当前菜单展示的项（单测读它验证内容口径；运行期不改） */
  get items(): ContextMenuItem[] {
    return this.visibleItems;
  }
}
