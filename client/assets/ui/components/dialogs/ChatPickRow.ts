import { _decorator, Component, Label, Node } from "cc";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 私聊选人行的**视图零件**（`ui/prefabs/hud/ChatPickRow.prefab`）
 *
 * #2164：行底板 / 名字列 / 「私聊」键全在 prefab；本组件只暴露数据入口：
 * `setName()` 写名字、`onPick()` 绑点击。业务层（ChatDialog）实例化一行只调这两个方法，
 * 不创建节点、不画底、不摆位、不改样式。
 */
@ccclass("ChatPickRow")
export default class ChatPickRow extends Component {
  /** 名字 Label（prefab 里引用；颜色 / 字号 / 位置都在 prefab） */
  @property({ type: Label })
  public nameLabel: Label | null = null;

  /** 「私聊」按钮节点（点击接线由 `onPick` 做） */
  @property({ type: Node })
  public pickButton: Node | null = null;

  /** 写候选角色名（数据） */
  public setName(name: string) {
    if (this.nameLabel) this.nameLabel.string = name;
  }

  /** 绑「选中这个对象开始私聊」的回调（只绑一次；新实例每次一行） */
  public onPick(handler: () => void, target?: unknown) {
    const btn = this.pickButton;
    if (!btn) return;
    blockClickThrough(btn);
    btn.on(Node.EventType.TOUCH_END, handler, target);
    SoundManager.bindClick(btn);
  }
}
