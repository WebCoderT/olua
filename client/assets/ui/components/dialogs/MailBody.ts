import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";

import { blockClickThrough } from "../../utils/input/UiHit";
import type { MailChannelKey } from "../../../configs/mail";

const { ccclass, property } = _decorator;

/**
 * 邮件窗本体 prefab 的运行时契约（#1627 批 4d；#1879 迁自 configs/layout/dialogs/mail.ts，
 * 本文件即单一真相）
 *
 * 固定件（标题 / 小结四段 / 两枚抬头键 / 五枚频道页签 + 未读角标 / 四行行池 /
 * 四种空态 / 翻页条五件）**全部烘在** `ui/prefabs/dialogs/MailDialog.prefab`，
 * 组件引用走本组件的 @property；本契约是单测断言 prefab 结构的单一真相。
 *
 * 运行时只写数据：未读/待领数字、邮件标题与附件摘要、来源与时间、未读角标、
 * 页码数字。其他文案一律读 prefab 的静态值，代码不再覆盖。
 */
export const mailDialogPrefab = {
  name: "MailDialog",
  nodes: {
    summary: "mail_summary",
    unread: "mail_summary_unread",
    unclaimed: "mail_summary_unclaimed",
    claimAll: "mail_claim_all",
    announcement: "mail_announcement",
    // 页签文案与顺序烘在 TabStrip.keys / 五枚静态 TabItem 上；代码只绑回调与角标
    tabBar: "mail_tabs",
    list: "mail_list",
    listContent: "mail_list_content",
    // 固定 4 行行池 + 四种空态 + 翻页条五件，全部在 prefab 里
    rows: "mail_row_*",
    emptyTips: "mail_empty_*",
    pager: "mail_*_page_button + mail_page_*",
  },
};

/**
 * 邮件窗**本体**组件（#1627 批 4d；#1681 页签与抬头键改用库 prefab）
 *
 * 本体是 `ui/prefabs/dialogs/MailDialog.prefab`，由 Game 场景的 `Game.mailDialogPrefab`
 * 静态注入。外壳（底板 / 标题 / ×）由 `GameUiHelper.createDialog` 实例化
 * `DialogFrame.prefab` —— 底部那两行操作提示（原 `footTexts`）自 #1673 起整体删除，
 * 外壳只剩头部五件。
 *
 * 承载壳内的固定件：顶部小结、一键领取、公告入口、频道页签条、邮件列表视口。
 * **邮件行是数据驱动的**（`MailStore.visible()` + 频道筛选），由 `MailDialog` 运行时生成到
 * `listContent`。
 *
 * ## #1681：三处「借来的组件」各归其位
 *
 * | 原来 | 现在 |
 * | --- | --- |
 * | 五枚页签各是一个手摆的 `TabItem` 节点 | 一条 `TabsAnchor` 静态页签条（5 颗页签烘在锚点下） |
 * | 十枚未读角标各是 `FillCircle` + 数字 Label | `TabItem` 自带的 `Dot.prefab`（`TabStrip.setDot` 按 key 写） |
 * | 一键领取 / 公告入口借 `TabItem` 的 active 态拼实底 | `ToneButton` 的 `solidGold` / `solidStone` 档 |
 *
 * 字段因此从 17 个引用收成 5 个（小结 / 两枚键 / 页签条 / 列表两件）。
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

  /** 旧整句小结样例节点（prefab 里保留作编辑期样式参考，运行时隐藏；代码不再写它） */
  @property({ type: Node })
  public summaryNode: Node | null = null;
  /** `summary` 的 Label（保留 getter 兼容旧守点；不再参与渲染） */
  public get summary(): Label | null {
    return this.summaryNode?.getComponent(Label) ?? null;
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
   * 一键领取（只领当前频道）
   *
   * #1681 起是 `ToneButton` 的 `solidGold` 档（实底金按钮）—— 原来借 `TabItem` 的
   * active / idle 两态拼「金底 / 暗底」，那是把页签当按钮用。可用性走
   * `setInteractable()`（`ToneButton.onTap` 在 disabled 态不触发回调）。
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

  /**
   * 频道页签条（`TabsAnchor` 实例，#1681）
   *
   * 五枚页签 + 各自的未读红点都在这一条里：文案 / 选中态 / 角标全走 `TabStrip` 的
   * `setup()` / `paint()` / `setDot()`，本组件不再逐个持有。
   */
  @property({ type: Node })
  public tabBarNode: Node | null = null;
  /** `tabBarNode` 的页签条组件（嵌套实例里的组件引用不到，只能存节点再现取） */
  public get tabBar(): TabStrip | null {
    return this.tabBarNode?.getComponent(TabStrip) ?? null;
  }

  /** 邮件列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 列表内容容器（顶对齐 + 纵向 Layout，四行行池挂这里） */
  @property({ type: Node })
  public listContent: Node | null = null;

  /** 固定 4 行行池（prefab 里的实体节点；翻页只换数据，不建不销毁） */
  @property({ type: [Node] })
  public rows: Node[] = [];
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
    // prefab 里的文字都是 TextLabel 实例（字体烘在本体），这里只兜底代码现建的节点
  }

  /**
   * @property 引用是否齐全（缺一件就 fail fast：半套 prefab 比没有更难查）
   *
   * 两枚小结数字 + 两枚抬头键 + 页签条 + 列表两件 + 四行 + 四种空态 + 翻页六件。
   */
  public isComplete(): boolean {
    return [
      this.summaryUnread,
      this.summaryUnclaimed,
      this.claimAll,
      this.announcement,
      this.tabBar,
      this.list,
      this.listContent,
      this.pagerFirst,
      this.pagerPrev,
      this.pagerNext,
      this.pagerLast,
      this.pageNumber,
      this.pageTotal,
    ].every((field) => !!field) && this.rows.length === 4 && this.emptyTips.length === 4;
  }

  /**
   * 写未读角标：`text` 为 null / 空串 = 整块隐藏
   *
   * 数字的格式化（`>dotCap` 换成「9+」）归调用方 —— 上限在 MailDialog.ts 内联 layout.tabs.dotCap，
   * 这里只管把字交给页签条。
   */
  public setDot(key: MailChannelKey, text: string | null): void {
    this.tabBar?.setDot(key, text);
  }
}
