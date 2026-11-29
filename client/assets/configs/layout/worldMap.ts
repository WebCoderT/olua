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
 * 坐标系：稿 27 SVG viewBox 760×560 换算为 Cocos 坐标（x-380，y 翻转为 280-y），
 * 原点 = 地图区中心；地图区在弹窗内的摆位见 mapArea。快照摆位是「原点左上、
 * y 轴向上」的 760×560 画布坐标（与地图世界坐标同一惯例），绘制时按上式换算。
 */
import { Color, Size, Vec2 } from "cc";
import { T } from "./tokens";

/** 稿 27 SVG viewBox 尺寸（节点坐标的参照系；地图区按此等比绘制） */
export const worldMapView = { width: 760, height: 560 };

export const worldMapLayout = {
  name: "world_map_dialog",
  eyebrow: "WORLD · MAP",
  title: "世界地图",
  /** 弹窗 1000×700：左地图区 760×560（稿坐标原尺寸）+ 右栏 192，左右留白 16 */
  size: new Size(1000, 700),
  mapArea: { name: "world_map_area", position: new Vec2(-104, -6), size: new Size(760, 560) },
  side: { name: "world_map_side", position: new Vec2(396, -6), size: new Size(192, 560) },

  /** 连线样式（#1470）：实线照画、虚线用 dash/gap 断续；线色与宽度实/虚共用 */
  route: { color: new Color(194, 146, 69, 66), dash: 4, gap: 4 },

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

  /** 页脚提示 */
  foot: { left: "M 键开关 · 点节点看详情", right: "图与图之间步行衔接，暂无传送" },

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
    /** 锚点等级行后缀（主城 / 中立区） */
    anchorSuffix: { city: "主城", hub: "中立区" },
    /** 节点大字显示时从快照 label 剥掉的类型后缀（label 形如「洛阳(主城)」） */
    stripSuffixes: ["(主城)", "(新手村)", "(中立区)"],
  },
}

