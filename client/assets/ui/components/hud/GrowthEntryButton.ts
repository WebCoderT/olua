import { _decorator, Color, Component, Graphics, UITransform } from "cc";
import { T } from "../../../configs/layout/tokens";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * 成长线入口按钮的外观零件（稿 04-hud `.subbtn`：胶囊底 + 金描边 + 矢量图标，#1381/#1394）
 *
 * 静态外观（底色 / 描边 / 图标形状）由本组件画在自身 Graphics 上并**随 prefab 序列化**
 * （`executeInEditMode`：编辑器里也执行绘制，prefab 所见即运行时所得）；
 * 文字（Label）在 prefab 的子节点里，改版式直接改 prefab。
 *
 * **底色也由本组件画、不再用 Sprite**：Cocos 3.x 一个节点只能挂一个渲染组件
 * （Sprite / Label / Graphics 互斥），Sprite + addComponent(Graphics) 会在实例化时
 * 报「conflicts with the existing 'cc.Sprite'」——与 VectorPlate 同一套画法。
 *
 * 点击行为不在本组件 —— 运行时由 GrowthEntries 按入口 key 接回调（与 BottomNavButton
 * 的 handlers 同思路），这里只管「长什么样」。
 *
 * @property kind 图标形状："title" 称号（奖牌）/ "soul" 元神（灵焰）/ "rebirth" 转生（旋转箭头）/
 *                "fashion" 时装（短衫）/ "noble" 贵族（王冠）；其余值不画图标
 */
@ccclass("GrowthEntryButton")
@executeInEditMode
export default class GrowthEntryButton extends Component {
  /** 图标形状（title 奖牌 / soul 灵焰 / rebirth 转生轮 / fashion 时装衫 / noble 王冠） */
  @property
  public kind: string = "title";
  /** 胶囊底色（原 Sprite 调色值，#1394 改由 Graphics 填充；取 glass 令牌 = rgba(25,18,9,.86)） */
  @property
  public bgColor: Color = T.surface.glass.clone();
  /** 胶囊描边（稿 line-2） */
  @property
  public borderColor: Color = T.line[2].clone();
  /** 图标描边色（稿 gold-3） */
  @property
  public iconColor: Color = T.gold[3].clone();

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

  /** 按当前内容尺寸重画描边与图标（尺寸变化后下一帧自动触发） */
  public repaint() {
    const transform = this.getComponent(UITransform);
    if (!transform || !this.graphics) return;
    const { width, height } = transform.contentSize;
    if (width <= 0 || height <= 0) return;
    this.lastWidth = width;
    this.lastHeight = height;
    const g = this.graphics;
    g.clear();
    // 胶囊（圆角矩形，半径 = 高度一半压到边内 0.5px）：先填底色再描边（同一条路径）
    const r = height / 2 - 0.5;
    g.fillColor = this.bgColor;
    g.roundRect(-width / 2 + 0.5, -height / 2 + 0.5, width - 1, height - 1, r);
    g.fill();
    g.lineWidth = 1;
    g.strokeColor = this.borderColor;
    g.stroke();
    // 矢量图标：左置，中心 x = -width/2 + 13 + 6.5（稿 .subbtn：padding 13 + 13px 图标，与文字留 6px 间距）
    const iconX = -width / 2 + 19.5;
    if (this.kind === "title") this.drawMedal(g, iconX, 0);
    else if (this.kind === "soul") this.drawFlame(g, iconX, 0);
    else if (this.kind === "rebirth") this.drawRebirth(g, iconX, 0);
    else if (this.kind === "fashion") this.drawFashion(g, iconX, 0);
    else if (this.kind === "noble") this.drawNoble(g, iconX, 0);
  }

  /**
   * 稿 SVG 坐标 → 本地坐标（稿图标都是 24×24 视框，按 13px 落地，#1839）：
   * x 取 (x−12)×s、y 翻转（SVG y 向下、Cocos y 向上）
   */
  private svgPoint(cx: number, cy: number, x: number, y: number): [number, number] {
    const s = 13 / 24;
    return [cx + (x - 12) * s, cy + (12 - y) * s];
  }

  /** 转生图标（稿：顺时针旋转箭头 —— 大圆弧留出右上缺口 + 箭头两笔） */
  private drawRebirth(g: Graphics, cx: number, cy: number) {
    g.lineWidth = 1.4;
    g.strokeColor = this.iconColor;
    // 圆弧：从右上 44.5° 逆时针画到 360°（缺口在 0°~44.5°，折线近似保证渲染确定性）；
    // 稿坐标域（24 视框、y 向下）里取点，再经 svgPoint 落本地坐标
    const steps = 26;
    for (let i = 0; i <= steps; i++) {
      const a = ((44.5 + ((360 - 44.5) * i) / steps) * Math.PI) / 180;
      const [px, py] = this.svgPoint(cx, cy, 12 + 8 * Math.cos(a), 12 - 8 * Math.sin(a));
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.stroke();
    // 箭头（稿 M20.6 3.2v4.6H16：竖笔 + 横笔）
    this.polyline(g, cx, cy, [[20.6, 3.2], [20.6, 7.8], [16, 7.8]]);
    g.stroke();
  }

  /** 时装图标（稿：短衫 —— 左袖 / 衣身 / 右袖 + 领口弧） */
  private drawFashion(g: Graphics, cx: number, cy: number) {
    g.lineWidth = 1.4;
    g.strokeColor = this.iconColor;
    this.polyline(g, cx, cy, [[8.8, 4], [4, 7.2], [6.3, 10.2], [8, 9], [8, 20], [16, 20], [16, 9], [17.7, 10.2], [20, 7.2], [15.2, 4], [8.8, 4]]);
    g.stroke();
    // 领口（稿 c 0.7 1.3 1.8 2 3.2 2 s 2.5 -.7 3.2 -2：两段贝塞尔）
    this.cubic(g, cx, cy, [8.8, 4], [9.5, 5.3], [10.6, 6], [12, 6]);
    this.cubic(g, cx, cy, [12, 6], [13.4, 6], [14.5, 5.3], [15.2, 4]);
    g.stroke();
  }

  /** 贵族图标（稿：王冠 —— 冠底横线 + 三尖冠体） */
  private drawNoble(g: Graphics, cx: number, cy: number) {
    g.lineWidth = 1.4;
    g.strokeColor = this.iconColor;
    // 冠底横线（稿 M4.5 16.5h15）
    this.polyline(g, cx, cy, [[4.5, 16.5], [19.5, 16.5]]);
    g.stroke();
    // 冠体（稿 M4.5 16.5 3.2 8 4.8 3.1 ... 折线闭合）
    this.polyline(g, cx, cy, [[4.5, 16.5], [3.2, 8], [8, 11.1], [12, 5.6], [16, 11.1], [20.8, 8], [19.5, 16.5]]);
    g.stroke();
  }

  /** 折线辅助：按稿坐标域逐点落本地坐标 */
  private polyline(g: Graphics, cx: number, cy: number, points: Array<[number, number]>) {
    points.forEach(([x, y], i) => {
      const [px, py] = this.svgPoint(cx, cy, x, y);
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    });
  }

  /** 三次贝塞尔辅助：起点 + 三控制点，全部按稿坐标域落本地坐标 */
  private cubic(g: Graphics, cx: number, cy: number, p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number]) {
    const [x0, y0] = this.svgPoint(cx, cy, ...p0);
    g.moveTo(x0, y0);
    const [a, b] = this.svgPoint(cx, cy, ...p1);
    const [c, d] = this.svgPoint(cx, cy, ...p2);
    const [e, f] = this.svgPoint(cx, cy, ...p3);
    g.bezierCurveTo(a, b, c, d, e, f);
  }

  /** 称号图标：奖牌（圆牌 + 下垂绶带两笔），13×13 视框 */
  private drawMedal(g: Graphics, cx: number, cy: number) {
    g.lineWidth = 1.4;
    g.strokeColor = this.iconColor;
    // 牌：圆心略上
    g.circle(cx, cy + 1.6, 3.9);
    g.stroke();
    // 绶带：左右两笔向内收（V 字底）
    g.moveTo(cx - 3.4, cy - 1.6);
    g.lineTo(cx - 1.8, cy - 6);
    g.lineTo(cx, cy - 3.2);
    g.lineTo(cx + 1.8, cy - 6);
    g.lineTo(cx + 3.4, cy - 1.6);
    g.stroke();
  }

  /** 元神图标：灵焰（外焰水滴 + 内焰小滴），13×13 视框 */
  private drawFlame(g: Graphics, cx: number, cy: number) {
    g.lineWidth = 1.4;
    g.strokeColor = this.iconColor;
    // 外焰：顶尖下圆的水滴轮廓
    g.moveTo(cx, cy + 6);
    g.bezierCurveTo(cx + 4.6, cy + 1.4, cx + 4.4, cy - 1.6, cx + 3.4, cy - 3.2);
    g.bezierCurveTo(cx + 2.4, cy - 4.8, cx + 0.8, cy - 5.4, cx, cy - 6.2);
    g.bezierCurveTo(cx - 0.8, cy - 5.4, cx - 2.4, cy - 4.8, cx - 3.4, cy - 3.2);
    g.bezierCurveTo(cx - 4.4, cy - 1.6, cx - 4.6, cy + 1.4, cx, cy + 6);
    g.stroke();
    // 内焰：小水滴
    g.circle(cx, cy + 0.4, 1.7);
    g.stroke();
  }
}
