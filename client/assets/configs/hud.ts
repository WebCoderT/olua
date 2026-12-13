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
    /** 头像：SpriteSlot 实例直接挂在根下（#2160 版式改版去掉了 AvatarFrame 图层，空帧由代码按职业/性别填） */
    avatar: "Avatar",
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
 * 静态骨架（面板 / 标题条 / 坐标文本）与**摆位锚点**（地图视口）固化在
 * `ui/prefabs/hud/SmallMap.prefab`。
 *
 * #2160：功能入口 rail（排行榜/成就/消息中心/设置/声音）已拆成 `MapEntryRail.prefab`
 * 独立常驻 HUD，本 prefab 不再有 `EntryRail` 锚点。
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
 * 功能入口条 prefab 的运行时契约（#2160：从小地图拆出来的独立常驻 HUD）
 *
 * 五颗按钮（排行榜 / 成就 / 消息中心 / 设置 / 声音）与未读红点全烘在
 * `ui/prefabs/hud/MapEntryRail.prefab`（各是 `MapEntryButton` / `lib.Dot` 的嵌套实例），
 * 作为**独立 HUD 实例**住在 Game.scene（不在 small_map 子树里）。
 * 运行时（`MapEntryRail`）只接线：按 key 取节点 → 绑回调 → 红点显隐。
 *
 * 按钮文字是 prefab 里那颗实例的 `Label` `_string` override（#2160，代码不写文案）；
 * 入口清单见 `smallMapEntries.entries`，key 只用来拼节点名（`buttonPrefix + key`）。
 */
export const mapEntryRailPrefab = {
  /** 按钮节点名前缀（五颗按 `smallMapEntries.entries` 的顺序摆在 prefab 里） */
  buttonPrefix: "map_entry_",
  nodes: {
    /** 未读红点（`lib.Dot` 实例，默认隐藏；邮件未读 + 未领 或 公告未读时点亮） */
    dot: "MapEntryDot",
  },
};

/**
 * 活动入口条 prefab 的运行时契约（#1958 拆自 SmallMap.prefab；#2161 单砖拆成 ActEntryButton）
 *
 * 静态骨架固化在 `ui/prefabs/hud/ActStrip.prefab`，作为**独立 HUD 实例**挂 Game.scene：
 * 四颗 `ActEntryButton` 实例（图标位 + 红点，**只有图标没有文字**），图由编辑器里给实例换。
 * 运行时（`ActivityStrip`）只接线：抽奖那颗开 LotteryDialog，其余三颗点了不做任何事。
 */
export const actStripPrefab = {
  /** prefab 里的固定节点路径（相对根逐段匹配不递归，#1357 口径；改名要同步这里） */
  nodes: {
    /** 开抽奖弹窗的那颗（四颗里最右的「幸运抽奖」；其余三颗是占位，代码不接线） */
    lotteryTile: "ActLottery",
    /** 幸运抽奖红点（在母版 ActEntryButton 里叫 ActEntryDot，默认隐藏；由 setLotteryDot 点亮） */
    lotteryDot: "ActLottery/ActEntryDot",
  },
};

/**
 * 小地图 rail 的功能入口清单（#1861 拆自 smallMapLayout：这是数据装配不是视觉样式）。
 * key 是按钮节点名后缀（`map_entry_<key>`，见 `mapEntryRailPrefab.buttonPrefix`），
 * 按钮文字由 prefab 上那颗实例的 Label `_string` override 静态给出（#2160）。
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
 * 聊天窗 prefab 的运行时契约（#1416：整扇窗的静态件都在 prefab——底板/分隔线/
 * 四个页签/频道 chip/输入框底板/发送/返回，代码只接线与填动态内容）
 *
 * #2162 起 `ChatBox.prefab` 的实例常驻 `Game.scene`（`game_ui/chat_box`），
 * `ChatDialog` 收养它（开/关只切 active），所以这里只留按名取件的节点路径。
 */
export const chatBoxPrefab = {
  nodes: {
    tabsAnchor: "TabsAnchor",
    /** 消息区挂点（#2164：其下的 Body / 两个 ScrollView / 空态全是 prefab 静态件） */
    messageAnchor: "MessageAnchor",
    /** 四个页签节点（顺序与 configs/social.ts 的 chatTexts.tabs 一致） */
    tabs: ["TabWorld", "TabMap", "TabGuild", "TabPrivate"],
    chip: "Chip",
    inputFrame: "InputFrame",
    /** #2164：EditBox 与 TEXT_LABEL / PLACEHOLDER_LABEL 都烘在 InputFrame 下 */
    chatInput: "ChatInput",
    sendButton: "SendButton",
    /** 频道菜单浮层（稿 `.chan-menu`：chip 点开，默认隐藏）与四个选项（顺序 = tabs） */
    channelMenu: "ChannelMenu",
    channelOptions: ["MenuWorld", "MenuMap", "MenuGuild", "MenuPrivate"],
    /** 返回键默认隐藏，私聊会话态显示（与 chip 同槽位互换显隐） */
    backButton: "BackButton",
    /** 内容区静态骨架（#2164：TS 只切 active / 填数据，不建节点） */
    body: "Body",
    messageList: "MessageList",
    messageEmpty: "MessageEmpty",
    privatePick: "PrivatePick",
    pickList: "PickList",
    pickEmpty: "PickEmpty",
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

/**
 * 消息记录 prefab 的运行时契约（#1361 建 / #2160 版式简化）
 *
 * 稿上只剩「根 + 行容器」两层：底板 / 标题 / 计数 / 容量条 / 收起钮 / 底部注释已从 prefab 删掉，
 * 代码也不再补建。代码只往 `rows` 里按条数重建文字行，容器宽高从该节点的 UITransform 取。
 */
export const messageLogPrefab = {
  nodes: {
    rows: "RowsAnchor",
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









