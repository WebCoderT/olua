import { _decorator, Component, Node, Prefab } from "cc";
import TabItem from "./TabItem";
import TabStrip from "./TabStrip";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 本体承载的两个页签（与 `QuestDialog` 的 TABS 同序） */
export type QuestTab = "active" | "available";

/**
 * 任务弹窗**本体**组件（#1613 批 4a）
 *
 * 本体是 `ui/prefabs/dialogs/QuestDialog.prefab`，由 Game 场景的
 * `Game.questDialogPrefab` 静态注入。外壳由 `BaseDialog.openFrame` 提供 ——
 * 这里承载外壳里的静态件：
 * - 两颗页签（`quest_dialog_tab_active` / `quest_dialog_tab_available`，实体 `TabItem`）；
 * - 任务滚动列表（`quest_list` / `quest_list_content`）。
 *
 * 任务行是**数据驱动**的（`QuestStore.active()` / `available()`，进度来自 realtime 帧），
 * 由 `QuestDialog` 运行时生成到 `content`，不进 prefab。`editor_preview` 里画了三行示意 +
 * 只为在编辑器里看得出「这是个任务列表」，运行时整块隐藏。
 */
/**
 * 任务弹窗**本体** prefab 的节点契约（#1613 批 4a）
 *
 * 结构在 `ui/prefabs/dialogs/QuestDialog.prefab`（`QuestBody` 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。
 * 任务行是数据驱动的（`QuestStore` 按页签过滤），不在契约里。
 */
export const questDialogPrefab = {
  name: "QuestDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三行任务示意（运行时 Body.onLoad 整块隐藏） */
    /** 两颗页签（实体 TabItem，节点名 = `<弹窗名>_tab_<页签>`） */
    // #1681：两颗页签收成一条 `TabsAnchor` 静态页签条（文案 / 选中态走 `TabStrip`）
    tabBar: "quest_dialog_tabs",
    /** 任务滚动视口与顶对齐的内容容器（纵向 Layout） */
    list: "quest_list",
    content: "quest_list_content",
  },
};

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

  /**
   * 页签条（`TabsAnchor` 实例，#1681）
   *
   * 页签从「每颗一个实体 `TabItem`」收成一条库 prefab：文案 / 选中态由
   * `TabStrip.setup()` / `paint()` 统一给，本组件只按索引取回那一颗。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  /** `tabBarNode` 的页签条组件（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }
  /** 任务列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 任务列表内容容器（顶对齐 + 纵向 Layout，行挂这里） */
  @property({ type: Node })
  public content: Node | null = null;

  /**
   * 任务行的 prefab（#2209，本体 prefab 字段引用，编辑器里可见可跳转）
   *
   * 行结构 / 徽章 / 按钮 / 行底都烘在 `QuestRow.prefab`（与 `SkillListBody.rowPrefab` 同款），
   * `QuestDialog.render()` 按数据 instantiate；漏绑直接 fail-fast，不留 TS 手拼兜底。
   */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /** 两个空态文案（烘在 prefab，运行时按页签只切 active，不写文字） */
  @property({ type: Node })
  public activeEmptyNode: Node | null = null;
  @property({ type: Node })
  public availableEmptyNode: Node | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.tabBar && this.scroll && this.content);
  }

  /**
   * 按页签取实体按钮（命中不了返回 null，调用方退回旧路径）
   *
   * #1681：页签本体在 `TabsAnchor` 实例里，这里按**条内顺序**取 —— 顺序 = 调用方
   * `TabStrip.setup({ keys })` 传进来的 keys 顺序，两处必须一致。
   */
  public tabOf(tab: QuestTab): TabItem | null {
    return this.tabBar?.itemAt(tab === "active" ? 0 : 1) ?? null;
  }
}
