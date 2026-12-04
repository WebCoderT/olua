import { _decorator, Color, Component, Graphics, Size, UITransform } from "cc";
import { T } from "../../../configs/layout/tokens";
import { drawGlassPlate } from "../../helpers/parts/dialog-builder";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 小地图 rail 入口按钮的底板外观零件（稿 ui.css `.map-rail button`：深底 + 发丝边圆角板，#1407）
 *
 * rail 的 7 颗入口按钮（世界/线路/排行榜/成就/消息/设置/声音）样式完全同构、只差文案，
 * 版式只有一份在 `ui/prefabs/hud/MapEntryButton.prefab`（同 #1387 GrowthEntryButton 口径：
 * 一份通用样式 prefab + 运行时按 `smallMapEntries.entries` 实例化 N 份，调用处只写文字）。
 *
 * 静态外观（底色 / 描边 / 圆角）由本组件画在自身 Graphics 上并**随 prefab 序列化**
 * （`executeInEditMode`：编辑器里也执行绘制，prefab 所见即运行时所得）；
 * 绘制几何复用 `drawGlassPlate`（1px 描边实机不渲染 → 先描边色铺满再内缩填底色的那套，
 * 与 createGlassPlate 同源，rail 按钮换 prefab 前后零视觉变化）。
 * 文字（Label）在 prefab 的子节点里，改版式直接改 prefab。
 *
 * **底色也由本组件画、不再用 Sprite**：Cocos 3.x 一个节点只能挂一个渲染组件
 * （Sprite / Label / Graphics 互斥）—— 与 GrowthEntryButton / VectorPlate 同一套画法。
 *
 * 点击行为不在本组件 —— 运行时由 SmallMap.createEntryButtons 按入口 key 接回调，这里只管「长什么样」。
 */
@ccclass("MapEntryButton")
@executeInEditMode
export default class MapEntryButton extends Component {
  /** 底板色（稿 `.map-rail button` 的 surface-2 深底） */
  @property
  public fillColor: Color = T.surface[2].clone();
  /** 描边色（稿 line-2 发丝边） */
  @property
  public borderColor: Color = T.line[2].clone();
  /** 圆角（稿 r-2） */
  @property
  public radius: number = T.radius.r2;

  /** 上次画板时的尺寸（未变化不重画） */
  private lastWidth = 0;
  private lastHeight = 0;
  private graphics: Graphics | null = null;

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

  /** 按当前内容尺寸重画底板（尺寸变化后下一帧自动触发） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    drawGlassPlate(this.graphics, new Size(width, height), this.radius, this.borderColor, this.fillColor);
  }
}
