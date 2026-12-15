import { _decorator, Color, Component, Graphics, UITransform } from "cc";
import { T } from "../../../configs/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 满色圆形填充组件（#1517 角色信息弹窗 prefab 化的属性行金点、及其它「一个小圆」的载体）
 *
 * 与 `FillRect` 同一个存在理由：**Graphics 的绘制指令不进 prefab**。代码拼的节点里
 * `graphics.circle(...) + fill()` 是运行期现画的，一旦把那个节点烘进 prefab（或改成
 * 「prefab 为准、运行期只填数据」），圆就消失了 —— 编辑器里看是个空节点。所以把
 * 「按自身 UITransform 画一个满色圆」做成组件，由 prefab 序列化颜色，`executeInEditMode`
 * 让编辑器里也执行绘制（prefab 所见即运行时所得）。
 *
 * 直径取 UITransform 的**短边**（圆永远不变形）；旧工厂 `createVectorDot` 建的是
 * 边长 = 直径的方形框里内切圆，两者在正方形框下逐像素一致。
 */
@ccclass("FillCircle")
@executeInEditMode
export default class FillCircle extends Component {
  /** 填充色 */
  @property
  public fillColor: Color = T.gold[3].clone();

  /** 上次画板时的直径（未变化不重画） */
  private lastDiameter = 0;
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
    const diameter = Math.min(transform.contentSize.width, transform.contentSize.height);
    if (diameter === this.lastDiameter) return;
    this.repaint();
  }

  /** 按当前内容尺寸重画（尺寸变化后下一帧自动触发，也可手动调用立即刷新） */
  public repaint(): void {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const diameter = Math.min(transform.contentSize.width, transform.contentSize.height);
    if (diameter <= 0) return;
    this.lastDiameter = diameter;
    const g = this.graphics;
    g.clear();
    g.fillColor = this.fillColor;
    g.circle(0, 0, diameter / 2);
    g.fill();
  }
}
