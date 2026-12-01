/**
 * 世界地图总览弹窗（#1423，稿 27-world-map）布局数据
 *
 * **节点摆位与连线不再在这里**（#1470）：管理端「世界地图」编辑器把图摆上画布、
 * 图与图之间连线，经快照 `worldMapNodes` / `worldMapEdges` 下发（`configs/game-config`
 * 的运行时表），客户端弹窗照画 —— 没摆的图不进世界地图，两段全空就是空画布。
 * **域块色带 / 域名标注 / 右栏写死域卡也已退役**（#1478）：运营配什么画什么，
 * 不再叠旧装饰；右栏卡片改为组件按快照推导（每张安全图一张城卡 + 野外/Boss 聚合卡）。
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
  eyebrow: "WORLD · MAP",
  title: "世界地图",
  /** 弹窗 1000×700：左地图区 760×560（稿坐标原尺寸）+ 右栏 192，左右留白 16 */
  size: new Size(1000, 700),
  mapArea: { name: "world_map_area", position: new Vec2(-104, -6), size: new Size(760, 560) },
  side: { name: "world_map_side", position: new Vec2(396, -6), size: new Size(192, 560) },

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
    /** 域卡底色（城卡微金底 / 域卡素黑底）与「你在」条底色 */
    zoneCardCityFill: new Color(194, 146, 69, 30),
    zoneCardFill: new Color(0, 0, 0, 62),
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

  /** 右栏卡片样式（#1478 起卡片内容按快照推导：每张安全图一张城卡 + 野外/Boss 聚合卡） */
  sideCard: {
    size: new Size(192, 66), gap: 8,
    titleSize: new Size(170, 16), titleFontSize: T.fontSize.f12, titleColor: T.gold[4],
    descSize: new Size(170, 26), descFontSize: 9, descColor: T.text[3],
    countSize: new Size(170, 12), countFontSize: 9, countColor: T.text[2],
  },
  here: { size: new Size(192, 44), fontSize: T.fontSize.f11, color: T.text[2], nameColor: T.gold[4],
          goText: "步行前往", goSize: new Size(64, 22), goFontSize: 10 },

  /** 页脚（稿 19-map 的 .panel-foot）：文案 + 单侧文字块宽（1000 宽窗，两块各 380） */
  footTexts: { left: "M 键开关 · 点节点看详情", right: "图与图之间步行衔接，暂无传送" },
  footTextWidth: 380,

  /** 节点详情（点节点后显示在右栏底部条） */
  texts: {
    herePrefix: "你在",
    lockedTip: "需 {level} 级进入",
    walkTip: "沿链路步行前往",
    previewText: "本图预览",
    /** 城卡计数固定文案（UI 文案不是数据；野外 / Boss 卡的计数由组件按快照统计） */
    cityCardCount: "主城 · 步行枢纽",
    /** 聚合卡标题（野外 / Boss 各一张，计数为 0 不画） */
    fieldCardTitle: "野外",
    bossCardTitle: "Boss",
    /** 聚合卡等级行（{min} / {max} 由快照等级代入；区间内 min === max 时只显示一个） */
    levelRange: "Lv.{min} ~ {max}",
    /** 节点大字显示时从快照 label 剥掉的类型后缀（label 形如「洛阳(主城)」） */
    stripSuffixes: ["(主城)", "(新手村)", "(中立区)"],
  },
};

/**
 * 世界地图弹窗**本体** prefab 的运行时契约（#1572）
 *
 * 与 `roleInfoDialogPrefab` / `dialogFramePrefab` 同一套做法：prefab 里的固定节点名登记在这里，
 * 是单测断言 prefab 结构的单一真相（改层级 / 重命名节点要同步这里，否则守点红）。
 *
 * 组件引用（地图区 / 右栏 / 「你在」条 / 两张卡模板）**不走名字查找**，而是 prefab 序列化的
 * @property；这里只登记 WorldMapBody 填卡片时不得不按名字找的那几处，以及纯结构标记。
 */
export const worldMapDialogPrefab = {
  nodes: {
    /** 仅编辑器可见的预览块（真底板 / 标题 / 页脚 / 示意地图与右栏；运行时整块隐藏） */
    editorPreview: "editor_preview",
    /** 地图区容器（连线 / 图节点 / 选中圈画在它下面） */
    mapArea: "world_map_area",
    /** 右栏容器 */
    side: "world_map_side",
    /** 底部「你在 X」条 */
    hereBar: "world_map_here",
    /** 「你在 X」正文 */
    hereLabel: "here_label",
    /** 「你在 X」右侧动作文字 */
    hereGo: "here_go",
    /** 城卡模板（inactive） */
    cityCard: "zone_card_city",
    /** 野外 / Boss 聚合卡模板（inactive） */
    fieldCard: "zone_card",
    /** 运行时克隆出来的卡片名前缀（`zone_card_<title>`） */
    zoneCard: "zone_card",
    /** 卡片内三段文案（模板克隆后按名字取） */
    cardTitle: "title",
    cardDesc: "desc",
    cardCount: "count",
  },
};

