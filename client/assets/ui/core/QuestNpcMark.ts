import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * NPC 头顶任务标记（`ui/features/map-world/QuestNpcMark.prefab` 的组件，#2230 / #2213）
 *
 * 可接的金 `!` 与可交付的玉 `?` 各烘成 prefab 里的一枚 TextLabel 实例：
 * 字号 20、40×26 文本框、两档颜色、固定字符全在 prefab 里可见。
 * `apply()` 只切两态 `active` 与整块显隐，不写静态文字 / 颜色 / 几何。
 */
@ccclass("QuestNpcMark")
export default class QuestNpcMark extends Component {
  /** 可接 `!`（金） */
  @property({ type: Node })
  public availableNode: Node | null = null;
  /** 可交付 `?`（玉） */
  @property({ type: Node })
  public readyNode: Node | null = null;

  /** prefab 引用是否齐全（缺一件由调用方 fail-fast，不留运行时手拼兜底） */
  public isComplete(): boolean {
    return !!(this.availableNode && this.readyNode);
  }

  /** 只切 prefab 两态 active 与整块显隐；mark 来自 QuestStore.markOf */
  public apply(mark: "!" | "?" | null): void {
    this.node.active = mark !== null;
    if (this.availableNode) this.availableNode.active = mark === "!";
    if (this.readyNode) this.readyNode.active = mark === "?";
  }
}
