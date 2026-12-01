import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 自动回收弹窗**本体**组件（#1599 批 3b）
 *
 * 本体是 `ui/prefabs/dialogs/AutoRecycleDialog.prefab`，由 Game 场景的
 * `Game.autoRecycleDialogPrefab` 静态注入。外壳仍由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：
 * - 顶部说明行（`auto_recycle_dialog_hint`）；
 * - 部位 × 等级段勾选清单的视口与内容容器（`auto_recycle_list` / `auto_recycle_list_content`）；
 * - 底部「一键回收」按钮（`auto_recycle_now_button`，两步确认会改文案）。
 *
 * 清单内容是**数据驱动**的（部位来自装备槽配置、等级段来自 `recycleLevelBands`），
 * 由 `AutoRecycleDialog` 运行时用 `appendCheckGrid` 生成；底部「自动回收」开关是运行时
 * `CheckRow`（自带勾选态），也不进 prefab。`editor_preview` 画了一节标题 + 三列勾选行示意。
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

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.hint && this.scroll && this.content && this.recycleButton);
  }
}
