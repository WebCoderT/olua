/**
 * 常驻 HUD 与游戏内固定表现元素的布局
 *
 * 位置/尺寸的坐标系见各自注释：组件自身坐标以屏幕中心为原点，子件坐标以所在容器中心为原点
 * 常驻 HUD 四区域（左上角色信息栏 / 右上小地图 / 底部栏 / 左下操作摇杆）的自身位置是**固定值**，
 * 不做任何按屏幕尺寸的换算 —— 手调位置直接改这里的 position
 * （例外：角色信息栏 #1359 起 prefab 为准，本人信息栏的根位置在 prefab 根节点上设计）
 *
 * 图片来源见 configs/images（uiImages，#1907 自 layout/images 迁入）；公共尺寸见 configs/sizes（uiSize，#1909 迁入）
 * （#1905 本文件自 configs/layout/hud.ts 迁入 configs/ 顶层）
 */

//#region 角色信息栏（左上角常驻）

/**
 * 角色信息栏 prefab 的运行时契约（#1353 HUD prefab 化样板）
 *
 * 静态外观（位置 / 尺寸 / 颜色 / 字号）已固化在 `ui/prefabs/hud/RoleInfoBar.prefab`，
 * 改版式请直接改 prefab；这里只放运行时代码必须知道的**节点名**（#1359：代码对信息栏
 * 只写文字内容，不碰任何样式，故无颜色/字号配置）。
 */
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
  },
};

/**
 * 活动入口条 prefab 的运行时契约（#1958 拆自 SmallMap.prefab）
 *
 * 静态骨架（「活动」标签 + 三砖：抽奖/首领/争霸，含锁定暗色与抽奖金描边、未领红点）
 * 固化在 `ui/prefabs/hud/ActStrip.prefab`，作为**独立 HUD 实例**挂 Game.scene（gen-game-scene.cjs）。
 * 运行时（`ActivityStrip`）只接线：第一砖开抽奖弹窗、其余砖弹「暂未开放」、红点显隐。
 */
export const actStripPrefab = {
  /** prefab 里的固定节点路径（相对根逐段匹配不递归，#1357 口径；改名要同步这里） */
  nodes: {
    label: "ActLabel",
    /** 三颗活动砖（顺序与 prefab ActStrip 的三砖一致；index 0 = 幸运抽奖） */
    tiles: ["ActLottery", "ActBoss", "ActGuild"],
    /** 幸运抽奖红点（挂在抽奖砖下，prefab 里默认隐藏；有可领奖励时由 setLotteryDot 点亮） */
    lotteryDot: "ActLottery/ActLotteryDot",
  },
};

/**
 * 小地图 rail 的功能入口清单（#1861 拆自 smallMapLayout：这是数据装配不是视觉样式）。
 * key 同时是按钮节点名后缀（`small_map_entry_<key>`）与文案 key 后缀（`map_entry_<key>`）。
 * 「mail」开消息中心（邮件 + 公告入口；#429 之前这颗只开公告板），红点跟这颗走。
 */
export const smallMapEntries = {
  entries: ["ranking", "achievement", "mail", "config", "sound"],
  mailEntry: "mail",
};

/**
 * 底部栏 prefab 的运行时契约（#1361）：七个子组件挂点。
 * 底衬（半透明黑板，SpriteSlot + surface.glass）与两条竖分隔线（VerticalRule）的视觉在 prefab（#1363），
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
 * 小地图 rail 入口**单按钮** prefab 的运行时契约（#1407，口径同 #1387 成长线入口）：
 * 样式只有一份在 `ui/prefabs/hud/MapEntryButton.prefab`（玻璃底板 + 功能名文字），
 * 调用处传文案（`map_entry_<key>`）；入口清单见 smallMapEntries.entries，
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
    /** 四个页签节点（顺序与 configs/social.ts 的 chatTexts.tabs 一致） */
    tabs: ["TabWorld", "TabMap", "TabGuild", "TabPrivate"],
    chip: "Chip",
    inputFrame: "InputFrame",
    sendButton: "SendButton",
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

/**
 * 公告跑马灯 prefab 的运行时契约（#1955，口径同 #1359：prefab 为准，代码只写文字/滚动）
 *
 * 满宽横条贴在界面上方（1920×52，锚点顶中 (0.5,1)，挂在屏幕中心正上方 y=+540）。
 * 静态外观（底板 / 「公告」标签 / 文字样式 / 视口遮罩）全烘进 prefab，
 * 代码只做两件事：把服务端拼好的 `text` 写进 `text` Label、按现算计划 tween 文字 x。
 * 客户端不存任何信息：整条默认 active=false，收到一帧播一遍，滚完隐藏。
 */
export const announcementMarqueePrefab = {
  nodes: {
    /** 视口遮罩（`cc.Mask`）：文字在其内滚动，出界即裁掉 */
    viewport: "MarqueeViewport",
    /** 滚动文字（`cc.Label`）：唯一的动态内容，写 string + tween x（挂在视口下，路径逐段匹配） */
    text: "MarqueeViewport/MarqueeText",
  },
};

//#endregion

//#endregion









