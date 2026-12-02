import { _decorator, Color, Component, Graphics, UITransform } from "cc";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 比例条（`lib/RatioBar.prefab` 的组件载体，#1810）
 *
 * 这是**prefab 内部的绘制组件**，不是运行时手拼 UI：条的底色 / 填充色 / 尺寸 / 锚点
 * 全部由 prefab（或实例 override）决定；外部只调 `setRatio(0..1)` 传一个数据，
 * 组件自己按 prefab 给定的几何重画填充，外部不碰任何 UITransform / Graphics 属性。
 *
 * 与 `FillRect` 同款：`executeInEditMode` 让编辑器里所见即运行时所得，
 * prefab 里烘一枚 `cc.Graphics`，避免编辑器打开时 `addComponent` 把资产弄脏。
 */
@ccclass("RatioBar")
@executeInEditMode
export default class RatioBar extends Component {
  /** 填充色（prefab 可 override） */
  @property
  public fillColor: Color = T.gold[3].clone();

  /** 当前比例 0..1（prefab 里的初始值 = 满；运行时由数据驱动） */
  @property({ range: [0, 1], slide: true })
  public ratio = 1;

  private graphics: Graphics | null = null;

  protected onLoad() {
    this.graphics = this.getComponent(Graphics) ?? this.addComponent(Graphics);
    this.repaint();
  }

  protected update() {
    if (this.graphics) return;
    this.graphics = this.getComponent(Graphics) ?? this.addComponent(Graphics);
    this.repaint();
  }

  /** 唯一对外的**数据**接口：传比例，不传样式 */
  public setRatio(value: number): void {
    const next = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
    if (next === this.ratio) return;
    this.ratio = next;
    this.repaint();
  }

  /** 按 prefab 的尺寸画填充：锚点左对齐，从左缘向右长 */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    const g = this.graphics;
    g.clear();
    if (width <= 0 || height <= 0 || this.ratio <= 0) return;
    g.fillColor = this.fillColor;
    g.rect(-width / 2, -height / 2, width * this.ratio, height);
    g.fill();
  }
}
