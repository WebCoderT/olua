import { _decorator, Component, Node, Prefab } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 成就弹窗**本体**组件（#1607 批 3d）
 *
 * 本体是 `ui/features/growth-wardrobe/AchievementDialog.prefab`，由 Game 场景的
 * `Game.achievementDialogPrefab` 静态注入。外壳由 `BaseDialog.openFrame` 提供 ——
 * 这里承载外壳里的静态件：成就滚动列表（`achievement_list` / `achievement_list_content`）
 * 与空 / 加载 / 失败三态节点。不再有分类页签与顶部小结，列表直接展示全部成就。
 *
 * 成就行是**prefab 行实例**（#batch5）：`rowPrefab` 指向 `AchievementRow.prefab`
 * （静态行骨架：底框 / 三列文字 / 一颗状态按钮），由 `AchievementDialog` 按数据
 * instantiate N 份填动态数据 —— 运行时不再手拼整行或切多套状态节点。
 */
/**
 * 成就弹窗**本体** prefab 的节点契约（#1607 批 3d；#1895 自 configs/layout/dialogs/achievement.ts 迁入）
 *
 * 结构在 `ui/features/growth-wardrobe/AchievementDialog.prefab`（AchievementBody 的 @property 承载引用），
 * 这里登记**固定节点名** —— 单测按它解析 prefab，不手抄节点名；prefab 改层级/重命名要同步这里。
 */
export const achievementDialogPrefab = {
  name: "AchievementDialog",
  nodes: {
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
    return !!(
      this.scroll &&
      this.content &&
      this.rowPrefab &&
      this.emptyNode &&
      this.loadingNode &&
      this.failedNode
    );
  }

  /** 切列表空态：三节点互斥，只有命中的那枚 active（none = 全关） */
  public setListState(kind: "none" | "empty" | "loading" | "failed"): void {
    if (this.emptyNode) this.emptyNode.active = kind === "empty";
    if (this.loadingNode) this.loadingNode.active = kind === "loading";
    if (this.failedNode) this.failedNode.active = kind === "failed";
  }
}
