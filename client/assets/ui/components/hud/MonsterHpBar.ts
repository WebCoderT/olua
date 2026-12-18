import { _decorator, Color, Component, Graphics, UITransform } from "cc";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 怪物头顶血条的填充画法（#2271）
 *
 * Graphics 的绘制指令不进 prefab，所以把「按自身 UITransform 画一条圆角填充」做成组件载体：
 * 颜色 / 圆角 / 内缩 / 编辑器样例比例全是 prefab 上序列化的 @property，运行时只由
 * `MonsterHeadView.apply()` 调 `setRatio()` 喂业务数据，不在 TS 里改尺寸 / 颜色。
 *
 * 画法对齐旧 `GameUiHelper.createHpBar`：外槽 80×4、左右上下各内缩 2，填充自左起，
 * 最小宽度 = 内高（低血量也留一个圆点），宽度 <= 0 直接清空。
 */
@ccclass("MonsterHpBar")
@executeInEditMode
export default class MonsterHpBar extends Component {
  /** 填充色（prefab 烘成旧 T.ember[3] = #E0562F） */
  @property
  public fillColor: Color = Color.WHITE.clone().set(224, 86, 47, 255);

  /** 填充圆角 */
  @property
  public radius: number = 1;

  /** 左右内缩（旧外槽 80×4 → 填充区宽 76） */
  @property
  public insetX: number = 2;

  /** 上下内缩（旧外槽 80×4 → 填充区高 2） */
  @property
  public insetY: number = 1;

  /** 编辑器样例比例（prefab 打开即看到一条 60% 的血；运行时一定被 apply 覆盖） */
  @property
  public ratio: number = 0.6;

  private lastRatio = -1;
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

  protected onLoad() {
    this.graphics = this.getComponent(Graphics) ?? this.addComponent(Graphics);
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

  /** 只写比例（业务数据），几何 / 配色仍读 prefab */
  public setRatio(value: number): void {
    const ratio = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    if (ratio === this.ratio) return;
    this.ratio = ratio;
    this.repaint();
  }

  /** 按 prefab 里的 @property 重画（编辑器 / 运行时同一条路径） */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const graphics = this.graphics;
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
