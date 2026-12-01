import { _decorator, Color, Component, Graphics, Label, Node, Prefab, Size, UITransform, UIOpacity } from "cc";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/** 成长卡绘制规格（对应 configs/hudLayout 各成长线 .list；字段与 paintGrowthCard 一一对应） */
export interface CardSpec {
  cardSize: Size;
  radius: number;
  stepSize: number;
  stepFontSize: number;
  cardFontSize: number;
  stateFontSize: number;
  fill: Color;
  fillSelected: Color;
  borderColor: Color;
  borderSelected: Color;
  selectedColor: Color;
  activeColor: Color;
  lockedColor: Color;
  stepRing: Color;
  stepFill: Color;
  stepText: Color;
  stepFillSelected: Color;
  stepTextSelected: Color;
  borderWidth?: number;
}

/**
 * 通用成长卡（#1436 组件库批次二，createGrowthCard / paintGrowthCard 的组件化）
 *
 * 骨架本体是 `ui/prefabs/lib/Card.prefab`：root（本组件 + UITransform）+ bg（Graphics）
 * + step 圆徽子节点（Graphics + Label）+ name / state 两个 Label。三态（选中 / 已激活 /
 * 未激活）由 `apply(spec, ...)` 传入，`repaint()` 的绘制与旧工厂 paintGrowthCard **逐行一致**：
 * - 底 + 边：半透明底先填、再压 1px 边（不能走 paintRoundedPanel，半透明主体盖不住外框色）；
 * - 阶号圆徽：外圆填环色 → 内圆填底色（1px stroke 实机不渲染的引擎坑）；
 * - 名称/状态配色 + 未激活整体压暗（UIOpacity 153，选中项恒全亮）。
 *
 * prefab 里的 @property 是 token 缺省值（编辑器里所见即所得）；运行时 createGrowthCard
 * 把各成长线 `configs/hudLayout.*.list` 的 spec 通过 apply 覆写（配置仍是唯一来源）。
 * 子节点用 @property 直接引用（不靠 getChildByName 动态名，prefab 实例化后重命名根节点不失配）。
 * 点击音 / 命中拦截 / TOUCH_END 由调用方在实例节点上接（与旧工厂同）。
 */
@ccclass("Card")
@executeInEditMode
export default class Card extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（Badge 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    Card.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return Card.prefab;
  }

  // ── 数据（编辑器可改） ──
  @property
  public step: number = 0;
  @property
  public label: string = "";
  @property
  public stateText: string = "";
  @property
  public activated: boolean = true;
  @property
  public selected: boolean = false;

  // ── 绘制规格（token 缺省；apply 时被成长线 spec 覆写） ──
  @property
  public fill: Color = T.surface.input.clone();
  @property
  public fillSelected: Color = T.line[1].clone();
  @property
  public borderColor: Color = T.line[1].clone();
  @property
  public borderSelected: Color = T.gold[3].clone();
  @property
  public selectedColor: Color = T.gold[4].clone();
  @property
  public activeColor: Color = T.jade.clone();
  @property
  public lockedColor: Color = T.text[4].clone();
  @property
  public stepRing: Color = T.line[2].clone();
  @property
  public stepFill: Color = T.surface[3].clone();
  @property
  public stepText: Color = T.text[3].clone();
  @property
  public stepFillSelected: Color = T.gold[3].clone();
  @property
  public stepTextSelected: Color = T.text.onGold.clone();
  @property
  public radius: number = T.radius.r2;
  @property
  public stepSize: number = 26;
  @property
  public stepFontSize: number = T.fontSize.f11;
  @property
  public cardFontSize: number = T.fontSize.f13;
  @property
  public stateFontSize: number = T.fontSize.f11;
  @property
  public borderWidth: number = 1;

  // ── 子件（@property 直接引用） ──
  @property({ type: Graphics })
  public bgGfx: Graphics | null = null;
  @property({ type: Node })
  public stepNode: Node | null = null;
  @property({ type: Node })
  public stepLabelNode: Node | null = null;
  /** `stepLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get stepLabel(): Label | null {
    return this.stepLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** `nameLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public stateLabelNode: Node | null = null;
  /** `stateLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get stateLabel(): Label | null {
    return this.stateLabelNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    this.repaint();
  }

  /** 套用外部 spec + 三态数据（配置是唯一来源，覆写 prefab 的 token 缺省后重画） */
  public apply(spec: CardSpec, step: number, label: string, stateText: string, activated: boolean, selected: boolean) {
    this.radius = spec.radius;
    this.stepSize = spec.stepSize;
    this.stepFontSize = spec.stepFontSize;
    this.cardFontSize = spec.cardFontSize;
    this.stateFontSize = spec.stateFontSize;
    this.fill = spec.fill;
    this.fillSelected = spec.fillSelected;
    this.borderColor = spec.borderColor;
    this.borderSelected = spec.borderSelected;
    this.selectedColor = spec.selectedColor;
    this.activeColor = spec.activeColor;
    this.lockedColor = spec.lockedColor;
    this.stepRing = spec.stepRing;
    this.stepFill = spec.stepFill;
    this.stepText = spec.stepText;
    this.stepFillSelected = spec.stepFillSelected;
    this.stepTextSelected = spec.stepTextSelected;
    this.borderWidth = spec.borderWidth ?? 1;
    this.step = step;
    this.label = label;
    this.stateText = stateText;
    this.activated = activated;
    this.selected = selected;
    const transform = this.getComponent(UITransform);
    transform?.setContentSize(spec.cardSize.width, spec.cardSize.height);
    this.repaint();
  }

  /** 只切状态重画（updateRankCard 用：step/label 不变，仅激活/选中/状态文案变） */
  public setState(activated: boolean, selected: boolean, stateText: string) {
    this.activated = activated;
    this.selected = selected;
    this.stateText = stateText;
    this.repaint();
  }

  /** 重画（与 paintGrowthCard 逐行一致） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const cardSize = transform.contentSize;
    // 底 + 边：先填半透明底、再压 1px 边（半透明主体盖不住外框色）
    if (this.bgGfx) {
      this.bgGfx.clear();
      this.bgGfx.fillColor = this.selected ? this.fillSelected : this.fill;
      this.bgGfx.roundRect(-cardSize.width / 2, -cardSize.height / 2, cardSize.width, cardSize.height, this.radius);
      this.bgGfx.fill();
      this.bgGfx.fillColor = this.selected ? this.borderSelected : this.borderColor;
      const halfW = cardSize.width / 2;
      const halfH = cardSize.height / 2;
      const w = this.selected ? this.borderWidth : 1;
      this.bgGfx.rect(-halfW, halfH - w, cardSize.width, w);
      this.bgGfx.rect(-halfW, -halfH, cardSize.width, w);
      this.bgGfx.rect(-halfW, -halfH + w, w, cardSize.height - w * 2);
      this.bgGfx.rect(halfW - w, -halfH + w, w, cardSize.height - w * 2);
      this.bgGfx.fill();
    }
    // 阶号圆徽：外圆填环色 → 内圆填底色
    const stepGfx = this.stepNode?.getComponent(Graphics);
    if (stepGfx) {
      stepGfx.clear();
      const r = this.stepSize / 2;
      stepGfx.fillColor = this.selected ? this.stepFillSelected : this.stepRing;
      stepGfx.circle(0, 0, r);
      stepGfx.fill();
      stepGfx.fillColor = this.selected ? this.stepFillSelected : this.stepFill;
      stepGfx.circle(0, 0, r - 1);
      stepGfx.fill();
    }
    if (this.stepLabel) {
      this.stepLabel.string = `${this.step}`;
      this.stepLabel.fontSize = this.stepFontSize;
      this.stepLabel.color = this.selected ? this.stepTextSelected : this.stepText;
    }
    if (this.nameLabel) {
      this.nameLabel.string = this.label;
      this.nameLabel.fontSize = this.cardFontSize;
      this.nameLabel.color = this.selected ? this.selectedColor : this.activated ? Color.WHITE : this.lockedColor;
    }
    if (this.stateLabel) {
      this.stateLabel.string = this.stateText;
      this.stateLabel.fontSize = this.stateFontSize;
      this.stateLabel.color = this.activated ? this.activeColor : this.lockedColor;
    }
    const opacity = this.node.getComponent(UIOpacity) ?? this.node.addComponent(UIOpacity);
    opacity.opacity = this.activated || this.selected ? 255 : 153;
  }
}
