import { _decorator, Component, Node } from "cc";

const { ccclass, property } = _decorator;

/**
 * 矢量进度条的填充载体（#2276 → #2301 静态分段化）
 *
 * 填充外观（颜色 / 圆角 / 内缩 / 分段）全部烘进 prefab：节点下挂一排等宽静态小段，
 * 本组件只接收业务比例，按段数切 active。没有绘制指令，也不读写任何几何 / 配色。
 * 编辑器里 prefab 自带样例比例，打开即所见即所得。
 */
@ccclass("VectorBarFill")
export default class VectorBarFill extends Component {
  /** prefab 烘好的填充小段（从左到右） */
  @property({ type: [Node] })
  public segments: Node[] = [];

  /** 编辑器样例比例（运行时由 View 覆盖） */
  @property
  public ratio: number = 1;

  /** 只写比例（业务数据）；外观读 prefab 的静态段 */
  public setFill(value: number): void {
    const next = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    if (next === this.ratio) return;
    this.ratio = next;
    this.apply();
  }

  protected onEnable() {
    this.apply();
  }

  /** 按段数表达比例：0 全灭，>0 至少亮一段，满载全亮 */
  private apply(): void {
    const count = this.segments.length;
    if (!count) return;
    const lit = this.ratio <= 0 ? 0 : Math.max(1, Math.min(count, Math.ceil(this.ratio * count)));
    for (let i = 0; i < count; i += 1) this.segments[i].active = i < lit;
  }
}
