import { _decorator, Color, Component, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/hudLayout";
import { icons } from "../../../configs/icons";
import { drawVectorIcon } from "../../helpers/VectorIcon";
import GlassPanel from "../common/GlassPanel";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 自动挂机开关按钮的固定外观（#1632 批 1）
 *
 * 结构只有一份在 `ui/prefabs/hud/AutoFightButton.prefab`：
 * 根（本组件）+ 外圈 `AutoFightRing`（GlassPanel，常态隐藏）+ 底板 `AutoFightPlate`（GlassPanel）
 * + 图标槽 `AutoFightIcon` + 文字 `Label`。
 *
 * 底板 / 外圈走 `GlassPanel` 组件载体（Graphics 现画的东西不进 prefab，见 #1572 教训）；
 * 刀剑图标是**矢量描边**、没有组件载体 —— 留一个同尺寸空槽位，在本组件里用
 * `drawVectorIcon` 画（`executeInEditMode`：编辑器里打开 prefab 也看得到那把刀）。
 * 文字在 prefab 的子节点里，改版式直接改 prefab。
 *
 * 只管「长什么样」：点击与挂机状态同步在门面 `AutoFightButton` 里。
 */
@ccclass("AutoFightButtonView")
@executeInEditMode
export default class AutoFightButtonView extends Component {
  /** 底板节点（#1795：GlassPanel 实例，组件从节点上取） */
  @property({ type: Node })
  public plateNode: Node | null = null;
  /** 底板 GlassPanel 组件（边框色随开关切换） */
  public get plate(): GlassPanel | null {
    return this.plateNode?.getComponent(GlassPanel) ?? null;
  }
  /** 开启态外圈（比底板四周各大 1px，常态隐藏） */
  @property(Node)
  public ring: Node | null = null;
  /** 「挂机」文字 */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }
  /** 图标槽位（矢量刀剑现画在这里） */
  @property(Node)
  public icon: Node | null = null;
  /** 开启态边框（稿 `.auto.on` 的 rgba(217,162,39,.7)；真相源是 prefab 里序列化的同名属性，此处只是缺省兜底） */
  @property(Color)
  public onBorder: Color = new Color(T.amber.r, T.amber.g, T.amber.b, 178);
  /** 开启态字色 / 图标色（稿 #F3DEA6 ≈ gold-5；真相源是 prefab） */
  @property(Color)
  public onColor: Color = T.gold[5].clone();
  /** 关闭态边框（发丝边） */
  @property(Color)
  public offBorder: Color = T.line[2].clone();
  /** 关闭态字色 / 图标色 */
  @property(Color)
  public offColor: Color = T.text[2].clone();

  protected onLoad() {
    // 编辑器里按「关」态起手，与运行时未开挂机的初值一致
    this.setEnabled(false);
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.plate && this.ring && this.label && this.icon);
  }

  /** 按挂机状态切换外观：开 = 金边 + 金图标 / 文字 + 亮出外圈；关 = 发丝边 + 暗字 */
  public setEnabled(enabled: boolean): void {
    if (!this.isComplete()) return;
    const plate = this.plate!;
    plate.border = enabled ? this.onBorder : this.offBorder;
    plate.repaint();
    this.ring!.active = enabled;
    this.label!.color = enabled ? this.onColor : this.offColor;
    this.paintIcon(enabled ? this.onColor : this.offColor);
  }

  /** 图标颜色随状态重画（矢量图标没有可序列化的载体，只能现画）；尺寸 = prefab 里图标槽节点尺寸 */
  private paintIcon(color: Color) {
    const icon = this.icon;
    if (!icon) return;
    const size = icon.getComponent(UITransform)?.contentSize;
    if (!size || size.width <= 0) return;
    // 描边宽 1.7 是稿 `.auto svg` 的笔画参数（Graphics 绘制指令不进 prefab，#1572）
    drawVectorIcon(icon, icons.autoFight, size, color, 1.7);
  }
}
