import { EventKeyboard, Input, input, isValid, KeyCode, Node, UITransform } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import LayerManager from "../../core/LayerManager";
import { designResolution } from "../../utils/layout/ScreenLayout";
import { buildContextMenu, CONTEXT_MENU_GEOMETRY } from "../../../configs/context-menu";
import type { ContextMenuAction, ContextMenuItem } from "../../../configs/context-menu";
import type { Goods } from "../../../types/good";
import ContextMenuBody from "./ContextMenuBody";
import { getGoodDisplayName } from "../../core/storage/shared";

/** 一次菜单展示的回调：action + 物品 + 来源格（控制器只报事件，执行语义归调用方） */
export interface ContextMenuHandler {
  (action: ContextMenuAction, good: Goods, row: number, col: number): void;
}

/** 几何常量来自 configs/context-menu.ts（单一来源，避免可调数值外泄到运行时代码） */
const GEOMETRY = CONTEXT_MENU_GEOMETRY;

/**
 * 通用右键菜单**门面**（#2058 建，#2061 改为只渲染可用项 + 行式）
 *
 * · 本体是 `ContextMenuDialog.prefab`（9 行骨架，只显示前 N 行）；本类只创建一次实例、摆位、绑回调。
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
  /** 菜单外按下（鼠标 / 触摸）即关；用哨兵 target 保证 off 能精确摘掉 */
  private readonly outsideTarget = {};
  /** ESC 关（键盘监听是全局 input，只在菜单活着时挂） */
  private readonly escHandler = (event: EventKeyboard) => {
    if (event.keyCode === KeyCode.ESCAPE) this.destroy();
  };

  constructor(good: Goods, count: number, row: number, col: number, handler: ContextMenuHandler) {
    this.visibleItems = buildContextMenu(good, count);
    const mounted = ContextMenuBody.mount(this.titleOf(good), count, this.visibleItems);
    if (!mounted) throw new Error("[context-menu] ContextMenuDialog.prefab not injected: Game.scene contextMenuPrefab unbound (#2058 fail fast)");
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
    // 只给可见行绑点击（隐藏行的 MenuRow 在 active=false 时也收不到事件，这里按项数绑更干净）
    this.visibleItems.forEach((item, i) => {
      this.body.itemRow(i)?.onTap(() => {
        this.destroy(); // 先关菜单，再做动作（动作可能刷新背包 → 菜单节点随即失效）
        this.handler(item.action, this.good, this.row, this.col);
      }, this);
    });
    // 全局「菜单外按下」：监听 UI 根上的按下，命中不在本节点子树里就关
    input.on(Input.EventType.MOUSE_DOWN, this.onOutsidePress, this.outsideTarget);
    input.on(Input.EventType.TOUCH_START, this.onOutsidePress, this.outsideTarget);
    input.on(Input.EventType.KEY_DOWN, this.escHandler, this.outsideTarget);
    LayerManager.addToUILayer(this.node);
  }

  /**
   * 标题文案：物品名（数量由 Body 单独写右对齐的 ×N）
   *
   * 走 `getGoodDisplayName`（全项目显示名的唯一出口）—— 装备要带前缀/后缀
   * （「强化·屠龙·天级」），直接读 `label` 会丢词缀。早前写成不存在的 `name` 字段，
   * 兜底到 `id` 的结果是菜单头上顶着 `red_packet_1` 这种 key（用户 2026-12-09 报的）。
   */
  private titleOf(good: Goods): string {
    return getGoodDisplayName(good) || good.id || "";
  }

  /** 菜单外按下 = 关（命中目标不在本节点及其子树内） */
  private onOutsidePress(event: { target?: Node }): void {
    const target = event.target;
    if (target && isValid(target) && target.isChildOf(this.node)) return;
    this.destroy();
  }

  /**
   * 摆在锚点（背包格）旁边：优先右侧、放不下左侧、水平夹屏；垂直夹屏。
   * 坐标是 UI 层中心系 —— 锚点世界坐标减 UI 层世界坐标（与 HoverTipDialog 同口径）。
   * 注意这里只做「摆位」（功能定位），不创建/不改任何样式节点（#1810）。
   *
   * 高度取实例当前尺寸（Body 已按行数算好），不再用固定的菜单高度。
   */
  placeByAnchor(anchor: Node): void {
    if (!isValid(anchor) || !isValid(this.node)) return;
    const layer = LayerManager.UILayer.getWorldPosition();
    const world = anchor.getWorldPosition();
    const anchorX = world.x - layer.x;
    const anchorY = world.y - layer.y;
    const halfW = designResolution.width / 2;
    const halfH = designResolution.height / 2;
    const anchorHalf = (anchor.getComponent(UITransform)?.contentSize.width ?? 40) / 2;
    const height = this.node.getComponent(UITransform)?.contentSize.height ?? GEOMETRY.headHeight;
    const right = anchorX + anchorHalf + GEOMETRY.gap + GEOMETRY.width / 2;
    const left = anchorX - anchorHalf - GEOMETRY.gap - GEOMETRY.width / 2;
    const maxX = halfW - GEOMETRY.margin - GEOMETRY.width / 2;
    const minX = -halfW + GEOMETRY.margin + GEOMETRY.width / 2;
    const x = right <= maxX ? right : Math.max(minX, Math.min(maxX, left));
    const y = Math.max(-halfH + GEOMETRY.margin + height / 2, Math.min(halfH - GEOMETRY.margin - height / 2, anchorY));
    this.node.setPosition(x, y, 0);
  }

  /** 关闭（幂等）：摘全局监听 + 销毁本体节点 */
  destroy(): void {
    if (!isValid(this.node)) return;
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
