import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 弹窗矢量底板的 View（#2283）
 *
 * 底板、渐变亮带、内侧高光、三角铆钉与小拖尾点已由生成器合成一张 PNG 烘进 prefab；
 * 组件不再按 UITransform 每帧重画，也不再 `addComponent(Graphics)`。尺寸变化应在 prefab /
 * 生成器里改并重烘 —— 这是 #2283 把「样式源头」收进 prefab 的目的。
 */
@ccclass("VectorPlate")
export default class VectorPlate extends Component {
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  public isComplete(): boolean {
    return this.bakedNodes.length >= 1 && this.bakedNodes.every(Boolean);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[vector-plate] 缺烘焙静态底板（bakedNodes）—— 请重跑 gen-common-control-baked.cjs（#2283 fail-fast）");
  }
}
