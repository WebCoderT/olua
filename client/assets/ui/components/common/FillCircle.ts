import { _decorator, Color, Component, Node, Sprite } from "cc";
import { setTint } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 满色圆点的 View（#2283）
 *
 * 圆形的尺寸 / 底色已经烘成 prefab 里的 `cc.Sprite` 静态子件（形状 PNG + `_color`），
 * 圆形几何由 prefab 决定。`setColor()` 只服务数据驱动的职业 / 状态点色：
 * 颜色由调用方按服务端数据给出，只给已有静态图片着数据色，不建节点、不重画几何。
 */
@ccclass("FillCircle")
export default class FillCircle extends Component {
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  public isComplete(): boolean {
    return this.bakedNodes.length >= 1 && this.bakedNodes.every(Boolean);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[fill-circle] 缺烘焙静态圆点（bakedNodes）—— 请重跑 gen-common-control-baked.cjs（#2283 fail-fast）");
  }

  /** 按职业 / 状态数据给已烘静态图片着色 */
  public setColor(value: Color): void {
    if (!this.isComplete()) throw new Error("[fill-circle] 缺烘焙静态圆点，不能着色（#2283 fail-fast）");
    const sprite = this.bakedNodes[0].getComponent(Sprite);
    if (!sprite) throw new Error("[fill-circle] 烘焙节点缺 cc.Sprite（#2283 fail-fast）");
    setTint(sprite, value);
  }
}
