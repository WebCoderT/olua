import { _decorator, Color, Component, Label, Node, Sprite } from "cc";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 角色卡 View（#2283）
 *
 * `RoleCard.prefab` 里的两态底板（GlassPanel 的烘焙层）、角标、按钮、文字都是静态件；
 * 本组件只按服务端角色数据写文本、显隐、选中态。职业色点按职业数据给已烘静态图片着色。
 */
@ccclass("RoleCard")
export default class RoleCard extends Component {
  @property({ type: Node }) public previewSlotNode: Node | null = null;
  @property({ type: Node }) public plateNormalNode: Node | null = null;
  @property({ type: Node }) public plateSelectedNode: Node | null = null;
  @property({ type: Node }) public nameLabelNode: Node | null = null;
  @property({ type: Node }) public classDotNode: Node | null = null;
  @property({ type: Node }) public bakedDotNode: Node | null = null;
  @property({ type: Node }) public classLabelNode: Node | null = null;
  @property({ type: Node }) public levelLabelNode: Node | null = null;
  @property({ type: Node }) public badgeNode: Node | null = null;
  @property({ type: Node }) public deleteButtonNode: Node | null = null;

  private get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }
  private get classLabel(): Label | null { return this.classLabelNode?.getComponent(Label) ?? null; }
  private get levelLabel(): Label | null { return this.levelLabelNode?.getComponent(Label) ?? null; }

  get previewSlot(): Node | null { return this.previewSlotNode; }
  get deleteButton(): Node | null { return this.deleteButtonNode; }

  public isComplete(): boolean {
    return !!this.nameLabel && !!this.classLabel && !!this.levelLabel
      && !!this.plateNormalNode && !!this.plateSelectedNode && !!this.bakedDotNode;
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[role-card] prefab 缺文本 / 两态底板 / 烘焙职业色点（#2283 fail-fast）");
  }

  public setName(value: string): void { if (this.nameLabel) this.nameLabel.string = value; }
  public setClassName(value: string): void { if (this.classLabel) this.classLabel.string = value; }
  public setLevel(value: string): void { if (this.levelLabel) this.levelLabel.string = value; }

  /** 职业色来自 configs/social 的职业表，只给已烘圆点着数据色 */
  public setDotColor(value: Color): void {
    if (!this.isComplete()) throw new Error("[role-card] prefab 缺烘焙职业色点（#2283 fail-fast）");
    const sprite = this.bakedDotNode!.getComponent(Sprite);
    if (!sprite) throw new Error("[role-card] 烘焙职业色点缺 cc.Sprite（#2283 fail-fast）");
    setTint(sprite, value);
  }

  public setSelected(selected: boolean): void {
    if (!this.isComplete()) throw new Error("[role-card] prefab 两态底板不全（#2283 fail-fast）");
    this.plateNormalNode!.active = !selected;
    this.plateSelectedNode!.active = selected;
    if (this.badgeNode) this.badgeNode.active = selected;
  }

  public setDeleteVisible(visible: boolean): void {
    if (this.deleteButtonNode) this.deleteButtonNode.active = visible;
  }
}
