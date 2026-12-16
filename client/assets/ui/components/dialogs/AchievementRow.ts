import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 成就列表的一行状态（四态互斥，prefab 里四套常驻节点，运行时只切 active）
 *
 * - claimable：已达成未领，绿「领取」可点
 * - busy：领取请求在途，「领取」样式同 claimable 但不绑点击（服务端 busyId 命中本行）
 * - claimed：已领，灰「已领取」不可点
 * - locked：未达成，灰「未达成」不可点
 */
export type AchievementRowState = "claimable" | "busy" | "claimed" | "locked";

/** 一行的全部动态数据（静态文案 / 配色 / 几何 / 字号一律不在此列，烘在 prefab） */
export interface AchievementRowData {
  /** 成就名（服务端数据） */
  name: string;
  /** 达成条件描述（服务端数据） */
  desc: string;
  /** 进度，调用方用 templates 的 `{progress}/{target}` 模板格式化后传入 */
  progress: string;
  /** 四态之一 */
  state: AchievementRowState;
  /** 未达成且 hidden：显示 prefab 里的静态「达成后揭晓」，不写 desc */
  hiddenHint: boolean;
}

/**
 * 成就列表的一行（`ui/prefabs/dialogs/AchievementRow.prefab` 的组件）
 *
 * 改前这一整行由 `AchievementDialog.createRow()` 运行时手拼：`createRoundedPanel` +
 * 三次 `UiHelper.createLabel` + `Graphics.roundRect` 现画按钮，几何 / 字号 / 颜色 / 「领取 /
 * 已领取 / 未达成」全散在 TS 常量里。现在骨架是 prefab：
 *
 * - 两种行底色（普通 / 已达成暖底）、名称 / 描述 / 进度三列、隐藏成就静态提示、
 *   四套状态按钮（领取 / 领取中 / 已领取 / 未达成）—— 全部常驻节点，样式烘在 prefab；
 * - `apply()` 只做三件事：写动态文本（name / desc / progress）、切四态 active、绑领取点击；
 *   没有一处 `setPosition` / `setContentSize` / 改字号 / 改颜色（#1810 用户硬规则）。
 *
 * 引用方式：`AchievementBody.rowPrefab`（本体 prefab 字段）指向本文件对应的 prefab；
 * `AchievementDialog.render()` 每次按分类数据 instantiate N 份再填数据。`isComplete()` 缺件
 * 由调用方 fail-fast，不留手拼兜底。
 */
@ccclass("AchievementRow")
export default class AchievementRow extends Component {
  // ── 行底色（两态互斥，运行时只切 active） ──
  @property({ type: Node })
  public bgNormalNode: Node | null = null;
  @property({ type: Node })
  public bgAchievedNode: Node | null = null;

  // ── 三列动态文字 ──
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public descLabelNode: Node | null = null;
  public get descLabel(): Label | null {
    return this.descLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public progressLabelNode: Node | null = null;
  public get progressLabel(): Label | null {
    return this.progressLabelNode?.getComponent(Label) ?? null;
  }
  /** 隐藏成就未达成时的静态提示（文案烘在 prefab，不写 desc） */
  @property({ type: Node })
  public hiddenHintNode: Node | null = null;

  // ── 四套状态按钮（常驻节点，样式烘在 prefab，运行时只切 active） ──
  @property({ type: Node })
  public claimNode: Node | null = null;
  @property({ type: Node })
  public busyNode: Node | null = null;
  @property({ type: Node })
  public claimedNode: Node | null = null;
  @property({ type: Node })
  public lockedNode: Node | null = null;

  /** `@property` 子件引用是否齐全（缺一个就 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.bgNormalNode &&
      this.bgAchievedNode &&
      this.nameLabel &&
      this.descLabel &&
      this.progressLabel &&
      this.hiddenHintNode &&
      this.claimNode &&
      this.busyNode &&
      this.claimedNode &&
      this.lockedNode
    );
  }

  /**
   * 填一行：只写动态数据 / 切状态 active / 绑领取点击，不碰任何静态外观。
   *
   * @param onClaim 点「领取」回调（业务在 AchievementDialog：走服务端 + 飘字），行不认识业务
   */
  public apply(data: AchievementRowData, onClaim: () => void): void {
    const achieved = data.state === "claimable" || data.state === "busy";
    if (this.bgNormalNode) this.bgNormalNode.active = !achieved;
    if (this.bgAchievedNode) this.bgAchievedNode.active = achieved;

    const nameLabel = this.nameLabel;
    if (nameLabel) nameLabel.string = data.name;
    // 隐藏成就未达成：显示 prefab 静态提示，描述文字让位（不剧透条件）
    if (this.descLabelNode) this.descLabelNode.active = !data.hiddenHint;
    if (this.hiddenHintNode) this.hiddenHintNode.active = data.hiddenHint;
    const descLabel = this.descLabel;
    if (descLabel && !data.hiddenHint) descLabel.string = data.desc;
    const progressLabel = this.progressLabel;
    if (progressLabel) progressLabel.string = data.progress;

    if (this.claimNode) this.claimNode.active = data.state === "claimable";
    if (this.busyNode) this.busyNode.active = data.state === "busy";
    if (this.claimedNode) this.claimedNode.active = data.state === "claimed";
    if (this.lockedNode) this.lockedNode.active = data.state === "locked";

    this.bindClaim(onClaim);
  }

  /** 领取按钮点击：先解绑（行实例可能被复用）再绑，只有 claimable 态才绑 */
  private bindClaim(onClaim: () => void): void {
    const node = this.claimNode;
    if (!node) return;
    node.targetOff(this);
    if (this.claimNode!.active) {
      node.on(Node.EventType.TOUCH_END, onClaim, this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
  }
}
