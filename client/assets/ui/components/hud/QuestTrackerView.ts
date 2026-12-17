import { _decorator, Color, Component, Graphics, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/hudLayout";

/** 渐隐细线基色（#1861 内联，原 questTrackerLayout.head.rule.color） */
const RULE_COLOR = T.line[2];

const { ccclass, property, executeInEditMode } = _decorator;

/** 渐隐细线的切条数（右半段按列递减 alpha，稿是 `linear-gradient(90deg,line-2,transparent)`） */
const RULE_STEPS = 12;

/**
 * 任务追踪栏的固定外观（#1632 批 4）
 *
 * 结构只有一份在 `ui/prefabs/hud/QuestTracker.prefab`：
 * 根（本组件）+ 标题 `QuestHeadTitle` + 计数 `QuestHeadCount` + 渐隐细线 `QuestHeadRule` +
 * 「详」按钮 `QuestDetailButton`（#2190：点击改向任务面板，节点名沿用）。**任务行与溢出提示仍运行时生成**（行数随任务变，见 QuestTracker.render）。
 *
 * 细线是逐条 alpha 递减的矢量几何（没有组件载体）→ prefab 给同尺寸槽位，`onLoad` 用原算法补画
 * （`executeInEditMode`：编辑器里也看得见）。计数文字随任务数变，走 `setCount`。
 */
@ccclass("QuestTrackerView")
@executeInEditMode
export default class QuestTrackerView extends Component {
  /** 标题（「任务」，金-4、字距拉开） */
  @property({ type: Node })
  public titleLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get titleLabel(): Label | null {
    return this.titleLabelNode?.getComponent(Label) ?? null;
  }
  /** 计数（`进行中 / 全部`，如 `3 / 8`） */
  @property({ type: Node })
  public countLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get countLabel(): Label | null {
    return this.countLabelNode?.getComponent(Label) ?? null;
  }
  /** 渐隐细线槽位（矢量现画） */
  @property(Node)
  public rule: Node | null = null;
  /** 「详」按钮（ToneButton 载体，点击回调由门面接一次） */
  @property(Node)
  public detail: Node | null = null;

  protected onLoad() {
    this.paintRule();
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.titleLabel && this.countLabel && this.rule && this.detail);
  }

  /** 计数文案（`可接/进行中 / 全部`） */
  public setCount(text: string): void {
    if (this.countLabel) this.countLabel.string = text;
  }

  /** 按槽位宽度画渐隐细线（右缘 alpha 递减到 0） */
  private paintRule(): void {
    if (!this.rule) return;
    const width = this.rule.getComponent(UITransform)?.contentSize.width ?? 0;
    if (width <= 0) return;
    const graphics = this.rule.getComponent(Graphics) ?? this.rule.addComponent(Graphics);
    graphics.clear();
    const stepWidth = width / RULE_STEPS;
    const base: Color = RULE_COLOR;
    for (let i = 0; i < RULE_STEPS; i++) {
      const tint = base.clone();
      tint.a = Math.round(base.a * (1 - (i + 0.5) / RULE_STEPS));
      if (tint.a <= 0) continue;
      graphics.fillColor = tint;
      graphics.rect(-width / 2 + i * stepWidth, -0.5, stepWidth + 0.5, 1);
      graphics.fill();
    }
  }
}
