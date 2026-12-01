import { _decorator, Component, Label, Node, Prefab } from "cc";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 帮会页**本体**组件（#1620 批 4c）
 *
 * 本体是 `ui/prefabs/dialogs/GuildPanel.prefab`，由 `Game.guildPanelPrefab` 静态注入。
 * 它是**内嵌页**（社交弹窗「帮会」页），不是弹窗：没有外壳、没有 `editor_preview` ——
 * 根尺寸取 `socialDialogLayout.size`，两形态（`guild_guest` / `guild_member`）本身互为模板，
 * 编辑器里切 `active` 就能改另一形态。
 *
 * 承载的静态件：未加入页的提示 / 建帮名输入槽 / 「创建帮会」中键 / 列表标题与视口；
 * 已加入页的帮会名 / 人数小结 / 公告 / 改公告槽 + 「保存公告」/ 成员标题与视口 /
 * 待审批标题与视口 / 「退出帮会」+「解散帮会」（同点摆位，按服务端 `canDisband` 二选一）。
 *
 * 行（帮会列表 / 成员 / 待审批）是**数据驱动**的，由 `GuildPanel` 运行时生成到 content。
 * 输入框只给槽位（`EditBox` 的引擎自建 Label 与 DOM 覆盖层烘不进 prefab）。
 */
@ccclass("GuildBody")
export default class GuildBody extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来 */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    GuildBody.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return GuildBody.prefab;
  }

  //#region 两种形态的容器

  /** 未加入帮会（默认 active） */
  @property({ type: Node })
  public guestForm: Node | null = null;
  /** 已加入帮会（inactive 模板） */
  @property({ type: Node })
  public memberForm: Node | null = null;

  //#endregion

  //#region 未加入页

  @property({ type: Node })
  public guestHintNode: Node | null = null;
  /** `guestHint` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get guestHint(): Label | null {
    return this.guestHintNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nameSlot: Node | null = null;
  @property({ type: Node })
  public createButtonNode: Node | null = null;
  /** `createButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get createButton(): ToneButton | null {
    return this.createButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public listTitleNode: Node | null = null;
  /** `listTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get listTitle(): Label | null {
    return this.listTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public list: Node | null = null;
  @property({ type: Node })
  public listContent: Node | null = null;

  //#endregion

  //#region 已加入页

  @property({ type: Node })
  public memberNameNode: Node | null = null;
  /** `memberName` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get memberName(): Label | null {
    return this.memberNameNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public memberSummaryNode: Node | null = null;
  /** `memberSummary` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get memberSummary(): Label | null {
    return this.memberSummaryNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public noticeNode: Node | null = null;
  /** `notice` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get notice(): Label | null {
    return this.noticeNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public noticeSlot: Node | null = null;
  @property({ type: Node })
  public saveButtonNode: Node | null = null;
  /** `saveButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get saveButton(): ToneButton | null {
    return this.saveButtonNode?.getComponent(ToneButton) ?? null;
  }
  @property({ type: Node })
  public memberTitleNode: Node | null = null;
  /** `memberTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get memberTitle(): Label | null {
    return this.memberTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public memberList: Node | null = null;
  @property({ type: Node })
  public memberContent: Node | null = null;
  @property({ type: Node })
  public applicantTitleNode: Node | null = null;
  /** `applicantTitle` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get applicantTitle(): Label | null {
    return this.applicantTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public applicantList: Node | null = null;
  @property({ type: Node })
  public applicantContent: Node | null = null;
  /** 退出帮会（成员） */
  @property({ type: Node })
  public leaveButtonNode: Node | null = null;
  /** `leaveButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get leaveButton(): ToneButton | null {
    return this.leaveButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 解散帮会（帮主；与退出同点摆位，二选一） */
  @property({ type: Node })
  public disbandButtonNode: Node | null = null;
  /** `disbandButton` 的按钮组件（#1689：`ToneButton.prefab` 实例里的组件不能被宿主 @property 引，现取） */
  public get disbandButton(): ToneButton | null {
    return this.disbandButtonNode?.getComponent(ToneButton) ?? null;
  }

  //#endregion

  protected onLoad() {
    // 三块滚动区拦鼠标穿透（旧工厂 createScrollView 同款：Mask 只裁剪不拦事件）
    [this.list, this.memberList, this.applicantList].forEach((scroll) => {
      if (scroll) blockClickThrough(scroll);
    });
    // 两形态都要装字体（未亮的那块是 inactive 模板，启用时才需要字体已就位）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就退回旧路径） */
  public isComplete(): boolean {
    return [
      this.guestForm,
      this.memberForm,
      this.guestHint,
      this.nameSlot,
      this.createButton,
      this.listTitle,
      this.list,
      this.listContent,
      this.memberName,
      this.memberSummary,
      this.notice,
      this.noticeSlot,
      this.saveButton,
      this.memberTitle,
      this.memberList,
      this.memberContent,
      this.applicantTitle,
      this.applicantList,
      this.applicantContent,
      this.leaveButton,
      this.disbandButton,
    ].every((field) => !!field);
  }

  /** 按「我在不在帮会里」切形态（两块容器只亮一块，位置归 prefab） */
  public showForm(hasGuild: boolean): void {
    if (this.guestForm) this.guestForm.active = !hasGuild;
    if (this.memberForm) this.memberForm.active = hasGuild;
  }

  /** 未加入页的两处文案（建帮门槛随运营配置变，运行时写） */
  public setGuestTexts(hint: string, listTitle: string): void {
    if (this.guestHint) this.guestHint.string = hint;
    if (this.listTitle) this.listTitle.string = listTitle;
  }

  /** 已加入页的头部三行（帮会名 / 人数小结 / 公告；公告长文本已由调用方截断成一行） */
  public setMemberTexts(name: string, summary: string, notice: string): void {
    if (this.memberName) this.memberName.string = name;
    if (this.memberSummary) this.memberSummary.string = summary;
    if (this.notice) this.notice.string = notice;
  }

  /** 两块列表的标题 */
  public setMemberTitles(member: string, applicant: string): void {
    if (this.memberTitle) this.memberTitle.string = member;
    if (this.applicantTitle) this.applicantTitle.string = applicant;
  }

  /**
   * 「改公告」入口的显隐（帮主 / 副帮主才有；服务端算好 `canManage` 下发，客户端只照着显示）
   *
   * 槽位与保存键一起切：只藏输入框会留下一个点了没反应的按钮。
   */
  public setNoticeEditorVisible(visible: boolean): void {
    if (this.noticeSlot) this.noticeSlot.active = visible;
    if (this.saveButton) this.saveButton.node.active = visible;
  }

  /**
   * 底部「退出 / 解散」二选一（服务端 `canDisband` 决定；同点摆位，位置不动）
   *
   * 帮主只能解散（退出会被服务端拒），成员只能退出 —— 两枚同时显示会让玩家点一下吃错误码。
   */
  public setFoot(canDisband: boolean): void {
    if (this.leaveButton) this.leaveButton.node.active = !canDisband;
    if (this.disbandButton) this.disbandButton.node.active = canDisband;
  }
}
