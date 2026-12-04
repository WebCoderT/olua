import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * 背包弹窗**本体** prefab 的节点契约（#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 结构在 `ui/prefabs/dialogs/BagDialog.prefab`（本组件的 @property 承载引用），
 * 这里登记**固定节点名**；格子网格是数据驱动的（7 行 × 11 列，几何真相在
 * gen-grid-dialog-prefabs.cjs 的快照常量），不在契约里。
 */
export const bagDialogPrefab = {
  name: "BagDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 7×11 格子示意（运行时 Body.onLoad 整块隐藏） */
    /** 网格挂载槽位（(0,0)；BagGridView 自己带 (0,6) 的行列偏移，槽位不能重复） */
    gridSlot: "bag_grid_slot",
    tidyButton: "bag_tidy_button",
    autoRecycleButton: "bag_auto_recycle_button",
    autoUseButton: "bag_auto_use_button",
    countLabel: "bag_count_label",
    countHint: "bag_count_hint",
  },
};

/**
 * 背包弹窗**本体**组件（#1599 批 3b）
 *
 * 本体是 `ui/prefabs/dialogs/BagDialog.prefab`，由 Game 场景的 `Game.bagDialogPrefab`
 * 静态注入。外壳与标题仍由 `DialogFrame.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 页脚带（`bag_foot_band` 20% 黑底 + `bag_foot_rule` 1px 分隔线，垫在三键之下）；
 * - 底部三键（一键回收 gold / 一键整理 ghost / 自动使用 ghost，档位照 05 稿）；
 * - 背包网格的挂载槽位（`bag_grid_slot`：`BagGridView` 运行时建好挂这里，**槽位自身在 (0,0)**）；
 * - 计数行两端（「容量 已用 / 总数 格」+ 操作提示，各 280 宽、中心 ±140）；
 *
 * 格子网格仍是**数据驱动**的（6 行 × 11 列 = 66 格来自 `bagGridLayout`，物品来自 `role.bag`），
 * 由 `BagGridView` 运行时生成。
 *
 * ⚠️ 槽位必须是 (0,0)：`BagGridView` 在构造函数里自己 `applyColumnStyle(..., bagGridLayout.position)`
 * 把位置设成 (0,-3)。槽位若也摆了同一个偏移，网格会整体偏移两次。
 */
@ccclass("BagBody")
export default class BagBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    BagBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return BagBody.prefab;
  }

  /** 网格挂载槽位（(0,0)，`BagGridView` 挂这里；网格自己带 (0,6) 的行列偏移） */
  @property({ type: Node })
  public gridSlot: Node | null = null;
  /** 底部「一键整理」（ghost 档） */
  @property({ type: Node })
  public tidyButtonNode: Node | null = null;
  /** `tidyButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get tidyButton(): ToneButton | null {
    return this.tidyButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 底部「自动回收」（金键） */
  @property({ type: Node })
  public autoRecycleButtonNode: Node | null = null;
  /** `autoRecycleButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get autoRecycleButton(): ToneButton | null {
    return this.autoRecycleButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 底部「自动使用」（金键） */
  @property({ type: Node })
  public autoUseButtonNode: Node | null = null;
  /** `autoUseButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get autoUseButton(): ToneButton | null {
    return this.autoUseButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 计数行左端（已用 / 总数 格） */
  @property({ type: Node })
  public countLabelNode: Node | null = null;
  /** `countLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get countLabel(): Label | null {
    return this.countLabelNode?.getComponent(Label) ?? null;
  }
  /** 计数行右端（操作提示） */
  @property({ type: Node })
  public countHintNode: Node | null = null;
  /** `countHint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get countHint(): Label | null {
    return this.countHintNode?.getComponent(Label) ?? null;
  }
  protected onLoad() {
    // prefab 里的 Label 落盘是系统字体，运行时注入全局默认字体（#1407 同一口径）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（静态件缺一块不至于崩，但会少画一块） */
  public isComplete(): boolean {
    return !!(
      this.gridSlot &&
      this.tidyButton &&
      this.autoRecycleButton &&
      this.autoUseButton &&
      this.countLabel &&
      this.countHint
    );
  }

  /** 写计数行文案（已用 / 总数） */
  public setCount(text: string): void {
    if (this.countLabel) this.countLabel.string = text;
  }

}
