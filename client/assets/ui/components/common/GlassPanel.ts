import { _decorator, Color, Component, Node, Prefab, Sprite, isValid } from "cc";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property } = _decorator;

/**
 * 玻璃底板的 View（#2283）
 *
 * 圆角填充与 1px 内缩边已烘成两枚 `cc.Sprite` 静态子件（白形状 PNG + `_color`），
 * 由 `gen-common-control-baked.cjs` 生成；不再运行时 `roundRect + fill`，也不再
 * `addComponent(Graphics)`。缺 `bakedNodes` 一律 fail-fast，不留手拼兜底。
 *
 * `setPalette()` 是**动态状态色白名单**的唯一出口：调用方按数据（区服可进入 / 当前选中、
 * 状态提示强调色等）给色，只改已烘 Sprite 的 `_color`，不改几何 / 字号 / 层级。
 */
@ccclass("GlassPanel")
export default class GlassPanel extends Component {
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void { GlassPanel.prefab = prefab; }
  public static getPrefab(): Prefab | null { return GlassPanel.prefab; }

  /** 烘好的两枚静态层：[0] 边框圆角、[1] 内缩填充圆角 */
  @property({ type: [Node] })
  public bakedNodes: Node[] = [];
  /** 是否拦截点击穿透（createRoundedPanel 用途；运行时行为，非样式） */
  @property
  public swallowClick: boolean = false;

  public isComplete(): boolean {
    return this.bakedNodes.length >= 2 && this.bakedNodes.every(Boolean);
  }

  protected onLoad(): void {
    if (!this.isComplete()) throw new Error("[glass-panel] 缺烘焙底板两层（bakedNodes）—— 请重跑 gen-common-control-baked.cjs（#2283 fail-fast）");
  }

  protected start(): void {
    if (this.swallowClick) blockClickThrough(this.node);
  }

  private spriteAt(index: number): Sprite {
    if (!this.isComplete()) throw new Error("[glass-panel] 缺烘焙底板两层，不能改色（#2283 fail-fast）");
    const sprite = this.bakedNodes[index].getComponent(Sprite);
    if (!sprite || !isValid(sprite)) throw new Error(`[glass-panel] bakedNodes[${index}] 缺 cc.Sprite（#2283 fail-fast）`);
    return sprite;
  }

  /** 数据驱动的状态色：只给已烘两层着色，不重画几何 */
  public setPalette(fill: Color, border: Color): void {
    this.spriteAt(1).color = fill;
    this.spriteAt(0).color = border;
  }

  /** 兼容旧调用：只给边框换强调色，填充沿用 prefab 烘焙色 */
  public setBorder(border: Color): void {
    this.spriteAt(0).color = border;
  }
}
