import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * 背包弹窗**本体**组件（#1599 批 3b）
 *
 * 本体是 `ui/prefabs/dialogs/BagDialog.prefab`，由 Game 场景的 `Game.bagDialogPrefab`
 * 静态注入。外壳与标题仍由 `DialogFrame.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 底部四键（整理 / 自动回收 / 自动使用 / 丢弃，各带档位）；
 * - 背包网格的挂载槽位（`bag_grid_slot`：`BagGridView` 运行时建好挂这里，**槽位自身在 (0,0)**）；
 * - 计数行两端（已用 / 总数 格 + 操作提示）；
 *
 * 格子网格仍是**数据驱动**的（7 行 × 11 列来自 `bagGridLayout`，物品来自 `role.bag`），
 * 由 `BagGridView` 运行时生成。`editor_preview` 里画了一张 7×11 的格子示意图，运行时整块隐藏。
 *
 * ⚠️ 槽位必须是 (0,0)：`BagGridView` 在构造函数里自己 `applyColumnStyle(..., bagGridLayout.position)`
 * 把位置设成 (0,6)。槽位若也摆在 (0,6)，网格会整体下移 6（偏移叠两次）。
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
  /** 底部「丢弃」（危险档；开关式，文案在「丢弃 / 退出丢弃」间切换） */
  @property({ type: Node })
  public discardButtonNode: Node | null = null;
  /** `discardButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get discardButton(): ToneButton | null {
    return this.discardButtonNode?.getComponent(ToneButton) ?? null;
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
      this.discardButton &&
      this.countLabel &&
      this.countHint
    );
  }

  /** 写计数行文案（已用 / 总数） */
  public setCount(text: string): void {
    if (this.countLabel) this.countLabel.string = text;
  }

}
