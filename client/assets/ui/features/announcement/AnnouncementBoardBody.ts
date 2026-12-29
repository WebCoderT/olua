import { _decorator, Component, Label, Node, Prefab } from "cc";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 游戏内公告板**本体**组件（#1617 批 4b / #2223 prefab 化）
 *
 * 本体是 `ui/features/announcement/AnnouncementBoardDialog.prefab`，由 Game 场景的
 * `Game.announcementBoardDialogPrefab` 静态注入。外壳仍由 `DialogFrame` 提供 —— 这里
 * 承载外壳里的静态件：
 * - 左栏公告列表视口与内容容器（`announcement_list` / `announcement_list_content`）；
 * - 右栏详情：标题 / 级别·时间窗（`announcement_detail_title` / `_meta`）；
 * - 右栏正文滚动区（`announcement_body_scroll` / `announcement_body_scroll_content`），
 *   里面烘一枚 Wrap/CLAMP 的正文 Label（`bodyLabelNode`）。
 *
 * 公告条目与正文文本是数据驱动的（`AnnouncementApi.mine` + 本地已读记录）：
 * 条目 prefab 由 `itemPrefab` 引用，运行时只实例化 / 填数据 / 切 active；正文只写 `.string`。
 */
/**
 * 公告板**本体** prefab 的节点契约（#1617 批 4b / #2223）
 *
 * 结构在 `ui/features/announcement/AnnouncementBoardDialog.prefab`（`AnnouncementBoardBody` 承载引用）。
 * 右栏外框 / 标题 / 元信息 / 分隔线 / 正文 Label 都是静态件；公告条目由行 prefab 提供。
 */
export const announcementBoardDialogPrefab = {
  name: "AnnouncementBoardDialog",
  nodes: {
    /** 左栏列表视口与顶对齐内容容器 */
    list: "announcement_list",
    listContent: "announcement_list_content",
    /** 右栏标题 / 级别·时间窗（实体 Label） */
    detailTitle: "announcement_detail_title",
    detailMeta: "announcement_detail_meta",
    /** 右栏正文视口与内容容器（里面是烘好的正文 Label） */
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
  /** 公告条目 prefab（生成器烘在组件字段上，编辑器属性面板可直接点开） */
  @property({ type: Prefab })
  public itemPrefab: Prefab | null = null;
  /** 本体 prefab 内烘好的正文 Label（Wrap/CLAMP；嵌套 TextLabel 实例，Label 现取） */
  @property({ type: Node })
  public bodyLabelNode: Node | null = null;
  /** `bodyLabelNode` 的 Label（文本变化只写 `.string`） */
  public get bodyLabel(): Label | null {
    return this.bodyLabelNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    // 两块滚动区都要拦鼠标穿透（Mask 只裁剪不拦事件）
    if (this.list) blockClickThrough(this.list);
    if (this.bodyScroll) blockClickThrough(this.bodyScroll);
  }

  /** @property 引用是否齐全（缺一件就 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.list &&
      this.listContent &&
      this.detailTitle &&
      this.detailMeta &&
      this.bodyScroll &&
      this.bodyContent &&
      this.itemPrefab &&
      this.bodyLabelNode &&
      this.bodyLabel
    );
  }

  /** 写右栏上半部分（标题与元信息；没内容时元信息位兼作空态/失败提示） */
  public setDetail(title: string, meta: string): void {
    if (this.detailTitle) this.detailTitle.string = title;
    if (this.detailMeta) this.detailMeta.string = meta;
  }

  /** 写正文（只改动态文本；几何 / 字号 / 字色全在 prefab） */
  public setBody(text: string): void {
    if (this.bodyLabel) this.bodyLabel.string = text;
  }
}
