import { _decorator, Color, Component, instantiate, Label, Node, Prefab, Size, UITransform, Vec2 } from "cc";
import { T } from "../../../configs/hudLayout";
import GameUiHelper from "../../helpers/GameUiHelper";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 经验条行的固定外观（#1632 批 2）
 *
 * 结构只有一份在 `ui/prefabs/hud/RoleExpBar.prefab`：
 * 根（本组件）+ 等级文字 `ExpLevel` + 进度条槽 `ExpBar` + 百分比文字 `ExpPercent`。
 * 三段横排的摆位与文字框走 prefab（编辑器可见可调），代码只填数值与进度。
 *
 * 为什么槽里那条进度条仍是代码画的：经验条的底与填充是**矢量几何**（填充宽度随进度变），
 * 没有组件载体可烘（Graphics 绘制指令不进 prefab，#1572）—— 与矢量图标同一口径：
 * prefab 给同尺寸空槽位，`onLoad` 用原工厂 `createVectorBar` 补画（`executeInEditMode`：编辑器中
 * 也看得见）。槽位尺寸取自 prefab（改 prefab 里的 `ExpBar` 尺寸即改条宽），填充色是本组件的 @property。
 */
@ccclass("RoleExpBarView")
@executeInEditMode
export default class RoleExpBarView extends Component {
  /** 由 Game 场景在 start 时注入（同其它 HUD 固定件口径，不走 resources.load） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    RoleExpBarView.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return RoleExpBarView.prefab;
  }

  /** 进度条槽位（尺寸 = 条宽 × 条高，矢量条画在它下面） */
  @property(Node)
  public bar: Node | null = null;
  /** 等级文字（`42 级`） */
  @property({ type: Node })
  public levelLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get levelLabel(): Label | null {
    return this.levelLabelNode?.getComponent(Label) ?? null;
  }
  /** 百分比文字（`63%`） */
  @property({ type: Node })
  public percentLabelNode: Node | null = null;
  /** 文案（#1676：宿主只拿节点，Label 在 `TextLabel.prefab` 里） */
  public get percentLabel(): Label | null {
    return this.percentLabelNode?.getComponent(Label) ?? null;
  }
  /** 填充色（经验 = 金） */
  @property(Color)
  public fillColor: Color = T.gold[3].clone();

  /** 矢量条的重画入口（槽位没配好时是 null） */
  private setProgress: ((p: number) => void) | null = null;
  /**
   * 最近一次的进度（缺省满格）
   *
   * 门面在构造函数里就会 `setValues` 一次，那时节点还没进场景、`onLoad` 还没跑，条也还没画出来
   * —— 如果只把进度喂给 `setProgress`，这一帧的数值会丢（条停在满格，直到下次数据变化）。
   * 所以先记下来，`paint()` 画完立刻补上。
   */
  private pendingRate = 1;

  protected onLoad() {
    this.paint();
  }

  /** 缺件判据：任一零件没绑就退回旧路径（不许半残 prefab 打开后缺件） */
  public isComplete(): boolean {
    return Boolean(this.bar && this.levelLabel && this.percentLabel);
  }

  /** 按槽位尺寸建一条矢量进度条（底 + 填充都由 createVectorBar 现画） */
  private paint(): void {
    if (this.setProgress || !this.bar) return;
    const contentSize = this.bar.getComponent(UITransform)?.contentSize;
    if (!contentSize || contentSize.width <= 0 || contentSize.height <= 0) return;
    const bar = GameUiHelper.createVectorBar("exp", this.pendingRate, new Vec2(), new Size(contentSize.width, contentSize.height), this.fillColor);
    this.bar.addChild(bar.node);
    this.setProgress = bar.setProgress;
  }

  /** 数据变更后刷新等级、百分比与液面进度 */
  public setValues(level: number, rate: number): void {
    if (this.levelLabel) this.levelLabel.string = `${level} 级`;
    if (this.percentLabel) this.percentLabel.string = `${Math.round(rate * 100)}%`;
    this.pendingRate = rate;
    this.setProgress?.(rate);
  }
}

/**
 * 把 prefab 挂到宿主节点上（宿主 = `RoleExpBar` 自身）
 *
 * 缺注入 / 缺件时返回 null 并 `console.warn`，调用方退回旧路径 —— 两条路都不许半残。
 * 宿主尺寸按 prefab 根节点给（旧路径没有 UITransform，这里补上不影响子件坐标）。
 */
export function mountRoleExpBar(host: Node): RoleExpBarView | null {
  const prefab = RoleExpBarView.getPrefab();
  if (!prefab) {
    console.warn("[role-exp-bar] prefab 未注入：请确认 Game 场景的 roleExpBarPrefab 字段已绑定");
    return null;
  }
  const instance = instantiate(prefab) as Node;
  const view = instance.getComponent(RoleExpBarView);
  if (!view || !view.isComplete()) {
    console.warn("[role-exp-bar] prefab 缺 RoleExpBarView 或零件未绑，退回代码绘制");
    instance.destroy();
    return null;
  }
  const prefabSize = instance.getComponent(UITransform)?.contentSize;
  if (prefabSize) (host.getComponent(UITransform) ?? host.addComponent(UITransform)).setContentSize(prefabSize);
  host.addChild(instance);
  return view;
}
