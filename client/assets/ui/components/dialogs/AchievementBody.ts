import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabItem from "./TabItem";
import TabStrip from "./TabStrip";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 成就弹窗**本体**组件（#1607 批 3d）
 *
 * 本体是 `ui/prefabs/dialogs/AchievementDialog.prefab`，由 Game 场景的
 * `Game.achievementDialogPrefab` 静态注入。外壳由 `BaseDialog.openFrame` 提供 ——
 * 这里承载外壳里的静态件：
 * - 三颗分类页签（`achievement_dialog_tab_<category>`，实体 `TabItem`，节点名与旧 `createTabStrip` 一致）；
 * - 顶部小结（`achievement_summary`，一行灰字）；
 * - 成就滚动列表（`achievement_list` / `achievement_list_content`）。
 *
 * 成就行是**prefab 行实例**（#batch5）：`rowPrefab` 指向 `AchievementRow.prefab`（静态行骨架：
 * 行底 / 三列文字 / 隐藏提示 / 四态按钮全烘在 prefab），由 `AchievementDialog` 按分类数据
 * instantiate N 份填动态数据 —— 运行时不再手拼整行。空态三节点（空 / 加载 / 失败）也烘在
 * prefab，运行时只切 active。
 * `editor_preview` 里画了三行示意，只为在编辑器里看得出「这是个成就墙」，运行时整块隐藏。
 */
/**
 * 成就弹窗**本体** prefab 的节点契约（#1607 批 3d；#1895 自 configs/layout/dialogs/achievement.ts 迁入）
 *
 * 结构在 `ui/prefabs/dialogs/AchievementDialog.prefab`（AchievementBody 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。
 * 成就行是数据驱动的（`AchievementStore` 按分类过滤），不在契约里。
 */
export const achievementDialogPrefab = {
  name: "AchievementDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三行成就示意（运行时 Body.onLoad 整块隐藏） */
    /** 三分类页签（实体 TabItem，节点名 = `<弹窗名>_tab_<分类>`） */
    // #1681：三颗页签收成一条 `TabsAnchor` 静态页签条（文案 / 选中态走 `TabStrip`）
    tabBar: "achievement_dialog_tabs",
    /** 顶部小结 */
    summary: "achievement_summary",
    /** 成就滚动视口与顶对齐的内容容器（纵向 Layout） */
    list: "achievement_list",
    content: "achievement_list_content",
  },
};

@ccclass("AchievementBody")
export default class AchievementBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AchievementBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AchievementBody.prefab;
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
  /** 顶部小结（已达成 / 总数 / 已领） */
  @property({ type: Node })
  public summaryNode: Node | null = null;
  /** `summary` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get summary(): Label | null {
    return this.summaryNode?.getComponent(Label) ?? null;
  }
  /** 成就列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 成就列表内容容器（顶对齐 + 纵向 Layout，行挂这里） */
  @property({ type: Node })
  public content: Node | null = null;

  /**
   * 成就行 prefab（`AchievementRow.prefab`，本体 prefab 字段引用）
   *
   * 缺它 = fail-fast（TS 直接抛错，不留手拼兜底）；编辑器里选中本体根节点即可看到这条引用。
   */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /** 列表空态三节点（空 / 加载 / 失败，文案烘在 prefab），运行时只切 active */
  @property({ type: Node })
  public emptyNode: Node | null = null;
  @property({ type: Node })
  public loadingNode: Node | null = null;
  @property({ type: Node })
  public failedNode: Node | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.tabBar && this.summary && this.scroll && this.content);
  }

  /** 按分类取页签（三个页签一一对应 `achievementCategories`） */
  public tabOf(category: "battle" | "growth" | "explore"): TabItem | null {
    const order = ["battle", "growth", "explore"] as const;
    const index = order.indexOf(category);
    return index < 0 ? null : this.tabBar?.itemAt(index) ?? null;
  }

  /** 写顶部小结（只写 string，样式归 prefab） */
  public setSummary(text: string): void {
    if (this.summary) this.summary.string = text;
  }

  /** 切列表空态：三节点互斥，只有命中的那枚 active（none = 全关） */
  public setListState(kind: "none" | "empty" | "loading" | "failed"): void {
    if (this.emptyNode) this.emptyNode.active = kind === "empty";
    if (this.loadingNode) this.loadingNode.active = kind === "loading";
    if (this.failedNode) this.failedNode.active = kind === "failed";
  }
}
