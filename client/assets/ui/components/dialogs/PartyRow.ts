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
 * - 成员行：`name`（含「（我）」）、`meta`（等级·状态）、`leader` / `leaderOps` 决定两档文字色与队长操作；
 * - 候选行：`name`（名字）、`meta`（关系）；
 * - 邀请行：`inviteTitle`（谁邀请 + 人数），提示文案烘在 prefab。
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
 * 编辑器精简后骨架只剩：名字两档文字 / 第二行 / 邀请行标题与提示 / 转让踢出两枚按钮。
 * `apply()` 只写动态文本、切状态 active、绑按钮点击，不碰任何静态外观。
 *
 * 引用方式：`PartyBody.rowPrefab` 指向本文件对应的 prefab；`PartyDialog.render()` 按数据
 * instantiate N 份再填数据。`isComplete()` 缺件由调用方 fail-fast，不留手拼兜底。
 */
@ccclass("PartyRow")
export default class PartyRow extends Component {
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

  // ── 第二行 ──
  @property({ type: Node })
  public metaNode: Node | null = null;
  public get metaLabel(): Label | null {
    return this.metaNode?.getComponent(Label) ?? null;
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

  /** `@property` 子件引用是否齐全（缺一个就 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.nameLabel &&
      this.nameLeaderLabel &&
      this.metaLabel &&
      this.inviteTitleLabel &&
      this.inviteHintNode &&
      this.transferNode &&
      this.kickNode
    );
  }

  /** 只写动态文本 / 切状态 active / 绑按钮点击，不碰任何静态外观 */
  public apply(data: PartyRowData, handlers: PartyRowHandlers): void {
    const invite = data.kind === "invite";
    const memberText = !invite;

    // 成员 / 候选：两列文字按状态选一档写，隐藏另一档
    const nameLabel = data.leader ? this.nameLeaderLabel : this.nameLabel;
    this.setActive(this.nameNode, memberText && !data.leader);
    this.setActive(this.nameLeaderNode, memberText && data.leader);
    if (nameLabel && memberText) nameLabel.string = data.name;

    if (this.metaLabel && memberText) this.metaLabel.string = data.meta;
    this.setActive(this.metaNode, memberText);

    // 邀请行：标题动态，提示文案烘在 prefab，这里只切显隐
    this.setActive(this.inviteTitleNode, invite);
    this.setActive(this.inviteHintNode, invite);
    if (invite && this.inviteTitleLabel) this.inviteTitleLabel.string = data.inviteTitle;

    // 队长操作（转让 / 踢出）
    const leaderOps = data.kind === "member" && data.leaderOps;
    this.setActive(this.transferNode, leaderOps);
    this.setActive(this.kickNode, leaderOps);
    this.bindAction(this.transferNode, leaderOps, handlers.onTransfer);
    this.bindAction(this.kickNode, leaderOps, handlers.onKick);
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
