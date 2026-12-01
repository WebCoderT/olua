import { _decorator, Component, Label, Node, Prefab } from "cc";
import TabItem from "./TabItem";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";
import type { MailChannelKey } from "../../../configs/mail";

const { ccclass, property } = _decorator;

/**
 * 邮件窗**本体**组件（#1627 批 4d）
 *
 * 本体是 `ui/prefabs/dialogs/MailDialog.prefab`，由 Game 场景的 `Game.mailDialogPrefab`
 * 静态注入。外壳（底板 / 标题 / ×）由 `GameUiHelper.createDialog` 实例化
 * `DialogFrame.prefab` —— 底部那两行操作提示（原 `footTexts`）自 #1673 起整体删除，
 * 外壳只剩头部五件。
 *
 * 承载壳内的固定件：顶部小结、一键领取、公告入口、五枚频道页签（各自的未读角标）、
 * 邮件列表视口。**邮件行是数据驱动的**（`MailStore.visible()` + 频道筛选），
 * 由 `MailDialog` 运行时生成到 `listContent`。
 *
 * ## 角标为什么是组件而不是 Graphics
 *
 * 旧代码 `createDot` 用 `graphics.circle + fill` 现画圆点 —— 代码 Graphics 现画的东西
 * 烘进 prefab 必然消失（引擎坑）。这里换成 `FillCircle` 组件载体，`setDot()` 只写
 * 数字与显隐，颜色与半径归 prefab。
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

  /** 仅编辑器可见的外壳 + 三行邮件示意；运行时整块隐藏 */
  @property({ type: Node })
  public editorPreview: Node | null = null;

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
   * 用 `TabItem` 而不是 `ToneButton`：旧代码是 `Graphics.roundRect + fill` 手拼的
   * 「整块填色 + 居中字」，`TabItem` 的 active / idle 两态正是这个画法（无亮带无描边）。
   * 可点 = 金底深字（active），没有待领 = 暗底灰字（idle），两态配色都烘在 prefab 里。
   */
  @property({ type: TabItem })
  public claimAll: TabItem | null = null;
  /** 公告入口（公告板从邮件面板打开；恒可用，两态同色，Body 不用碰它） */
  @property({ type: TabItem })
  public announcement: TabItem | null = null;

  //#region 五枚频道页签

  @property({ type: TabItem })
  public tabAll: TabItem | null = null;
  @property({ type: TabItem })
  public tabSystem: TabItem | null = null;
  @property({ type: TabItem })
  public tabReward: TabItem | null = null;
  @property({ type: TabItem })
  public tabSocial: TabItem | null = null;
  @property({ type: TabItem })
  public tabCombat: TabItem | null = null;

  //#endregion

  //#region 五枚未读角标（圆点 + 数字）

  @property({ type: Node })
  public dotAll: Node | null = null;
  @property({ type: Node })
  public dotSystem: Node | null = null;
  @property({ type: Node })
  public dotReward: Node | null = null;
  @property({ type: Node })
  public dotSocial: Node | null = null;
  @property({ type: Node })
  public dotCombat: Node | null = null;

  @property({ type: Node })
  public dotLabelAllNode: Node | null = null;
  /** `dotLabelAll` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get dotLabelAll(): Label | null {
    return this.dotLabelAllNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public dotLabelSystemNode: Node | null = null;
  /** `dotLabelSystem` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get dotLabelSystem(): Label | null {
    return this.dotLabelSystemNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public dotLabelRewardNode: Node | null = null;
  /** `dotLabelReward` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get dotLabelReward(): Label | null {
    return this.dotLabelRewardNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public dotLabelSocialNode: Node | null = null;
  /** `dotLabelSocial` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get dotLabelSocial(): Label | null {
    return this.dotLabelSocialNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public dotLabelCombatNode: Node | null = null;
  /** `dotLabelCombat` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get dotLabelCombat(): Label | null {
    return this.dotLabelCombatNode?.getComponent(Label) ?? null;
  }

  //#endregion

  /** 邮件列表视口（Mask + ScrollView） */
  @property({ type: Node })
  public list: Node | null = null;
  /** 列表内容容器（顶对齐 + 纵向 Layout，邮件行挂这里） */
  @property({ type: Node })
  public listContent: Node | null = null;

  protected onLoad() {
    if (this.editorPreview) this.editorPreview.active = false;
    // 滚动区在运行时拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    if (this.list) blockClickThrough(this.list);
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
    // 五枚未读角标默认隐藏（未读为 0 就整块藏起来）—— 关着的节点进不了上面的遍历，
    // 字体得单独补一次，否则它一亮起来就是系统字体
    [this.dotLabelAll, this.dotLabelSystem, this.dotLabelReward, this.dotLabelSocial, this.dotLabelCombat].forEach((label) => {
      if (label) UiHelper.applyDefaultFont(label);
    });
  }

  /**
   * @property 引用是否齐全（缺一个就退回旧路径：半套 prefab 比没有更难查）
   *
   * 三枚抬头件 + 五页签 + 五角标 + 五角标数字 + 列表两件。
   */
  public isComplete(): boolean {
    return [
      this.editorPreview,
      this.summary,
      this.claimAll,
      this.announcement,
      this.tabAll,
      this.tabSystem,
      this.tabReward,
      this.tabSocial,
      this.tabCombat,
      this.dotAll,
      this.dotSystem,
      this.dotReward,
      this.dotSocial,
      this.dotCombat,
      this.dotLabelAll,
      this.dotLabelSystem,
      this.dotLabelReward,
      this.dotLabelSocial,
      this.dotLabelCombat,
      this.list,
      this.listContent,
    ].every((field) => !!field);
  }

  /** 按频道取实体页签 */
  public tabOf(key: MailChannelKey): TabItem | null {
    switch (key) {
      case "all":
        return this.tabAll;
      case "system":
        return this.tabSystem;
      case "reward":
        return this.tabReward;
      case "social":
        return this.tabSocial;
      default:
        return this.tabCombat;
    }
  }

  /**
   * 写未读角标：`text` 为 null / 空串 = 整块隐藏
   *
   * 数字的格式化（`>dotCap` 换成「9+」）归调用方 —— 上限在 `mailDialogLayout.tabs.dotCap`，
   * 这里只管把字写进 Label。
   */
  public setDot(key: MailChannelKey, text: string | null): void {
    const dot = this.dotOf(key);
    const label = this.dotLabelOf(key);
    if (!dot || !label) return;
    const has = !!text;
    dot.active = has;
    if (has) label.string = text;
  }

  private dotOf(key: MailChannelKey): Node | null {
    switch (key) {
      case "all":
        return this.dotAll;
      case "system":
        return this.dotSystem;
      case "reward":
        return this.dotReward;
      case "social":
        return this.dotSocial;
      default:
        return this.dotCombat;
    }
  }

  private dotLabelOf(key: MailChannelKey): Label | null {
    switch (key) {
      case "all":
        return this.dotLabelAll;
      case "system":
        return this.dotLabelSystem;
      case "reward":
        return this.dotLabelReward;
      case "social":
        return this.dotLabelSocial;
      default:
        return this.dotLabelCombat;
    }
  }
}
