import { _decorator, Component, Label, Node, Sprite } from "cc";

const { ccclass, property } = _decorator;

/**
 * 血球 / 蓝球（#2201：球体外观全部烘进 RoleOrb.prefab）
 *
 * 一份 prefab 两处用（血 = 生命 / 蓝 = 法力，小标题区分）：`OrbSlot` 下静态摆好两张图 ——
 *   OrbFrame  Sprite(hp_mp_frame)             空球 / 底框
 *   OrbFill   Sprite(hp_mp, FILLED/VERTICAL)  液面，自下而上按 fillRange 显示
 * 本组件**只写数据**：数值文本 + 液面比例；不创建节点、不设尺寸 / 颜色、不画 Graphics。
 *
 * 旧实现 onLoad 里 createRoundOrb 现画金环 + 球腔 + 柔光 + 圆形遮罩渐变液面（Graphics
 * 绘制指令不进 prefab），编辑器里球槽是空节点，也越过「TS 不得改 UI 样式绘制」的边界 ——
 * 已整条删除，prefab 即所见即所得。
 */
@ccclass("RoleOrbView")
export default class RoleOrbView extends Component {
  /** 球槽位（两张图片挂在它下面；缺件判据之一） */
  @property(Node)
  public orb: Node | null = null;
  /** 球心数值文字（`120 / 120`） */
  @property({ type: Node })
  public valueLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get valueLabel(): Label | null {
    return this.valueLabelNode?.getComponent(Label) ?? null;
  }
  /** 球下小标题（生命 / 法力） */
  @property({ type: Node })
  public captionNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get caption(): Label | null {
    return this.captionNode?.getComponent(Label) ?? null;
  }
  /** 液面图片（RoleOrb.prefab 的 OrbFill，Sprite.Type.FILLED / FillType.VERTICAL） */
  @property({ type: Sprite })
  public fillSprite: Sprite | null = null;

  /**
   * 最近一次的液面比例（缺省满格）
   *
   * 门面在构造函数里就会 `setValues` 一次，那时节点还没进场景、`onLoad` 还没跑、
   * 图片可能还没绑定 —— 先记下来，加载完补写，否则这一帧会丢（球停在满格直到下次掉血）。
   */
  private pendingRate = 1;

  protected onLoad() {
    if (this.fillSprite) this.fillSprite.fillRange = this.pendingRate;
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.orb && this.valueLabel && this.caption && this.fillSprite);
  }

  /** 球下小标题文案（生命 / 法力；文案是数据，不走样式） */
  public setCaption(text: string): void {
    if (this.caption) this.caption.string = text;
  }

  /** 数据变更后刷新数值文字与液面高度（只写数据，不碰几何 / 颜色 / 节点） */
  public setValues(text: string, rate: number): void {
    if (this.valueLabel) this.valueLabel.string = text;
    const progress = Math.max(0, Math.min(1, rate));
    this.pendingRate = progress;
    if (this.fillSprite) this.fillSprite.fillRange = progress;
  }
}
