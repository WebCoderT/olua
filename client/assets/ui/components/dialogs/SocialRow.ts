import { _decorator, Component, Label, Node } from "cc";
import type { RelationKind } from "../../../configs/social";
import ToneButton from "../common/ToneButton";
import RelationLabel from "../common/RelationLabel";

const { ccclass, property } = _decorator;

/** 行尾动作键的色调档（= `ToneButton.tone` 的子集：行里只用得上这五档） */
export type SocialRowTone = "primary" | "normal" | "gold" | "danger" | "ghost";

/** 行尾的一枚动作键 */
export interface SocialRowButton {
  text: string;
  /** 色调（缺省 ghost：行内次要动作占多数） */
  tone?: SocialRowTone;
  /** 点击（行每次重画都重建，回调跟着数据走） */
  onTap: () => void;
  /**
   * 是否可点（缺省 true）
   *
   * false = 灰掉（`ToneButton.setInteractable(false)`：外观走 disabled 档、点击不触发）。
   * 「已经是好友就别再让他点加好友」这类用它是正解 —— 比让玩家点一下拿错误码好。
   */
  enabled?: boolean;
}

/** 一行要显示的全部数据（**只有数据**：几何 / 配色 / 字号全在 prefab 里） */
export interface SocialRowData {
  /** 主名 */
  name: string;
  /** 关系（给了就按关系上色；不给 = 主文字色） */
  relation?: RelationKind | null;
  /** 头像里的字（职业首字，如「法」）；空 = 不显示头像，名字块自动左移 */
  avatar?: string;
  /** 名字后的标签（「好友」）；空 = 不显示 */
  tag?: string;
  /** 第二行（等级 · 职业 / 职位 / 申请留言） */
  meta: string;
  /** 行尾角标（自己的职位「长老」）；空 = 不显示 */
  badge?: string;
  /** 是不是我自己的那一行（金边 + 左侧金条，稿 `.row--me`） */
  self?: boolean;
  /** 行尾动作键，**右起**第 1 枚贴行右缘（最多 4 枚，稿 `.row-actions`） */
  buttons?: SocialRowButton[];
}

/**
 * 社交 / 帮会列表的一行（`ui/prefabs/dialogs/SocialRow.prefab` 的组件）
 *
 * 稿 13 的行结构：`[头像] [名字 + 标签 / 说明两行] ……… [动作键]`，
 * 自己那一行换成金边 + 左侧金条 + 职位角标。三种行（好友 / 成员 / 待审批）共用这一份骨架 ——
 * 它们本来就是同一个东西（一个人 + 两个动作），分成三份只会让「改行距」变成三处都改。
 *
 * ## 代码只传数据
 * 本组件的全部写入都是 `label.string` / `node.active` / `setRelation` / `setText` / `setTone` /
 * `setInteractable` —— 没有一处 `setPosition` / `setContentSize` / 改字号改色（#1810）。
 * 头像的显隐由 `node.active` 驱动，**名字块的左移是 prefab 里的横向 Layout 干的**：
 * 头像藏起来，Layout 跳过它，名字自然贴到行左缘 —— 不需要谁去算 x。
 *
 * ## 按钮为什么是「右起第 1 枚」
 * 稿里动作键永远贴行右缘（1 枚：`撤回`；2 枚：`同意 / 拒绝`；3 枚：`任命 / 转让 / 踢出`）。
 * prefab 里四个槽位由横向 Layout（右起）排，缺的槽位 `active = false` 自然被跳过 ——
 * 于是「给几个键」不用关心它们的绝对 x，右侧对齐是布出来的，不是算出来的。
 */
@ccclass("SocialRow")
export default class SocialRow extends Component {
  /** 自己那一行的金边 + 左侧金条（`.row--me`） */
  @property({ type: Node })
  public selfMarkNode: Node | null = null;

  //#region 头像

  @property({ type: Node })
  public avatarNode: Node | null = null;
  @property({ type: Node })
  public avatarLabelNode: Node | null = null;
  public get avatarLabel(): Label | null {
    return this.avatarLabelNode?.getComponent(Label) ?? null;
  }

  //#endregion

  //#region 名字 / 标签 / 说明 / 角标

  /** 名字（`TextLabel` 实例；关系色由它身上的 `RelationLabel` 落） */
  @property({ type: Node })
  public nameNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }
  /** 名字上的关系色组件（与本组件同节点：色表只在 configs/social） */
  public get relationLabel(): RelationLabel | null {
    return this.nameNode?.getComponent(RelationLabel) ?? null;
  }

  /** 「好友」标签（整块，含底板） */
  @property({ type: Node })
  public tagNode: Node | null = null;
  @property({ type: Node })
  public tagLabelNode: Node | null = null;
  public get tagLabel(): Label | null {
    return this.tagLabelNode?.getComponent(Label) ?? null;
  }

  @property({ type: Node })
  public metaLabelNode: Node | null = null;
  public get metaLabel(): Label | null {
    return this.metaLabelNode?.getComponent(Label) ?? null;
  }

  /** 行尾角标（职位「长老」） */
  @property({ type: Node })
  public badgeNode: Node | null = null;
  @property({ type: Node })
  public badgeLabelNode: Node | null = null;
  public get badgeLabel(): Label | null {
    return this.badgeLabelNode?.getComponent(Label) ?? null;
  }

  //#endregion

  //#region 动作键

  @property({ type: Node })
  public action1Node: Node | null = null;
  @property({ type: Node })
  public action2Node: Node | null = null;
  @property({ type: Node })
  public action3Node: Node | null = null;
  @property({ type: Node })
  public action4Node: Node | null = null;

  private get actions(): (Node | null)[] {
    return [this.action1Node, this.action2Node, this.action3Node, this.action4Node];
  }

  //#endregion

  /** 套一行数据（只写数据；外观归 prefab） */
  public apply(data: SocialRowData): void {
    if (this.selfMarkNode) this.selfMarkNode.active = data.self === true;

    if (this.avatarNode) this.avatarNode.active = !!data.avatar;
    const avatarLabel = this.avatarLabel;
    if (avatarLabel) avatarLabel.string = data.avatar ?? "";

    this.relationLabel?.setRelation(data.relation ?? null);
    const nameLabel = this.nameLabel;
    if (nameLabel) nameLabel.string = data.name;

    if (this.tagNode) this.tagNode.active = !!data.tag;
    const tagLabel = this.tagLabel;
    if (tagLabel) tagLabel.string = data.tag ?? "";

    const metaLabel = this.metaLabel;
    if (metaLabel) metaLabel.string = data.meta;

    if (this.badgeNode) this.badgeNode.active = !!data.badge;
    const badgeLabel = this.badgeLabel;
    if (badgeLabel) badgeLabel.string = data.badge ?? "";

    this.bindActions(data.buttons ?? []);
  }

  /**
   * 把动作键摆到右起 1~4 号槽位上
   *
   * 每次 `apply` 先解绑再绑：行是「清空重画」的，但同一个组件实例也可能被复用到另一份数据
   * （将来做对象池），不解绑就会一点触发两个动作。
   */
  private bindActions(buttons: SocialRowButton[]): void {
    this.actions.forEach((node, index) => {
      if (!node) return;
      const data = buttons[index];
      node.off(Node.EventType.TOUCH_END);
      node.active = !!data;
      if (!data) return;
      const button = node.getComponent(ToneButton);
      if (!button) return;
      button.setText(data.text);
      button.setTone(data.tone ?? "ghost");
      button.setInteractable(data.enabled !== false);
      button.onTap(data.onTap, this);
    });
  }
}
