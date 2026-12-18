import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 引导气泡底板的 View（#2283）
 *
 * 圆角底板与金边由 `gen-common-control-baked.cjs` 合成静态 PNG 烘在 `GuideOverlay.prefab` 里；
 * 不再在运行时按 UITransform 重画（Graphics 指令不进 prefab 的旧口径已作废）。
 * 这里只做完整性 fail-fast，文案 / 位置由 GuideOverlay 管。
 */
@ccclass("GuideBubbleBg")
export default class GuideBubbleBg extends Component {
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  public isComplete(): boolean {
    return this.bakedNodes.length >= 1 && this.bakedNodes.every(Boolean);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[guide-bubble] 缺烘焙静态气泡底板（bakedNodes）—— 请重跑 gen-common-control-baked.cjs（#2283 fail-fast）");
  }
}
