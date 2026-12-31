import { _decorator, Button, Component, Label, Node, Prefab } from "cc";

import ToneButton from "../base/ToneButton";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 成就弹窗**本体**组件（#1607 批 3d）
 *
 * 本体是 `ui/features/growth-wardrobe/AchievementDialog.prefab`，由 Game 场景的
 * `Game.achievementDialogPrefab` 静态注入。整窗形态（根即整窗 + 内嵌 `DialogCloseButton`），
 * 这里承载静态件：右上角关闭键（`closeButtonNode`）、左侧成就分类滚动列表
 * （`achievement_class` / `actevement_class_list_content`）、右侧成就滚动列表
 * （`achievement_list` / `achievement_list_content`）与空 / 加载 / 失败三态节点。
 *
 * 分类项与成就行都是**prefab 行实例**：`classPrefab` 指向 `ActievemtntClass.prefab`
 * （静态分类骨架：底框 + `label`）、`rowPrefab` 指向 `AchievementRow.prefab`
 * （静态行骨架：底框 / 三列文字 / 一颗状态按钮），由 `AchievementDialog` 按服务端数据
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
    /** 左侧分类滚动视口与顶对齐的内容容器（纵向 Layout） */
    classList: "achievement_class",
    classContent: "actevement_class_list_content",
    /** 右侧成就滚动视口与顶对齐的内容容器（纵向 Layout） */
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

  /** 右上角关闭键（编辑器把根下 DialogCloseButton 实例拖进来，不按节点名查找） */
  @property({ type: Node })
  public closeButtonNode: Node | null = null;
  /** `closeButtonNode` 上的 cc.Button（`DialogCloseButton.prefab` 烘死） */
  public get closeButton(): Button | null {
    return this.closeButtonNode?.getComponent(Button) ?? null;
  }

  /** 左侧成就分类滚动视口（ScrollView，运行时拦鼠标穿透） */
  @property({ type: Node })
  public classScroll: Node | null = null;
  /** 左侧分类列表内容容器（顶对齐 + 纵向 Layout，分类项挂这里） */
  @property({ type: Node })
  public classContent: Node | null = null;
  /**
   * 分类项 prefab（`ActievemtntClass.prefab`，本体 prefab 字段引用；纯静态骨架，运行时只写 label）
   */
  @property({ type: Prefab })
  public classPrefab: Prefab | null = null;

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

  /** 成就总进度文本节点（TextLabel 实例，运行时只写 achieved/total） */
  @property({ type: Node })
  public totalProgressNode: Node | null = null;
  public get totalProgressLabel(): Label | null {
    return this.totalProgressNode?.getComponent(Label) ?? null;
  }

  /** 一键领取按钮节点（PrimaryButton 实例，运行时只绑事件与切 interactable） */
  @property({ type: Node })
  public claimAllButtonNode: Node | null = null;
  public get claimAllButton(): ToneButton | null {
    return this.claimAllButtonNode?.getComponent(ToneButton) ?? null;
  }

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    if (this.classScroll) blockClickThrough(this.classScroll);
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(
      this.closeButton &&
      this.classScroll &&
      this.classContent &&
      this.classPrefab &&
      this.scroll &&
      this.content &&
      this.rowPrefab &&
      this.emptyNode &&
      this.loadingNode &&
      this.failedNode &&
      this.totalProgressLabel &&
      this.claimAllButton
    );
  }

  /** 切列表空态：三节点互斥，只有命中的那枚 active（none = 全关） */
  public setListState(kind: "none" | "empty" | "loading" | "failed"): void {
    if (this.emptyNode) this.emptyNode.active = kind === "empty";
    if (this.loadingNode) this.loadingNode.active = kind === "loading";
    if (this.failedNode) this.failedNode.active = kind === "failed";
  }
}
