import { _decorator, Component, Label, Node, ProgressBar } from "cc";
import { getText } from "../../../configs/texts";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 经验条行的固定外观（#1813 / #2276）
 *
 * 结构只有一份在 `ui/features/hud/RoleExpBar.prefab`：根（本组件）+ 等级文字 `ExpLevel` +
 * 进度条槽 `ExpBar`（底槽与填充节点都烘死）+ 百分比文字 `ExpPercent`。
 * 代码只填数值与进度比例；填充色 / 圆角 / 尺寸全读 prefab。
 *
 * 进度条是引擎 `cc.ProgressBar`（HORIZONTAL + 单张填充 Sprite，见 `exp_bar_fill` 节点），
 * 不再用旧的 24 段 VectorBarFill：setValues 只写 progress，裁剪与摆位由引擎按 barSprite 计算。
 */
@ccclass("RoleExpBarView")
@executeInEditMode
export default class RoleExpBarView extends Component {
  /** 进度条槽位（尺寸 = 条宽 × 条高，保留兼容旧 prefab 引用） */
  @property(Node)
  public bar: Node | null = null;
  /** 进度条载体节点（引擎 cc.ProgressBar 挂在这里，barSprite 在 prefab 里绑好） */
  @property(Node)
  public barFillNode: Node | null = null;
  /** 等级文字（`42 级`） */
  @property({ type: Node })
  public levelLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get levelLabel(): Label | null {
    return this.levelLabelNode?.getComponent(Label) ?? null;
  }
  /** 百分比文字（`63%`） */
  @property({ type: Node })
  public percentLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get percentLabel(): Label | null {
    return this.percentLabelNode?.getComponent(Label) ?? null;
  }

  private get progressBar(): ProgressBar | null {
    return this.barFillNode?.getComponent(ProgressBar) ?? null;
  }

  /** 门面在构造函数里就会 setValues 一次，那时 onLoad 还没跑，先记下来 */
  private pendingRate = 1;

  protected onLoad() {
    const progress = this.progressBar;
    if (progress) progress.progress = this.pendingRate;
  }

  /** 缺件判据：任一零件没绑就 fail-fast（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.bar && this.progressBar && this.levelLabel && this.percentLabel);
  }

  /** 数据变更后刷新等级、百分比与液面进度（进度由引擎 ProgressBar 驱动） */
  public setValues(level: number, rate: number): void {
    if (this.levelLabel) this.levelLabel.string = getText("label_level_value", { level });
    if (this.percentLabel) this.percentLabel.string = `${Math.round(rate * 100)}%`;
    this.pendingRate = Number.isFinite(rate) ? Math.max(0, Math.min(1, rate)) : 0;
    const progress = this.progressBar;
    if (progress) progress.progress = this.pendingRate;
  }
}
