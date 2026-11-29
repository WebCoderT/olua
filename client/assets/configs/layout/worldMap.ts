/**
 * 世界地图总览弹窗（#1423，稿 27-world-map）布局数据
 *
 * 三主城体系：青溪村(新手村 Lv.0) → 洛阳(主城 Lv.10) → 苏州(主城 Lv.40) → 大理(主城 Lv.54) → 摘星台(中立区 Lv.70)，
 * 57 张野外按域穿插。**地图名不在这里** —— 名字与等级的真相是服务端 maps 表（配置快照下发，
 * 运营在管理端改），运行时经 mapLabelOf / mapLevel 取；本文件只存「画在哪、归哪个域」的 UI 布局。
 *
 * 坐标系：稿 27 SVG viewBox 760×560 换算为 Cocos 坐标（x-380，y 翻转为 280-y），
 * 原点 = 地图区中心；地图区在弹窗内的摆位见 mapArea。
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

  /** 域块底色（低透明地貌色带，画在节点之下） */
  blobs: [
    // 塞北 SAIBEI · SNOW
    { zone: "塞北", fill: new Color(74, 155, 196, 25), points: [
    [[40.0, 250.0], [77.0, 252.4], [115.4, 253.3], [153.9, 252.5], [191.7, 249.8], [227.5, 245.0], [260.3, 237.8], [289.1, 227.9], [312.6, 215.1], [330.0, 199.2], [340.0, 180.0], [331.7, 171.6], [319.2, 164.5], [303.1, 158.7], [284.0, 154.2], [262.5, 151.2], [239.2, 149.8], [214.7, 149.8], [189.6, 151.5], [164.5, 154.9], [140.0, 160.0], [122.6, 163.6], [106.6, 168.4], [91.9, 174.4], [78.9, 181.6], [67.5, 190.0], [57.9, 199.6], [50.3, 210.4], [44.6, 222.4], [41.2, 235.6], [40.0, 250.0]],
    ] },
    // 大漠 DESERT
    { zone: "大漠", fill: new Color(217, 162, 39, 25), points: [
    [[-340.0, 190.0], [-315.5, 194.8], [-290.3, 197.1], [-265.0, 196.9], [-240.2, 194.2], [-216.2, 188.8], [-193.8, 180.6], [-173.5, 169.8], [-155.7, 156.1], [-141.0, 139.5], [-130.0, 120.0], [-141.0, 106.2], [-155.5, 94.8], [-172.9, 85.8], [-192.6, 79.2], [-213.8, 75.0], [-235.8, 73.2], [-258.2, 73.8], [-280.1, 76.8], [-300.9, 82.2], [-320.0, 90.0], [-330.8, 99.3], [-339.4, 109.0], [-345.7, 119.2], [-350.1, 129.5], [-352.5, 140.0], [-353.1, 150.5], [-352.1, 160.8], [-349.4, 171.0], [-345.4, 180.7], [-340.0, 190.0]],
    ] },
    // 中原 CENTRAL PLAINS
    { zone: "中原", fill: new Color(194, 146, 69, 25), points: [
    [[-110.0, 160.0], [-81.1, 164.8], [-49.4, 166.9], [-16.0, 166.1], [17.5, 162.2], [50.0, 155.0], [80.1, 144.2], [106.4, 129.5], [127.8, 110.7], [142.7, 87.6], [150.0, 60.0], [145.5, 37.5], [138.2, 17.9], [128.3, 1.2], [115.9, -12.6], [101.2, -23.8], [84.5, -32.2], [65.8, -37.9], [45.4, -41.1], [23.4, -41.8], [0.0, -40.0], [-25.2, -34.1], [-47.0, -23.0], [-65.3, -7.5], [-80.5, 11.7], [-92.5, 33.8], [-101.5, 57.9], [-107.7, 83.4], [-111.0, 109.4], [-111.8, 135.2], [-110.0, 160.0]],
    ] },
    // 江南 JIANGNAN
    { zone: "江南", fill: new Color(111, 191, 142, 25), points: [
    [[120.0, -40.0], [150.5, -35.5], [181.4, -33.9], [211.9, -35.2], [241.3, -39.4], [268.8, -46.2], [293.5, -55.8], [314.8, -68.1], [331.8, -82.9], [343.8, -100.2], [350.0, -120.0], [339.0, -136.5], [324.5, -150.1], [307.1, -160.8], [287.4, -168.6], [266.2, -173.8], [244.2, -176.2], [221.8, -175.9], [199.9, -173.1], [179.1, -167.8], [160.0, -160.0], [148.9, -150.4], [139.5, -139.8], [131.8, -128.4], [125.8, -116.3], [121.2, -103.8], [118.2, -90.9], [116.7, -77.9], [116.5, -65.0], [117.6, -52.3], [120.0, -40.0]],
    ] },
    // 西南 SOUTHWEST
    { zone: "西南", fill: new Color(224, 86, 47, 25), points: [
    [[-260.0, -100.0], [-228.9, -92.8], [-196.3, -89.0], [-163.0, -88.4], [-129.8, -90.9], [-97.5, -96.2], [-67.0, -104.3], [-39.2, -114.9], [-14.9, -127.8], [5.1, -142.9], [20.0, -160.0], [23.1, -174.7], [20.6, -188.5], [13.2, -201.2], [1.1, -212.6], [-15.0, -222.5], [-34.7, -230.6], [-57.6, -236.6], [-83.0, -240.3], [-110.7, -241.5], [-140.0, -240.0], [-165.5, -235.3], [-188.0, -227.4], [-207.5, -216.7], [-224.0, -203.7], [-237.5, -188.8], [-248.0, -172.3], [-255.5, -154.8], [-260.0, -136.6], [-261.5, -118.2], [-260.0, -100.0]],
    ] },
    // 中立 NEUTRAL PEAK
    { zone: "中立", fill: new Color(217, 162, 39, 20), points: [
    [[10.0, 250.0], [24.4, 252.1], [37.4, 252.5], [49.1, 251.2], [59.1, 248.2], [67.5, 243.8], [74.1, 237.8], [78.7, 230.3], [81.4, 221.5], [81.8, 211.4], [80.0, 200.0], [73.4, 194.6], [66.0, 190.4], [57.8, 187.5], [49.3, 185.9], [40.6, 185.6], [32.1, 186.7], [24.0, 189.1], [16.6, 193.0], [10.2, 198.2], [5.0, 205.0], [2.3, 212.1], [0.2, 218.3], [-1.2, 223.9], [-1.9, 228.8], [-1.9, 233.1], [-1.1, 237.0], [0.4, 240.6], [2.8, 243.9], [5.9, 247.0], [10.0, 250.0]],
    ] },
  ],

  /** 域名标注（画在色带上方） */
  zoneLabels: [
    { text: "塞北", en: "SAIBEI · SNOW", position: new Vec2(200.0, 100.0) },
    { text: "大漠", en: "DESERT", position: new Vec2(-260.0, 50.0) },
    { text: "中原", en: "CENTRAL PLAINS", position: new Vec2(10.0, 110.0) },
    { text: "江南", en: "JIANGNAN", position: new Vec2(260.0, -50.0) },
    { text: "西南", en: "SOUTHWEST", position: new Vec2(-130.0, -250.0) },
    { text: "摘星台", en: "NEUTRAL PEAK", position: new Vec2(40.0, 245.0) },
  ],

  /** 62 图节点：mapId 对应服务端 maps.map_id；名字/等级运行时取快照 */
  nodes: [
    { mapId: "0", zone: "zh", type: "city", position: new Vec2(-50.0, 55.0) },
    { mapId: "1", zone: "zh", type: "field", position: new Vec2(-12.0, 84.0) },
    { mapId: "2", zone: "zh", type: "field", position: new Vec2(-72.0, 92.0) },
    { mapId: "3", zone: "zh", type: "field", position: new Vec2(18.0, 108.0) },
    { mapId: "4", zone: "zh", type: "field", position: new Vec2(50.0, 90.0) },
    { mapId: "5", zone: "zh", type: "field", position: new Vec2(-28.0, 120.0) },
    { mapId: "6", zone: "zh", type: "field", position: new Vec2(-62.0, 128.0) },
    { mapId: "7", zone: "zh", type: "field", position: new Vec2(60.0, 122.0) },
    { mapId: "8", zone: "zh", type: "field", position: new Vec2(86.0, 104.0) },
    { mapId: "9", zone: "zh", type: "city", position: new Vec2(8.0, 30.0) },
    { mapId: "10", zone: "zh", type: "field", position: new Vec2(-32.0, 0.0) },
    { mapId: "11", zone: "zh", type: "field", position: new Vec2(42.0, -8.0) },
    { mapId: "12", zone: "zh", type: "field", position: new Vec2(-28.0, 150.0) },
    { mapId: "13", zone: "zh", type: "field", position: new Vec2(-70.0, 168.0) },
    { mapId: "14", zone: "zh", type: "field", position: new Vec2(58.0, 58.0) },
    { mapId: "15", zone: "zh", type: "field", position: new Vec2(76.0, 16.0) },
    { mapId: "16", zone: "zh", type: "field", position: new Vec2(112.0, 36.0) },
    { mapId: "17", zone: "zh", type: "field", position: new Vec2(120.0, 0.0) },
    { mapId: "18", zone: "dm", type: "field", position: new Vec2(-284.0, 130.0) },
    { mapId: "19", zone: "dm", type: "field", position: new Vec2(-250.0, 170.0) },
    { mapId: "20", zone: "dm", type: "field", position: new Vec2(-310.0, 170.0) },
    { mapId: "21", zone: "dm", type: "field", position: new Vec2(-168.0, -20.0) },
    { mapId: "22", zone: "dm", type: "field", position: new Vec2(-202.0, -42.0) },
    { mapId: "23", zone: "dm", type: "field", position: new Vec2(-230.0, -20.0) },
    { mapId: "24", zone: "dm", type: "field", position: new Vec2(-260.0, -50.0) },
    { mapId: "25", zone: "sn", type: "field", position: new Vec2(72.0, 200.0) },
    { mapId: "26", zone: "sn", type: "field", position: new Vec2(110.0, 224.0) },
    { mapId: "27", zone: "sn", type: "field", position: new Vec2(150.0, 200.0) },
    { mapId: "28", zone: "sn", type: "field", position: new Vec2(180.0, 228.0) },
    { mapId: "29", zone: "sn", type: "field", position: new Vec2(210.0, 192.0) },
    { mapId: "30", zone: "sn", type: "field", position: new Vec2(242.0, 220.0) },
    { mapId: "31", zone: "sn", type: "field", position: new Vec2(278.0, 192.0) },
    { mapId: "32", zone: "sn", type: "field", position: new Vec2(308.0, 224.0) },
    { mapId: "33", zone: "jn", type: "city", position: new Vec2(180.0, -50.0) },
    { mapId: "34", zone: "jn", type: "field", position: new Vec2(148.0, -68.0) },
    { mapId: "35", zone: "jn", type: "field", position: new Vec2(176.0, -96.0) },
    { mapId: "36", zone: "jn", type: "field", position: new Vec2(214.0, -86.0) },
    { mapId: "37", zone: "jn", type: "field", position: new Vec2(248.0, -64.0) },
    { mapId: "38", zone: "jn", type: "field", position: new Vec2(282.0, -86.0) },
    { mapId: "39", zone: "jn", type: "field", position: new Vec2(220.0, -122.0) },
    { mapId: "40", zone: "jn", type: "field", position: new Vec2(176.0, -134.0) },
    { mapId: "41", zone: "jn", type: "field", position: new Vec2(268.0, -138.0) },
    { mapId: "42", zone: "jn", type: "field", position: new Vec2(230.0, -162.0) },
    { mapId: "43", zone: "jn", type: "field", position: new Vec2(306.0, -120.0) },
    { mapId: "44", zone: "jn", type: "field", position: new Vec2(350.0, -100.0) },
    { mapId: "45", zone: "jn", type: "field", position: new Vec2(332.0, -72.0) },
    { mapId: "46", zone: "sw", type: "city", position: new Vec2(-80.0, -120.0) },
    { mapId: "47", zone: "sw", type: "field", position: new Vec2(-112.0, -140.0) },
    { mapId: "48", zone: "sw", type: "field", position: new Vec2(-136.0, -116.0) },
    { mapId: "49", zone: "sw", type: "field", position: new Vec2(-50.0, -156.0) },
    { mapId: "50", zone: "sw", type: "field", position: new Vec2(-22.0, -134.0) },
    { mapId: "51", zone: "sw", type: "field", position: new Vec2(-80.0, -86.0) },
    { mapId: "52", zone: "sw", type: "field", position: new Vec2(-154.0, -160.0) },
    { mapId: "53", zone: "sw", type: "field", position: new Vec2(-118.0, -186.0) },
    { mapId: "54", zone: "sw", type: "field", position: new Vec2(-180.0, -136.0) },
    { mapId: "55", zone: "sw", type: "field", position: new Vec2(-208.0, -168.0) },
    { mapId: "56", zone: "sw", type: "field", position: new Vec2(-234.0, -144.0) },
    { mapId: "57", zone: "sw", type: "field", position: new Vec2(-42.0, -186.0) },
    { mapId: "58", zone: "sw", type: "field", position: new Vec2(-88.0, -216.0) },
    { mapId: "59", zone: "sw", type: "field", position: new Vec2(24.0, -206.0) },
    { mapId: "60", zone: "sw", type: "field", position: new Vec2(62.0, -226.0) },
    { mapId: "61", zone: "np", type: "hub", position: new Vec2(40.0, 220.0) },
  ],

  /** 步行链路：按 nodes 数组顺序连线（= 行进路线，#1423 拍板先全靠走路） */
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

  /** 右栏域卡（按序五张 + 底部当前位置条） */
  /** 右栏域卡内容（标题 / 描述；「野外 ×N」由组件按 nodes 统计，不在这里手抄） */
  zoneCards: [
    { title: "中原 · 洛阳门户", desc: "新手出村的第一程，官道与山道交错，洛阳在官道尽头。", lvMax: 9 },
    { title: "洛阳 · 中枢主城", desc: "天下中枢。塞北大漠与巴蜀剑阁的图由洛阳延伸，商会与帮会驻地。", city: true, lvMin: 10, lvMax: 39 },
    { title: "苏州 · 江南主城", desc: "水乡枢纽。烟波渚镜湖湾环伺，行商水运，江湖门派云集。", city: true, lvMin: 40, lvMax: 53 },
    { title: "大理 · 边陲主城", desc: "西南重镇。茶马古道的起点，南疆风物，高段武学秘境。", city: true, lvMin: 54, lvMax: 69 },
    { title: "摘星台 · 中立区", desc: "天下之巅，三域共尊的悬空圣地，切磋与势力争锋之地。", lvMin: 70 },
  ],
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
    /** 城卡计数固定文案 */
    cityCardCount: "主城 · 步行枢纽",
    /** 锚点等级行后缀（主城 / 中立区） */
    anchorSuffix: { city: "主城", hub: "中立区" },
    /** 节点大字显示时从快照 label 剥掉的类型后缀（label 形如「洛阳(主城)」） */
    stripSuffixes: ["(主城)", "(新手村)", "(中立区)"],
  },
}

