import { _decorator, Component, isValid, Label, Node, Prefab } from "cc";
import { spawnFromPrefab } from "../../helpers/parts/view-bindings";
import { tintLabel } from "../../helpers/parts/dialog-primitives";

const { ccclass, property } = _decorator;

/**
 * 详情弹窗「属性行」组件（挂在每个动态属性行 prefab 的根节点上）
 *
 * 一行 = key 文案 + value 值，两个 Label 全烘在 prefab 里（编辑器可见可改样式）：
 * · `keyLabel`   → 写 configs/good-detail-rows 查出来的中文（等级 / 物理攻击 / …）
 * · `valueLabel` → 写本条属性的值（调用方拼好的展示串）；可选状态色只染 value
 *
 * prefab 由 Game 场景的 `GoodDetailRowPrefab` 静态注入；缺注入 / 缺两个 Label
 * 直接抛错（fail-fast，不留代码手拼兜底）。节点几何 / 字号 / 配色全是 prefab 的事，
 * 本组件只填 string 和可选动态色。
 */
@ccclass("GoodDetailRowView")
export default class GoodDetailRowView extends Component {
  private static prefab: Prefab | null = null;

  public static setPrefab(prefab: Prefab | null): void {
    GoodDetailRowView.prefab = prefab;
  }

  public static getPrefab(): Prefab | null {
    return GoodDetailRowView.prefab;
  }

  /** 实例化一行并校验两个 Label；缺件 fail-fast，避免静默出空行 */
  public static instantiate(): Node {
    const prefab = GoodDetailRowView.prefab;
    if (!prefab || !isValid(prefab)) {
      throw new Error("[good-detail-row] GoodDetailRow prefab 未注入：请确认 Game 场景 GoodDetailRowPrefab 已绑定");
    }
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(GoodDetailRowView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[good-detail-row] 属性行 prefab 缺 GoodDetailRowView 或 key / value 两个 Label");
    }
    return node;
  }

  @property({ type: Label }) public keyLabel: Label | null = null;
  @property({ type: Label }) public valueLabel: Label | null = null;

  public isComplete(): boolean {
    return !!(this.keyLabel && this.valueLabel);
  }

  /** 填一行：文案来自 ts 配置，值来自数据；color 为空则保留 prefab 默认字色 */
  public apply(keyText: string, valueText: string, color?: import("cc").Color): void {
    if (!this.isComplete()) {
      throw new Error("[good-detail-row] 属性行两个 Label 未绑定，无法填值");
    }
    this.keyLabel!.string = keyText;
    this.valueLabel!.string = valueText;
    if (color) tintLabel(this.valueLabel!, color);
  }
}
