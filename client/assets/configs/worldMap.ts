/**
 * 世界地图总览弹窗（#1423，稿 27-world-map）布局数据
 *
 * **节点摆位与连线不再在这里**（#1470）：管理端「世界地图」编辑器把图摆上画布、
 * 图与图之间连线，经快照 `worldMapNodes` / `worldMapEdges` 下发（`configs/game-config`
 * 的运行时表），客户端弹窗照画 —— 没摆的图不进世界地图，两段全空就是空画布。
 * **域块色带 / 域名标注 / 右栏域卡已整体退役**（#1478 → 稿 27 新版）：运营配什么画什么；
 * 弹窗只留一张铺满的世界地图 + 左上标题 + 右下角图例 + 底部详情横条（点节点出名称/等级）。
 *
 * **地图名不在这里** —— 名字与等级的真相是服务端 maps 表（配置快照下发，
 * 运营在管理端改），运行时经 mapLabelOf / mapLevel 取。
 *
 * 坐标系：快照摆位是「原点左上、**y 轴向上**」的 760×560 画布坐标（管理端写库口径，
 * 与地图世界坐标同一惯例）；弹窗画域是「原点 = 地图区中心、y 轴同样向上」——
 * 两者只差半格平移，**不做翻转**，换算统一走 `toAreaPoint`（#1495）。
 * 地图区在弹窗内的摆位见 mapArea。
 */
import { Color, Size, Vec2 } from "cc";
import { T } from "./tokens";

/** 稿 27 SVG viewBox 尺寸（节点坐标的参照系；地图区按此等比绘制） */
export const worldMapView = { width: 760, height: 560 };

/**
 * 快照画布坐标 → 弹窗地图区局部坐标（#1495，唯一换算入口）
 *
 * 快照口径：760×560、原点左上、**y 轴向上**（管理端 `toCanvasPoint` 写库时翻出来的，
 * 库里的 y 越大越靠上）。画域口径：原点 = 地图区中心、y 轴同样向上。
 * 所以只需要 `x - W/2` / `y - H/2` 平移半格。
 *
 * **别写成 `H/2 - y`**：#1470 初版就是那么写的（把它当屏幕坐标了），结果整张世界地图
 * 上下镜像 —— 管理端摆在上方的图，客户端画在下方（2026-11-30 用户报「像是相反的」）。
 */
export function toAreaPoint(x: number, y: number): Vec2 {
  return new Vec2(x - worldMapView.width / 2, y - worldMapView.height / 2);
}

export const worldMapLayout = {
  name: "world_map_dialog",
  title: "世界地图",
  /** 弹窗 960×600；地图区铺满（左右各留白 16），下方一条横贯通详情条（稿 27 删右栏后的新版） */
  size: new Size(960, 600),
  mapArea: { name: "world_map_area", position: new Vec2(0, -13), size: new Size(928, 514) },
  /** 左上标题（主标题 + 副标题；稿 27 的「山河万里图 / 九州分野」） */
  mapTitle: {
    main: "山河万里图", sub: "九州分野",
    mainPos: new Vec2(-362, 220), subPos: new Vec2(-362, 201),
    mainSize: new Size(180, 22), subSize: new Size(180, 14),
  },
  /** 右下角图例（主城 / 野外 / 高段 / 步行链路） */
  legend: { position: new Vec2(313, -250), itemWidth: 74, dotSize: 7, routeWidth: 10, routeHeight: 2 },

  /**
   * 连线样式（#1470）：实线照画、虚线用 dash/gap 断续；线色与宽度实/虚共用。
   *
   * 亮度是 #1495 调过的：设计稿 27 里这条线是**装饰性路线**（`.route` rgba(194,146,69,.26)
   * + 1px），现在它承载的是运营画的传送关系，26% / 1px 在深底上和背景融成一片（用户报
   * 「客户端看不到线」）。色相不动，alpha 66→132、线宽 1→1.6，`width` 提成配置项。
   */
  route: { color: new Color(194, 146, 69, 132), width: 1.6, dash: 5, gap: 4 },

  /**
   * 曲线弧度（#1495）：连线可以拖成二次贝塞尔，`curve` 是**控制点相对中点的垂直偏移**
   * （画布单位，正 = 沿 a→b 方向的左手侧），0 = 直线。
   *
   * `sampleStep` 只是虚线切段的离散精度（越小越圆滑、顶点越多）—— 客户端不做范围校验，
   * 弧度上限在服务端（`WORLD_MAP_EDGE_CURVE_LIMIT`）与管理端拖拽臂长里。
   */
  curve: { sampleStep: 6 },

  /** 节点样式 */
  node: {
    fieldRadius: 3, cityRadius: 6, glowRadius: 14,
    /** 高段分界（≥ 此等级节点转朱红；#1423 三段域的「西南段」起点） */
    highLevel: 55,
    /** 底部详情横条底色（生成器快照对应项） */
    hereFill: new Color(0, 0, 0, 76),
    fieldColor: new Color(237, 226, 204, 128),
    fieldLowColor: new Color(237, 226, 204, 87),
    fieldHighColor: new Color(255, 138, 98, 184),   // Lv.55+ 高段朱红
    cityDotColor: T.gold[3], cityStroke: T.gold[4],
    glowColor: new Color(194, 146, 69, 40),
    nameLabelSize: new Size(84, 12), nameFontSize: 10, nameColor: T.text[3],
    cityLabelSize: new Size(140, 20), cityFontSize: 16, cityColor: T.gold[5],
    cityLvLabelSize: new Size(140, 12), cityLvFontSize: 9, cityLvColor: T.gold[3],
    selectedColor: T.gold[4],
  },

  /** 底部详情横条（贯穿地图宽度；点节点后显示名称 / 等级 / 锁定提示） */
  here: { size: new Size(928, 40), position: new Vec2(0, -281),
          fontSize: T.fontSize.f11, color: T.text[2], nameColor: T.gold[4],
          goText: "步行前往", goSize: new Size(90, 26), goFontSize: 10 },

  /**
   * 节点详情（点节点后显示在底部详情横条）
   *
   * #worldmap-static：带参提示的运行真相已迁到 `texts.ts`（`getText` 模板，
   * world_map_here_current / world_map_node_locked / world_map_node_detail /
   * world_map_preview_go），TS 不再拼中文；这里保留同文字段供 prefab 生成器与
   * 守点对齐（改文案时两处必须一致）。
   */
  texts: {
    herePrefix: "你在",
    /** {level} 是**累计**等级门槛（`judgeLevelOf`，#2047/#2103），不是角色当前等级 */
    lockedTip: "需累计 {level} 级进入",
    walkTip: "沿链路步行前往",
    previewText: "本图预览",
    /** 右下角图例四项的文案（稿 27） */
    legendCity: "主城", legendField: "野外", legendHigh: "高段 55+", legendRoute: "步行链路",
    /** 节点大字显示时从快照 label 剥掉的类型后缀（label 形如「洛阳(主城)」） */
    stripSuffixes: ["(主城)", "(新手村)", "(中立区)"],
  },
};

/**
 * 世界地图弹窗**本体** prefab 的运行时契约（#1572）
 *
 * 与 `configs/character.ts` 的 roleInfoDialogPrefab / `DialogFrame.ts` 的 dialogFramePrefab 同一套做法：prefab 里的固定节点名登记在这里，
 * 是单测断言 prefab 结构的单一真相（改层级 / 重命名节点要同步这里，否则守点红）。
 *
 * 组件引用（地图区 / 底部详情横条 / 两段文案）**不走名字查找**，而是 prefab 序列化的
 * @property；标题与图例是纯静态件，只在生成器和守点里按名字核结构。
 */
export const worldMapDialogPrefab = {
  nodes: {
    /** 地图区容器（连线 / 图节点 / 选中圈画在它下面） */
    mapArea: "world_map_area",
    /** 底部详情横条（贯穿地图宽度） */
    hereBar: "world_map_here",
    /** 详情正文 */
    hereLabel: "here_label",
    /** 详情右侧动作文字 */
    hereGo: "here_go",
    /** 左上标题（主 / 副两行） */
    titleMain: "map_title",
    titleSub: "map_title_sub",
    /** 右下角图例容器 */
    legend: "map_legend",
    /** 图例四项（色点 + 文案） */
    legendCity: "legend_city",
    legendField: "legend_field",
    legendHigh: "legend_high",
    legendRoute: "legend_route",
  },
};

