import { _decorator, Component, Node, ProgressBar } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 贵族弹窗充值进度条的薄壳（#1951 / #2276）
 *
 * 进度条本体是引擎 `cc.ProgressBar`（HORIZONTAL + 单张填充 Sprite，见 `noble_recharge` 节点），
 * 底槽 / 填充色烘在 prefab，不再用旧的 24 段 VectorBarFill：setProgress 只写 progress，
 * 裁剪与摆位由引擎按 barSprite 计算。
 */
@ccclass("NobleProgressView")
@executeInEditMode
export default class NobleProgressView extends Component {
  /** 进度条载体节点（引擎 cc.ProgressBar 挂在这里，barSprite 在 prefab 里绑好） */
  @property(Node)
  public bar: Node | null = null;

  private get progressBar(): ProgressBar | null {
    return this.bar?.getComponent(ProgressBar) ?? null;
  }

  /** 构造 / onLoad 前的进度先记着，onLoad 后补上 */
  private pendingRate = 0;

  protected onLoad() {
    const progress = this.progressBar;
    if (progress) progress.progress = this.pendingRate;
  }

  public isComplete(): boolean {
    return Boolean(this.progressBar);
  }

  /** 传进度数据（0..1） */
  public setProgress(ratio: number): void {
    this.pendingRate = Math.min(1, Math.max(0, Number(ratio) || 0));
    const progress = this.progressBar;
    if (progress) progress.progress = this.pendingRate;
  }
}
