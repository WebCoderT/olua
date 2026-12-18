import { _decorator, Color, Component, Graphics, Label, Node, tween } from "cc";
import { loadingLayout } from "../../../configs/scenes";

const { ccclass, property, executeInEditMode } = _decorator;

/**
 * Loading 场景「随进度连续变化」的绘制载体（#2142；#2303 起归入 common/）
 *
 * #2303 口径：组件载体是 prefab / 场景上的静态件，按 @property 绘制自己；本文件从
 * `ui/components/` 根级移到 `ui/components/common/`，与 VectorBarFill / NobleProgressView
 * 等绘制载体同目录。宿主 `Loading.ts` 只调 `setProgress(ratio)` 数据接口，不碰样式 API。
 *
 * Loading 的常驻元素已全部烘进 `Loading.scene`（背景 / 环 / 文字 / 底部条 / 四阶段 / 失败面板），
 * 只剩这几样是**随加载进度连续变化**、场景烘不出来的矢量绘制：
 * ① 进度弧（底轨恒在 + 金色弧随 ratio 增长）；② 底部条填充宽度与末端亮点；
 * ③ 四阶段圆点与文字的三态色。它们按「绘制组件画自己」的口径收在本组件里，
 * 几何 / 配色全部读 `configs/scenes.loadingLayout`（唯一来源，组件不写死样式值），
 * `Loading.ts` 只调 `setProgress(ratio)` 一个数据接口 —— 与 RatioBar / MonsterInfoPanelView 同性质。
 *
 * `executeInEditMode` 让编辑器里打开场景就能看到静态底轨 / 刻度（所见即所得）；
 * 刻度圈慢转属于「播动画」，在本组件 onLoad 起一次 tween（不重建节点、不改样式定义）。
 */
@ccclass("LoadingProgressView")
@executeInEditMode
export default class LoadingProgressView extends Component {
  /** 外圈刻度（静态画一次，整圈节点慢转） */
  @property({ type: Node })
  public ringTicksNode: Node | null = null;
  /** 进度弧（底轨 + 弧，同一个 Graphics 上重画） */
  @property({ type: Node })
  public ringArcNode: Node | null = null;
  /** 底部条填充（宽度 + 末端亮点，同一个 Graphics 上重画；节点 anchor 左中，原点在条左端） */
  @property({ type: Node })
  public barFillNode: Node | null = null;
  /** 四阶段圆点（三态色重画） */
  @property([Node])
  public stepDotNodes: Node[] = [];
  /** 四阶段文字（三态色） */
  @property([Node])
  public stepLabelNodes: Node[] = [];

  private ringGraphics: Graphics | null = null;
  private ticksGraphics: Graphics | null = null;
  private fillGraphics: Graphics | null = null;
  private dotGraphics: Graphics[] = [];
  private labels: Label[] = [];

  protected onLoad() {
    this.ringGraphics = this.ringArcNode?.getComponent(Graphics) ?? null;
    this.ticksGraphics = this.ringTicksNode?.getComponent(Graphics) ?? null;
    this.fillGraphics = this.barFillNode?.getComponent(Graphics) ?? null;
    this.dotGraphics = this.stepDotNodes.map((n) => n?.getComponent(Graphics) ?? null).filter((g): g is Graphics => !!g);
    this.labels = this.stepLabelNodes.map((n) => n?.getComponent(Label) ?? null).filter((l): l is Label => !!l);
    this.paintTicks();
    this.setProgress(0);
    // 外圈刻度慢转 = 播动画（项目规则允许的四类事之一），组件内部起一次，不碰样式定义
    if (this.ringTicksNode) {
      tween(this.ringTicksNode).by(loadingLayout.ring.ticks.rotateMs / 1000, { angle: -360 }).repeatForever().start();
    }
  }

  /** 外圈刻度静态画一次（executeInEditMode：编辑器里也看得见） */
  private paintTicks() {
    const g = this.ticksGraphics;
    if (!g) return;
    const ticks = loadingLayout.ring.ticks;
    g.clear();
    g.lineWidth = 2;
    g.strokeColor = ticks.color;
    for (let i = 0; i < ticks.count; i++) {
      const angle = (i * ticks.stepDeg * Math.PI) / 180;
      g.moveTo(Math.cos(angle) * ticks.inner, Math.sin(angle) * ticks.inner);
      g.lineTo(Math.cos(angle) * ticks.outer, Math.sin(angle) * ticks.outer);
    }
    g.stroke();
  }

  /** 数据接口：进度 0~100，重画弧 / 条 / 亮点 / 四阶段三态色 */
  public setProgress(ratio: number) {
    const r = Math.max(0, Math.min(100, ratio));
    this.paintRing(r);
    this.paintBar(r);
  }

  private paintRing(ratio: number) {
    const g = this.ringGraphics;
    if (!g) return;
    const ring = loadingLayout.ring;
    g.clear();
    g.lineWidth = ring.trackWidth;
    g.strokeColor = ring.trackColor;
    g.circle(0, 0, ring.radius);
    g.stroke();
    if (ratio <= 0) return;
    g.lineWidth = ring.barWidth;
    g.strokeColor = ring.barColor;
    g.arc(0, 0, ring.radius, -Math.PI / 2, progressArcEndAngle(ratio), false);
    g.stroke();
  }

  private paintBar(ratio: number) {
    const bar = loadingLayout.bar;
    const clamped = Math.max(0, Math.min(1, ratio / 100));
    const filledWidth = Math.max(1, bar.width * clamped);
    const g = this.fillGraphics;
    if (g) {
      g.clear();
      // 填充：节点 anchor 左中、原点在条左端，矩形从原点向右长
      g.fillColor = bar.fillColor;
      g.rect(0, -bar.height / 2, filledWidth, bar.height);
      g.fill();
      // 末端亮点：同一个 Graphics 上叠加画圆（颜色 = 当前阶段色）
      const steps = bar.steps;
      let nowIndex = steps.findIndex((step) => ratio < step.until);
      if (nowIndex < 0) nowIndex = steps.length - 1;
      const knobColor = indexColor(bar, nowIndex);
      g.fillColor = knobColor;
      g.circle(filledWidth, 0, bar.knobSize / 2);
      g.fill();
    }

    const steps = bar.steps;
    let nowIndex = steps.findIndex((step) => ratio < step.until);
    if (nowIndex < 0) nowIndex = steps.length - 1;
    this.dotGraphics.forEach((dot, index) => {
      dot.clear();
      dot.fillColor = indexColor(bar, index, nowIndex);
      dot.circle(0, 0, bar.stepDot / 2);
      dot.fill();
    });
    this.labels.forEach((label, index) => {
      label.color = indexColor(bar, index, nowIndex);
    });
  }
}

/**
 * 进度弧终点角（顺时针，12 点起）。
 *
 * Cocos 3.8.7 的 `Graphics.arc` 在 `counterclockwise=false` 时会把正的 `endAngle - startAngle`
 * 强制减去 2π 画补弧（见 `cocos/2d/assembler/graphics/helper.ts`）——传递增终点角会得到
 * `2π*(1-ratio)`：低百分比接近满圈、接近 100% 反而趋近于零。终点角必须递减，
 * 才是「百分比越高、金弧越长」。
 */
export function progressArcEndAngle(ratio: number): number {
  const r = Math.max(0, Math.min(100, ratio)) / 100;
  return -Math.PI / 2 - Math.PI * 2 * r;
}

/** 三态色：已完成 / 进行中 / 未开始（数据驱动，值来自 loadingLayout.bar） */
function indexColor(bar: (typeof loadingLayout)["bar"], index: number, nowIndex?: number): Color {
  const now = nowIndex ?? index;
  return index < now ? bar.stepDoneColor : index === now ? bar.stepNowColor : bar.stepIdleColor;
}
