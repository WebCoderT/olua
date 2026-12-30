import { _decorator, Component, isValid, Label, Node, Prefab } from "cc";
import { spawnFromPrefab } from "../../helpers/parts/view-bindings";
import { tintLabel } from "../../helpers/parts/dialog-primitives";

const { ccclass, property } = _decorator;

/**
 * 详情弹窗「属性行」组件（挂在 `ui/features/base/AttrRow.prefab` 根节点上）
 *
 * 一行 = key 文案 + value 值，两枚 TextLabel 嵌套实例全烘在 prefab 里（左 key / 右 value，
 * 编辑器可见可改样式，通过 @property 序列化绑定到 keyLabel / valueLabel）：
 * · key   → 写 configs/good-detail-rows 查出来的中文（等级 / 物理攻击 / …）
 * · value → 写本条属性的值（调用方拼好的展示串）；可选状态色只染 value
 *
 * prefab 由 Game 场景的 `goodDetailRowPrefab` 静态注入；缺注入 / 缺两个 Label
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
      throw new Error("[good-detail-row] GoodDetailRow prefab 未注入：请确认 Game 场景 goodDetailRowPrefab 已绑定");
    }
    const node = spawnFromPrefab(prefab);
    const view = node.getComponent(GoodDetailRowView);
    if (!view || !view.isComplete()) {
      node.destroy();
      throw new Error("[good-detail-row] 属性行 prefab 缺 GoodDetailRowView 或 key / value 两个 TextLabel");
    }
    return node;
  }

  /** AttrRow.prefab 的两枚 TextLabel 嵌套实例（左 key / 右 value，targetOverrides 序列化绑定） */
  @property({ type: Label }) public keyLabel: Label | null = null;
  @property({ type: Label }) public valueLabel: Label | null = null;

  public isComplete(): boolean {
    return !!this.keyLabel && !!this.valueLabel;
  }

  /** 填一行：文案来自 ts 配置，值来自数据；color 为空则保留 prefab 默认字色 */
  public apply(keyText: string, valueText: string, color?: import("cc").Color): void {
    const key = this.keyLabel;
    const value = this.valueLabel;
    if (!key || !value) {
      throw new Error("[good-detail-row] 属性行两个 TextLabel 未绑定，无法填值");
    }
    key.string = keyText;
    value.string = valueText;
    if (color) tintLabel(value, color);
  }
}
