import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import DialogFoot from "./DialogFoot";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 仓库弹窗**本体**组件（#1593 批 3a）
 *
 * 本体是 `ui/prefabs/dialogs/WarehouseDialog.prefab`，由 Game 场景的
 * `Game.warehouseDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 仓库格子滚动区的视口与内容容器（`warehouse_dialog_scroll` / `..._content`）；
 * - 底部唯一按钮「一键整理」（`warehouse_dialog_tidy_button`）；
 * - 计数行两端标签（已用 / 总数 格 + 操作提示）；
 * - 页脚（`warehouse_foot`：本窗的页脚是手工建的，prefab 直接带实体，不再走 openFrame 的 foot）。
 *
 * 格子网格仍是**数据驱动**的（28 行 × 11 列，物品来自 `role.warehouse`），由
 * `WarehouseGridView` 运行时生成并挂到 `content`；`editor_preview` 里画了网格示意图，运行时隐藏。
 *
 * ⚠️ 网格必须挂在**内容容器**上（`content`），挂在视口上不会随 ScrollView 滚动 —— 改造前正是
 * 挂在视口（`scroll`）上，28 行里只有前 7 行可见且无法滚动，#1593 顺手修正。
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

  /** 仅编辑器可见的外壳 + 网格示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 网格内容容器（顶对齐 + 纵向 Layout，`WarehouseGridView` 挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 底部唯一按钮「一键整理」 */
  @property({ type: ToneButton })
  public tidyButton: ToneButton | null = null;
  /** 计数行左端（已用 / 总数 格） */
  @property({ type: Label })
  public countLabel: Label | null = null;
  /** 计数行右端（操作提示） */
  @property({ type: Label })
  public countHint: Label | null = null;
  /** 页脚（线 + 两端小字；几何已烘在 prefab 里） */
  @property({ type: DialogFoot })
  public foot: DialogFoot | null = null;

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（foot 缺失不算致命：页脚少两块小字不影响存取） */
  public isComplete(): boolean {
    return !!(this.scroll && this.content && this.tidyButton && this.countLabel && this.countHint);
  }

  /** 写计数行文案（已用 / 总数） */
  public setCount(text: string): void {
    if (this.countLabel) this.countLabel.string = text;
  }

  /** 写页脚两端文案 */
  public setFootTexts(left: string, right: string): void {
    this.foot?.setTexts(left, right);
  }
}
