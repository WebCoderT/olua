import { _decorator, Component, isValid, Node, Prefab, Sprite } from "cc";
import { spawnFromPrefab } from "../../helpers/parts/view-bindings";

const { ccclass, property } = _decorator;

/**
 * 通用物品格的 View（#2283）
 *
 * `lib/Slot.prefab` 的图片底是正式外观（root 上的 `cc.Sprite`），编辑器换图即可；
 * 空态虚线框等几何由 prefab 静态件决定；组件只保留数据位 `empty`，缺图片底直接 fail-fast。
 *
 * 运行时按动态数量摆槽位（如转生材料清单）时，由 `Slot.instantiate()` 实例化本 prefab，
 * 再往槽里挂一枚 `GoodSlot.prefab` 渲染物品内容 —— 插槽底图与物品内容始终是两个 prefab。
 */
@ccclass("Slot")
export default class Slot extends Component {
  /** 由 Game 场景在 start 时静态注入（与 GoodSlotView 同口径，不走 resources.load） */
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    Slot.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return Slot.prefab;
  }

  /** 实例化一份空槽并校验图片底（缺注入 / 缺组件 fail-fast） */
  public static instantiate(): Node {
    const prefab = Slot.prefab;
    if (!prefab || !isValid(prefab)) {
      throw new Error("[slot] Slot.prefab 未注入：请确认 Game 场景 slotPrefab 已绑定（fail fast）");
    }
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(Slot);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[slot] Slot.prefab 缺 Slot 组件或图片底（fail fast）");
    }
    return node;
  }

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
