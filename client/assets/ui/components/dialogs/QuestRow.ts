import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/** 任务类型徽章（与 QuestData["kind"] 同源；prefab 里三档各烘一枚，运行时只切 active） */
export type QuestRowKind = "main" | "daily" | "weekly";

/** 任务行状态（三态互斥，prefab 里三套常驻节点，运行时只切 active） */
export type QuestRowState = "available" | "accepted" | "ready";

/** 一行的全部动态数据（静态文案 / 配色 / 几何 / 字号一律不在此列，烘在 prefab） */
export interface QuestRowData {
  /** 任务名（服务端快照数据） */
  name: string;
  /** 第二行动态说明（进度 / 目标 / 可交付），由调用方按数据拼好传入 */
  meta: string;
  /** 奖励两行（经验 + 绑元），调用方按数据拼好传入；空串则隐藏整列 */
  reward: string;
  /** 任务类型（决定行首徽章） */
  kind: QuestRowKind;
  /** 三态之一（决定行底 / 动作区） */
  state: QuestRowState;
}

/**
 * 任务列表的一行（`ui/prefabs/dialogs/QuestRow.prefab` 的组件）
 *
 * 改前这一整行由 `QuestDialog.createRow()` 运行时手拼：`UiHelper.createNode` +
 * `Graphics` 现画底板 / 徽章 / 角标、`addChild` 三列 Label 与按钮、`setContentSize` /
 * `setPosition` 现排 —— 几何 / 字号 / 颜色全散在 TS 的 `layout.row` 里，与 prefab 里
 * `quest_static_grid_row_*` 三行静态样例是两套外观（打开 prefab 看到的三行和运行时完全不同）。
 *
 * 现在骨架全烘进 `QuestRow.prefab`（与 `AchievementRow` / `SkillRow` 同范式）：
 * - 两态行底（普通 / 可交付）、name / meta / reward 三列文字、行首三档类型徽章、
 *   接取 / 交付按钮（lib/PrimaryButton.prefab 实例）、进行中角标 —— 全部常驻节点；
 * - `apply()` 只做三件事：写动态文本（name / meta / reward）、切状态 active、绑按钮点击；
 *   没有一处 `setPosition` / `setContentSize` / 改字号 / 改颜色（#1810 用户硬规则）。
 *
 * 引用方式：`QuestBody.rowPrefab`（本体 prefab 字段）指向本文件对应的 prefab；
 * `QuestDialog.render()` 按页签数据 instantiate N 份再填数据。`isComplete()` 缺件由
 * 调用方 fail-fast，不留手拼兜底。
 */
@ccclass("QuestRow")
export default class QuestRow extends Component {
  // ── 行底色（两态互斥，运行时只切 active） ──
  @property({ type: Node })
  public bgNormalNode: Node | null = null;
  @property({ type: Node })
  public bgReadyNode: Node | null = null;

  // ── 三列动态文字 ──
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public metaLabelNode: Node | null = null;
  public get metaLabel(): Label | null {
    return this.metaLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public rewardLabelNode: Node | null = null;
  public get rewardLabel(): Label | null {
    return this.rewardLabelNode?.getComponent(Label) ?? null;
  }

  // ── 行首类型徽章（三档互斥，配色 / 文案烘在 prefab，运行时只切 active） ──
  @property({ type: Node })
  public kindMainNode: Node | null = null;
  @property({ type: Node })
  public kindDailyNode: Node | null = null;
  @property({ type: Node })
  public kindWeeklyNode: Node | null = null;

  // ── 动作区（三态互斥，样式烘在 prefab，运行时只切 active） ──
  @property({ type: Node })
  public acceptNode: Node | null = null;
  @property({ type: Node })
  public submitNode: Node | null = null;
  @property({ type: Node })
  public activeBadgeNode: Node | null = null;

  /** `@property` 子件引用是否齐全（缺一个就 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.bgNormalNode &&
      this.bgReadyNode &&
      this.nameLabel &&
      this.metaLabel &&
      this.rewardLabel &&
      this.kindMainNode &&
      this.kindDailyNode &&
      this.kindWeeklyNode &&
      this.acceptNode &&
      this.submitNode &&
      this.activeBadgeNode
    );
  }

  /**
   * 填一行：只写动态数据 / 切状态 active / 绑按钮点击，不碰任何静态外观。
   *
   * @param onAccept 点「接取」回调（业务在 QuestDialog：走服务端 + 飘字），行不认识业务
   * @param onSubmit 点「交付」回调，同上
   */
  public apply(data: QuestRowData, onAccept: () => void, onSubmit: () => void): void {
    const ready = data.state === "ready";
    if (this.bgNormalNode) this.bgNormalNode.active = !ready;
    if (this.bgReadyNode) this.bgReadyNode.active = ready;

    const nameLabel = this.nameLabel;
    if (nameLabel) nameLabel.string = data.name;
    const metaLabel = this.metaLabel;
    if (metaLabel) metaLabel.string = data.meta;
    const rewardLabel = this.rewardLabel;
    if (rewardLabel) {
      rewardLabel.string = data.reward;
      if (this.rewardLabelNode) this.rewardLabelNode.active = data.reward.length > 0;
    }

    if (this.kindMainNode) this.kindMainNode.active = data.kind === "main";
    if (this.kindDailyNode) this.kindDailyNode.active = data.kind === "daily";
    if (this.kindWeeklyNode) this.kindWeeklyNode.active = data.kind === "weekly";

    if (this.acceptNode) this.acceptNode.active = data.state === "available";
    if (this.submitNode) this.submitNode.active = ready;
    if (this.activeBadgeNode) this.activeBadgeNode.active = data.state === "accepted";

    this.bindAction(this.acceptNode, data.state === "available", onAccept);
    this.bindAction(this.submitNode, ready, onSubmit);
  }

  /** 按钮点击：先解绑（行实例可能被复用）再绑，只有对应状态才绑 */
  private bindAction(node: Node | null, active: boolean, onTap: () => void): void {
    if (!node) return;
    node.targetOff(this);
    if (active) {
      node.on(Node.EventType.TOUCH_END, onTap, this);
      SoundManager.bindClick(node);
      blockClickThrough(node);
    }
  }
}
