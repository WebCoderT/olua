import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 仓库弹窗**本体** prefab 的节点契约（#1877 迁自 configs/layout/dialogs/economy.ts）
 */
export const warehouseDialogPrefab = {
  name: "WarehouseDialog",
  nodes: {
    closeButton: "DialogCloseButton",
    list: "warehouse_dialog_scroll",
    content: "warehouse_dialog_scroll_content",
    tidyButton: "warehouse_dialog_tidy_button",
    countLabel: "warehouse_count_label",
  },
};

/**
 * 仓库弹窗**本体**组件（#1593 批 3a；根即整窗）
 *
 * 本体是 `ui/features/bag/WarehouseDialog.prefab`，由 Game 场景的
 * `Game.warehouseDialogPrefab` 静态注入。根即整窗：底板 / 关闭键 /
 * Draggable / DialogFocusRaise 全烘在 prefab 根，所需对象全走本组件
 * `@property` 拖入，运行时不套 DialogFrame / DialogHost 壳、不按名翻节点。
 *
 * - 滚动视口与内容容器（`warehouse_dialog_scroll` / `..._content`）；
 * - 底部唯一按钮「一键整理」（`warehouse_dialog_tidy_button`）；
 * - 计数行左端标签（已用 / 总数 格；右端提示已随编辑器精简删除）；
 *
 * 格子网格仍是**数据驱动**的（28 行 × 11 列，物品来自 `role.warehouse`），槽位模板
 * `Slot.prefab` 由本组件 `cellPrefab` 传入，`WarehouseGridView` 逐格实例化并挂到
 * `content`（几行几列与间距全归 content 的 Layout）；⚠️ 必须挂在**内容容器**上，
 * 挂在视口上不会随 ScrollView 滚动。
 */
@ccclass("WarehouseBody")
export default class WarehouseBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    WarehouseBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return WarehouseBody.prefab;
  }

  /** 整窗右上角关闭键（`DialogCloseButton.prefab` 实例根节点，组件现取） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 网格内容容器（顶对齐 + 纵向 Layout，`WarehouseGridView` 挂这里，随 ScrollView 滚动） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 槽位模板 `Slot.prefab`（由本弹窗拖入并传给 WarehouseGridView 逐格实例化） */
  @property({ type: Prefab })
  public cellPrefab: Prefab | null = null;
  /** 底部唯一按钮「一键整理」 */
  @property({ type: Node })
  public tidyButtonNode: Node | null = null;
  public get tidyButton(): ToneButton | null {
    return this.tidyButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 计数行左端（已用 / 总数 格） */
  @property({ type: Node })
  public countLabelNode: Node | null = null;
  public get countLabel(): Label | null {
    return this.countLabelNode?.getComponent(Label) ?? null;
  }

  /** 契约字段名单（fail-fast 文案用，按 @property 声明顺序） */
  public static readonly contractFields = [
    "closeButtonNode",
    "scroll",
    "content",
    "cellPrefab",
    "tidyButtonNode",
    "countLabelNode",
  ] as const;

  /** 缺失的 @property / 组件名单（只报真正没拖入的那几件） */
  public missingRefs(): string[] {
    const missing: string[] = WarehouseBody.contractFields.filter((key) => !this[key]);
    if (this.closeButtonNode && !this.closeButton) missing.push("closeButtonNode(Button)");
    if (this.tidyButtonNode && !this.tidyButton) missing.push("tidyButtonNode(ToneButton)");
    if (this.countLabelNode && !this.countLabel) missing.push("countLabelNode(Label)");
    return missing;
  }

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  public isComplete(): boolean {
    return this.missingRefs().length === 0;
  }

  /** 写计数行文案（已用 / 总数） */
  public setCount(text: string): void {
    if (this.countLabel) this.countLabel.string = text;
  }
}
