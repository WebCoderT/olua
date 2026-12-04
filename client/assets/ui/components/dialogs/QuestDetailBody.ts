import { _decorator, Component, Label, Node, Prefab } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 任务详情弹窗**本体**组件（#1613 批 4a）
 *
 * 本体是 `ui/prefabs/dialogs/QuestDetailDialog.prefab`，由 Game 场景的
 * `Game.questDetailDialogPrefab` 静态注入。外壳由 `DialogFrame.prefab` 提供 ——
 * 这里承载外壳里的静态件：任务卡滚动列表（`quest_detail_list` / `quest_detail_list_content`）。
 *
 * 详情卡是**数据驱动**的（一卡一任务，卡高按描述行数现算），由 `QuestDetailDialog`
 * 运行时生成到 `content`，不进 prefab。`editor_preview` 里画了两张示意卡 + 外壳，
 * 运行时整块隐藏。
 */
/**
 * 任务详情弹窗**本体** prefab 的节点契约（#1613 批 4a）
 *
 * 结构在 `ui/prefabs/dialogs/QuestDetailDialog.prefab`（`QuestDetailBody` 的 @property 承载引用）。
 * 详情卡高度按描述行数现算（一卡一任务），不在契约里。
 */
export const questDetailDialogPrefab = {
  name: "QuestDetailDialog",
  nodes: {
    /** 任务卡滚动视口与顶对齐的内容容器（纵向 Layout） */
    list: "quest_detail_list",
    content: "quest_detail_list_content",
  },
};

@ccclass("QuestDetailBody")
export default class QuestDetailBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    QuestDetailBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return QuestDetailBody.prefab;
  }

  /** 任务卡列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public scroll: Node | null = null;
  /** 任务卡列表内容容器（顶对齐 + 纵向 Layout，卡挂这里） */
  @property({ type: Node })
  public content: Node | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.scroll) blockClickThrough(this.scroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.scroll && this.content);
  }
}
