import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 一段列表（`ui/prefabs/dialogs/SocialSection.prefab` 的根组件；#1853）
 *
 * 稿 13 的正文由若干「段落头 + 行」组成：`标题 12 金 + 计数 10 灰 + 通栏 1px 线`，
 * 下面接行（空列表时是一行灰字）。好友页三段、敌人 / 附近 / 黑名单各一段、
 * 帮会页的「全部帮会 / 成员 / 待审批」三段 —— 九处完全同构，所以只做**一份** prefab。
 *
 * ## 为什么段落要单独成 prefab
 * 段落是**滚动区内容**的孩子，而 `ScrollArea.prefab` 的 content 在实例内部：
 * 往实例内部摆东西只能走 `mountedChildren`，那份表只许登记嵌套实例（`audit-prefab-nesting`）。
 * 于是「段落」必须是一枚实例 —— 好处正好是这份 prefab 同时充当编辑器里的真样板。
 *
 * ## 通栏线为什么不定宽
 * 稿的 `.sec-t` 是 `标题 + 计数 + i（吃满余下宽）`，而标题 / 计数随文案与数据变宽。
 * 这里的段落头是**横向 Layout**：标题与计数都是 `Overflow.NONE`（宽度随文字），
 * 引擎监听子节点 `SIZE_CHANGED` 重排（`layout.ts` 的 `_doLayoutDirty`），
 * 细线固定一段**超长**宽度挂最后 —— 超出的部分被滚动区的 Mask 裁掉，
 * 于是「从计数右侧画到右缘」是布出来的，没有一处算坐标。
 *
 * ## 文案是数据
 * 标题 / 计数 / 空态三句都由弹窗按数据写（`setTitle` / `setCount` / `setEmpty`）；
 * 同名的三个 `@property` 只是**编辑器样板**：生成器按段落各 override 一份，
 * 打开 `SocialDialog.prefab` 就能看到真文案（`executeInEditMode` + `apply()`）。
 */
@ccclass("SocialSection")
@executeInEditMode
export default class SocialSection extends Component {
  //#region 子件

  /** 段落标题（`TextLabel.prefab` 实例根节点；Label 现取） */
  @property({ type: Node })
  public titleNode: Node | null = null;
  public get titleLabel(): Label | null {
    return this.titleNode?.getComponent(Label) ?? null;
  }

  /** 计数（标题右侧的灰字，宽度随文字） */
  @property({ type: Node })
  public countNode: Node | null = null;
  public get countLabel(): Label | null {
    return this.countNode?.getComponent(Label) ?? null;
  }

  /** 空态那一行灰字（没有行时露出来） */
  @property({ type: Node })
  public emptyNode: Node | null = null;
  public get emptyLabel(): Label | null {
    return this.emptyNode?.getComponent(Label) ?? null;
  }

  /** 行容器（纵向 Layout；行由弹窗实例化后塞进来） */
  @property({ type: Node })
  public contentNode: Node | null = null;
  public get content(): Node | null {
    return this.contentNode;
  }

  //#endregion

  //#region 编辑器样板（运行时由 set* 覆盖）

  @property
  public title = "";

  @property
  public countText = "";

  @property
  public emptyText = "";

  //#endregion

  protected onLoad(): void {
    this.apply();
  }

  protected update(): void {
    this.apply();
  }

  /** @property 引用是否齐全（缺一个就说明 prefab 与组件脱开了） */
  public isComplete(): boolean {
    return !!this.titleLabel && !!this.countLabel && !!this.emptyNode && !!this.content;
  }

  /** 写标题（「别人加我」「我的好友」…） */
  public setTitle(title: string): void {
    this.title = title;
    this.apply();
  }

  /** 写计数（「2」「42 / 60」…） */
  public setCount(countText: string): void {
    this.countText = countText;
    this.apply();
  }

  /**
   * 空态：`text` 给了就露出那一行灰字，给 `null` 就收起
   *
   * 空态是**实体节点**而不是代码现造的 Label：现造一次就是手拼一份 UI，
   * 而且那行字的字号 / 颜色会与 prefab 里其它空态各走各的。
   */
  public setEmpty(text: string | null): void {
    if (text == null) {
      if (this.emptyNode) this.emptyNode.active = false;
      return;
    }
    this.emptyText = text;
    if (this.emptyNode) this.emptyNode.active = true;
    const label = this.emptyLabel;
    if (label) label.string = text;
  }

  public hideEmpty(): void {
    if (this.emptyNode) this.emptyNode.active = false;
  }

  /** 标题 / 计数按 props 落字（编辑器与运行期同一条路） */
  private apply(): void {
    const title = this.titleLabel;
    if (title && title.string !== this.title) title.string = this.title;
    const count = this.countLabel;
    if (count && count.string !== this.countText) count.string = this.countText;
    const empty = this.emptyLabel;
    if (empty && empty.string !== this.emptyText) empty.string = this.emptyText;
  }
}
