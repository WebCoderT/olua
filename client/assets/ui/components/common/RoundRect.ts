import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 圆角矩形底板的 View（#2283）
 *
 * 世界地图城卡 / 聚合卡 / 仓库格 / 拖拽高亮的填充与描边已合成一张 PNG 烘进 prefab，
 * 不再运行时 `roundRect + fill + stroke`（含 1px 描边实机不渲染的旧坑）。
 * 组件只做完整性 fail-fast；外观改在 prefab / 生成器里改。
 */
@ccclass("RoundRect")
export default class RoundRect extends Component {
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  public isComplete(): boolean {
    return this.bakedNodes.length >= 1 && this.bakedNodes.every(Boolean);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[round-rect] 缺烘焙静态圆角底板（bakedNodes）—— 请重跑 gen-common-control-baked.cjs（#2283 fail-fast）");
  }
}
