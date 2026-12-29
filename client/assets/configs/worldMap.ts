/**
 * 世界地图总览弹窗（#1423，稿 27）**纯数据**契约
 *
 * ## 数据 vs 外观的边界（#2157 收官）
 *
 * 本文件只放「后端快照派生的坐标换算 / 纯数据常量 / prefab 节点名契约」，**不再持有任何
 * UI 样式**：底板与 `world_map_area` 的尺寸全烘进 `WorldMapDialog.prefab`，运行时 TS
 * 只按快照在画域里画连线与图节点。
 *
 * - 节点摆位与连线来自快照 `worldMapNodes` / `worldMapEdges`（管理端「世界地图」编辑器摆的），
 *   没摆的图不进世界地图，两段全空就是空画布。
 * - 地图名与等级真相是服务端 maps 表（快照下发，运营在管理端改），经 mapLabelOf / 档案 level 取。
 * - 坐标换算口径：快照是「原点左上、y 轴向上」的 660×380 画布坐标（与 prefab 的
 *   `world_map_area`、管理端画布、服务端 WORLD_MAP_CANVAS_* 同口径）；画域是
 *   「原点 = 画域中心、y 轴同样向上」—— 只差半格平移，**不做翻转**，换算统一走
 *   `toAreaPoint`（#1495）。别写成 `H/2 - y`（#1470 初版把它当屏幕坐标，整张地图上下镜像，
 *   2026-11-30 用户报「像是相反的」）。
 */

/** 世界地图画布逻辑尺寸（与 `world_map_area`、管理端画布、服务端 WORLD_MAP_CANVAS_* 一致） */
export const worldMapView = { width: 660, height: 380 };

/** 快照画布坐标 → 弹窗地图区局部坐标（#1495 唯一换算入口；返回纯数字，不构造 cc.Vec2） */
export function toAreaPoint(x: number, y: number): { x: number; y: number } {
  return { x: x - worldMapView.width / 2, y: y - worldMapView.height / 2 };
}

/** 连线绘制的**算法参数**（非视觉样式） */
export const WORLD_MAP_ROUTE = { dash: 5, gap: 4, sampleStep: 6 };

/** 高段分界（等级 ≥ 此值转朱红）：业务判定阈值，真相是快照 level，不是 UI 样式 */
export const WORLD_MAP_HIGH_LEVEL = 55;

/** 从快照 label 剥掉的类型后缀（纯文案处理数据，label 真相在快照） */
export const MAP_NAME_SUFFIXES = ["(主城)", "(新手村)", "(中立区)"];

/**
 * 世界地图弹窗**本体** prefab 的运行时契约（#1572）
 *
 * prefab 里只保留 `world_map_area` 一枚静态区域节点；组件引用走序列化的 @property，
 * 不按名字查找。
 */
export const worldMapDialogPrefab = {
  nodes: {
    mapArea: "world_map_area",
  },
};
