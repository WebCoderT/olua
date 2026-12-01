import { _decorator, Color, Component, Label, Node, Size } from "cc";
import { drawVectorIcon } from "../../helpers/VectorIcon";
import { icons } from "../../../configs/layout/icons";
import { T } from "../../../configs/layout/tokens";
import UiHelper from "../../helpers/UiHelper";

const { ccclass, property } = _decorator;

/**
 * 「按钮下提示行」组件（#1689 组件库批次四）
 *
 * 骨架本体是 `ui/prefabs/lib/ShowLine.prefab`：root（本组件 + UITransform）+ 底板 GlassPanel +
 * 金勾槽位 + `TextLabel` 实例。
 *
 * 为什么需要它：四个成长窗（战魂 / 称号 / 军衔 / 总览）的提示行是**同一块** —— 224×44 的
 * 深底框 + 左侧金勾 + 一行灰字，各窗各抄一遍「槽位 + Graphics + Label」，改一处漏三处。
 *
 * 两个只在运行时才成立的事实（烘不进 prefab）：
 * - **金勾是 Graphics 现画的**（绘制指令不进 prefab，见 `RoundRect` 那类坑）→ `onLoad` 补画；
 * - **文案由各窗 layout 给**（`layout.showline.text`）→ `setText()` 写。
 *
 * `executeInEditMode` 不用开：编辑器里没有金勾是有意的（真实界面由运行时画）。
 */
@ccclass("ShowLine")
export default class ShowLine extends Component {
  /** 左侧金勾槽位（Graphics 现画，几何取 `checkSize`） */
  @property({ type: Node })
  public checkNode: Node | null = null;
  /** 文字（`TextLabel.prefab` 实例根节点，Label 现取） */
  @property({ type: Node })
  public textNode: Node | null = null;
  /** 金勾边长（= `growthShowline.checkSize`，生成器烘进 prefab） */
  @property
  public checkSize = 15;
  /** 金勾颜色（= `growthShowline.checkColor`，生成器烘进 prefab） */
  @property({ type: Color })
  public checkColor = T.gold[3];

  /** 文字的 Label（#1676：嵌套实例里的组件引用不到，只能存节点现取） */
  public get label(): Label | null {
    return this.textNode?.getComponent(Label) ?? null;
  }

  /** 写文案（各窗 layout.showline.text / 军衔切换时按选中阶数换） */
  public setText(text: string): void {
    const label = this.label;
    if (label) label.string = text;
  }

  protected onLoad(): void {
    // 金勾：绘制指令不进 prefab，打开窗时现画（与旧 createGrowthShowline 同尺寸同色）
    if (this.checkNode) {
      drawVectorIcon(this.checkNode, icons.growthCheck, new Size(this.checkSize, this.checkSize), this.checkColor, 1.7);
    }
    this.getComponentsInChildren(Label).forEach((label) => UiHelper.applyDefaultFont(label));
  }
}
