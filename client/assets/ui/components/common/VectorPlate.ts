import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 弹窗矢量底板的 View（#2283）
 *
 * 底板、渐变亮带、内侧高光、三角铆钉与小拖尾点已由生成器合成一张 PNG 烘进 prefab；
 * 组件只做完整性 fail-fast。尺寸变化应在 prefab /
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
    if (!this.isComplete()) throw new Error("[vector-plate] prefab 缺静态烘焙底板（bakedNodes）—— 手动补齐静态节点（#2316 fail-fast）");
  }
}
