import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabStrip from "./TabStrip";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import type { MailChannelKey } from "../../../configs/mail";

const { ccclass, property } = _decorator;

/**
 * 邮件窗本体 prefab 的运行时契约（#1627 批 4d；#1879 迁自 configs/layout/dialogs/mail.ts，
 * 本文件即单一真相）
 *
 * 静态件（小结 / 两枚抬头键 / 五枚频道页签 + 未读角标 / 列表视口）在
 * `ui/prefabs/dialogs/MailDialog.prefab`，组件引用走本组件的 @property；
 * 本契约是**单测断言 prefab 结构的单一真相**（`test-mail-mall-prefabs` 按它解析，
 * 不手抄节点名；prefab 改层级/重命名要同步这里）。
 *
 * ⚠️ 邮件行**不在** prefab 里（行数随数据变），所以这里没有 row 相关键。
 */
export const mailDialogPrefab = {
  name: "MailDialog",
  nodes: {
    summary: "mail_summary",
    claimAll: "mail_claim_all",
    announcement: "mail_announcement",
    // #1681：五枚页签 + 十枚未读角标收成一枚 `TabBar.prefab` 实例
    // （文案 / 选中态 / 角标全走 `TabStrip.setup() / paint() / setDot()`）
    tabBar: "mail_tabs",
    list: "mail_list",
    listContent: "mail_list_content",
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
 * | 五枚页签各是一个手摆的 `TabItem` 节点 | 一条 `TabBar.prefab` 实例（内部 6 个槽位取自 `TabItem.prefab`） |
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


  /** 顶部小结（「未读 N · 待领 N」；居中于靠左的 240 宽块，与 createLabel 缺省一致） */
  @property({ type: Node })
  public summaryNode: Node | null = null;
  /** `summary` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get summary(): Label | null {
    return this.summaryNode?.getComponent(Label) ?? null;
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
   * 频道页签条（`TabBar.prefab` 实例，#1681）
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
  /** 列表内容容器（顶对齐 + 纵向 Layout，邮件行挂这里） */
  @property({ type: Node })
  public listContent: Node | null = null;

  protected onLoad() {
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.list) blockClickThrough(this.list);
    // prefab 里的文字都是 TextLabel 实例（字体烘在本体），这里只兜底代码现建的节点
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /**
   * @property 引用是否齐全（缺一个就退回旧路径：半套 prefab 比没有更难查）
   *
   * 四枚固定件 + 列表两件。
   */
  public isComplete(): boolean {
    return [
      this.summary,
      this.claimAll,
      this.announcement,
      this.tabBar,
      this.list,
      this.listContent,
    ].every((field) => !!field);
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
