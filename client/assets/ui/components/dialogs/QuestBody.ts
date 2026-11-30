import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabItem from "./TabItem";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 本体承载的两个页签（与 `QuestDialog` 的 TABS 同序） */
export type QuestTab = "active" | "available";

/**
 * 任务弹窗**本体**组件（#1613 批 4a）
 *
 * 本体是 `ui/prefabs/dialogs/QuestDialog.prefab`，由 Game 场景的
 * `Game.questDialogPrefab` 静态注入。外壳与页脚仍由 `BaseDialog.openFrame` 提供 ——
 * 这里承载外壳里的静态件：
 * - 两颗页签（`quest_dialog_tab_active` / `quest_dialog_tab_available`，实体 `TabItem`）；
 * - 任务滚动列表（`quest_list` / `quest_list_content`）。
 *
 * 任务行是**数据驱动**的（`QuestStore.active()` / `available()`，进度来自 realtime 帧），
 * 由 `QuestDialog` 运行时生成到 `content`，不进 prefab。`editor_preview` 里画了三行示意 +
 * 页脚示意，只为在编辑器里看得出「这是个任务列表」，运行时整块隐藏。
 */
@ccclass("QuestBody")
export default class QuestBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    QuestBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return QuestBody.prefab;
  }

  /** 仅编辑器可见的外壳 + 三行任务 + 页脚示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;
  /** 「进行中」页签 */
  @property({ type: TabItem })
  public tabActive: TabItem | null = null;
  /** 「可 接」页签 */
  @property({ type: TabItem })
  public tabAvailable: TabItem | null = null;
  /** 任务列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 任务列表内容容器（顶对齐 + 纵向 Layout，行挂这里） */
  @property({ type: Node })
  public content: Node | null = null;

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.editorPreview && this.tabActive && this.tabAvailable && this.scroll && this.content);
  }

  /** 按页签取实体按钮（命中不了返回 null，调用方退回旧路径） */
  public tabOf(tab: QuestTab): TabItem | null {
    return tab === "active" ? this.tabActive : this.tabAvailable;
  }
}
