import { _decorator, Color, Component, Label, Node } from "cc";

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
      && !!this.plateNormalNode && !!this.plateSelectedNode;
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[role-card] prefab 缺文本 / 两态底板 / 烘焙职业色点（#2283 fail-fast）");
  }

  public setName(value: string): void { if (this.nameLabel) this.nameLabel.string = value; }
  public setClassName(value: string): void { if (this.classLabel) this.classLabel.string = value; }
  public setLevel(value: string): void { if (this.levelLabel) this.levelLabel.string = value; }

  /**
   * 职业色兼容入口（#2312）：用户已在 prefab 中删除职业色点，不再补回。
   * 保留方法只为兼容 RoleSelector 的调用，不再要求节点、也不写任何样式。
   */
  public setDotColor(_value: Color): void {
    // 色点已移除，本方法为空实现。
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
