import { _decorator, Component, Label, Node, Prefab } from "cc";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 游戏内公告板**本体**组件（#1617 批 4b）
 *
 * 本体是 `ui/prefabs/dialogs/AnnouncementBoardDialog.prefab`，由 Game 场景的
 * `Game.announcementBoardDialogPrefab` 静态注入。外壳仍由 `GameUiHelper.createDialog`
 * 实例化的 `DialogFrame.prefab` 提供 —— 这里承载外壳里的静态件：
 * - 左栏公告列表视口与内容容器（`announcement_list` / `announcement_list_content`）；
 * - 右栏详情：标题 / 级别·时间窗（`announcement_detail_title` / `_meta`）；
 * - 正文滚动区（`announcement_body_scroll` / `announcement_body_scroll_content`）。
 *
 * 右栏外框与标题下的 1px 分隔线也是 prefab 静态件（`GlassPanel` + `FillRect`）。
 * 公告条目与正文段落是**数据驱动**的（`AnnouncementApi.mine` + 本地已读记录），
 * 由 `AnnouncementBoardDialog` 运行时生成。
 */
/**
 * 公告板**本体** prefab 的节点契约（#1617 批 4b）
 *
 * 结构在 `ui/prefabs/dialogs/AnnouncementBoardDialog.prefab`（`AnnouncementBoardBody` 承载引用）。
 * 右栏外框 / 标题 / 元信息 / 分隔线都是静态件；公告条目与正文段落是数据驱动的，不在契约里。
 */
export const announcementBoardDialogPrefab = {
  name: "AnnouncementBoardDialog",
  nodes: {
    /** 仅编辑器可见的外壳 + 三条公告 + 右栏示意（运行时 Body.onLoad 整块隐藏） */
    /** 左栏列表视口与顶对齐内容容器 */
    list: "announcement_list",
    listContent: "announcement_list_content",
    /** 右栏标题 / 级别·时间窗（实体 Label） */
    detailTitle: "announcement_detail_title",
    detailMeta: "announcement_detail_meta",
    /** 右栏正文视口与内容容器 */
    bodyScroll: "announcement_body_scroll",
    bodyContent: "announcement_body_scroll_content",
  },
};

@ccclass("AnnouncementBoardBody")
export default class AnnouncementBoardBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    AnnouncementBoardBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return AnnouncementBoardBody.prefab;
  }

  /** 左栏列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 左栏内容容器（顶对齐 + 纵向 Layout，条目挂这里） */
  @property({ type: Node })
  public listContent: Node | null = null;
  /** 右栏标题（单行，放不下缩字号） */
  @property({ type: Node })
  public detailTitleNode: Node | null = null;
  /** `detailTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get detailTitle(): Label | null {
    return this.detailTitleNode?.getComponent(Label) ?? null;
  }
  /** 右栏「级别 · 时间窗」（没选中时兼作空态 / 失败提示） */
  @property({ type: Node })
  public detailMetaNode: Node | null = null;
  /** `detailMeta` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get detailMeta(): Label | null {
    return this.detailMetaNode?.getComponent(Label) ?? null;
  }
  /** 右栏正文视口（Mask + ScrollView） */
  @property({ type: Node })
  public bodyScroll: Node | null = null;
  /** 右栏正文内容容器（顶对齐 + 纵向 Layout） */
  @property({ type: Node })
  public bodyContent: Node | null = null;

  protected onLoad() {
    // 两块滚动区都要拦鼠标穿透（Mask 只裁剪不拦事件）
    if (this.list) blockClickThrough(this.list);
    if (this.bodyScroll) blockClickThrough(this.bodyScroll);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return !!(this.list && this.listContent && this.detailTitle && this.detailMeta && this.bodyScroll && this.bodyContent);
  }

  /** 写右栏上半部分（标题与元信息；没内容时元信息位兼作空态/失败提示） */
  public setDetail(title: string, meta: string): void {
    if (this.detailTitle) this.detailTitle.string = title;
    if (this.detailMeta) this.detailMeta.string = meta;
  }
}
