import { _decorator, Color, Component, Graphics, UITransform } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 圆角矩形底板组件（#1572 世界地图弹窗 prefab 化）
 *
 * 与 `FillRect` / `FillCircle` 同一个存在理由：**Graphics 的绘制指令不进 prefab**。
 * 世界地图右栏的城卡 / 聚合卡 /「你在」条原来是 `cardNode()` 现画
 * `roundRect + fill + stroke`，一旦把那个节点烘进 prefab，编辑器里就只剩一个空节点。
 * 把「按自身 UITransform 画圆角矩形」做成组件，配色 / 圆角 / 线宽由 prefab 序列化，
 * `executeInEditMode` 让编辑器里也执行绘制（prefab 所见即运行时所得）。
 *
 * 绘制顺序与旧工厂逐行一致：先 `fill` 再 `stroke`（旧代码也没有走「填边框色再内缩 1px」
 * 那条替代路径 —— 卡的 1px 描边在实机是否可见与改造前完全相同，不在这里改观感）。
 * `lineWidth <= 0` 或描边色全透明 = 不描边。
 */
@ccclass("RoundRect")
@executeInEditMode
export default class RoundRect extends Component {
  /** 填充色 */
  @property
  public fillColor: Color = T.badge.muted.fill.clone();

  /** 描边色（alpha = 0 视为不描边） */
  @property
  public strokeColor: Color = T.line[2].clone();

  /** 描边线宽（0 = 只填充） */
  @property
  public lineWidth: number = 1;

  /** 圆角半径 */
  @property
  public radius: number = 6;

  /** 上次画板时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

  /**
   * 节点重新激活时重画（#2204）：Graphics 在原生 JSB 下 active=false→true 只换材质、不补几何，
   * 缓存复用弹窗（retainDialogOnClose）重开后底板/描边会整块消失。onLoad + 尺寸变化 update 都不覆盖
   * 这条路径，这里补一次幂等 repaint（clear + 重画，与首次同口径）。
   */
  protected onEnable() {
    this.repaint();
  }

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

  /** 按当前内容尺寸重画（尺寸变化后下一帧自动触发，也可手动调用立即刷新） */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const g = this.graphics;
    g.clear();
    // 圆角不能超过短边一半（引擎 roundRect 的硬约束）
    const radius = Math.max(0, Math.min(this.radius, Math.min(width, height) / 2));
    g.roundRect(-width / 2, -height / 2, width, height, radius);
    g.fillColor = this.fillColor;
    g.fill();
    if (this.lineWidth > 0 && this.strokeColor.a > 0) {
      g.strokeColor = this.strokeColor;
      g.lineWidth = this.lineWidth;
      g.stroke();
    }
  }
}
