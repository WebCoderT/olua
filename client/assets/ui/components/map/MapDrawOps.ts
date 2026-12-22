/**
 * 地图绘制操作（#2295 从 helpers/parts/minimap-parts.ts 迁出；#2294 继续收敛到 prefab 组件载体）
 *
 * 原说明：小地图与路线数据驱动绘制（点位 / 刷怪区角标 / 路线指示线）
 *
 * 由 GameUiHelper.ts 按域拆出（epic #1115 批次 1，机械搬移零行为变化）：
 * 原类 static 方法改为模块函数；调用方仍经 GameUiHelper 默认导出使用，本文件不直接消费。
 *
 * 静态层（视口 / 点位层 / 路线层 / 标记层）已烘进 prefab（#2264 / #2270）；底图层也烘在
 * SmallMap.prefab，本文件只给底图做尺寸 / 摆位 / 贴图装载（applyMapBase），不创建静态节点。
 */

import { Color, Graphics, Node, Sprite, UITransform, Vec2 } from "cc";
import { fitSlot, paintMapDots, paintRouteDots, paintSpawnCorners, placeAt, setImage } from "../../helpers/parts/view-bindings";
import { loadSpriteFrame } from "../common/SpriteResourceOps";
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
    paintMapDots(graphics, dots);
  }

  /**
   * 在绘制层上补画刷怪区的四角角标（#1778）
   *
   * **故意不 clear**：与 `drawSmallMapDots` 共用同一张 Graphics —— 点先画、角标后画。
   * 几何全在纯函数 `spawnAreaCornerSegments` 里（线段已经算好、也做过窄框夹取），
   * 这里只负责描一条折线，不含任何判断。
   */
export function drawSpawnAreaCorners(graphics: Graphics, segments: SpawnAreaSegment[], color: Color, strokeWidth: number) {
    paintSpawnCorners(graphics, segments, color, strokeWidth);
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
    paintRouteDots(graphics, points, style.color, style.dotRadius, style.dotGap, style.endDotRadius);
  }

/**
 * 把小地图底图槽按当前地图装好：尺寸 / 摆位是运行时数据（随角色移动），贴图异步装载。
 *
 * 底图节点本身烘在 SmallMap.prefab（Sprite + UIOpacity），这里只写动态状态：
 * 按地图世界矩形 × 缩放设 contentSize、按角色偏移摆位、按资源 key 换帧。
 * `stillCurrent` 让异步回调在换图 / 关闭后失效时不落到旧节点上。
 */
export function applyMapBase(
  node: Node,
  src: string,
  width: number,
  height: number,
  scale: number,
  x: number,
  y: number,
  stillCurrent: () => boolean,
): void {
  const transform = node.getComponent(UITransform);
  if (!transform) return;
  fitSlot(transform, width * scale, height * scale);
  placeAt(node, x, y, 0);
  loadSpriteFrame(src, (frame) => {
    if (!stillCurrent()) return;
    const sprite = node.getComponent(Sprite);
    if (sprite) setImage(sprite, frame);
  });
}

/** 清空路线层（数据驱动绘制，静态 Graphics 槽位来自 prefab） */
export function clearRouteLayer(graphics: Graphics): void {
  graphics.clear();
}
