/**
 * 世界地图总览弹窗（#1423，稿 27）**纯数据**契约
 *
 * ## 数据 vs 外观的边界（#2157 收官）
 *
 * 本文件只放「后端快照派生的坐标换算 / 纯数据常量 / prefab 节点名契约」，**不再持有任何
 * UI 样式**：颜色、字号、圆点半径、相对偏移、图例位置、标题位置全部烘进
 * `WorldMapDialog.prefab`（`gen-worldmap-static.cjs` 烘连线/选中圈，`gen-worldmap-nodes.cjs`
 * 烘图节点模板），编辑器里所见即运行时所得；运行时 TS 只填文字、切 active、按快照摆位。
 *
 * - 节点摆位与连线来自快照 `worldMapNodes` / `worldMapEdges`（管理端「世界地图」编辑器摆的），
 *   没摆的图不进世界地图，两段全空就是空画布。
 * - 地图名与等级真相是服务端 maps 表（快照下发，运营在管理端改），经 mapLabelOf / 档案 level 取。
 * - 坐标换算口径：快照是「原点左上、y 轴向上」的 760×560 画布坐标（管理端写库口径，与
 *   地图世界坐标同惯例）；弹窗画域是「原点 = 地图区中心、y 轴同样向上」——只差半格平移，
 *   **不做翻转**，换算统一走 `toAreaPoint`（#1495）。别写成 `H/2 - y`（#1470 初版把它当
 *   屏幕坐标，整张地图上下镜像，2026-11-30 用户报「像是相反的」）。
 */

/** 稿 27 SVG viewBox 尺寸（节点坐标的参照系；纯数字，不是 UI 样式） */
export const worldMapView = { width: 760, height: 560 };

/** 快照画布坐标 → 弹窗地图区局部坐标（#1495 唯一换算入口；返回纯数字，不构造 cc.Vec2） */
export function toAreaPoint(x: number, y: number): { x: number; y: number } {
  return { x: x - worldMapView.width / 2, y: y - worldMapView.height / 2 };
}

/**
 * 外壳宿主配置（dialog-kit 旧 openFrame 接口要求的最小字段）
 *
 * 标题**外观**烘在 prefab 里（"世界地图" 那条 `_string` override）；这里只给宿主节点名与
 * 一条与 prefab 同值的标题文案兜底。`width/height` 是宿主行为容器的尺寸（无视觉像素，
 * dialog-kit 注释明确不算样式）。
 */
export const WORLD_MAP_DIALOG = { name: "world_map_dialog", title: "世界地图", width: 960, height: 600 };

/** 连线绘制的**算法参数**（非视觉样式）：线色/线宽在 prefab 的 route Graphics 里烘死 */
export const WORLD_MAP_ROUTE = { dash: 5, gap: 4, sampleStep: 6 };

/** 高段分界（等级 ≥ 此值转朱红）：业务判定阈值，真相是快照 level，不是 UI 样式 */
export const WORLD_MAP_HIGH_LEVEL = 55;

/** 从快照 label 剥掉的类型后缀（纯文案处理数据，label 真相在快照） */
export const MAP_NAME_SUFFIXES = ["(主城)", "(新手村)", "(中立区)"];

/**
 * 世界地图弹窗**本体** prefab 的运行时契约（#1572）
 *
 * 与 `configs/character.ts` 的 roleInfoDialogPrefab / `DialogFrame.ts` 的 dialogFramePrefab 同一套：
 * prefab 里的固定节点名登记在这里，是守点断言 prefab 结构的单一真相（改层级 / 重命名节点要
 * 同步这里，否则守点红）。组件引用走 prefab 序列化的 @property，不按名字查找。
 */
export const worldMapDialogPrefab = {
  nodes: {
    mapArea: "world_map_area",
    hereBar: "world_map_here",
    hereLabel: "here_label",
    hereGo: "here_go",
    titleMain: "map_title",
    titleSub: "map_title_sub",
    legend: "map_legend",
    legendCity: "legend_city",
    legendField: "legend_field",
    legendHigh: "legend_high",
    legendRoute: "legend_route",
    nodeTemplate: "world_map_node_tpl",
  },
};
