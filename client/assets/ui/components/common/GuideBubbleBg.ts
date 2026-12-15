import { _decorator, Color, Component, Graphics, UITransform } from "cc";
import { guideOverlayStyle } from "../../../configs/guide";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 引导气泡底板绘制组件（#1943 起进 prefab）
 *
 * 原来在 `GuideOverlay.createBubble()` 里 `new Node + addComponent(Graphics)` 手拼
 * 圆角底板 + 金边 —— 静态骨架违反 #1810「UI 静态件只在 prefab」。现在底板节点与
 * 本组件烘进 `GuideOverlay.prefab`，组件按自身 UITransform 尺寸画自己
 * （口径同 HudBackdrop / GlassPanel：Graphics 指令不进 prefab，prefab 给同尺寸空槽位）。
 *
 * `executeInEditMode` 让编辑器里也执行绘制（prefab 所见即运行时所得）；
 * 配色/圆角/线宽默认值与 `guideOverlayStyle` 同源，prefab 序列化值即设计值。
 */
@ccclass("GuideBubbleBg")
@executeInEditMode
export default class GuideBubbleBg extends Component {
  /** 气泡圆角半径（configs/guide.guideOverlayStyle.bubbleRadius 同源） */
  @property
  public radius: number = guideOverlayStyle.bubbleRadius;
  /** 描边线宽（configs/guide.guideOverlayStyle.bubbleBorderWidth 同源） */
  @property
  public borderWidth: number = guideOverlayStyle.bubbleBorderWidth;
  /** 底板填充色（深蓝黑半透明） */
  @property({ type: Color })
  public fill: Color = guideOverlayStyle.colors.bubble.clone();
  /** 描边色（金，与高亮框同色） */
  @property({ type: Color })
  public border: Color = guideOverlayStyle.colors.bubbleBorder.clone();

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
    this.graphics = this.getComponent(Graphics);
    // DontSave(4)：编辑器（executeInEditMode）别把运行时现画的 Graphics 烘进 prefab ——
    // 烘进去会被 audit-prefab-composition 判「内联手画」，且每次保存都产生无意义 diff（#1927）。
    // 项目 cc.d.ts 没暴露 HideFlags，用数值 + 局部断言（引擎 CCObject.hideFlags 运行时必在）。
    (this.graphics as unknown as { hideFlags: number }).hideFlags |= 4;
    this.repaint();
  }

  protected update() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width === this.lastWidth && height === this.lastHeight) return;
    this.repaint();
  }

  /** 按当前内容尺寸重画底板（先铺填充再压描边；1px 级 stroke 实机不渲染的坑见 paintRoundedPanel） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const g = this.graphics;
    g.clear();
    g.fillColor = this.fill;
    g.roundRect(-width / 2, -height / 2, width, height, this.radius);
    g.fill();
    g.lineWidth = this.borderWidth;
    g.strokeColor = this.border;
    g.roundRect(-width / 2, -height / 2, width, height, this.radius);
    g.stroke();
  }
}
