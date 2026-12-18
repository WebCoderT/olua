import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 队伍列表的行类型（成员 / 附近候选 / 待处理邀请，三套常驻节点互斥） */
export type PartyRowKind = "member" | "candidate" | "invite";

/** 候选行的右侧动作态：真按钮 / 已在队灰字 / 等待回应灰字 */
export type PartyCandidateAction = "invite" | "inParty" | "wait";

/**
 * 一行的全部动态数据（静态文案 / 配色 / 几何 / 字号一律不在此列，烘在 prefab）
 *
 * 调用方按数据把动态文本拼好传入：
 * - 成员行：`name`（含「（我）」）、`meta`（等级·状态）、`leader` / `offline` 决定两档文字色、
 *   `leaderOps` 决定队长对别人是否显示转让 / 踢出；
 * - 候选行：`name`（名字）、`meta`（关系）、`inviteState` 决定右侧三态；
 * - 邀请行：`inviteTitle`（谁邀请 + 人数），标题 / 提示的样式与按钮文案全烘在 prefab。
 */
export interface PartyRowData {
  kind: PartyRowKind;
  /** 成员 / 候选的名字（调用方拼好，含「（我）」标记） */
  name: string;
  /** 成员 / 候选的第二行（等级·状态 / 关系，调用方拼好） */
  meta: string;
  /** 成员行：队长名字走金色那枚文字节点 */
  leader: boolean;
  /** 成员行：离线第二行走暗色那枚文字节点 */
  offline: boolean;
  /** 成员行：我是否为队长且这行不是我（显示转让 / 踢出） */
  leaderOps: boolean;
  /** 候选行右侧三态 */
  inviteState: PartyCandidateAction;
  /** 邀请行标题（调用方拼好：谁邀请 + 人数） */
  inviteTitle: string;
}

/** 一行的动作回调（业务在 PartyDialog，行不认识业务） */
export interface PartyRowHandlers {
  onTransfer?: () => void;
  onKick?: () => void;
  onInvite?: () => void;
  onAccept?: () => void;
  onDecline?: () => void;
}

/**
 * 队伍列表的一行（`ui/prefabs/dialogs/PartyRow.prefab` 的组件）
 *
 * 改前 `PartyDialog.createMemberRow / createCandidateRow / createInviteRow` 三种行全部运行时拼：
 * `createRoundedPanel` 现画底板、`UiHelper.createLabel` 现排两列文字、`createAction` 现建小按钮，
 * 几何 / 字号 / 颜色散在 `layout.row` / `layout.inviteRow`，prefab 里没有对应静态件 ——
 * 编辑器看到的与运行时是两套外观。
 *
 * 现在骨架全烘进 `PartyRow.prefab`（与 `QuestRow` / `AchievementRow` / `SkillRow` 同范式）：
 * - 两态行底（成员/候选 surface1 / 邀请 surface2+金边）、名字 / 第二行各两档文字色、
 *   邀请行的标题 / 提示、动作区（转让 / 踢出 / 邀请 / 同意 / 拒绝五枚 lib/PrimaryButton 实例
 *   + 已邀请 / 等待回应两枚灰字）—— 全部常驻节点；
 * - `apply()` 只做三件事：写动态文本、切状态 active、绑按钮点击；没有任何 `setPosition` /
 *   `setContentSize` / 改字号 / 改颜色（#1810 用户硬规则）。
 *
 * 引用方式：`PartyBody.rowPrefab` 指向本文件对应的 prefab；`PartyDialog.render()` 按数据
 * instantiate N 份再填数据。`isComplete()` 缺件由调用方 fail-fast，不留手拼兜底。
 */
@ccclass("PartyRow")
export default class PartyRow extends Component {
  // ── 两态行底（成员/候选 / 邀请，互斥常驻，运行时只切 active） ──
  @property({ type: Node })
  public bgMemberNode: Node | null = null;
  @property({ type: Node })
  public bgInviteNode: Node | null = null;

  // ── 名字两档文字色（普通 / 队长金，互斥；几何字号烘在 prefab） ──
  @property({ type: Node })
  public nameNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nameLeaderNode: Node | null = null;
  public get nameLeaderLabel(): Label | null {
    return this.nameLeaderNode?.getComponent(Label) ?? null;
  }

  // ── 第二行两档文字色（普通 / 离线灰） ──
  @property({ type: Node })
  public metaNode: Node | null = null;
  public get metaLabel(): Label | null {
    return this.metaNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public metaOfflineNode: Node | null = null;
  public get metaOfflineLabel(): Label | null {
    return this.metaOfflineNode?.getComponent(Label) ?? null;
  }

  // ── 邀请行的标题 / 提示（样式与提示文案烘在 prefab，标题动态） ──
  @property({ type: Node })
  public inviteTitleNode: Node | null = null;
  public get inviteTitleLabel(): Label | null {
    return this.inviteTitleNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public inviteHintNode: Node | null = null;

  // ── 队长操作（转让 / 踢出，成员行队长对别人） ──
  @property({ type: Node })
  public transferNode: Node | null = null;
  @property({ type: Node })
  public kickNode: Node | null = null;

  // ── 候选行右侧三态（邀请按钮 / 已邀请灰字 / 等待回应灰字） ──
  @property({ type: Node })
  public inviteNode: Node | null = null;
  @property({ type: Node })
  public inPartyNode: Node | null = null;
  @property({ type: Node })
  public waitNode: Node | null = null;

  // ── 邀请行操作（同意 / 拒绝） ──
  @property({ type: Node })
  public acceptNode: Node | null = null;
  @property({ type: Node })
  public declineNode: Node | null = null;

  /** `@property` 子件引用是否齐全（缺一个就 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.bgMemberNode &&
      this.bgInviteNode &&
      this.nameLabel &&
      this.nameLeaderLabel &&
      this.metaLabel &&
      this.metaOfflineLabel &&
      this.inviteTitleLabel &&
      this.inviteHintNode &&
      this.transferNode &&
      this.kickNode &&
      this.inviteNode &&
      this.inPartyNode &&
      this.waitNode &&
      this.acceptNode &&
      this.declineNode
    );
  }

  /** 只写动态文本 / 切状态 active / 绑按钮点击，不碰任何静态外观 */
  public apply(data: PartyRowData, handlers: PartyRowHandlers): void {
    const invite = data.kind === "invite";

    // 两态行底
    this.setActive(this.bgMemberNode, !invite);
    this.setActive(this.bgInviteNode, invite);

    // 成员 / 候选：两列文字按状态选一档写，隐藏另一档
    const memberText = !invite;
    const nameLabel = data.leader ? this.nameLeaderLabel : this.nameLabel;
    this.setActive(this.nameNode, memberText && !data.leader);
    this.setActive(this.nameLeaderNode, memberText && data.leader);
    if (nameLabel && memberText) nameLabel.string = data.name;

    const metaLabel = data.offline ? this.metaOfflineLabel : this.metaLabel;
    this.setActive(this.metaNode, memberText && !data.offline);
    this.setActive(this.metaOfflineNode, memberText && data.offline);
    if (metaLabel && memberText) metaLabel.string = data.meta;

    // 邀请行：标题动态，提示文案烘在 prefab，这里只切显隐
    this.setActive(this.inviteTitleNode, invite);
    this.setActive(this.inviteHintNode, invite);
    if (invite && this.inviteTitleLabel) this.inviteTitleLabel.string = data.inviteTitle;

    // 动作区（三套互斥）：成员队长操作 / 候选三态 / 邀请同意拒绝
    const leaderOps = data.kind === "member" && data.leaderOps;
    this.setActive(this.transferNode, leaderOps);
    this.setActive(this.kickNode, leaderOps);
    this.bindAction(this.transferNode, leaderOps, handlers.onTransfer);
    this.bindAction(this.kickNode, leaderOps, handlers.onKick);

    const canInvite = data.kind === "candidate" && data.inviteState === "invite";
    this.setActive(this.inviteNode, canInvite);
    this.setActive(this.inPartyNode, data.kind === "candidate" && data.inviteState === "inParty");
    this.setActive(this.waitNode, data.kind === "candidate" && data.inviteState === "wait");
    this.bindAction(this.inviteNode, canInvite, handlers.onInvite);

    this.setActive(this.acceptNode, invite);
    this.setActive(this.declineNode, invite);
    this.bindAction(this.acceptNode, invite, handlers.onAccept);
    this.bindAction(this.declineNode, invite, handlers.onDecline);
  }

  private setActive(node: Node | null, active: boolean): void {
    if (node) node.active = active;
  }

  /** 按钮点击：先解绑（行实例可能被复用）再绑，只有当前显示的那枚才绑 */
  private bindAction(node: Node | null, active: boolean, onTap?: () => void): void {
    if (!node) return;
    node.targetOff(this);
    if (active && onTap) {
      node.on(Node.EventType.TOUCH_END, onTap, this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
  }
}
