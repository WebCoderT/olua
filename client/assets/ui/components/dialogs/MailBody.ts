import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";

import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 邮件窗本体 prefab 的运行时契约（#1627 批 4d；#1879 迁自 configs/layout/dialogs/mail.ts，
 * 本文件即单一真相）
 *
 * 固定件（小结两枚数字 / 两枚抬头键 / 列表视口 / 四种空态 / 翻页条六件）全部烘在
 * `ui/prefabs/dialogs/MailDialog.prefab`；邮件行模板 `ui/prefabs/dialogs/MailRow.prefab`
 * 由 `rowPrefab` 注入。组件引用走本组件的 @property；本契约是单测断言 prefab 结构的单一真相。
 *
 * 运行时只写数据：未读/待领数字、邮件标题与附件摘要、来源与时间、页码数字。
 * 其他文案一律读 prefab 的静态值，代码不再覆盖。
 */
export const mailDialogPrefab = {
  name: "MailDialog",
  nodes: {
    unread: "mail_summary_unread",
    unclaimed: "mail_summary_unclaimed",
    claimAll: "mail_claim_all",
    announcement: "mail_announcement",
    list: "mail_list",
    listContent: "mail_list_content",
    emptyTips: "mail_empty_*",
    pager: "mail_*_page_button + mail_page_*",
  },
};

/**
 * 邮件窗**本体**组件（#1627 批 4d；#1681 页签与抬头键改用库 prefab）
 *
 * 本体是 `ui/prefabs/dialogs/MailDialog.prefab`，由 Game 场景的 `Game.mailDialogPrefab`
 * 静态注入。外壳（底板 / 标题 / ×）由内嵌壳接到宿主，不再代码手拼。
 *
 * 编辑器精简后（频道页签条与 4 行静态行池已移除）：
 * - 频道不再在客户端切换，一键领取跟着全量收件箱；
 * - 列表行由 `rowPrefab`（`MailRow.prefab`）在运行时实例化 4 份复用。
 */
@ccclass("MailBody")
export default class MailBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    MailBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return MailBody.prefab;
  }

  /**
   * 小结里的两枚动态数字（「未读 [N] · 待领 [N]」）
   *
   * 前后的「未读」「· 待领」是 prefab 里的静态 TextLabel，运行时只写这两个数字。
   */
  @property({ type: Node })
  public summaryUnreadNode: Node | null = null;
  public get summaryUnread(): Label | null {
    return this.summaryUnreadNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public summaryUnclaimedNode: Node | null = null;
  public get summaryUnclaimed(): Label | null {
    return this.summaryUnclaimedNode?.getComponent(Label) ?? null;
  }
  /**
   * 一键领取（只领当前收件箱，可用性走 `setInteractable()`）
   */
  @property({ type: Node })
  public claimAllNode: Node | null = null;
  /** `claimAll` 的按钮组件 */
  public get claimAll(): ToneButton | null {
    return this.claimAllNode?.getComponent(ToneButton) ?? null;
  }
  /** 公告入口（公告板从邮件面板打开；恒可用，两态同色，Body 不用碰它） */
  @property({ type: Node })
  public announcementNode: Node | null = null;
  /** `announcement` 的按钮组件 */
  public get announcement(): ToneButton | null {
    return this.announcementNode?.getComponent(ToneButton) ?? null;
  }

  /** 邮件列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 列表内容容器（顶对齐 + 纵向 Layout，行池挂这里） */
  @property({ type: Node })
  public listContent: Node | null = null;
  /** 邮件行模板（`MailRow.prefab`）：运行时 instantiate 固定 4 份复用，翻页只换数据 */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

  /** 四种空态固定文案（loading / failed / channel / list），运行时只切 active */
  @property({ type: [Node] })
  public emptyTips: Node[] = [];
  /** 翻页条四枚固定文案按钮 + 页码数字（静态字在 ToneButton / TextLabel 本体里） */
  @property({ type: Node })
  public pagerFirst: Node | null = null;
  @property({ type: Node })
  public pagerPrev: Node | null = null;
  @property({ type: Node })
  public pagerNext: Node | null = null;
  @property({ type: Node })
  public pagerLast: Node | null = null;
  @property({ type: Node })
  public pageNumberNode: Node | null = null;
  public get pageNumber(): Label | null {
    return this.pageNumberNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public pageTotalNode: Node | null = null;
  public get pageTotal(): Label | null {
    return this.pageTotalNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.list) blockClickThrough(this.list);
  }

  /**
   * @property 引用是否齐全（缺一件就 fail fast：半套 prefab 比没有更难查）
   *
   * 两枚小结数字 + 两枚抬头键 + 列表两件 + 行模板 + 四种空态 + 翻页六件。
   */
  public isComplete(): boolean {
    return [
      this.summaryUnread,
      this.summaryUnclaimed,
      this.claimAll,
      this.announcement,
      this.list,
      this.listContent,
      this.rowPrefab,
      this.pagerFirst,
      this.pagerPrev,
      this.pagerNext,
      this.pagerLast,
      this.pageNumber,
      this.pageTotal,
    ].every((field) => !!field) && this.emptyTips.length === 4;
  }
}
