import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";


const { ccclass, property } = _decorator;

/**
 * 背包弹窗**本体** prefab 的节点契约（#1877 迁自 configs/layout/dialogs/economy.ts）
 *
 * 结构在 `ui/features/bag/BagDialog.prefab`（本组件的 @property 承载引用），
 * 这里登记**固定节点名**；7 行 × 11 列 = 77 个 Slot 实例已全量烘进 prefab 的
 * `bag_grid_slot` 下（由 Layout 固定 7 行排版，扁平子节点，不再有行容器），
 * 运行时按子节点顺序取回复用，不在契约里逐个登记。
 */
export const bagDialogPrefab = {
  name: "BagDialog",
  nodes: {
    /** 7×11 格子的静态挂载槽位（(0,0)；BagGridView 自己带 (0,-3) 网格偏移，槽位不能重复） */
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
 * 本体是 `ui/features/bag/BagDialog.prefab`，由 Game 场景的 `Game.bagDialogPrefab`
 * 静态注入。外壳与标题仍由 `DialogFrame.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 页脚带（`bag_foot_band` 20% 黑底 + `bag_foot_rule` 1px 分隔线，垫在三键之下）；
 * - 右上角关闭按钮（编辑器绘制并拖入 `closeButtonNode`，不按节点名/路径查找）；
 * - 底部三键（一键回收 gold / 一键整理 ghost / 自动使用 ghost，档位照 05 稿）；
 * - 背包网格槽位（`bag_grid_slot`：7 行 × 11 列 = 77 枚 Slot 实例已扁平烘在下面，
 *   由 Layout 固定 7 行排版，运行时只复用不重建，**槽位自身在 (0,0)**）；
 * - 计数行两端（「容量 已用 / 总数 格」+ 操作提示，各 280 宽、中心 ±140）；
 *
 * 格子网格的**节点**已全量静态化（7 行 × 11 列 = 77 格）；物品图标仍按
 * `role.bag` 数据逐格填充，由 `BagGridView` 复用静态格子完成。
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

  /** 网格挂载槽位（(0,0)，`BagGridView` 挂这里；网格自己带 (0,-3) 的行列偏移） */
  @property({ type: Node })
  public gridSlot: Node | null = null;
  /** 右上角关闭按钮（DialogCloseButton 实例，带 cc.Button） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButtonNode` 上的 cc.Button（`DialogCloseButton.prefab` 烘死） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }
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
  }

  /** @property 引用是否齐全（关闭按钮与静态件缺一块就 fail-fast，避免静默丢功能） */
  public isComplete(): boolean {
    return !!(
      this.gridSlot &&
      this.closeButton &&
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
