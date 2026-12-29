import { Color } from "cc";
import { T } from "./tokens";

/**
 * 小地图配置（右上角常驻 HUD）
 * 底图 / 网格层烘在 SmallMap.prefab：底图按当前地图的 preview.jpg 换帧，随角色平移；
 * 视野按「内容区 ↔ 世界视野」等比缩放换算：角色点在内容区中心，视野内的怪物按真实相对位置
 * 画红点（不显示朝向），视野外的怪物不显示；自动寻路期间还会画路线指示线（与大地图路线同源，
 * 白色点状线，见本文件的 route* 几项）。位置与尺寸在 ui/features/map-preview/SmallMap.prefab，
 * 本文件只管视野、点位与刷新频率。
 */
export const smallMapConfig = {
  /**
   * 视野半径（世界单位）：内容区**横向**覆盖的世界范围 = 2 × 视野半径
   * 纵轴按同一比例缩放（等比，不拉伸地图），可见世界范围 = 2 × 视野半径 × 内容区高 / 内容区宽
   * 想让整张地图都装进小地图 → 把它调到「地图宽度的一半」以上（#1150 换图后各图宽度不同：
   * 最窄 1872、最宽 10224 像素，取 5200 可覆盖绝大多数图）
   */
  viewRadius: 600,
  /** 角色点半径（像素；稿 .map-view .me 是 8px 直径的白点） */
  roleDotRadius: 4,
  /** 怪物点直径半径（像素；稿 .mob 是 5px 直径） */
  monsterDotRadius: 2.5,
  /** 角色点颜色（稿 #F7E9C6 = gold-5 高光金） */
  roleDotColor: T.gold[5],
  /** 角色点外环半径（稿 .me::after：inset -6 → 半径 4+6=10 的 1px 环，alpha .5） */
  roleDotRingRadius: 10,
  /** 怪物点颜色（稿 var(--ember-3)） */
  monsterDotColor: T.ember[3],
  /** 路线指示线颜色（白色点状线：自动寻路期间画在小地图上的路线；与大地图的 routeLine 同一处路线） */
  routeColor: Color.WHITE.clone().set(255, 255, 255, 235),
  /** 路线单个点半径（像素） */
  routeDotRadius: 1.6,
  /** 路线相邻点间距（像素） */
  routeDotGap: 6,
  /** 路线终点圆点半径（像素）：比途中的点大一圈 */
  routeEndDotRadius: 4.5,
  /** 刷新间隔（毫秒）：坐标文本与红点的重绘频率（怪物移动平滑度与重绘开销的平衡） */
  refreshInterval: 100,
};

/**
 * 小地图缩放（内容区像素 / 世界单位）
 * 由「内容区横向覆盖 2 × viewRadius 的世界范围」反推；坐标点与路线换算都用它，
 * 保证两者口径一致（换 viewRadius 即整体放大/缩小，点位不会跑偏）
 * @param contentWidth 内容区宽度（像素，SmallMap.prefab 的 MapViewAnchor 节点尺寸）
 */
export function getSmallMapScale(contentWidth: number) {
  return contentWidth / (2 * smallMapConfig.viewRadius);
}
