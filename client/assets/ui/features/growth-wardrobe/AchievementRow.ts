import { _decorator, Component, Label, Node } from "cc";
import ToneButton from "../base/ToneButton";
import { achievementTexts } from "../../../configs/achievement";

const { ccclass, property } = _decorator;

/** 成就列表的一行状态（四态互斥，统一由行内按钮文字 + 可点态表达） */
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
  /** 未达成且 hidden：描述显示「达成后揭晓」，不剧透条件 */
  hiddenHint: boolean;
}

/**
 * 成就列表的一行（`ui/features/growth-wardrobe/AchievementRow.prefab` 的组件）
 *
 * prefab 只保留底框 / 名称 / 描述 / 进度 / 一颗 `PrimaryButton` 状态按钮；
 * 四种状态（领取 / 领取中 / 已领取 / 未达成）全部由这颗按钮显示文字、切可用态表达，
 * 不再在运行时维护多套状态节点或行底色。
 *
 * `apply()` 只写动态文本（name / desc / progress / 按钮状态字）、切按钮可点态、绑领取点击，
 * 没有一处 `setPosition` / `setContentSize` / 改字号 / 改颜色（#1810 用户硬规则）。
 *
 * 引用方式：`AchievementBody.rowPrefab`（本体 prefab 字段）指向本文件对应的 prefab；
 * `AchievementDialog.render()` 每次按分类数据 instantiate N 份再填数据。`isComplete()` 缺件
 * 由调用方 fail-fast，不留手拼兜底。
 */
@ccclass("AchievementRow")
export default class AchievementRow extends Component {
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

  /** 唯一的状态按钮（prefab 里的 `PrimaryButton`，字段名沿用序列化键 `claimNode`） */
  @property({ type: Node })
  public claimNode: Node | null = null;
  public get claimButton(): ToneButton | null {
    return this.claimNode?.getComponent(ToneButton) ?? null;
  }

  /** 领取回调只随本行复用而替换，按钮事件只绑一次（不误伤按钮自身的点击音与穿点拦截） */
  private claimHandler: (() => void) | null = null;
  private claimBound = false;

  /** `@property` 子件引用是否齐全（缺一个就 fail-fast，不留手拼兜底） */
  public isComplete(): boolean {
    return !!(
      this.nameLabel &&
      this.descLabel &&
      this.progressLabel &&
      this.claimButton?.isComplete()
    );
  }

  /**
   * 填一行：只写动态数据 / 更新状态按钮文字与可点态 / 绑领取点击，不碰任何静态外观。
   *
   * @param onClaim 点「领取」回调（业务在 AchievementDialog：走服务端 + 飘字），行不认识业务
   */
  public apply(data: AchievementRowData, onClaim: () => void): void {
    const nameLabel = this.nameLabel;
    if (nameLabel) nameLabel.string = data.name;
    const descLabel = this.descLabel;
    // 隐藏成就未达成：描述写静态提示文案，不剧透条件
    if (descLabel) descLabel.string = data.hiddenHint ? achievementTexts.hiddenHint : data.desc;
    const progressLabel = this.progressLabel;
    if (progressLabel) progressLabel.string = data.progress;

    const button = this.claimButton;
    if (button) {
      button.setText(achievementTexts.rowState[data.state]);
      const canClaim = data.state === "claimable";
      this.claimHandler = canClaim ? onClaim : null;
      if (!this.claimBound) {
        button.onTap(() => this.claimHandler?.(), this);
        this.claimBound = true;
      }
      button.setInteractable(canClaim);
    }
  }
}
