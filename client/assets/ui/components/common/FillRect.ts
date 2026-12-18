import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 满色矩形填充的 View（#2283）
 *
 * 44×1 金线 / 分隔线这类**静态矩形**已经烘成 `cc.Sprite` 静态子件（形状 PNG + `_color`），
 * 见 `client/tools/gen-common-control-baked.cjs`。这里只做完整性 fail-fast：缺烘焙件直接抛错，
 * 不再运行时 `addComponent(Graphics)` / `rect + fill`。
 */
@ccclass("FillRect")
export default class FillRect extends Component {
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  public isComplete(): boolean {
    return this.bakedNodes.length >= 1 && this.bakedNodes.every(Boolean);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[fill-rect] 缺烘焙静态矩形（bakedNodes）—— 请重跑 gen-common-control-baked.cjs（#2283 fail-fast）");
  }
}
