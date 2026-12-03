import { _decorator, Component, Label, Node } from "cc";
import { InputField } from "../common/InputField";
import ToneButton from "../common/ToneButton";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 帮会页正文顶端那块（`ui/prefabs/dialogs/GuildMemberTop.prefab` 的根组件；#1853）
 *
 * 稿 13 的已加入形态最上面两件：`g-head`（帮会名 + 人数职位 + 底边 1px 线）与
 * `notice-bar`（公告标签 + 正文 + 「编辑」；编辑态换成输入框 + 「保存」）。
 *
 * ## 为什么它也是 prefab
 * 这两件在稿里**属于正文滚动区**（`.panel-body.scroll` 里），跟着列表一起滚。
 * 滚动区内容的子节点只能是嵌套实例（`mountedChildren` 只登记实例，见
 * `audit-prefab-nesting`），所以「顶端两件」收成一份 prefab，帮会页把它与两段
 * `SocialSection` 实例一起挂进 `guild_member_scroll`。
 *
 * ## 三句文案是数据
 * 帮会名 / 人数职位 / 公告都随数据变；同名的三个 `@property` 是编辑器样板
 * （生成器 override 一份真值，`executeInEditMode` 落字），运行时由 `GuildPanel` 写。
 */
@ccclass("GuildMemberTop")
@executeInEditMode
export default class GuildMemberTop extends Component {
  //#region 帮会名 + 人数职位（稿 `.g-head`）

  @property({ type: Node })
  public nameNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }

  @property({ type: Node })
  public summaryNode: Node | null = null;
  public get summaryLabel(): Label | null {
    return this.summaryNode?.getComponent(Label) ?? null;
  }

  //#endregion

  //#region 公告条（稿 `.notice-bar`）

  @property({ type: Node })
  public noticeNode: Node | null = null;
  public get noticeLabel(): Label | null {
    return this.noticeNode?.getComponent(Label) ?? null;
  }

  /** 「编辑」（只有帮主 / 副帮主看得到） */
  @property({ type: Node })
  public editButtonNode: Node | null = null;
  public get editButton(): ToneButton | null {
    return this.editButtonNode?.getComponent(ToneButton) ?? null;
  }

  /**
   * 编辑态输入框的**外层槽位**
   *
   * 输入框本体是 `InputField.prefab` 实例（EditBox 在它里面），身位归实例；
   * 常态要隐身 —— 实例占位节点没有 `_active` 可覆写，所以外面包一层普通节点来切显隐。
   */
  @property({ type: Node })
  public inputSlotNode: Node | null = null;
  public get noticeInput(): InputField | null {
    return this.inputSlotNode?.getComponentInChildren(InputField) ?? null;
  }

  /** 「保存」（编辑态，与「编辑」互斥） */
  @property({ type: Node })
  public saveButtonNode: Node | null = null;
  public get saveButton(): ToneButton | null {
    return this.saveButtonNode?.getComponent(ToneButton) ?? null;
  }

  //#endregion

  //#region 编辑器样板（运行时由 set* 覆盖）

  @property
  public guildName = "";

  @property
  public summaryText = "";

  @property
  public noticeText = "";

  //#endregion

  protected onLoad(): void {
    this.apply();
  }

  protected update(): void {
    this.apply();
  }

  /** @property 引用是否齐全 */
  public isComplete(): boolean {
    return (
      !!this.nameLabel &&
      !!this.summaryLabel &&
      !!this.noticeLabel &&
      !!this.editButton &&
      !!this.noticeInput &&
      !!this.saveButton
    );
  }

  /** 帮会名 + 「42 / 60 人 · 我的职位：长老」 */
  public setHead(name: string, summary: string): void {
    this.guildName = name;
    this.summaryText = summary;
    this.apply();
  }

  /** 公告正文（「公告：…」/「公告：（暂无）」） */
  public setNotice(text: string): void {
    this.noticeText = text;
    this.apply();
  }

  /**
   * 公告两态：常态「正文 + 编辑」，编辑态「输入框 + 保存」
   *
   * 「编辑」只有管理人员看得到；编辑态一律藏起「编辑」，换成「保存」。
   * 输入框回填由调用方负责（`noticeInput.editBox.string = …`）。
   */
  public setNoticeEditing(editing: boolean, canManage: boolean): void {
    if (this.noticeNode) this.noticeNode.active = !editing;
    if (this.editButtonNode) this.editButtonNode.active = canManage && !editing;
    if (this.inputSlotNode) this.inputSlotNode.active = canManage && editing;
    if (this.saveButtonNode) this.saveButtonNode.active = canManage && editing;
  }

  private apply(): void {
    const name = this.nameLabel;
    if (name && name.string !== this.guildName) name.string = this.guildName;
    const summary = this.summaryLabel;
    if (summary && summary.string !== this.summaryText) summary.string = this.summaryText;
    const notice = this.noticeLabel;
    if (notice && notice.string !== this.noticeText) notice.string = this.noticeText;
  }
}
