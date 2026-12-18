import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 一枚屏幕聊天气泡（`ui/prefabs/hud/ChatBubble.prefab` 的组件，#2229 / #2213）
 *
 * 圆角底板的世界 / 私聊两态、边框、正文 Label 的字号 / 字色 / 截断口径全部烘在 prefab 里。
 * 组件只做两件事：`apply()` 写动态文本，`setPrivate()` 切 prefab 两态 active。
 * 没有 `setPosition` / `setContentSize` / `fontSize` / `color`，也没有任何手拼 UI。
 */
@ccclass("ChatBubble")
export default class ChatBubble extends Component {
  /** 世界频道底板（与私聊底板互斥，prefab 里两态各烘一份） */
  @property({ type: Node })
  public bgWorldNode: Node | null = null;
  /** 私聊底板（金边态） */
  @property({ type: Node })
  public bgPrivateNode: Node | null = null;
  /** 正文文字节点（TextLabel 嵌套实例的占位节点，Label 现取） */
  @property({ type: Node })
  public textNode: Node | null = null;

  public get text(): Label | null {
    return this.textNode?.getComponent(Label) ?? null;
  }

  /** 契约是否齐全（缺件由调用方 fail-fast，不回退手拼） */
  public isComplete(): boolean {
    return !!(this.bgWorldNode && this.bgPrivateNode && this.text);
  }

  /** 只写动态文本；截断与排版归 prefab 的 Label 序列化值 */
  public apply(caption: string): void {
    const label = this.text;
    if (label) label.string = caption;
  }

  /** 只切 prefab 两态 active，不改颜色 / 几何 */
  public setPrivate(isPrivate: boolean): void {
    if (this.bgWorldNode) this.bgWorldNode.active = !isPrivate;
    if (this.bgPrivateNode) this.bgPrivateNode.active = isPrivate;
  }
}
