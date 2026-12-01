import { _decorator, Color, Component, instantiate, Label, Node, Prefab, UITransform, Vec2 } from "cc";
import { T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 血球 / 蓝球的固定外观（#1632 批 2）
 *
 * 一份 prefab `ui/prefabs/hud/RoleOrb.prefab` 两处用（血 = 朱红液面「生命」/ 蓝 = frost 液面「法力」），
 * 差别只有 **液面两端色** 与 **小标题文案**，都在调用处给。
 * 结构：根（本组件）+ 球槽 `OrbSlot` + 数值文字 `OrbValue` + 球下小标题 `OrbCaption`。
 *
 * 为什么球体是代码画的：球 = 金环 + 球腔 + 三层柔光 + 圆形遮罩里的竖向渐变液面，全是 Graphics 几何
 * （Graphics 绘制指令不进 prefab，#1572），与矢量图标同一口径 —— prefab 给同尺寸空槽位，
 * `onLoad` 用原工厂 `createRoundOrb` 补画（`executeInEditMode`：编辑器里也看得见）。
 * 球直径取自 prefab 里的 `OrbSlot` 尺寸；文字位置 / 字号 / 小标题字距都在 prefab。
 */
@ccclass("RoleOrbView")
@executeInEditMode
export default class RoleOrbView extends Component {
  /** 由 Game 场景在 start 时注入（血球与蓝球共用这一份，故注入挂在视图上而不是两个门面上） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RoleOrbView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RoleOrbView.prefab;
  }

  /** 球槽位（尺寸 = 球直径，球体画在它下面） */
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
  /** 液面亮端（血 = hpHi / 法力 = mpHi） */
  @property(Color)
  public fillTop: Color = T.hpHi.clone();
  /** 液面深端（血 = ember1 / 法力 = frostDeep） */
  @property(Color)
  public fillBottom: Color = T.ember[1].clone();

  /** 液面重画入口（球没画出来时是 null） */
  private setProgress: ((p: number) => void) | null = null;
  /**
   * 最近一次的液面高度（缺省满格）
   *
   * 门面在构造函数里就会 `setValues` 一次，那时节点还没进场景、`onLoad` 还没跑、球也还没画出来
   * —— 如果只把进度喂给 `setProgress`，这一帧会丢（球停在满格直到下次掉血）。先记下来，画完补上。
   */
  private pendingRate = 1;

  protected onLoad() {
    this.paint();
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.orb && this.valueLabel && this.caption);
  }

  /**
   * 液面两端色（挂载前给；血/蓝共用一份 prefab，颜色不能烘死在里面）
   *
   * 必须在节点进场景（onLoad 画球）之前调用 —— 画完再改这里不会重画。
   */
  public setColors(fillTop: Color, fillBottom: Color): void {
    this.fillTop = fillTop.clone();
    this.fillBottom = fillBottom.clone();
  }

  /** 球下小标题文案（生命 / 法力） */
  public setCaption(text: string): void {
    if (this.caption) this.caption.string = text;
  }

  /** 数据变更后刷新数值文字与液面高度 */
  public setValues(text: string, rate: number): void {
    if (this.valueLabel) this.valueLabel.string = text;
    this.pendingRate = rate;
    this.setProgress?.(rate);
  }

  /** 按槽位尺寸画球（环 / 球腔 / 柔光 / 遮罩液面 / 内圈黑边都由 createRoundOrb 现画） */
  private paint(): void {
    if (this.setProgress || !this.orb) return;
    const contentSize = this.orb.getComponent(UITransform)?.contentSize;
    if (!contentSize || contentSize.width <= 0) return;
    const orb = GameUiHelper.createRoundOrb(this.pendingRate, new Vec2(), contentSize, this.fillTop, this.fillBottom);
    this.orb.addChild(orb.node);
    this.setProgress = orb.setProgress;
  }
}

/**
 * 把 prefab 挂到宿主节点上（宿主 = `RoleHpOrb` / `RoleMpOrb` 自身）
 *
 * 缺注入 / 缺件时返回 null 并 `console.warn`，调用方退回旧路径 —— 两条路都不许半残。
 */
export function mountRoleOrb(host: Node, captionText: string, fillTop: Color, fillBottom: Color): RoleOrbView | null {
  const prefab = RoleOrbView.getPrefab();
  if (!prefab) {
    console.warn("[role-orb] prefab 未注入：请确认 Game 场景的 roleOrbPrefab 字段已绑定");
    return null;
  }
  const instance = instantiate(prefab) as Node;
  const view = instance.getComponent(RoleOrbView);
  if (!view || !view.isComplete()) {
    console.warn("[role-orb] prefab 缺 RoleOrbView 或零件未绑，退回代码绘制");
    instance.destroy();
    return null;
  }
  // 颜色与小标题要在进场景（onLoad 画球）之前给：血球蓝球共用一份 prefab
  view.setColors(fillTop, fillBottom);
  view.setCaption(captionText);
  const prefabSize = instance.getComponent(UITransform)?.contentSize;
  if (prefabSize) (host.getComponent(UITransform) ?? host.addComponent(UITransform)).setContentSize(prefabSize);
  host.addChild(instance);
  return view;
}
