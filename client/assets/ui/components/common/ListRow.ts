import { _decorator, Color, Component, Graphics, Label, Node, Prefab, Size, UITransform } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/** 行绘制规格（对应 QuestDialog 内联 layout 的 row；字段与 QuestDialog.createRow 一致） */
export interface RowSpec {
  size: Size;
  fill: Color;
  border: Color;
  radius: number;
  readyFill: Color;
  readyBorder: Color;
  nameFontSize: number;
  textFontSize: number;
  nameColor: Color;
  metaColor: Color;
  readyColor: Color;
  /** 可交付行奖励列配色（静态三行里第 3 行的玉色） */
  readyRewardColor?: Color;
  rewardFontSize?: number;
  rewardColor?: Color;
  nameX?: number;
  nameY?: number;
  metaX?: number;
  metaY?: number;
  rewardX?: number;
  rewardSize?: Size;
  nameSize?: Size;
  metaSize?: Size;
}

/**
 * 通用列表行（#1436 组件库批次二，QuestDialog.createRow / 设计稿 `.row` 的组件化）
 *
 * 骨架本体是 `ui/prefabs/lib/ListRow.prefab`：root（本组件 + UITransform + Graphics）
 * + name / meta / reward 三个 Label。**只负责底板 + 三列文字**：
 * - 底板：圆角填充 + 1px 边，ready（可交付）态换 jade 描边 + 淡染底（与旧工厂逐行一致）；
 * - 名称（左上）/ meta（左下，可交付换 readyColor）/ reward（右两行，经验+绑元，右对齐）。
 *
 * **动作区（接取/交付按钮、进行中角标）不进 prefab**：它们是按钮 + 回调，按任务动态挂，
 * 仍由 QuestDialog.createRow 在实例上 addChild（reward 文案也由调用方算好后传入）。
 * prefab 的 @property 是 token 缺省；运行时 createRow 把 QuestDialog 内联 layout 的 row 通过 apply 覆写。
 */
@ccclass("ListRow")
@executeInEditMode
export default class ListRow extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（Badge 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    ListRow.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return ListRow.prefab;
  }

  // ── 数据（编辑器可改） ──
  @property
  public ready: boolean = false;
  @property
  public nameText: string = "";
  @property
  public metaText: string = "";
  @property
  public rewardText: string = "";

  // ── 绘制规格（缺省值 = QuestDialog.prefab 下方三行静态样例；apply 时仍由调用方覆写） ──
  @property
  public fill: Color = new Color(34, 26, 17);
  @property
  public border: Color = new Color(110, 82, 40);
  @property
  public readyFill: Color = new Color(111, 191, 142, 26);
  @property
  public readyBorder: Color = new Color(111, 191, 142, 115);
  @property
  public nameColor: Color = new Color(237, 226, 204);
  @property
  public metaColor: Color = new Color(237, 226, 204);
  @property
  public readyColor: Color = new Color(111, 191, 142);
  @property
  public rewardColor: Color = new Color(232, 200, 135);
  @property
  public readyRewardColor: Color = new Color(111, 191, 142);
  @property
  public radius: number = 6;
  @property
  public nameFontSize: number = T.fontSize.f14;
  @property
  public textFontSize: number = T.fontSize.f11;
  @property
  public rewardFontSize: number = T.fontSize.f12;

  // ── 列几何（缺省值 = 静态三行；左缘 -207、奖励右缘 186 避开行内按钮） ──
  @property
  public nameX: number = -57;
  @property
  public nameY: number = 16;
  @property
  public metaX: number = -57;
  @property
  public metaY: number = -14;
  @property
  public rewardX: number = 121;
  @property
  public nameWidth: number = 300;
  @property
  public metaWidth: number = 300;
  @property
  public rewardWidth: number = 130;
  @property
  public rewardHeight: number = 34;

  // ── 子件 ──
  @property({ type: Node })
  public nameLabelNode: Node | null = null;
  /** `nameLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get nameLabel(): Label | null {
    return this.nameLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public metaLabelNode: Node | null = null;
  /** `metaLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get metaLabel(): Label | null {
    return this.metaLabelNode?.getComponent(Label) ?? null;
  }
  @property({ type: Node })
  public rewardLabelNode: Node | null = null;
  /** `rewardLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get rewardLabel(): Label | null {
    return this.rewardLabelNode?.getComponent(Label) ?? null;
  }

  /**
   * 节点重新激活时重画（#2204）：Graphics 在原生 JSB 下 active=false→true 只换材质、不补几何，
   * 缓存复用弹窗（retainDialogOnClose）重开后底板/描边会整块消失。onLoad + 尺寸变化 update 都不覆盖
   * 这条路径，这里补一次幂等 repaint（clear + 重画，与首次同口径）。
   */
  protected onEnable() {
    this.repaint();
  }

  protected onLoad() {
    this.repaint();
  }

  /** 套用外部 spec + 行数据（配置是唯一来源） */
  public apply(spec: RowSpec, nameText: string, metaText: string, rewardText: string, ready: boolean, metaColor?: Color) {
    this.fill = spec.fill;
    this.border = spec.border;
    this.radius = spec.radius;
    this.readyFill = spec.readyFill;
    this.readyBorder = spec.readyBorder;
    this.nameFontSize = spec.nameFontSize;
    this.textFontSize = spec.textFontSize;
    this.nameColor = spec.nameColor;
    this.metaColor = spec.metaColor;
    this.readyColor = spec.readyColor;
    if (spec.rewardFontSize !== undefined) this.rewardFontSize = spec.rewardFontSize;
    if (spec.rewardColor) this.rewardColor = spec.rewardColor;
    if (spec.readyRewardColor) this.readyRewardColor = spec.readyRewardColor;
    if (spec.nameX !== undefined) this.nameX = spec.nameX;
    if (spec.nameY !== undefined) this.nameY = spec.nameY;
    if (spec.metaX !== undefined) this.metaX = spec.metaX;
    if (spec.metaY !== undefined) this.metaY = spec.metaY;
    if (spec.rewardX !== undefined) this.rewardX = spec.rewardX;
    if (spec.nameSize) this.nameWidth = spec.nameSize.width;
    if (spec.metaSize) this.metaWidth = spec.metaSize.width;
    if (spec.rewardSize) { this.rewardWidth = spec.rewardSize.width; this.rewardHeight = spec.rewardSize.height; }
    this.nameText = nameText;
    this.metaText = metaText;
    this.rewardText = rewardText;
    this.ready = ready;
    this.repaint();
    if (this.metaLabel) this.metaLabel.color = metaColor ?? (this.ready ? this.readyColor : this.metaColor);
  }

  /** 重画（与 QuestDialog.createRow 的底板 + 文字逐行一致） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    const graphics = this.node.getComponent(Graphics);
    if (!transform || !graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    // 底板：先铺外框色 → 内缩填主体（paintRoundedPanel 同款；行底色不透明，可走这条）
    graphics.clear();
    graphics.fillColor = this.ready ? this.readyBorder : this.border;
    graphics.roundRect(-width / 2, -height / 2, width, height, this.radius);
    graphics.fill();
    graphics.fillColor = this.ready ? this.readyFill : this.fill;
    graphics.roundRect(-width / 2 + 1, -height / 2 + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
    graphics.fill();
    if (this.nameLabel) {
      this.nameLabel.string = this.nameText;
      this.nameLabel.color = this.nameColor;
      this.nameLabel.fontSize = this.nameFontSize;
      this.nameLabel.node.setPosition(this.nameX, this.nameY);
      this.nameLabel.node.getComponent(UITransform)?.setContentSize(this.nameWidth, 20);
    }
    if (this.metaLabel) {
      this.metaLabel.string = this.metaText;
      this.metaLabel.color = this.ready ? this.readyColor : this.metaColor;
      this.metaLabel.fontSize = this.textFontSize;
      this.metaLabel.node.setPosition(this.metaX, this.metaY);
      this.metaLabel.node.getComponent(UITransform)?.setContentSize(this.metaWidth, 18);
    }
    if (this.rewardLabel) {
      this.rewardLabel.string = this.rewardText;
      this.rewardLabel.color = this.ready ? this.readyRewardColor : this.rewardColor;
      this.rewardLabel.fontSize = this.rewardFontSize;
      this.rewardLabel.node.setPosition(this.rewardX, 0);
      this.rewardLabel.node.getComponent(UITransform)?.setContentSize(this.rewardWidth, this.rewardHeight);
      this.rewardLabel.node.active = this.rewardText.length > 0;
    }
  }
}
