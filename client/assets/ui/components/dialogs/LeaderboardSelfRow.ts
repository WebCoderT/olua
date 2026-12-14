import { _decorator, Color, Component, Graphics, Label, Node, UITransform } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 排行榜底部「我的名次」条的底板外观零件（#1474，稿 `.rself`：沉底板 + 金色说明字）
 *
 * 本体在 `ui/prefabs/dialogs/LeaderboardFrame.prefab` 的 self_row 子节点上（不单独成 prefab
 * ——它只在排行榜出现一次，跟顶部小结一起归入整窗骨架）。底板由本组件画在自身 Graphics 上
 * （executeInEditMode：编辑器所见即运行时所得），画法与 createRoundedPanel 逐行一致
 * （1px 描边实机不渲染 → 先描边色铺满再内缩填底色）。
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
  /** 底板色（稿 `.rself` 的 surface-2 沉底） */
  @property
  public fill: Color = T.surface[2].clone();
  /** 描边色（gold-2 次级金属边，比行底板的发丝边重一点） */
  @property
  public border: Color = T.gold[2].clone();
  /** 圆角 */
  @property
  public radius: number = T.radius.r2;
  /** 文字色（gold-4 亮金） */
  @property
  public textColor: Color = T.gold[4].clone();
  /** 文字字号 */
  @property
  public textFontSize: number = T.fontSize.f11;
  /** 文字子件（prefab 里引用；文案由 LeaderboardDialog 写） */
  @property({ type: Node })
  public selfLabelNode: Node | null = null;
  /** `selfLabel` 的 Label（#1676：文字是 `TextLabel.prefab` 实例，Label 现取） */
  public get selfLabel(): Label | null {
    return this.selfLabelNode?.getComponent(Label) ?? null;
  }

  /** 上次画板时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

  protected onLoad() {
    this.graphics = this.getComponent(Graphics) ?? this.addComponent(Graphics);
    this.repaint();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 写文案（只写 string，不碰样式） */
  public setText(text: string) {
    if (this.selfLabel) this.selfLabel.string = text;
  }

  /** 按当前内容尺寸重画底板与文字（尺寸变化后下一帧自动触发） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    this.graphics.clear();
    this.graphics.fillColor = this.border;
    this.graphics.roundRect(-width / 2, -height / 2, width, height, this.radius);
    this.graphics.fill();
    this.graphics.fillColor = this.fill;
    this.graphics.roundRect(-width / 2 + 1, -height / 2 + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
    this.graphics.fill();
    if (this.selfLabel) {
      this.selfLabel.color = this.textColor;
      this.selfLabel.fontSize = this.textFontSize;
    }
  }
}
