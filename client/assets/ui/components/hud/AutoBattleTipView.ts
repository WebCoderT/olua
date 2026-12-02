import { _decorator, Color, Component, Label, Node } from "cc";
import { tipsLayout } from "../../../configs/hudLayout";
import FillCircle from "../common/FillCircle";
import GlassPanel from "../common/GlassPanel";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 「自动战斗中 / 自动寻路中」提示胶囊的固定外观（#1632 批 1）
 *
 * 结构只有一份在 `ui/prefabs/hud/AutoBattleTip.prefab`：
 * 根（本组件）+ 底板 `TipPlate`（GlassPanel）+ 光晕 `TipDotGlow`（FillCircle，大圆低透明）
 * + 状态点 `TipDot`（FillCircle）+ 文字 `Label`。
 *
 * 两条提示（战斗 = 金 / 寻路 = 灰）共用这一份 prefab，运行时由 `AutoBattleTips` 实例化两份、
 * 分别 `setText` + `setAccent`：文字与强调色的差异在调用处，版式在 prefab。互斥显隐仍由控制器管。
 */
@ccclass("AutoBattleTipView")
@executeInEditMode
export default class AutoBattleTipView extends Component {
  /** 胶囊底板节点（#1795：GlassPanel 实例，组件从节点上取） */
  @property({ type: Node })
  public plateNode: Node | null = null;
  /** 底板 GlassPanel 组件（边框色 = 强调色） */
  public get plate(): GlassPanel | null {
    return this.plateNode?.getComponent(GlassPanel) ?? null;
  }
  /** 状态点外圈光晕节点（#1795：FillCircle 实例，组件从节点上取） */
  @property({ type: Node })
  public dotGlowNode: Node | null = null;
  /** 状态点外圈光晕组件（Graphics 无模糊，用大圆低透明近似 box-shadow） */
  public get dotGlow(): FillCircle | null {
    return this.dotGlowNode?.getComponent(FillCircle) ?? null;
  }
  /** 状态点节点（#1795：FillCircle 实例，组件从节点上取） */
  @property({ type: Node })
  public dotNode: Node | null = null;
  /** 状态点组件 */
  public get dot(): FillCircle | null {
    return this.dotNode?.getComponent(FillCircle) ?? null;
  }
  /** 状态文字 */
  @property({ type: Node })
  public labelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get label(): Label | null {
    return this.labelNode?.getComponent(Label) ?? null;
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.plate && this.dotGlow && this.dot && this.label);
  }

  /** 状态文字（调用处从 configs/texts 取，代码里不写中文） */
  public setText(text: string): void {
    if (this.label) this.label.string = text;
  }

  /** 强调色：底板描边 + 状态点 + 文字同一色（战斗 = 金、寻路 = 灰） */
  public setAccent(accent: Color): void {
    if (!this.isComplete()) return;
    const plate = this.plate!;
    plate.border = accent;
    plate.repaint();
    this.label!.color = accent;
    this.dot!.fillColor = accent;
    this.dot!.repaint();
    const glow = this.dotGlow!;
    glow.fillColor = new Color(accent.r, accent.g, accent.b, tipsLayout.autoTipDotGlowAlpha);
    glow.repaint();
  }
}
