import { _decorator, Color, Component, Graphics, UITransform } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 矢量进度条的填充绘制载体（#2276）
 *
 * 与 `MonsterHpBar` 同口径：Graphics 的绘制指令不进 prefab，所以把「按自身 UITransform
 * 画一条圆角填充」做成组件载体。颜色 / 圆角 / 内缩 / 编辑器样例比例全是 prefab 序列化的
 * @property，运行时由 View 只喂业务比例（比例是数据，几何与配色不再由 TS 决定）。
 *
 * 画法对齐旧 `createVectorBar`：填充自左起，最小宽度 = 内高（低血量也留圆点）。
 */
@ccclass("VectorBarFill")
@executeInEditMode
export default class VectorBarFill extends Component {
  /** 填充色（经验 = 金 / 血 = 朱红，全部烘进各 prefab） */
  @property
  public fillColor: Color = Color.WHITE.clone().set(224, 86, 47, 255);

  /** 圆角 */
  @property
  public radius: number = 6;

  /** 左右内缩 */
  @property
  public insetX: number = 0;

  /** 上下内缩 */
  @property
  public insetY: number = 0;

  /** 编辑器样例比例（运行时一定被 View 覆盖） */
  @property
  public ratio: number = 1;

  private lastRatio = -1;
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

  protected onLoad() {
    this.graphics = this.getComponent(Graphics);
    if (!this.graphics) throw new Error("[VectorBarFill] prefab 缺 Graphics 绘制载体");
    this.repaint();
  }

  protected onEnable() {
    this.repaint();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight && this.ratio === this.lastRatio) return;
    this.repaint();
  }

  /** 只写比例（业务数据）；几何与配色读 prefab 的 @property */
  public setFill(ratio: number): void {
    const next = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    if (next === this.ratio) return;
    this.ratio = next;
    this.repaint();
  }

  /** 按 prefab 的 @property 重画（编辑器 / 运行时同一条路径） */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    const graphics = this.graphics;
    if (!transform || !graphics) return;
    const width = transform.contentSize.width;
    const height = transform.contentSize.height;
    this.lastWidth = width;
    this.lastHeight = height;
    this.lastRatio = this.ratio;
    graphics.clear();
    const insetX = Math.max(0, this.insetX);
    const insetY = Math.max(0, this.insetY);
    const innerW = Math.max(0, width - insetX * 2);
    const innerH = Math.max(0, height - insetY * 2);
    const p = Math.max(0, Math.min(1, this.ratio));
    if (innerW <= 0 || innerH <= 0 || p <= 0) return;
    const fillW = Math.min(innerW, Math.max(innerH, innerW * p));
    graphics.fillColor = this.fillColor;
    graphics.roundRect(-width / 2 + insetX, -innerH / 2, fillW, innerH, Math.max(0, Math.min(this.radius, innerH / 2)));
    graphics.fill();
  }
}
