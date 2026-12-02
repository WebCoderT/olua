import { _decorator, Color, Component, Label, Node } from "cc";
import FillCircle from "./FillCircle";
const { ccclass, property } = _decorator;

/**
 * 角色卡（选角页滚动网格的单元格）：壳与两态全在 `ui/prefabs/dialogs/RoleCard.prefab`
 *（gen-role-card-prefab.cjs 生成），本组件只当**数据接口** —— RoleSelector 每次按服务端
 * 角色列表实例化一份 prefab，调这里的 setter 喂数据，不拼任何静态节点。
 *
 * 结构（prefab 里的子节点，@property(Node) 接线）：
 * - `plate_normal` / `plate_selected`：底板两态（未选中暗褐+弱金线 / 选中金边+淡金罩），
 *   两枚 GlassPanel 实例叠放，`setSelected` 切 active —— 运行时不再清 Graphics 重画；
 * - `shine`：上半亮带（两态共用，画在两枚底板之上、预览之下）；
 * - `preview`：立绘缩略槽（帧动画是数据驱动内容，RoleSelector 运行时往里挂）；
 * - `name_label` / `class_dot` / `class_label` / `level_label`：底部信息区；
 * - `badge`：「已选择」金底角标（缺省隐藏，随选中态点亮）；
 * - `delete_button`：管理模式删除按钮（ToneButton 实例，缺省隐藏，模式开关只切 active）。
 */
@ccclass("RoleCard")
export default class RoleCard extends Component {
  /** 立绘缩略槽（帧动画挂这里） */
  @property({ type: Node })
  previewSlotNode: Node | null = null;
  /** 未选中底板（暗褐 + 弱金线） */
  @property({ type: Node })
  plateNormalNode: Node | null = null;
  /** 选中底板（金边 + 淡金罩），与 normal 互斥显隐 */
  @property({ type: Node })
  plateSelectedNode: Node | null = null;
  /** 角色名（左对齐） */
  @property({ type: Node })
  nameLabelNode: Node | null = null;
  /** 职业色点（FillCircle，颜色按职业现给） */
  @property({ type: Node })
  classDotNode: Node | null = null;
  /** 职业名 */
  @property({ type: Node })
  classLabelNode: Node | null = null;
  /** 「Lv.n」（右对齐） */
  @property({ type: Node })
  levelLabelNode: Node | null = null;
  /** 「已选择」金底角标（缺省隐藏） */
  @property({ type: Node })
  badgeNode: Node | null = null;
  /** 管理模式删除按钮（ToneButton 实例，缺省隐藏） */
  @property({ type: Node })
  deleteButtonNode: Node | null = null;

  private get nameLabel(): Label | null { return this.nameLabelNode?.getComponent(Label) ?? null; }
  private get classLabel(): Label | null { return this.classLabelNode?.getComponent(Label) ?? null; }
  private get levelLabel(): Label | null { return this.levelLabelNode?.getComponent(Label) ?? null; }

  /** 立绘缩略槽（RoleSelector 往里挂 GameUiHelper.createRolePreview 的产物） */
  get previewSlot(): Node | null { return this.previewSlotNode; }

  /** 删除按钮节点（RoleSelector 绑点击用；点击要 stopPropagation 免得连带选中整卡） */
  get deleteButton(): Node | null { return this.deleteButtonNode; }

  /** 角色名 */
  public setName(value: string): void {
    if (this.nameLabel) this.nameLabel.string = value;
  }

  /** 职业名 */
  public setClassName(value: string): void {
    if (this.classLabel) this.classLabel.string = value;
  }

  /** 「Lv.n」 */
  public setLevel(value: string): void {
    if (this.levelLabel) this.levelLabel.string = value;
  }

  /** 职业色点（FillCircle 的颜色不触发重画，设完手动 repaint） */
  public setDotColor(color: Color): void {
    const dot = this.classDotNode?.getComponent(FillCircle) ?? null;
    if (!dot) return;
    dot.fillColor = color;
    dot.repaint();
  }

  /** 选中两态：底板切换 + 角标点亮 */
  public setSelected(selected: boolean): void {
    if (this.plateNormalNode) this.plateNormalNode.active = !selected;
    if (this.plateSelectedNode) this.plateSelectedNode.active = selected;
    if (this.badgeNode) this.badgeNode.active = selected;
  }

  /** 管理模式删除按钮显隐 */
  public setDeleteVisible(visible: boolean): void {
    if (this.deleteButtonNode) this.deleteButtonNode.active = visible;
  }
}
