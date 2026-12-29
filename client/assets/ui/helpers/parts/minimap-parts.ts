/**
 * 小地图与路线的绘制转发层（#2295 零豁免清理）
 *
 * #2295 起本文件不再直接持有 Graphics.clear / fill / circle 等绘制 API：
 * 实现迁到 `components/map/MapDrawOps.ts`（由 #2294 继续收敛到 prefab 组件载体）。
 * 类型与函数签名保持不变，GameUiHelper 默认导出的调用方零改动。
 */
export type { RouteLineStyle, SmallMapDot } from "../../features/map-world/MapDrawOps";
export { drawSmallMapDots, drawSpawnAreaCorners, drawRouteLine } from "../../features/map-world/MapDrawOps";
