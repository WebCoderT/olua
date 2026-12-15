import { _decorator, Color, Component, Graphics, Prefab, UITransform } from "cc";
import { T } from "../../../configs/tokens";
import { blockClickThrough } from "../../utils/input/UiHit";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 玻璃底板组件（#1422 组件库批次一，createGlassPlate / createRoundedPanel /
 * createGrowthCenter 三族「圆角填充 + 1px 内缩边」的组件化合并）
 *
 * 骨架本体是 `ui/prefabs/lib/GlassPanel.prefab`：root（本组件 + UITransform + Graphics）。
 * 配色（fill / border / radius）全是 @property（token 缺省），尺寸**随 UITransform
 * 内容尺寸重画**（VectorPlate 同款 update 重画）——编辑器里拖尺寸框即所见即所得。
 * `executeInEditMode` 让 prefab 预览与运行时同一份绘制。
 *
 * 与旧工厂的对应关系：
 * - createGrowthCenter（总览/升级弹窗的中栏底）：fill = surface.sunken、border = line[1]（即本缺省）
 * - createRoundedPanel（行底/面板）：调用方按需改 fill/border，swallowClick 开拦穿透
 * - createGlassPlate（玻璃小块）：同上
 *
 * 摆位与尺寸归调用方；prefab 由 Game 场景的 `Game.glassPanelPrefab` 静态注入
 * （DialogFrame 同款，不走 resources.load）。推广完成后删除三个旧工厂（「换完就删」）。
 */
@ccclass("GlassPanel")
@executeInEditMode
export default class GlassPanel extends Component {
  /** 由 Game 场景在 start 时把 prefab 注入进来（DialogFrame 同款静态引用） */
  private static prefab: Prefab | null = null;
  public static setPrefab(prefab: Prefab | null): void {
    GlassPanel.prefab = prefab;
  }
  public static getPrefab(): Prefab | null {
    return GlassPanel.prefab;
  }

  /** 底色（缺省 = 总览/升级弹窗中栏的沉底） */
  @property
  public fill: Color = T.surface.sunken.clone();
  /** 边框色（缺省 = 总览/升级弹窗中栏的极弱发丝线） */
  @property
  public border: Color = T.line[1].clone();
  /** 圆角半径 */
  @property
  public radius: number = T.radius.r2;
  /** 是否拦截点击穿透（createRoundedPanel 有拦、createGlassPlate 不拦，按用途开） */
  @property
  public swallowClick: boolean = false;

  /** 上次重画时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;

  /**
   * 节点重新激活时重画（#2204）：Graphics 在原生 JSB 下 active=false→true 只换材质、不补几何，
   * 缓存复用弹窗（retainDialogOnClose）重开后底板/描边会整块消失。onLoad + 尺寸变化 update 都不覆盖
   * 这条路径，这里补一次幂等 repaint（clear + 重画，与首次同口径）。
   */
  protected onEnable() {
    this.repaint();
  }

  protected onLoad() {
    if (!this.node.getComponent(Graphics)) this.node.addComponent(Graphics);
    this.repaint();
  }

  protected start() {
    // 拦穿透只在运行时接（编辑器里拦截会挡住预览交互）
    if (this.swallowClick) blockClickThrough(this.node);
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 圆角填充 + 1px 内缩边（**不用 stroke**——1px 描边在实机整条不渲染，引擎坑） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const graphics = this.node.getComponent(Graphics);
    if (!graphics) return;
    graphics.clear();
    graphics.fillColor = this.border;
    graphics.roundRect(-width / 2, -height / 2, width, height, this.radius);
    graphics.fill();
    graphics.fillColor = this.fill;
    graphics.roundRect(-width / 2 + 1, -height / 2 + 1, width - 2, height - 2, Math.max(0, this.radius - 1));
    graphics.fill();
  }
}
