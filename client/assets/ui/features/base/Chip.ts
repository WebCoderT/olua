import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 公用展示 chip（`ui/features/base/Chip.prefab` 的组件）
 *
 * 底板 / 几何 / 配色 / 字号全烘在 prefab 里；本组件只做展示：写动态文本。
 * 不切底板两态、不切职业色点、不 new 节点、不画 Graphics、
 * 不写文字颜色 / 字号 / 几何（#1810 用户硬规则）。
 */
@ccclass("Chip")
export default class Chip extends Component {
  /** 动态文本（chip_label 的 Label 节点） */
  @property({ type: Node })
  public textNode: Node | null = null;

  public get label(): Label | null {
    return this.textNode?.getComponent(Label) ?? null;
  }

  /** `@property` 引用是否齐全（缺一件由调用方 fail-fast） */
  public isComplete(): boolean {
    return this.textNode != null;
  }

  /** 填一枚 chip：文本是唯一动态内容 */
  public apply(text: string): void {
    if (this.label) this.label.string = text;
  }
}
