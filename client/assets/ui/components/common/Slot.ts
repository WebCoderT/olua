import { _decorator, Component, Node, Sprite } from "cc";

const { ccclass, property } = _decorator;

/**
 * 通用物品格的 View（#2283）
 *
 * `lib/Slot.prefab` 的图片底是正式外观（root 上的 `cc.Sprite`），编辑器换图即可；
 * 空态虚线框等几何由 prefab 静态件决定。本组件不再 `addComponent(Graphics)` / 重画底板，
 * 只保留数据位 `empty` 给 prefab 层用；缺图片底直接 fail-fast。
 */
@ccclass("Slot")
export default class Slot extends Component {
  @property public empty: boolean = false;
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];

  public isComplete(): boolean {
    return !!this.node.getComponent(Sprite);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[slot] 缺 prefab 图片底（cc.Sprite）—— 请确认 Slot.prefab 已接线（#2283 fail-fast）");
  }

  /** 切空态：几何由 prefab 预置的空态节点决定，这里只写数据位 */
  public setEmpty(empty: boolean): void {
    this.empty = !!empty;
  }
}
