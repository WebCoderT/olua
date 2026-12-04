import { _decorator, Color, Component, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/hudLayout";
import { drawVectorIcon, VectorIconShape } from "../../helpers/VectorIcon";
import GlassPanel from "../common/GlassPanel";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 底栏功能入口按钮的固定外观（#1632 批 2）
 *
 * 结构只有一份在 `ui/prefabs/hud/BottomNavButton.prefab`：
 * 根（本组件）+ 底板 `NavPlate`（GlassPanel）+ 图标槽 `NavIcon` + 名称 `Label` + 快捷键 `ShortcutKey`。
 * 七个入口（角色 / 背包 / 好友 / 队伍 / 技能 / 商城 / 设置）共用这一份，图标形状与文案在调用处给。
 *
 * 底板走 `GlassPanel` 载体；图片是矢量描边（`navIconOf(key)`），没有组件载体 → 留槽位现画
 * （`executeInEditMode`：编辑器里也看得见）。未解锁 = 名称 / 图标置灰（#1359 的置灰语义）。
 */
@ccclass("BottomNavButtonView")
@executeInEditMode
export default class BottomNavButtonView extends Component {
  /** 底板节点（#1795：GlassPanel 实例，组件从节点上取） */
  @property({ type: Node })
  public plateNode: Node | null = null;
  /** 底板 GlassPanel 组件（发丝边玻璃块） */
  public get plate(): GlassPanel | null {
    return this.plateNode?.getComponent(GlassPanel) ?? null;
  }
  /** 图标槽（矢量图标现画在这里） */
  @property(Node)
  public icon: Node | null = null;
  /** 功能名（底栏那一行小字） */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }
  /** 快捷键字样（右上角） */
  @property({ type: Node })
  public keyLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get keyLabel(): Label | null {
    return this.keyLabelNode?.getComponent(Label) ?? null;
  }
  /** 解锁态名称色 */
  @property(Color)
  public idleColor: Color = T.text[2].clone();
  /** 未解锁名称色 */
  @property(Color)
  public lockedColor: Color = T.text[3].clone();
  /** 解锁态图标色 */
  @property(Color)
  public iconIdle: Color = T.gold[3].clone();
  /** 未解锁图标色 */
  @property(Color)
  public iconLocked: Color = T.text[4].clone();

  protected onLoad() {
    // 编辑器里按「解锁」态起手（prefab 是通用样式，谁用谁改）
    this.setLocked(false, { paths: [] });
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.plate && this.icon && this.label && this.keyLabel);
  }

  /** 名称文案（configs/bottomNav 的 label） */
  public setLabel(text: string): void {
    if (this.label) this.label.string = text;
  }

  /** 快捷键字样（ESC / B / K…；空串就是没有） */
  public setShortcutKey(text: string): void {
    if (this.keyLabel) this.keyLabel.string = text;
  }

  /** 解锁态：名称与图标换色 + 按入口 key 画图标（图标尺寸 = prefab 里图标槽节点尺寸） */
  public setLocked(locked: boolean, shape: VectorIconShape): void {
    if (!this.isComplete()) return;
    this.label!.color = locked ? this.lockedColor : this.idleColor;
    const size = this.icon!.getComponent(UITransform)?.contentSize;
    if (!size || size.width <= 0) return;
    // 描边宽 2 是底栏导航图标的笔画参数（Graphics 绘制指令不进 prefab，#1572）
    drawVectorIcon(this.icon!, shape, size, locked ? this.iconLocked : this.iconIdle, 2);
  }
}
