/**
 * 小地图与路线：数据驱动绘制（点位 / 刷怪区角标 / 路线指示线）
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 *
 * 静态层（底图 / 视口 / 网格 / 点位层 / 路线层 / 标记层）已烘进 prefab（#2264 / #2270），
 * 本文件只保留 draw* 纯绘制与类型，不再提供创建静态节点的工厂。
 */

import { Color, Graphics, Node, Sprite, UITransform, Vec2 } from "cc";
import UiHelper from "../UiHelper";
import type { SpawnAreaSegment } from "../../utils/layout/spawnAreaMarks";

/**
 * 路线指示线样式（点状线）
 * 路线不是实线，而是沿折线等距铺一串圆点，终点再画一个更大的圆点表示目的地；
 * 颜色/半径/间距都由调用方的配置传进来（绘制层坐标单位：大地图是世界像素，小地图/预览是像素）
 */
export interface RouteLineStyle {
  /** 点与终点圆点的颜色 */
  color: Color;
  /** 单个点半径 */
  dotRadius: number;
  /** 相邻点间距（需大于 2 × dotRadius，否则点会连成一团） */
  dotGap: number;
  /** 终点圆点半径（比普通点大一圈，一眼看出目的地） */
  endDotRadius: number;
}

/** 小地图坐标点（地图内容区本地坐标，调用方负责把世界坐标换算过来） */
export interface SmallMapDot {
  /** 相对内容区中心的横向偏移 */
  x: number;
  /** 相对内容区中心的纵向偏移 */
  y: number;
  /** 点颜色 */
  color: Color;
  /** 点半径 */
  radius: number;
  /**
   * 外环半径（可选；稿 `.map-view .me::after`：玩家点带一圈半透明细环，怪物点没有）
   * 环宽恒 1px，颜色与点同色、alpha 减半
   */
  ringRadius?: number;
}

  /** 在绘制层上重绘全部坐标点（先清空再画，重绘频率由调用方节流） */
export function drawSmallMapDots(graphics: Graphics, dots: SmallMapDot[]) {
    graphics.clear();
    dots.forEach((dot) => {
      if (dot.ringRadius) {
        graphics.lineWidth = 1;
        graphics.strokeColor = (() => {
          const ring = dot.color.clone();
          ring.a = Math.round(ring.a * 0.5);
          return ring;
        })();
        graphics.circle(dot.x, dot.y, dot.ringRadius);
        graphics.stroke();
      }
      graphics.fillColor = dot.color;
      graphics.circle(dot.x, dot.y, dot.radius);
      graphics.fill();
    });
  }

  /**
   * 在绘制层上补画刷怪区的四角角标（#1778）
   *
   * **故意不 clear**：与 `drawSmallMapDots` 共用同一张 Graphics —— 点先画、角标后画。
   * 几何全在纯函数 `spawnAreaCornerSegments` 里（线段已经算好、也做过窄框夹取），
   * 这里只负责描一条折线，不含任何判断。
   */
export function drawSpawnAreaCorners(graphics: Graphics, segments: SpawnAreaSegment[], color: Color, lineWidth: number) {
    if (segments.length === 0) return;
    graphics.lineWidth = lineWidth;
    graphics.strokeColor = color;
    segments.forEach((segment) => {
      graphics.moveTo(segment.x1, segment.y1);
      graphics.lineTo(segment.x2, segment.y2);
    });
    graphics.stroke();
  }

  /**
   * 在绘制层上重绘路线指示线（传入已换算到本绘制层的坐标点，起点即角色所在点）
   * 画法为「点状线」：沿折线按弧长等距铺一串圆点，最后在终点画一个更大的圆点；
   * 跨折点用「余量结转」保证两段交界处的点间距与本段一致，不会在拐角处挤成一坨；
   * 每个圆点内部自带 moveTo（引擎 helper.ellipse 实现），所以点与点之间不会被连成多边形
   * @param points 路线坐标点（本绘制层坐标系，至少 1 个点）
   * @param style 样式（颜色 / 点半径 / 点间距 / 终点半径）
   */
export function drawRouteLine(graphics: Graphics, points: Vec2[], style: RouteLineStyle) {
    graphics.clear();
    if (points.length === 0) return;
    const radius = Math.max(0.5, style.dotRadius);
    // 间距至少为点直径 + 1，避免配置写小了把点状线画成一条实线
    const gap = Math.max(style.dotGap, radius * 2 + 1);
    graphics.fillColor = style.color;
    if (points.length > 1) {
      /** 本段第一个点距段首的距离（跨段结转，保证折点两侧的点间距均匀） */
      let carried = 0;
      for (let i = 1; i < points.length; i++) {
        const from = points[i - 1];
        const to = points[i];
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const length = Math.sqrt(dx * dx + dy * dy);
        if (length <= 0) continue;
        // 本段比待走的距离还短：一个点都放不下，把待走距离扣掉后直接进下一段
        if (carried > length) {
          carried -= length;
          continue;
        }
        for (let offset = carried; offset <= length; offset += gap) {
          const ratio = offset / length;
          graphics.circle(from.x + dx * ratio, from.y + dy * ratio, radius);
        }
        // 段末距本段最后一个点的余量 → 折算成下一段从段首起多远放点
        carried = gap - ((length - carried) % gap);
      }
      // #1352：所有圆点一次 fill（圆点各自带 moveTo 不会连成多边形）——
      // 大图整幅路线 270+ 个点逐点 fill 是 30 次重绘/秒 × 270 次提交，批量后一次提交
      graphics.fill();
    }
    // 终点圆点：比途中的点大一圈，标出目的地
    const end = points[points.length - 1];
    graphics.circle(end.x, end.y, style.endDotRadius);
    graphics.fill();
  }

/** 清空地图路线绘制层（#2301：绘制指令收在本助手，View 只传数据接口） */
export function clearRouteLayer(graphics: Graphics | null): void {
    if (!graphics) return;
    graphics.clear();
}

/**
 * 按地图数据刷新小地图底图（#2301）
 *
 * 尺寸 / 缩放 / 平移与资源 key 全是业务数据；静态展示节点与几何仍归 prefab。
 * `stillCurrent` 由调用方判断换图 / 销毁，避免异步回调盖回旧图。
 */
export function applyMapBase(
    node: Node | null,
    src: string,
    width: number,
    height: number,
    scale: number,
    x: number,
    y: number,
    stillCurrent: () => boolean,
): void {
    if (!node) return;
    const transform = node.getComponent(UITransform);
    if (!transform) return;
    transform.setContentSize(width, height);
    node.setScale(scale, scale, 1);
    node.setPosition(x, y, 0);
    if (!src) return;
    UiHelper.loadSprite(src, (frame) => {
        if (!stillCurrent() || !node.isValid) return;
        const sprite = node.getComponent(Sprite);
        if (sprite && sprite.isValid) sprite.spriteFrame = frame;
    });
}
