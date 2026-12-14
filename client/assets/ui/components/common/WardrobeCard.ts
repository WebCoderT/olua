import { _decorator, Color, Component, Graphics, Label, Node, UITransform, UIOpacity } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 总览左栏卡片（称号总览 / 战魂总览共用）
 *
 * 与升级卡 `Card` 的差异：右侧徽标不是纯文字状态，而是
 * 佩戴 pill / 生效 pill / 已获得圆点三种形态。三种形态**全部烘在 prefab 里**
 * （`lib/WardrobeCard.prefab`），运行时按数据只切节点 active —— 不在 TS 里画、
 * 不改颜色 / 字号 / 尺寸（#1810 用户硬规则）。
 *
 * 样式（底色 / 边色 / 名称色 / 阶号圆徽）由 prefab 的 @property + UITransform 决定；
 * `applyData()` 只写 step / 名称 / 徽标 / 拥有态 / 选中态这些数据。
 */
@ccclass("WardrobeCard")
@executeInEditMode
export default class WardrobeCard extends Component {
  // ── 数据（编辑器可改） ──
  /** 圆徽文字（支持「空」与序号，故用 string） */
  @property
  public stepText: string = "1";
  @property
  public label: string = "";
  /** 三种徽标：同时只有一枚 active（none = 全关） */
  @property
  public badge: "none" | "wear" | "effective" | "dot" = "none";
  @property
  public owned: boolean = true;
  @property
  public selected: boolean = false;
  /** 「不佩戴」空卡：名称走 noneColor、圆徽走 lockedColor */
  @property
  public none: boolean = false;

  // ── 绘制规格（token 缺省；prefab 实例可覆写） ──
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
  public ownedColor: Color = Color.WHITE.clone();
  @property
  public noneColor: Color = T.text[3].clone();
  @property
  public lockedColor: Color = T.text[4].clone();
  @property
  public stepRing: Color = T.line[2].clone();
  @property
  public stepFill: Color = T.surface[3].clone();
  @property
  public stepTextColor: Color = T.text[3].clone();
  @property
  public stepFillSelected: Color = T.gold[3].clone();
  @property
  public stepTextSelected: Color = T.text.onGold.clone();
  @property
  public radius: number = T.radius.r2;
  @property
  public stepSize: number = 26;
  @property
  public cardFontSize: number = T.fontSize.f13;
  @property
  public stepFontSize: number = T.fontSize.f11;

  // ── 子件 ──
  @property({ type: Graphics })
  public bgGfx: Graphics | null = null;
  @property({ type: Graphics })
  public stepGfx: Graphics | null = null;
  @property({ type: Node })
  public stepLabelNode: Node | null = null;
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** 三枚徽标节点，样式烘在 prefab，运行时只切 active */
  @property({ type: Node })
  public wearPillNode: Node | null = null;
  @property({ type: Node })
  public effectivePillNode: Node | null = null;
  @property({ type: Node })
  public dotNode: Node | null = null;

  /** stepLabel 的 Label（TextLabel 实例，Label 现取） */
  public get stepLabel(): Label | null {
    return this.stepLabelNode?.getComponent(Label) ?? null;
  }
  /** nameLabel 的 Label */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }

  protected onLoad() {
    this.repaint();
  }

  /** 只写业务数据：step / 名称 / 徽标 / 拥有态 / 选中态；不碰任何几何 / 颜色 / 字号 */
  public applyData(stepText: string, label: string, badge: "none" | "wear" | "effective" | "dot", owned: boolean, selected: boolean, none = false) {
    this.stepText = stepText;
    this.label = label;
    this.badge = badge;
    this.owned = owned;
    this.selected = selected;
    this.none = none;
    this.repaint();
  }

  /** 只切选中态（切卡片时走它，step / 名称 / 徽标不变） */
  public setSelected(selected: boolean) {
    this.selected = selected;
    this.repaint();
  }

  /** 重画（配色全部取 prefab 的 @property，不在代码里写常量颜色） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const size = transform.contentSize;
    // 背景：半透明底先填、再压 1px 边（与 Card.repaint 同款，半透明盖不住外框）
    if (this.bgGfx) {
      this.bgGfx.clear();
      this.bgGfx.fillColor = this.selected ? this.fillSelected : this.fill;
      this.bgGfx.roundRect(-size.width / 2, -size.height / 2, size.width, size.height, this.radius);
      this.bgGfx.fill();
      this.bgGfx.fillColor = this.selected ? this.borderSelected : this.borderColor;
      const w = 1;
      this.bgGfx.rect(-size.width / 2, size.height / 2 - w, size.width, w);
      this.bgGfx.rect(-size.width / 2, -size.height / 2, size.width, w);
      this.bgGfx.rect(-size.width / 2, -size.height / 2 + w, w, size.height - w * 2);
      this.bgGfx.rect(size.width / 2 - w, -size.height / 2 + w, w, size.height - w * 2);
      this.bgGfx.fill();
    }
    // 阶号圆徽：外环 → 内底（1px stroke 实机不渲染，两块填充拼）
    if (this.stepGfx) {
      this.stepGfx.clear();
      const r = this.stepSize / 2;
      this.stepGfx.fillColor = this.selected ? this.stepFillSelected : this.stepRing;
      this.stepGfx.circle(0, 0, r);
      this.stepGfx.fill();
      this.stepGfx.fillColor = this.selected ? this.stepFillSelected : this.stepFill;
      this.stepGfx.circle(0, 0, r - 1);
      this.stepGfx.fill();
    }
    if (this.stepLabel) {
      this.stepLabel.string = this.stepText;
      this.stepLabel.color = this.selected ? this.stepTextSelected : this.stepTextColor;
    }
    if (this.nameLabel) {
      this.nameLabel.string = this.label;
      this.nameLabel.color = this.selected ? this.selectedColor : this.none ? this.noneColor : this.owned ? this.ownedColor : this.lockedColor;
    }
    if (this.wearPillNode) this.wearPillNode.active = this.badge === "wear";
    if (this.effectivePillNode) this.effectivePillNode.active = this.badge === "effective";
    if (this.dotNode) this.dotNode.active = this.badge === "dot";
    // 未拥有压暗，选中项恒全亮
    const opacity = this.node.getComponent(UIOpacity) ?? this.node.addComponent(UIOpacity);
    opacity.opacity = this.owned || this.selected ? 255 : 153;
  }
}
