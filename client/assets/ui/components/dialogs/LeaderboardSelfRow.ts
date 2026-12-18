import { _decorator, Component, Label, Node } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 排行榜底部「我的名次」条的底板外观零件（#1474，稿 `.rself`：沉底板 + 金色说明字）
 *
 * 本体在 `ui/prefabs/dialogs/LeaderboardFrame.prefab` 的 self_row 子节点上（不单独成 prefab
 * ——它只在排行榜出现一次，跟顶部小结一起归入整窗骨架）。底板 / 字色 / 字号全烘在
 * prefab 的静态 Sprite 与 TextLabel 上（executeInEditMode：编辑器所见即运行时所得），
 * 组件只写动态文案。
 *
 * 原configs `selfRow` 段的样式语义搬进这里的 @property 缺省（prefab 为准，代码只写文案
 * —— 与当初 MapEntryButton 同一口径）：fill=surface-2 沉底、border=gold-2 次级金属描边、
 * 字 = gold-4 亮金 f11（「我的名次：第 N 名」是这一条里唯一的强调）。
 * 文字由 LeaderboardDialog.renderSelf 写（文案与判据留在弹窗，底板只管长什么样）。
 *
 * 注：MapEntryButton 那颗已于 #2160 收尾时拆掉（底板改静态 Sprite，脚本零逻辑即删），
 * 这里只保留当时的配色口径说明。
 */
@ccclass("LeaderboardSelfRow")
@executeInEditMode
export default class LeaderboardSelfRow extends Component {
  /** prefab 烘好的静态底板（运行时不覆写任何样式） */
  @property({ type: Node })
  public bakedPlateNode: Node | null = null;
  /** 文字子件（prefab 里引用；文案由 LeaderboardDialog 写） */
  @property({ type: Node })
  public selfLabelNode: Node | null = null;
  /** `selfLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get selfLabel(): Label | null {
    return this.selfLabelNode?.getComponent(Label) ?? null;
  }

  /** 写文案（只写 string，不碰样式） */
  public setText(text: string) {
    if (this.selfLabel) this.selfLabel.string = text;
  }

}
