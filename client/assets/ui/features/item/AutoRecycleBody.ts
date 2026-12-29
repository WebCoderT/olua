import { _decorator, Button, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../base/ToneButton";
import CheckRow from "../shell/CheckRow";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 自动回收弹窗**本体**组件（#1599 批 3b）
 *
 * 本体是 `ui/features/item/AutoRecycleDialog.prefab`（`Game.autoRecycleDialogPrefab` 静态注入）。
 * 弹窗形态：**根即整窗** —— 底板 / `DialogCloseButton` / `Draggable` / `DialogFocusRaise`
 * 全烘在 prefab 根上，运行时由 `BaseDialog.openStaticRoot` 直接以本体根为弹窗，不再套壳。
 *
 * 本组件承载的静态件引用全部由编辑器拖入 `@property`：
 * - 顶部说明行（`hintNode`）；
 * - 部位勾选清单的视口与内容容器（`scroll` / `content`）；
 * - 底部「一键回收」按钮（`recycleButtonNode`，两步确认会改文案）与两枚开关；
 * - 右上角关闭键（`closeButtonNode`）与勾选行 prefab（`checkRowPrefab`）。
 *
 * 清单内容是**数据驱动**的（部位来自装备槽配置，勾选即回收该部位全部等级），
 * 由 `AutoRecycleDialog` 运行时用 `CheckRow` 生成；底部「自动回收 / 自动穿戴」两枚
 * 开关已烘进 prefab，本体只回填勾选态与接回调。
 */
@ccclass("AutoRecycleBody")
export default class AutoRecycleBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AutoRecycleBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AutoRecycleBody.prefab;
  }

  /** 顶部说明行 */
  @property({ type: Node })
  public hintNode: Node | null = null;
  /** `hint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get hint(): Label | null {
    return this.hintNode?.getComponent(Label) ?? null;
  }
  /** 清单滚动视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 清单内容容器（顶对齐 + 纵向 Layout；节标题与勾选网格挂这里） */
  @property({ type: Node })
  public content: Node | null = null;
  /** 底部「一键回收」（金键；两步确认时文案变「确认回收」） */
  @property({ type: Node })
  public recycleButtonNode: Node | null = null;
  /** `recycleButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get recycleButton(): ToneButton | null {
    return this.recycleButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 底部「自动回收」开关（`CheckRow.prefab` 实例，文案烘在 prefab 里） */
  @property({ type: Node })
  public autoRecycleToggleNode: Node | null = null;
  public get autoRecycleToggle(): CheckRow | null {
    return this.autoRecycleToggleNode?.getComponent(CheckRow) ?? null;
  }
  /** 底部「自动穿戴」开关（`CheckRow.prefab` 实例，文案烘在 prefab 里） */
  @property({ type: Node })
  public autoWearToggleNode: Node | null = null;
  public get autoWearToggle(): CheckRow | null {
    return this.autoWearToggleNode?.getComponent(CheckRow) ?? null;
  }
  /** 右上角关闭键（`DialogCloseButton.prefab` 实例，编辑器拖入） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** 关闭键的 cc.Button（DialogCloseButton 实例现取） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }
  /** 部位勾选行 prefab（数据驱动实例化；缺件直接 fail-fast） */
  @property({ type: Prefab })
  public checkRowPrefab: Prefab | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(
      this.hint &&
      this.scroll &&
      this.content &&
      this.recycleButton &&
      this.autoRecycleToggle &&
      this.autoWearToggle &&
      this.closeButton &&
      this.checkRowPrefab
    );
  }
}
