import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 一枚屏幕聊天气泡（`ui/features/hud/ChatBubble.prefab` 的组件，#2229 / #2213）
 *
 * 圆角底板的世界 / 私聊两态、边框、正文 Label 的字号 / 字色 / 截断口径全部烘在 prefab 里。
 * 组件只做两件事：`apply()` 写动态文本，`setPrivate()` 切 prefab 两态 active。
 * 不写任何几何、字级与配色，也没有任何手拼 UI。
 */
@ccclass("ChatBubble")
export default class ChatBubble extends Component {
  /** 正文文字节点（TextLabel 嵌套实例的占位节点，Label 现取） */
  @property({ type: Node })
  public textNode: Node | null = null;

  public get text(): Label | null {
    return this.textNode?.getComponent(Label) ?? null;
  }

  /** 契约是否齐全（缺件由调用方 fail-fast，不回退手拼） */
  public isComplete(): boolean {
    return !!this.text;
  }

  /** 只写动态文本；截断与排版归 prefab 的 Label 序列化值 */
  public apply(caption: string): void {
    const label = this.text;
    if (label) label.string = caption;
  }

  /** 两态底板节点已删除，私聊外观烘在 prefab 静态件里，无需运行时切换 */
  public setPrivate(_isPrivate: boolean): void {
    // 空实现，保留入口兼容调用方
  }
}
