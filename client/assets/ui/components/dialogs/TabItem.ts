import { _decorator, Component, Label, Node } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";
import Dot from "../common/Dot";

const { ccclass, property, executeInEditMode } = _decorator;
/**
 * 页签条的单颗页签按钮（#1422 组件库批次一，TabStrip 的项零件）
 *
 * 各窗 prefab 用 `b.tabItem()` 烘同类结构（本组件 + 两态静态底板 + 两态 TextLabel）。
 * **全部静态外观**（选中 / 未选中的底色、字色、边框色、圆角、字号、图片底的两档 tint）
 * 由 `gen-dialog-static-visual.cjs` 烘进 prefab（#2300）；本组件只做四件事：
 * 写两态动态文案、切两态 active、写红点、绑点击。编辑器里改 prefab 即全部页签生效。
 *
 * 摆位与点击接线归 TabStrip.build()（prefab 实例摆位 / 接回调 / 点击音），
 * 本组件对「自己是第几颗、被谁用」零假设。
 */
@ccclass("TabItem")
@executeInEditMode
export default class TabItem extends Component {
  /** 选中态静态底（prefab 烘好，运行时只切 active） */
  @property({ type: Node })
  public bakedActiveNode: Node | null = null;
  /** 未选中态静态底（prefab 烘好，运行时只切 active） */
  @property({ type: Node })
  public bakedIdleNode: Node | null = null;
  /** 未选中态文字（颜色 / 字号烘在 prefab 实例 override） */
  @property({ type: Node })
  public bakedIdleLabelNode: Node | null = null;
  /** 选中态文字（颜色 / 字号烘在 prefab 实例 override） */
  @property({ type: Node })
  public bakedActiveLabelNode: Node | null = null;
  /** 兼容旧调用方：返回当前可见的那枚 Label */
  public get label(): Label | null {
    return this.active
      ? this.bakedActiveLabelNode?.getComponent(Label) ?? null
      : this.bakedIdleLabelNode?.getComponent(Label) ?? null;
  }
  /** 未读红点子件（#1681：`Dot.prefab` 实例根节点，Dot 见 getter） */
  @property({ type: Node })
  public dotNode: Node | null = null;
  public get dot(): Dot | null {
    return this.dotNode?.getComponent(Dot) ?? null;
  }

  /** 当前选中态（setActive 写，两态节点切换） */
  private active = false;

  /** 写文案（TabStrip.setup 调；两态各自一份 Label，都要写） */
  public setText(text: string) {
    const idle = this.bakedIdleLabelNode?.getComponent(Label);
    const active = this.bakedActiveLabelNode?.getComponent(Label);
    if (idle) idle.string = text;
    if (active) active.string = text;
  }

  /** 写右上角未读红点（#1681） */
  public setDot(text: string | null) {
    const dot = this.dot;
    if (!dot) return;
    dot.setText(text);
    dot.setVisible(!!text);
  }

  /** 切选中态（TabStrip.paint 调；只切 active，不改样式） */
  public setActive(active: boolean) {
    this.active = active;
    if (this.bakedActiveNode) this.bakedActiveNode.active = active;
    if (this.bakedIdleNode) this.bakedIdleNode.active = !active;
    if (this.bakedActiveLabelNode) this.bakedActiveLabelNode.active = active;
    if (this.bakedIdleLabelNode) this.bakedIdleLabelNode.active = !active;
  }

  /** 绑点击（#1586：prefab 里的页签 / 分类按钮没有 TabStrip 替它登记鼠标通道） */
  public onTap(handler: () => void, target?: unknown): void {
    blockClickThrough(this.node);
    this.node.on(Node.EventType.TOUCH_END, handler, target);
  }
}
