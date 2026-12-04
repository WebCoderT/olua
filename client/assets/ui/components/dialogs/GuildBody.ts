import { _decorator, Component, Label, Node, Prefab } from "cc";
import { InputField } from "../common/InputField";
import GuildMemberTop from "./GuildMemberTop";
import SocialSection from "./SocialSection";
import ToneButton from "../common/ToneButton";
import UiHelper from "../../helpers/UiHelper";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

export const guildPanelPrefab = {
  name: "GuildPanel",
  nodes: {
    guestForm: "guild_guest",
    memberForm: "guild_member",
    guestHint: "guild_guest_hint",
    nameSlot: "guild_name_input_slot",
    createButton: "guild_create_button",
    listScroll: "guild_list_scroll",
    listSection: "guild_list_section",
    memberScroll: "guild_member_scroll",
    top: "guild_member_top",
    memberSection: "guild_member_section",
    applicantSection: "guild_applicant_section",
    /** 退出 / 解散同点摆位（服务端 canDisband 决定亮哪一枚） */
    leaveButton: "guild_leave_button",
    disbandButton: "guild_disband_button",
  },
};


/** 帮会页的三块列表：全部帮会（未加入）/ 成员 / 待审批（已加入） */
export type GuildListKey = "list" | "member" | "applicant";

/**
 * 帮会页**本体**组件（#1620 批 4c；#1853 按稿 13 重做）
 *
 * 本体是 `ui/prefabs/dialogs/GuildPanel.prefab`，由 `Game.guildPanelPrefab` 静态注入。
 * 它是**内嵌页**（社交弹窗「帮会」页），不是弹窗：没有外壳、没有 `editor_preview` ——
 * 根尺寸取 `socialDialogLayout.size`，两形态（`guild_guest` / `guild_member`）本身互为模板，
 * 编辑器里切 `active` 就能改另一形态。
 *
 * ## 结构（稿 13）
 * - 未加入：门槛说明 → 「帮会名 + 创建帮会」→ 全部帮会列表；
 * - 已加入：`g-head` + 公告条（`GuildMemberTop.prefab` 实例）→ 成员段 → 待审批段（两枚
 *   `SocialSection.prefab` 实例）→ 页脚「退出 / 解散」。
 *
 * 正文那三件都是**实例**：稿里它们属于 `.panel-body.scroll`（跟着列表一起滚），
 * 而滚动区内容的孩子只能是嵌套实例（见 `SocialSection` 的注释）。
 *
 * ## 只传数据
 * 段落计数 / 标题 / 空态交给 `SocialSection`，顶端两件交给 `GuildMemberTop`；
 * 行由 `GuildPanel` 用 `SocialRow.prefab` 实例化后 `apply()`。没有一处手拼节点或改样式。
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

  /** 列表行的 prefab（`SocialRow.prefab`；帮会页与社交窗共用同一份骨架） */
  @property({ type: Prefab })
  public rowPrefab: Prefab | null = null;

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
  public get guestHint(): Label | null {
    return this.guestHintNode?.getComponent(Label) ?? null;
  }
  /** 建帮名输入框的槽位（`InputField.prefab` 实例挂在这里） */
  @property({ type: Node })
  public nameSlot: Node | null = null;
  public get nameInput(): InputField | null {
    return this.nameSlot?.getComponent(InputField) ?? null;
  }
  @property({ type: Node })
  public createButtonNode: Node | null = null;
  public get createButton(): ToneButton | null {
    return this.createButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 「全部帮会」那一段（`SocialSection.prefab` 实例） */
  @property({ type: Node })
  public listSectionNode: Node | null = null;
  public get listSection(): SocialSection | null {
    return this.listSectionNode?.getComponent(SocialSection) ?? null;
  }
  public get listContent(): Node | null {
    return this.listSection?.content ?? null;
  }
  @property({ type: Node })
  public listScroll: Node | null = null;

  //#endregion

  //#region 已加入页

  /** 顶端两件（`g-head` + 公告条，`GuildMemberTop.prefab` 实例） */
  @property({ type: Node })
  public topNode: Node | null = null;
  public get top(): GuildMemberTop | null {
    return this.topNode?.getComponent(GuildMemberTop) ?? null;
  }
  public get noticeEditButton(): ToneButton | null {
    return this.top?.editButton ?? null;
  }
  public get noticeInput(): InputField | null {
    return this.top?.noticeInput ?? null;
  }
  public get saveButton(): ToneButton | null {
    return this.top?.saveButton ?? null;
  }

  /** 成员段 / 待审批段（两枚 `SocialSection.prefab` 实例） */
  @property({ type: Node })
  public memberSectionNode: Node | null = null;
  public get memberSection(): SocialSection | null {
    return this.memberSectionNode?.getComponent(SocialSection) ?? null;
  }
  public get memberContent(): Node | null {
    return this.memberSection?.content ?? null;
  }
  @property({ type: Node })
  public applicantSectionNode: Node | null = null;
  public get applicantSection(): SocialSection | null {
    return this.applicantSectionNode?.getComponent(SocialSection) ?? null;
  }
  public get applicantContent(): Node | null {
    return this.applicantSection?.content ?? null;
  }

  @property({ type: Node })
  public memberScroll: Node | null = null;
  /** 退出帮会（成员） */
  @property({ type: Node })
  public leaveButtonNode: Node | null = null;
  public get leaveButton(): ToneButton | null {
    return this.leaveButtonNode?.getComponent(ToneButton) ?? null;
  }
  /** 解散帮会（帮主；与退出同点摆位，二选一） */
  @property({ type: Node })
  public disbandButtonNode: Node | null = null;
  public get disbandButton(): ToneButton | null {
    return this.disbandButtonNode?.getComponent(ToneButton) ?? null;
  }

  //#endregion

  protected onLoad() {
    // 两块滚动区拦鼠标穿透（Mask 只裁剪不拦事件）
    [this.listScroll, this.memberScroll].forEach((scroll) => {
      if (scroll) blockClickThrough(scroll);
    });
    // 两形态都要装字体（未亮的那块是 inactive 模板，启用时才需要字体已就位）
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }

  /** @property 引用是否齐全（缺一个就报错：半套 prefab 比没有更难查） */
  public isComplete(): boolean {
    return [
      this.rowPrefab,
      this.guestForm,
      this.memberForm,
      this.guestHint,
      this.nameInput,
      this.createButton,
      this.listSection,
      this.top,
      this.memberSection,
      this.applicantSection,
      this.leaveButton,
      this.disbandButton,
    ].every((field) => !!field);
  }

  /** 按「我在不在帮会里」切形态（两块容器只亮一块，位置归 prefab） */
  public showForm(hasGuild: boolean): void {
    if (this.guestForm) this.guestForm.active = !hasGuild;
    if (this.memberForm) this.memberForm.active = hasGuild;
  }

  /** 未加入页：门槛说明 + 「全部帮会」的条数（区名前缀也走标题） */
  public setGuestTexts(hint: string, listTitle: string, countText: string): void {
    if (this.guestHint) this.guestHint.string = hint;
    this.listSection?.setTitle(listTitle);
    this.listSection?.setCount(countText);
  }

  /** 已加入页的头部三行（帮会名 / 人数小结 / 公告；公告长文本已由调用方截断成一行） */
  public setMemberTexts(name: string, summary: string, notice: string): void {
    this.top?.setHead(name, summary);
    this.top?.setNotice(notice);
  }

  /** 两块段落的计数（成员 `x / y`、待审批条数） */
  public setMemberCounts(member: string, applicant: string): void {
    this.memberSection?.setCount(member);
    this.applicantSection?.setCount(applicant);
  }

  /**
   * 公告条的两态
   *
   * - 浏览态：一句公告 + 「编辑」键（管理人员才给键）；
   * - 编辑态：输入框 + 「保存」，正文与编辑键藏起来。
   *
   * 只切 active：两态的四件东西都在 prefab 里摆好了，位置不动（切态时不会跳）。
   */
  public setNoticeEditing(editing: boolean, canManage: boolean): void {
    this.top?.setNoticeEditing(editing, canManage);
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

  /** 空态行（三块列表共用：露出来 + 写一句） */
  public setEmpty(key: GuildListKey, text: string): void {
    this.sectionOf(key)?.setEmpty(text);
  }

  /** 收起空态（有行时调用） */
  public hideEmpty(key: GuildListKey): void {
    this.sectionOf(key)?.hideEmpty();
  }

  private sectionOf(key: GuildListKey): SocialSection | null {
    switch (key) {
      case "member":
        return this.memberSection;
      case "applicant":
        return this.applicantSection;
      default:
        return this.listSection;
    }
  }
}
