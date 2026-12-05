import { _decorator, Color, Component, Node, Size, UITransform, Vec2 } from "cc";
import { T } from "../../../configs/tokens";
import GameUiHelper from "../../helpers/GameUiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 贵族弹窗充值进度条的载体（#1951 设计稿 34）
 *
 * prefab 只给一个同尺寸空槽位（`bar`），填充是**矢量几何**（宽度随 ratio 变），
 * Graphics 绘制指令不进 prefab —— 与 `RoleExpBarView` 同一口径：`onLoad` 按槽位
 * 尺寸补画矢量条，代码只调 `setProgress(ratio)` 传数据。
 */
@ccclass("NobleProgressView")
@executeInEditMode
export default class NobleProgressView extends Component {
  /** 进度条槽位（尺寸 = 条宽 × 条高，矢量条画在它下面） */
  @property(Node)
  public bar: Node | null = null;

  /** 填充色（贵族 = 金） */
  @property(Color)
  public fillColor: Color = T.gold[3].clone();

  private setProgressFn: ((p: number) => void) | null = null;
  /** 构造 / onLoad 前的进度先记着，paint 完立刻补上（同 RoleExpBarView 的 pendingRate） */
  private pendingRate = 0;

  protected onLoad() {
    this.paint();
  }

  public isComplete(): boolean {
    return !!this.bar;
  }

  /** 按槽位尺寸建矢量进度条 */
  private paint(): void {
    if (this.setProgressFn || !this.bar) return;
    const size = this.bar.getComponent(UITransform)?.contentSize;
    if (!size || size.width <= 0 || size.height <= 0) return;
    const bar = GameUiHelper.createVectorBar("noble_recharge", this.pendingRate, new Vec2(), new Size(size.width, size.height), this.fillColor);
    this.bar.addChild(bar.node);
    this.setProgressFn = bar.setProgress;
  }

  /** 传进度数据（0..1） */
  public setProgress(ratio: number): void {
    this.pendingRate = Math.min(1, Math.max(0, Number(ratio) || 0));
    this.setProgressFn?.(this.pendingRate);
  }
}
