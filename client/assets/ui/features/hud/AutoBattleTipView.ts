import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 「自动战斗中 / 自动寻路中」提示胶囊的固定外观（#1632 批 1，#2301 两态全烘，编辑器精简后只剩一枚文字）
 *
 * 结构只有一份在 `ui/features/hud/AutoBattleTip.prefab`：底板 / 文字样式全烘在 prefab，
 * 组件只写动态文本；两态提示由 `AutoBattleTips` 实例化两份、各写各的文字与显隐。
 */
@ccclass("AutoBattleTipView")
export default class AutoBattleTipView extends Component {
  /** 文字节点（prefab 里那枚 Label） */
  @property({ type: Node })
  public labelNode: Node | null = null;

  /** prefab 文字件齐全才做事 */
  public isComplete(): boolean {
    return Boolean(this.labelNode?.getComponent(Label));
  }

  /** 状态文字（调用处从 configs/texts 取，代码里不写中文） */
  public setText(text: string): void {
    const label = this.labelNode?.getComponent(Label);
    if (label) label.string = text;
  }
}
