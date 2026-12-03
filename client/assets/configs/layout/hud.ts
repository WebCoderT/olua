import { Color, Size, Vec2 } from "cc";
import { roleBody } from "../role";
import { T } from "./tokens";

/**
 * 常驻 HUD 与游戏内固定表现元素的布局
 *
 * 位置/尺寸的坐标系见各自注释：组件自身坐标以屏幕中心为原点，子件坐标以所在容器中心为原点
 * 常驻 HUD 四区域（左上角色信息栏 / 右上小地图 / 底部栏 / 左下操作摇杆）的自身位置是**固定值**，
 * 不做任何按屏幕尺寸的换算 —— 手调位置直接改这里的 position
 * （例外：角色信息栏 #1359 起 prefab 为准，本人信息栏的根位置在 prefab 根节点上设计）
 *
 * 图片来源见 configs/layout/images（uiImages）；公共尺寸见 configs/layout/sizes（uiSize）
 */

//#region 角色信息栏（左上角常驻）

/**
 * 角色信息栏 prefab 的运行时契约（#1353 HUD prefab 化样板）
 *
 * 静态外观（位置 / 尺寸 / 颜色 / 字号）已固化在 `ui/prefabs/hud/RoleInfoBar.prefab`，
 * 改版式请直接改 prefab；这里只放运行时代码必须知道的**节点名**（#1359：代码对信息栏
 * 只写文字内容，不碰任何样式，故无颜色/字号配置）。
 */
/**
 * HUD 左上角的贵族行（#1837 稿：纯文字「贵族 + 档名」，徽记圆已随新稿删）
 *
 * 「贵族」两个字是 prefab 静态件；档名（`noble_tier_value`，无档位显「0」）由
 * `RoleInfoBar` 按 `nobleProgress` 写入。点击整行开角色信息弹窗。
 */
export const nobleHudBadge = {
  /** 贵族行摆位（相对信息栏根节点中心；两件都是 prefab 实例，这里只登记语义） */
  position: new Vec2(-93, -27),
  /** 「贵族」标（静态文字，prefab 为准） */
  tier: { name: "noble_tier", size: new Size(44, 17) },
  /** 档名值（左锚；无档位 = 「0」弱化由 prefab 颜色承担——两态颜色都是静态的） */
  tierValue: { name: "noble_tier_value", offsetX: 44, size: new Size(90, 17) },
};

export const roleInfoBarPrefab = {
  /**
   * prefab 里的固定节点路径（相对 prefab 根，逐段匹配**不递归**，嵌套节点必须带父级——#1357）：
   * 组件靠这些路径取引用，prefab 改层级/重命名节点要同步这里
   */
  nodes: {
    name: "Name",
    level: "Level",
    currencyValue: "CurrencyBar/CurrencyValue",
    combatValue: "Combat/CombatValue",
    avatar: "AvatarFrame/Avatar",
    statusText: "RealtimeStatus/StatusText",
    statusIcons: "StatusIcons",
    /** 贵族行：「贵族」标 + 档名值（#1837 稿纯文字行；点它开角色信息弹窗） */
    nobleTier: "noble_tier",
    nobleTierValue: "noble_tier_value",
  },
};

//#region HUD prefab 化第二批（#1361：小地图 / 底部栏 / 聊天窗 / 消息记录）

/**
 * 小地图 prefab 的运行时契约（#1361，口径同 #1359：prefab 为准，代码只写文字内容）
 *
 * 静态骨架（面板 / 标题条 / 坐标文本）与**摆位锚点**（rail 网格、地图视口）
 * 固化在 `ui/prefabs/hud/SmallMap.prefab`。
 *
 * #1471：地图内容区的静态视觉层烘进了 prefab；#1475 按用户编辑后的版本接线 ——
 * 视口 / 底图（默认绑 smallmap-placeholder.jpg，运行时按当前地图换图）/ 网格 / 路线层 /
 * 坐标点层在 prefab 里，占位径向底 / 薄纱 / 视口发丝框 / 内暗角四层已删（prefab 为唯一来源，
 * 代码不在运行时加回来）。代码只做「接线 + 兜底」：查到节点复用（Mask/UIOpacity 缺才补挂），
 * 查不到走旧工厂重建（#1436 降级范式）。动态数据（底图 spriteFrame/尺寸/缩放/位置、
 * 坐标点、路线指示线）仍由代码逐帧写入 —— 它们是每帧变化的运行时状态，不是可烘焙的静态外观。
 */
export const smallMapPrefab = {
  /** prefab 里的固定节点路径（相对根逐段匹配不递归，#1357 口径；改名要同步这里） */
  nodes: {
    mapName: "MapName",
    entryRail: "EntryRail",
    mapView: "MapViewAnchor",
    positionText: "PositionText",
    /** #1471 内容区静态层（#1475 起按用户版 prefab：四层装饰件已删，只剩这三层 + 点位层） */
    view: "MapViewAnchor/small_map_view",
    image: "MapViewAnchor/small_map_view/small_map_image",
    grid: "MapViewAnchor/small_map_view/small_map_grid",
    route: "MapViewAnchor/small_map_view/small_map_route",
    dots: "MapViewAnchor/small_map_dots",
    /** 活动入口条（#1837 稿 .act-strip：面板上方一行，「活动」标签 + 三砖） */
    actStrip: "ActStrip",
    /** 三颗活动砖（顺序与 smallMapLayout.actStrip.tiles 一致；key 用于接线） */
    actTiles: ["ActLottery", "ActBoss", "ActGuild"],
  },
};

/**
 * 底部栏 prefab 的运行时契约（#1361）：七个子组件挂点。
 * 底衬（HudBackdrop）与两条竖分隔线（VerticalRule）的视觉在 prefab（#1363），
 * 子组件（血球/经验条/快捷键栏/挂机钮…）自身不再定位，摆位全部由锚点承载。
 */
export const bottomBarPrefab = {
  nodes: {
    navBar: "NavBar",
    settingsButton: "SettingsButton",
    expBar: "ExpBar",
    hpOrb: "HpOrb",
    mpOrb: "MpOrb",
    shortcutBar: "ShortcutBar",
    autoFight: "AutoFight",
    /** 成长线入口行锚点（#1381：悬在 NavBar 正上方，两颗胶囊挂在它下面） */
    growthEntries: "GrowthEntries",
  },
};

/**
 * 成长线入口**单按钮** prefab 的运行时契约（#1387）：
 * 样式只有一份在 `ui/prefabs/hud/GrowthEntryButton.prefab`，调用处传名称（label）+ 图标（kind）；
 * 新增第三个入口 = entries 加一行 + BottomBar 接回调，prefab 不用动。
 */
export const growthEntryButton = {
  /** prefab 内文字节点路径 */
  labelNode: "Label",
  /** 相邻按钮间距（px；稿 `.nav-sub{gap:6px}`） */
  gap: 6,
  /** 单颗按钮尺寸（稿 `.subbtn`：30 高胶囊，宽按「13 内距 + 13 图标 + 6 间距 + 两字」现算 ≈ 70） */
  buttonSize: new Size(70, 30),
  /**
   * 入口清单（#1839 稿：称号 / 元神 / 转生 / 时装 / 贵族五颗一行，悬在设置组正上方）：
   * key = BottomBar 接回调的稳定名，label = 按钮文字，kind = 图标形状
   * （title 奖牌 / soul 灵焰 / rebirth 转生轮 / fashion 时装衫 / noble 王冠）
   */
  entries: [
    { key: "title", label: "称号", kind: "title" },
    { key: "soul", label: "元神", kind: "soul" },
    { key: "rebirth", label: "转生", kind: "rebirth" },
    { key: "fashion", label: "时装", kind: "fashion" },
    { key: "noble", label: "贵族", kind: "noble" },
  ],
};

/**
 * 小地图 rail 入口**单按钮** prefab 的运行时契约（#1407，口径同 #1387 成长线入口）：
 * 样式只有一份在 `ui/prefabs/hud/MapEntryButton.prefab`（玻璃底板 + 功能名文字），
 * 调用处传文案（`map_entry_<key>`）；入口清单见 smallMapLayout.entries，
 * 新增入口 = entries 加一行 + SmallMap 接回调，prefab 不用动。
 */
export const mapEntryButton = {
  /** prefab 内文字节点路径 */
  labelNode: "Label",
};

/**
 * 聊天窗 prefab 的运行时契约（#1416：整扇窗的静态件都在 prefab——底板/分隔线/
 * 四个页签/频道 chip/输入框底板/发送/返回，代码只接线与填动态内容）
 */
export const chatBoxPrefab = {
  nodes: {
    tabsAnchor: "TabsAnchor",
    /** 动态内容挂点（消息列表 / 私聊选人页画在这里，重画前清空） */
    messageAnchor: "MessageAnchor",
    /** 四个页签节点（顺序与 chatDialogLayout.texts.tabs 一致） */
    tabs: ["TabWorld", "TabMap", "TabGuild", "TabPrivate"],
    chip: "Chip",
    inputFrame: "InputFrame",
    sendButton: "SendButton",
    /** 清屏键（稿 14 chat-tools：只清当前页的显示，不动数据；收起键按 #1837 拍板不做 —— 常驻就是常驻） */
    clearButton: "ClearButton",
    /** 频道菜单浮层（稿 `.chan-menu`：chip 点开，默认隐藏）与四个选项（顺序 = tabs） */
    channelMenu: "ChannelMenu",
    channelOptions: ["MenuWorld", "MenuMap", "MenuGuild", "MenuPrivate"],
    /** 返回键默认隐藏，私聊会话态显示（与 chip 同槽位互换显隐） */
    backButton: "BackButton",
  },
  /** 各按钮的文字子节点统一叫 Label */
  labelNode: "Label",
};

/** 消息行 prefab 的运行时契约（#1416）：时间戳 / 发送者 / 正文三列，实例化后填文字 */
export const chatMessageRowPrefab = {
  nodes: {
    time: "Time",
    name: "Name",
    text: "Text",
  },
};

/** 消息记录 prefab 的运行时契约（#1361）：面板/标题/底部注释在 prefab，动态行挂 RowsAnchor */
export const messageLogPrefab = {
  nodes: {
    plate: "Plate",
    headTitle: "HeadTitle",
    count: "CountLabel",
    den: "DenLabel",
    capBar: "CapBarAnchor",
    collapse: "CollapseAnchor",
    rows: "RowsAnchor",
    footLeft: "FootLeft",
    footRight: "FootRight",
  },
};

//#endregion

/** 角色信息栏布局（坐标以信息栏中心为原点，逐值对照 04-hud 的 `.info` 段；#1837 按 392×84 新稿重排） */
export const roleInfoBarLayout = {
  /** 信息栏自身尺寸（#1837 稿 392×84：左边缘距屏幕 20、顶边 18；右缘给战力列让位） */
  size: new Size(392, 84),
  /** 本人信息栏位置在 prefab 根节点上设计（#1359 prefab 为准）；其他玩家（屏幕中心） */
  otherPosition: new Vec2(0, 0),
  /** 背景框尺寸（与信息栏同尺寸；#1059 起底板改矢量绘制） */
  backgroundSize: new Size(392, 84),
  /**
   * 名字（左对齐，16px；稿 `.nm`：名字 + 「N转Lv级」同行 —— 名字框 72 宽贴 who 列左缘 -115，
   * 转级数紧随其后。超长名字（>4 字）会压到转级数上 —— 稿就是同一行排布，接受这个边缘情况
   */
  name: { position: new Vec2(-79, 22), size: new Size(72, 20), fontSize: T.fontSize.f16 },
  /** 转生+等级（与名字同基线，11px 金-4 左锚：显示成「1转100级」，0 转 = 「100级」） */
  level: { position: new Vec2(-43, 22), size: new Size(96, 17), fontSize: T.fontSize.f11, color: T.gold[4] },
  /** 头像（按职业/性别取图；54×58 + 1px 金-2 边框 + 深褐底，稿 x=-154） */
  portrait: { position: new Vec2(-154, 0), size: new Size(54, 58), border: T.gold[2], fill: new Size(54, 58) },
  /**
   * 绑定元宝行（稿 `.cur` y-5：图标 10×10 + 「绑定元宝」11px + 数值 11px 金-4 左锚）
   * 容器 210×17 与名字列同宽；摆位在 prefab 的 CurrencyBar 节点上
   */
  currencyBar: {
    position: new Vec2(-10, -5),
    size: new Size(210, 17),
    spacing: 0,
    iconSize: new Size(10, 10),
    label: { text: "绑定元宝", fontSize: T.fontSize.f11, color: T.text[3], width: 44, gap: 4 },
    value: { fontSize: T.fontSize.f11, color: T.gold[4], width: 80, gap: 6 },
  },
  /**
   * 战斗力（稿 `.pw` 74×45 @ x144：`战斗力` 小字在上、红色数值在下，右对齐贴信息栏右缘；
   * 左侧一条 1px 竖线 x=107 与货币行分开）。数值变化 ±飘字挂在同一节点（见 RoleInfoBar.updateCombat）
   */
  combat: {
    position: new Vec2(144, 0),
    /** 分隔线（稿 `.info .pw{border-left:1px solid line-2}`）：相对信息栏中心的 x + 上下高度 */
    divider: { x: 107, height: 45, color: T.line[2] },
    label: { text: "战斗力", position: new Vec2(8, 15), size: new Size(62, 16), fontSize: T.fontSize.f10, color: T.text[3], spacingX: 2 },
    value: { position: new Vec2(8, -7), size: new Size(62, 26), fontSize: T.fontSize.f20, color: T.ember[3] },
  },
  /**
   * 实时通道状态指示（#1324）：战斗力列正下方（右缘与战斗力对齐 x181）。
   * 只挂在**本人**信息栏（其他玩家的信息栏不带通道状态）。四态颜色全取 token，
   * 文案见 configs/texts 的 realtime_status_*（四条都是三个字，右对齐下不跳位）
   */
  realtimeStatus: {
    position: new Vec2(139, -36),
    size: new Size(84, 12),
    /** 圆点直径与圆心 x（文字右对齐后左缘约 +12，圆点贴在它左边留 4px） */
    dotSize: 6,
    dotX: 5,
    fontSize: T.fontSize.f10,
    colors: {
      idle: T.text[3],
      connecting: T.gold[4],
      connected: T.jade,
      disconnected: T.ember[3],
    },
  },
  /**
   * 状态图标（稿 `.buff` 26×26 带金线框）
   *
   * 只留单图标尺寸：容器尺寸 / 排列（从左往右、满 240 宽换行、3 行高）/ 间距 4 全在
   * `ui/prefabs/hud/RoleInfoBar.prefab` 的 `StatusIcons` Layout 里（#1760：prefab 为准）
   */
  statusBar: { iconSize: new Size(26, 26) },
};

//#endregion

//#region 底部栏（底部常驻容器）

/**
 * 底部栏布局（自身坐标以屏幕中心为原点，子件坐标以底部栏中心为原点）
 *
 * 按 design/olua-ui/screens/04-hud.html 稿逐值重排（#1839，2026-12-03 对照）：
 * 不再画整条底板（稿元素直接浮在场景上），三组共用一条底线 ——
 * 血球 ｜ 中段（mid：左「挂机 + 快捷 10 格」竖列 ｜ 竖线 ｜ 六个功能键 ｜ 竖线 ｜ 设置，下方经验行贯穿中段）｜ 法力球；
 * 成长入口行（称号/元神/转生/时装/贵族五颗 subbtn）悬在设置组正上方、右缘对齐设置钮（.nav-sub）
 *
 * 横向口径（稿实测 #1839：mid-top = 快捷 476 + 13+1+13 + (margin 6 + 导航 294) + 13+1+13 + 设置 44 = 874，
 * 球组与 mid 间距 18 → 总宽 90+18+874+18+90 = 1090）：
 *   球心 = ±500、快捷列中心 = -199、两条竖线 x = 52 / 380、导航组中心 = 219、设置中心 = 415、
 *   成长行中心 = 250（右缘 437 与设置钮右缘对齐）、经验行贯穿 mid（874 宽）；
 *   纵向：稿内容底线在屏底上方 19px → 根中心 y = -475（根高 92 = mid 高），
 *   球心 y = -1、快捷/导航/竖线行 y = -24、挂机钮 y = 15、成长行 y = 23、经验行 y = -39。
 */
export const bottomBarLayout = {
  /** 底部栏主体（仅作子件定位容器，本身不画底板；#1839 稿逐值重排，见下方横向口径） */
  size: new Size(1090, 92),
  /** 贴屏幕底部居中（稿 `.bottom{bottom:13px}` + `padding-bottom 6` → 内容底线在屏底上方 19px） */
  position: new Vec2(0, -475),
  /**
   * 底衬（稿 `.bottom::before` 的底部暗角：*椭圆*径向渐变，中心在底栏正中、底边最暗、向上左右同时淡出）
   *
   * 底栏本身不画整条底板（新稿口径），但技能格与导航按钮之间会露出世界 ——
   * 亮色地块（水面 / 浅石板）从缝里钻出来时，底栏就像几块板子漂在亮底上。
   * 这层把世界压下去，三块 HUD 下面都有同一层暗底。
   * 稿几何：容器宽 +92、高 126、底边压到容器底下方 10px。
   */
  backdrop: { size: new Size(1202, 126), position: new Vec2(0, 11) },
  /**
   * 功能按键区（横向布局容器，按钮排列交给 Layout）
   *
   * 6 个主入口 = 6×44 + 5×6 = 294（稿 `.nav{gap:6px}`；#1839 稿删「抽奖」——入口已挪小地图活动条），
   * 贴战斗列右侧；「设置」不在这个容器里：稿把它单独放在第二条竖分隔线之后
   * （见 settingsButton）。入口清单见 configs/bottomNav.bottomNavItems。
   */
  navBar: { spacing: 6, size: new Size(294, 44) },
  /**
   * 单个功能按键（稿 .nbtn：44×44 竖排 —— 16px 描边图标 + 9px 功能名，右上角快捷键字母）
   *
   * 图标是矢量描边（data 见 configs/layout/icons.ts 的 navRole/navBag/...），
   * 不再用 ui/nav 下的贴图；字母放**右上角**（#466 经验：放右下会挤到功能名）
   */
  navButton: {
    size: new Size(44, 44),
    icon: { position: new Vec2(0, 6), size: new Size(16, 16) },
    label: { position: new Vec2(0, -8.5), size: new Size(44, 14), fontSize: T.fontSize.f10 },
    key: { position: new Vec2(16, 16), size: new Size(18, 18), fontSize: T.fontSize.f10 },
  },
  /**
   * 技能快捷栏（稿 `.shortcuts`：10 格 44×44、gap 4，与导航按钮同尺寸同底线）
   *
   * 键位 = 数字键 1~9、0（configs/role.initialShortcutKeys 同源，#1839 稿扩到 10 格）
   */
  shortcutBar: {
    size: new Size(476, 44),
    /** 单格尺寸与间距（格子的外观几何在 ShortcutKeySlot.prefab，这里只给排布） */
    slotSize: new Size(44, 44),
    gap: 4,
  },
  /** 自动挂机开关（稿 `.auto`：22 高小按钮 62×22 —— 图标 11 + 文字，不再与快捷组等宽） */
  autoFight: {
    size: new Size(62, 22),
    /** 摆位在 prefab 的 AutoFight 锚点上（#1361） */
    label: { text: "挂机", position: new Vec2(10, 0), size: new Size(26, 12), fontSize: T.fontSize.f10, spacingX: 1 },
    /** 稿 `.auto svg{width:11px}`：图标与文字同排（图标偏左、文字偏右） */
    icon: { position: new Vec2(-13, 0), size: new Size(11, 11), stroke: 1.7 },
    /** 开启态边框（稿 `.auto.on` 的 rgba(217,162,39,.7)）与字色（稿 #F3DEA6，取最近的 gold-5） */
    onBorder: new Color(217, 162, 39, 178),
    onColor: T.gold[5],
    /**
     * 开启态外圈（#1085：稿 `.auto.on` 的 `box-shadow: 0 0 0 1px rgba(217,162,39,.3)`）
     * 底板外圈 1px 的弱金晕：比底板大一圈（四周各 1px）的空心描边板，开启时亮出
     */
    onRing: new Color(217, 162, 39, 77),
  },
  /**
   * 球体皮肤（稿 `.orb` 的四层结构；血球 / 法力球共用）
   *
   * Graphics 没有径向渐变：球腔用「深底 + 几层偏心柔光圆」近似 —— 圆心抬 `sheenCenterY`，
   * 最大半径恰好落在金环内沿，保证不溢出球外。
   */
  orb: {
    /** 外环宽（稿 border 2px） */
    rim: T.border.widthStrong,
    /** 柔光圆心抬高（px，稿 radial 圆心在 50% 34%） */
    sheenCenterY: 6,
    /** 柔光层：scale 是相对「环内半径 − 抬高量」的比例 */
    sheen: [
      { scale: 1, color: T.surface[2], alpha: 255 },
      { scale: 0.62, color: T.surface[3], alpha: 190 },
      { scale: 0.3, color: T.surface[4], alpha: 130 },
    ],
    /** 液面内缩（稿 `.orb-fill{inset:5px}`） */
    liquidInset: 5,
    /** 液面上沿黑圈（稿 `.orb::after{inset:6px}`，2px 描边才渲染得出来） */
    ringInset: 6,
    ringWidth: 2,
    /** 液面竖向渐变的切条数（同一个 Graphics，DrawCall 不变） */
    gradientSteps: 16,
    /** 渐变深端停靠位置（稿 70% 之后不再变暗） */
    gradientStop: 0.7,
  },
  /** 「设置」独立按钮摆位在 prefab 的 SettingsButton 锚点上（#1361，尺寸 = navButton.size 44×44） */
};

//#endregion

//#region 操作摇杆（左下角常驻）

/**
 * 操作摇杆布局（自身坐标以屏幕中心为原点，子件坐标以摇杆中心为原点）
 *
 * 结构：底座（背景图）+ 手柄（可拖动手柄，拖动位移被夹在 radius 之内）。
 * 「拖得少 = 走路、拖得多 = 跑动」的判定见 components/input/RoleJoystickInput，
 * 两个阈值是**占 radius 的比例**（configs/role.joystickMove）——
 * 所以 radius 同时是手感的分母，调它要一并复核那两个阈值。
 */
export const joystickLayout = {
  /** 摇杆主体（= 底座底图尺寸，同时也是按下时的命中范围） */
  size: new Size(175, 172),
  /** 贴屏幕左下角（屏幕坐标，原点在屏幕中心；固定值直接手调） */
  position: new Vec2(-848.5, -436),
  /** 手柄显示尺寸（素材 98×99 略缩，给拖动留出空间） */
  handleSize: new Size(72, 73),
  /** 手柄中心可离底座中心的最大距离（拖动幅度按它归一化；取值使手柄贴到最外圈时恰好不溢出底座） */
  radius: 48,
};

//#endregion

//#region 小地图（右上角常驻）

/**
 * 小地图布局
 * 组件主体坐标以屏幕中心为原点；其余子件坐标以「地图内容区中心」为原点
 * （功能入口按钮网格贴地图内容区左侧且顶边与地图面板对齐，名称条贴内容区上方，坐标条贴下方）
 */
/**
 * 右上小地图 —— **逐值对照 design/olua-ui/screens/04-hud.html 的 .map 段 + ui.css 的 .panel/.map-rail**
 *
 * 稿口径（1920×1080 基准，1 设计像素 = 1px）：`.map{right:20px;top:14px;width:304px}`，
 * 面板高 = head 40 + view 上边距 8 + view 170 + foot 36 ≈ 256。
 * 组件原点 = 面板中心：x = 960 - 20 - 152 = 788，y = 540 - 14 - 128 = 398
 */
export const smallMapLayout = {
  /** 面板（稿 `.map .panel`：304 宽、r3、line-3 边；HUD 常驻窗不带铆钉） */
  size: new Size(304, 256),
  /** 根位置在 prefab 根节点上（#1361 prefab 为准） */
  /**
   * 功能入口 rail（稿 `.map-rail`）：**1 行 5 个文字按钮**（#1310 起由描边图标改文字）。
   * 排行榜 / 成就 / 消息中心(+红点) / 设置 / 声音 —— #1837 稿删「世界 / 线路」：
   * 世界地图改点地图面板 / M 键开（见 SmallMap），游戏不分线（选线弹窗已退役）
   *
   * key 同时是按钮节点名后缀（`small_map_entry_<key>`）与文案 key 后缀（`map_entry_<key>`）
   */
  entries: ["ranking", "achievement", "mail", "config", "sound"],
  /**
   * 哪个入口开消息中心（邮件面板，公告板在面板里；#429 之前这颗只开公告板）
   *
   * 其余入口仍是占位。红点跟这颗图标走，口径是「未读邮件 + 未领附件 + 未读公告 > 0」——
   * 两路都是「有东西要处理」，分成两个红点反而要玩家去猜哪个更急。
   */
  mailEntry: "mail",
  /** 未读红点（7px；按钮右上角内侧 —— 与稿 `.reddot{right:2px;top:1px}` 同口径，58×24 按钮相对坐标 (24,7)） */
  entryDot: { position: new Vec2(24, 7), size: new Size(7, 7) },
  /**
   * rail 网格：1 行 5 个文字按钮（#1837 稿，面板正下方）
   *
   * 按钮 58×24：5×58 + 4×3 = 302，与面板（304）几乎同宽。
   * 字号 / 字色在 prefab 的 Label 节点上（#1407 prefab 为准）。
   */
  entryGrid: {
    columns: 5,
    buttonSize: new Size(58, 24),
    gap: 3,
  },
  /** rail 容器摆位在 prefab 的 EntryRail 锚点上（#1361） */
  /** 标题条（稿 `.map-head`：高 40、内容居中 —— 只留图名 gold-5；#1837 稿删线号副文字与下拉箭头） */
  /**
   * 地图内容区（稿 `.map-view`：278×170 = 304 - 左右 13 边距、r2、line-1 边）
   * 中心 y = +85（head 底）- 8（margin）- 85（半高）= -8；黑点/红点/底图都画在这里
   */
  contentSize: new Size(278, 170),
  /** 内容区摆位在 prefab 的 MapViewAnchor 锚点上（#1361） */
  /** 内容区视口的外观（#1475 按用户版 prefab：只剩底图透明度与网格两样动态参数，其余外观全在 prefab） */
  mapView: {
    /** 底图不透明度（0~255；稿 .terrain 是 .5） */
    imageOpacity: 128,
    /**
     * 网格（稿 22px repeating：金 10% × opacity .35 ≈ alpha 9）。客户端网格画在**实拍底图之上**
     * （稿的地形只是稀疏折线，网格在图下方也看得见；实拍图是满幅，alpha 9 会被完全吃掉），
     * 所以这里取 20 ≈ 8%，与稿的可见强度对齐（旧 prefab 兜底重建时用）
     */
    grid: { step: 22, color: T.gold[3], alpha: 26 },
  },
  /** 底部世界坐标（稿 `.map-foot`：右对齐、右距 12 / 下距 12 → 右缘 x=140，文字中心 y≈-108；格式 `X 128 Y 96`） */
  /** 底部世界坐标（稿 `.map-foot` 的 coord：右对齐、右缘 x=140（右距 12）、文字中心 y=-107） */
  /** 坐标文本摆位在 prefab 的 PositionText 节点上（#1361） */
  /**
   * 活动入口条（#1837 稿 `.act-strip`：面板上方一行，无面板壳）
   *
   * 「活动」标签 + 三砖（logo 24×24 圆角板 + 名称 + 砖 81×30）；所有静态件（含锁定态的
   * 暗色配色）都在 prefab —— 稿的 `.act--lock{opacity:.4;filter:grayscale(.6)}` 直接烘成
   * 暗色版本，不挂 UIOpacity（节点保持纯容器 / 实例，见 audit-prefab-composition 判据）。
   * 代码只接线：幸运抽奖开 LotteryDialog；锁定砖点了弹「暂未开放」提示。
   */
  actStrip: {
    /** 锁定砖的提示文案 key（三颗都是同一句；真开放时把对应砖换掉即可） */
    lockedTip: "act_locked_tip",
    /** 幸运抽奖红点（prefab 里默认隐藏；有可领奖励时由 setLotteryDot 点亮） */
    lotteryDot: "ActLotteryDot",
  },
};

//#endregion

//#region 怪物信息面板（屏幕上方，选中怪物时显示）

/** 怪物信息面板布局（坐标以面板中心为原点；逐值对照 04-hud 的 `.monster` 段） */
export const monsterInfoPanelLayout = {
  size: new Size(276, 80),
  position: new Vec2(0, 484),
  /** 底板：稿是暖炭褐 + 朱红半透明边 `rgba(198,58,32,.5)`（与血条同族，提示「这是敌人」） */
  border: new Color(198, 58, 32, 128),
  fill: T.surface.glass,
  /** 左侧头像（56×64，朱红边 + 深褐底） */
  avatar: { position: new Vec2(-104, 0), size: new Size(56, 64), border: new Color(224, 86, 47, 153) },
  /** 名称（左对齐，14px 骨白） */
  name: { position: new Vec2(14, 22), size: new Size(150, 18), fontSize: T.fontSize.f14, color: T.text[1] },
  /** 等级（右对齐，朱红文字） */
  level: { position: new Vec2(112, 22), size: new Size(60, 14), fontSize: T.fontSize.f10, color: T.ember[4] },
  /** 血量条与血量文字（文字盖在条内居中，条加高到 14 才不裁字） */
  hpBar: { position: new Vec2(34, 2), size: new Size(190, 14) },
  hpText: { position: new Vec2(34, 2), size: new Size(120, 12), fontSize: T.fontSize.f10 },
  /** 技能行（未配置技能则不渲染；稿 `.monster .skills i` 18×18 朱红薄底 + 内发光） */
  skillRow: { position: new Vec2(62, -24), slotSize: 18, spacing: 3 },
};

//#endregion

//#region 地面掉落物（世界内，挂在掉落点上）

/**
 * 地面掉落物布局（子件坐标以掉落物节点中心为原点；节点锚点即图标中心）
 *
 * 名称行由若干「段」横向拼成（拼装见 ui/helpers/GameUiHelper.createDropItem）：
 * 装备 = 前缀 + 名称 + 后缀 三段着色，其余物品单行白字，可叠加物品再追加「x{数量}」段。
 * 装备的段文案与配色**与详情弹窗同源**（同走 configs/equipments.getEquipmentNameParts）——
 * 即前缀/名称用前缀色、后缀用后缀色，两处永远一致，不各写一份色表。
 */
export const dropItemLayout = {
  /** 图标默认尺寸 */
  iconSize: new Size(40, 40),
  /** 节点高度 = 图标高度 + 该值（下方多出的空间留给名称行） */
  nodeExtraHeight: 14,
  /** 图标相对节点中心的纵向偏移（= nodeExtraHeight / 2：图标偏上、名称落在下方） */
  iconOffsetY: 7,
  /** 名称行：位置相对图标下沿再往下偏 offsetY；字号 / 行高 / 各段之间的横向间距 */
  name: {
    offsetY: 3,
    fontSize: T.fontSize.f10,
    lineHeight: 12,
    spacing: 2,
  },
  /** 非装备物品的名称颜色（装备按前后缀着色，见 configs/equipments 的两张配色表） */
  nameColor: Color.WHITE,
  /** 数量段颜色（可叠加物品的「x{数量}」） */
  countColor: Color.WHITE,
  /**
   * 归属标记（#804）：名称行最左侧的圆形小头像 + 「XX的」前缀
   *
   * `avatarSize` 固定 32×32（比图标小一圈才不像第二个物品）；头像缺职业 / 性别时**不画空框**，
   * 只留前缀（见 docs/18 §6.7）。前缀色刻意压暗：它是「这是谁的」的注解，不该比物品名更抢眼。
   */
  owner: {
    avatarSize: new Size(32, 32),
    /** 头像与前缀之间的间距（名称行内部的段间距仍取 name.spacing） */
    avatarGap: 2,
    prefixColor: T.text[2],
  },
};

//#endregion

//#region 屏幕正上方的提示

/**
 * 浮动提示（消息/错误）：屏幕正上方显示后上浮淡出（#1370 起从屏幕中心上移）
 *
 * 位置账：`monsterInfoPanelLayout`（攻击目标面板）位置 (0, 484)、尺寸 276×80 →
 * 占 y 444~524、x ±138，顶在屏幕正上方，上边只剩 16px 放不下飘字（480×24）——
 * 落点定在**目标面板正下方**：起点 positionY、上浮到 risePositionY，与面板底边 444
 * 留 ~14px 间隙（> 描边 2px），480 宽飘字横在面板下但不重叠；
 * 无目标时就是屏幕正上方的自然位置。**改目标面板的位置/尺寸要同步看这里的间隙账**。
 */
export const tipsLayout = {
  size: new Size(480, 24),
  fontSize: T.fontSize.f16,
  /**
   * 描边（Label 自带的 outline）
   *
   * 飘字压着深色或同色系的面板（登录页输入框之间那条深红装饰板就是典型）：
   * 纯红 12 号字直接贴上去几乎读不出来。
   * 统一加深色描边 + 提字号，任何底色上都读得清（#457）
   */
  outline: { width: 2, color: T.surface[0] },
  /**
   * 飘字起点纵坐标（相对屏幕中心；#1370 起在目标面板正下方，见本段顶部注释的间隙账）
   * 面板底边 444 − 上浮目标 430 − 起点更靠下：起点放 396 留出上浮空间
   */
  positionY: 396,
  /** 上浮目标位置（纵坐标）与上浮时长（秒） */
  risePositionY: 430,
  messageMoveDuration: 0.5,
  errorMoveDuration: 0.3,
  /** 淡出时长（秒） */
  messageFadeDuration: 3,
  errorFadeDuration: 1.5,
  messageColor: Color.GREEN,
  errorColor: Color.RED,
  /** 自动战斗状态提示（跟随主角的矢量胶囊）：胶囊尺寸 / 圆角 / 字号（两个提示互斥不同显，无让位偏移） */
  autoTipSize: new Size(140, 30),
  autoTipRadius: 15,
  autoTipFontSize: 14,
  /**
   * 状态点光晕（#1085：稿 `.autoflag .dot` 的 `box-shadow: 0 0 10px rgba(217,162,39,.8)`）
   * Graphics 无模糊阴影：点色同色的一层大圆低透明近似（尺寸 = 光晕圆直径，alpha 取中段浓度）
   */
  autoTipDotGlowSize: new Size(22, 22),
  autoTipDotGlowAlpha: 110,
};

//#endregion

//#region 角色身上的挂件（世界内，坐标随角色、不参与屏幕适配）

/**
 * 主角身上的挂件布局（子件坐标以主角节点原点为原点：锚点 (0.5, 0)、内容 40×70，原点在脚底）
 */
export const roleShowLayout = {
  /**
   * 角色名称：显示在**人物区域正中间**，与怪物名称同一套口径（见 GameUiHelper.createMonsterName /
   * createRoleName），不进头顶信息栏。纵坐标取 roleBody 高度的一半 = 身体几何中心，
   * 由推导保证「正中间」；roleBody 改尺寸时自动跟随
   */
  name: { position: new Vec2(0, roleBody.size.height / 2), size: new Size(100, 12), fontSize: T.fontSize.f10, color: T.text[1] },
  /** 战魂外显（勾选「外显」时挂载，随主角移动；动画帧自带大量透明边距，实际视觉尺寸更小） */
  soul: { position: new Vec2(26, 62), size: new Size(72, 72), scale: { x: 0.1, y: 0.1 } },
/**
 * 称号名牌（解锁后**常显**头顶，无开关；取代头部信息栏里写死的文字称号占位）。
 * 节点直接挂在**头部信息栏容器**里（与军衔红字/血条同一个 FlexCol，见 RoleDisplay.updateTitleShow；
 * 角色名称不在这个容器里 —— 它显示在人物区域正中间，见 roleShowLayout.name）：
 * 位置由该容器的纵向布局自动排列 —— 故这里不配坐标、也不缩放（按素材原始尺寸显示，帧原始 156×91 ~ 256×107）。
 * · siblingIndex：名牌在头部容器里的插入位置（0 = 最上）
 * · size：仅加载首帧前的占位尺寸（RAW 模式，帧到达后会被素材原始尺寸覆盖；进图前已预加载，通常一帧内就换掉）
 */
  title: { siblingIndex: 0, size: new Size(260, 140) },
  /**
   * 军衔红字（头顶信息栏里的一行红字，排在血条之上 —— 即最早那版写死的文字称号占位所在的
   * 位置，见 GameUiHelper.createHead 的子节点顺序）。
   * 军衔没有素材，头顶这份就是它的全部外观：未授衔（rank = 0）时整行清空、不留视觉。
   * 颜色刻意用红：军衔是「杀出来的功名」，与白色的角色名称、白色的血量文字区分开。
   */
  rank: { fontSize: T.fontSize.f10, size: new Size(100, 12), color: T.ember[3] },
};

//#endregion

//#region 任务追踪栏（#396：左侧常驻，进行中的任务最多三条）

/**
 * 任务追踪栏布局（逐值对照 04-hud 的 `.quests` 段）
 *
 * 位置固定在屏幕左侧、角色信息栏（左上）与聊天气泡（左上偏内）之下的空档：
 * 稿 `.quests{left:20px;top:300px;width:330px}` → 屏幕坐标 (-960+20+165, 540-300-12) = (-775, 228)？
 * 这里 position 是**标题行**的中心（标题高 24）：y = 540 - 300 - 12 = 228。
 * 行数上限三条 —— 再多就盖住地图了，剩下的去任务面板看。
 */
export const questTrackerLayout = {
  /** 标题行位置（屏幕坐标原点在中心；稿 `.quests .head` 中心 y = 230） */
  position: new Vec2(-775, 230),
  /** 命中区宽度（文字左对齐铺满） */
  width: 330,
  /** 标题行（稿 `.quests .head`：「任务」13px 金-4 + 计数 10px text-4 + 一条渐隐细线） */
  head: {
    height: 20,
    title: "任务",
    titleFontSize: T.fontSize.f13,
    titleColor: T.gold[4],
    titleSpacingX: 2,
    /** 计数（`进行中 / 全部`，如 `3 / 8`）：标题右侧（稿中心 x = 计数中心 -888 → 偏移 32） */
    countFontSize: T.fontSize.f10,
    countColor: T.text[4],
    countX: 32,
    /** 渐隐细线：从标题右侧起铺到右缘前留出「详」按钮的位置（稿细线是 flex:1，按钮 24 宽 + 6 间距） */
    rule: { startOffset: 52, endGap: 34, color: T.line[2] },
    /**
     * 「详」按钮（#1191，稿 `.quests .head .detail-btn`）：标题行右端 24×20，金框小键，
     * 点击直达任务详情弹窗（整块点击仍是任务面板，两个入口并存）
     */
    detailButton: {
      text: "详",
      size: new Size(24, 20),
      fontSize: T.fontSize.f11,
    },
  },
  /** 每行高度（稿 `.qrow{height:24px}`） */
  rowHeight: 24,
  /** 标题行与首行之间距（稿 `.quests` 124 = 头 20 + 间距 8 + 4×24） */
  rowGap: 8,
  /** 最多显示几条（稿 4 行，超出显示「还有 N 条」） */
  maxRows: 4,
  fontSize: T.fontSize.f12,
  /** 任务名颜色 / 进度颜色（可交付时整行转绿） */
  nameColor: T.gold[4],
  progressColor: T.text[3],
  progressFontSize: T.fontSize.f11,
  readyColor: T.jade,
  /** 超出提示（{count} = 还有几条没显示） */
  moreText: "还有 {count} 条任务，打开任务面板查看",
  moreColor: T.text[4],
  moreFontSize: T.fontSize.f11,
  /** 行 hover 高亮（#1191，稿 `.qrow:hover`：amber 12% 淡染圆角底；触屏没有 hover，不画） */
  rowHover: new Color(217, 162, 39, 31),
  rowRadius: T.radius.r1,
  /** 空态不显示任何东西（追踪栏占位也不留） */
  texts: {
    /** 进度格式：{done}/{total} */
    progress: "{done}/{total}",
    /** 可交付标记 */
    ready: "可交付",
  },
};

//#endregion

//#region 消息记录（#1224：右下角常驻系统消息流水）

/**
 * 消息记录面板（逐值对照 04-hud 的 `.mlog` 段）
 *
 * 稿 `.mlog{right:20px;bottom:18px;width:352px;height:272px}` → 屏幕坐标（原点在中心）：
 * 右缘 960-20=940、左缘 940-352=588（中心 x = 764）；下缘 -540+18=-522、上缘 -522+272=-250（中心 y = -386）。
 * 与左下聊天块镜像；**只收系统消息**（系统 / 获得 / 战斗 / 任务），聊天对话在左下聊天。
 */
export const messageLogLayout = {
  /** 面板尺寸（收起时高度变小；位置与配色（fill/border/radius/铆钉）在 prefab 的 Plate 节点上，#1361） */
  size: new Size(352, 272),
  /** 标题行（稿 `.mlog-head`：标题 13px 金-4 + 计数 + 3px 容量条 + 收起钮，高 32） */
  head: {
    height: 32,
    /**
     * 容量条（稿 `.capbar`：3px 细条，当前 312/1000 的占比）：
     * 常色金阶、满格转朱红（即将清空）；宽度由「计数右缘 → 收起钮左缘」之间的剩余空间决定
     */
    bar: {
      height: 3,
      radius: 2,
      bg: T.surface.sunken,
      fill: T.gold[3],
      full: T.ember[3],
      gap: 8,
    },
    /** 收起钮（稿 `.chat-tools button` 22×22：点一下折到只剩标题行，再点展开） */
    collapse: {
      text: "▾",
      expandText: "▴",
      size: new Size(22, 22),
      fontSize: T.fontSize.f10,
      color: T.text[4],
      hoverColor: T.gold[4],
      fill: T.surface.input,
      border: T.line[2],
      radius: T.radius.r1,
    },
  },
  /** 消息行（稿 `.mlog-msgs`：10 行、每行「时间 10px + 36×18 标签 + 11px 正文」） */
  rows: {
    /** 面板内可见行数（312 条里只画最近这 10 条，往上翻是弹窗的事 —— 本块只做流水回看） */
    count: 10,
    height: 21,
    paddingX: 12,
    /** 时间列宽 / 与标签的间距 / 标签与正文的间距 */
    timeWidth: 30,
    gap: 6,
    tag: { width: 36, height: 18, fontSize: T.fontSize.f10, radius: T.radius.r1, fill: T.surface.input, border: T.line[2] },
    text: { fontSize: T.fontSize.f11, color: T.text[2] },
    time: { fontSize: T.fontSize.f10, color: T.text[4] },
    /**
     * 分类标签文案与色（#1229 个人流水七类）：
     * 系统灰 / 任务金 / 获得翠绿 / 经验冷蓝 / 升级琥珀 / 货币暗金 / 成长朱红淡
     * 七类都是两字，36px 宽的 chip 不用改（扩容分类不改编版式）
     */
    tagTexts: {
      system: "系统",
      quest: "任务",
      gain: "获得",
      exp: "经验",
      level: "升级",
      money: "货币",
      growth: "成长",
    },
    tagColors: {
      system: T.text[3],
      quest: T.gold[4],
      gain: T.jade,
      exp: T.frost,
      level: T.amber,
      money: T.gold[3],
      growth: T.ember[4],
    },
    /** 空态（本次上线还没有任何流水） */
    emptyText: "暂无记录",
    emptyColor: T.text[4],
  },
  /** 底部注释（稿 `.mlog-foot`：左「个人流水 · 不含聊天对话」+ 右「满 1000 条自动清空 · 重新累计」） */
  foot: {
    height: 28,
    paddingX: 12,
    fontSize: T.fontSize.f10,
    ruleColor: T.surface[0],
    left: "个人流水 · 不含聊天对话",
    right: "满 1000 条自动清空 · 重新累计",
    leftColor: T.text[4],
    rightColor: T.text[3],
  },
};

//#endregion

//#region NPC 头顶任务标记（#396：可接 ! / 可交付 ?）

/**
 * NPC 头顶的任务标记
 *
 * 不挂在 NPC 节点里：那个节点是纵向 FlexCol（名字 + 立绘），塞进去会被布局重排。
 * 做法是在地图层单独放一个标签节点，位置 = NPC 世界坐标 + offset（NPC 节点高 170、
 * 锚点在脚下 #1451，名字在最上面一行，标记在容器顶上方一点）。
 */
export const questNpcMarkLayout = {
  name: "quest_npc_mark",
  /** 相对 NPC 节点原点（脚下）的偏移（NPC 静止不动，故不需要跟随）；头顶高度不变：85 + 96 = 181 */
  offset: new Vec2(0, 181),
  size: new Size(40, 26),
  fontSize: T.fontSize.f20,
  availableColor: T.gold[4],
  readyColor: T.jade,
  /** 标记字符（! 可接 / ? 可交付；两个都没有就整块隐藏） */
  texts: { available: "!", ready: "?" },
};

//#endregion
