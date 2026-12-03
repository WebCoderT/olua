/**
 * 地图与分流弹窗（地图传送 / 地图预览 / 选区 / 频道）布局
 *
 * 拆分自原 configs/layout/dialogs.ts（#1115 批次 2），数值与注释原样保留。
 */
import { Color, Size, Vec2 } from "cc";
import { T } from "../tokens";

export const mapTeleportDialogLayout = {
  name: "map_teleport_dialog",
  title: "大陆传送官",
  eyebrow: "世界地图",
  /**
   * 内容视口（纵向滚动）：弹窗 600×500，标题金线下沿在中心上方 215。
   *
   * 视口宽 580（左右各留 10）、高 430（顶 215 → 底 -215，离弹窗底边还有 35）——
   * 62 张图一个分组十几行，靠高度自适应会直接顶出屏幕，所以内容一律进滚动区：
   * 分组标题与网格依次往下排，地图再多也只是滑。
   */
  content: { name: "map_teleport_content", position: new Vec2(0, 0), size: new Size(580, 430), groupSpacing: 16 },
  /** 分组标题 */
  groupTitle: { fontSize: T.fontSize.f14, height: 20, color: T.gold[4] },
  /** 地图按钮网格：每行 4 个（4 × 123 + 3 × 20 = 552，在 580 容器内水平居中） */
  grid: { spacingX: 20, spacingY: 12 },
  /**
   * 按钮格（#1205）：地图按钮 + 下方一行「进入所需等级」
   *
   * 等级写在按钮**外面**（按钮下沿再往下 2px）而不是塞进按钮字里：地图名不被挤短，
   * 等级按同一基线对齐。格子宽 = 按钮宽，所以网格仍是每行 4 个；格子高 36 + 2 + 14 = 52。
   */
  cell: {
    /** 等级行高（按钮正下方） */
    levelHeight: 14,
    /** 按钮与等级行的间距 */
    levelGap: 2,
    levelFontSize: T.fontSize.f10,
    /** 等级文字常态（次要元信息色：等级是参照信息，不抢按钮名的视觉） */
    levelColor: T.text[3],
    /** 没达到等级：等级行转警告色（按钮底板另叠一层透明度，见 lockedOpacity） */
    lockedTextColor: T.amber,
    /** 置灰透明度（0~255）：只压按钮底板，等级行保持可读——它是「为什么点不动」的唯一解释 */
    lockedOpacity: 110,
  },
  /** 文案（模板用 {x} 占位，组件 split/join 替换） */
  texts: {
    /** 等级行：{level} = 进入所需等级 */
    level: "Lv.{level}",
    /** 等级 0 = 不限 */
    unlimited: "不限",
    /** 没达到等级时点按钮的提示（{map} 名称 / {level} 所需等级） */
    lockedTip: "需要 {level} 级才能进入「{map}」",
  },
};

/**
 * 大陆传送官 prefab 的运行时契约（#1582 批 2b；#1788 真实内容；#1791 内容件 prefab 化；#1793 全实例）
 *
 * 结构在 `ui/prefabs/dialogs/MapTeleportDialog.prefab`，内容件是三份共用 prefab
 * （`MapTeleportGroupTitle` / `MapTeleportGrid` / `MapTeleportCell`，由 `MapTeleportBody` 的
 * 两份分组级 `@property({type: Prefab})` + 网格组件自己的 `cellPrefab` 承载，编辑器里可见可跳）。
 * 这里登记**固定节点名**：单测按它解析 prefab，组件按名字在 content 里取分组。
 *
 * ## 命名规则（`MapTeleportBody.render` 按它找节点）
 *
 * - 内容区里的分组：`map_group_title_<type>` / `map_grid_<type>`（`type` = 服务端地图类型码）
 *   —— 两个都是共用 prefab 的**实例**（`_name` override 定名）；网格是实例，所以
 *   朝向 / 行配置 / 间距 / 单元格只有 `MapTeleportGrid.prefab` 一份，改一次三组同时变
 * - 内容区里的格子：`map_cell_<mapId>`（`MapTeleportCell.prefab` 的实例，生成器按快照定名，
 *   挂在**网格实例的 `mountedChildren`** 上 —— 展开时由引擎挂回网格节点）
 * - 下面 `button` / `level` / `buttonLocked` / `levelLocked` / `titleText` 是**内容件 prefab
 *   内部**的节点名：`MapTeleportCell` / `MapTeleportGroupTitle` 两个组件在生成器里按它们绑定，
 *   运行时 `MapTeleportBody` 只调组件的 `setTitle` / `MapTeleportGrid.setCells`，
 *   `MapTeleportGrid` 再调格子的 `setData` —— 谁都不按名字翻别人的子件
 *
 * 增删改名都要同步这里 —— 守点 `client/tools/test-shell-dialog-prefabs.cjs` 按它逐项断言。
 */
export const mapTeleportDialogPrefab = {
  name: "MapTeleportDialog",
  nodes: {
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    scroll: "map_teleport_scroll",
    content: "map_teleport_content",
    /** 分组标题与网格（都是实例）的前缀；运行时拼 `<前缀>_<type>` 取名 */
    groupTitle: "map_group_title",
    grid: "map_grid",
    /** 分组标题里的文字节点（在 `MapTeleportGroupTitle.prefab` 内部，由组件持有） */
    titleText: "map_group_title_text",
    /** 地图格（实例）的名字前缀；运行时拼 `map_cell_<mapId>` */
    cell: "map_cell",
    /**
     * 地图格内的四个子件（两态各一套，运行时只切 `active`）
     *
     * 锁定态不用 `UIOpacity` / 改字色去"压暗"（#1788：那等于代码决定效果），
     * 而是 prefab 里预置一套 disabled 档按钮 + 警告色等级行，切过去即可。
     */
    button: "map_button",
    level: "map_level",
    buttonLocked: "map_button_locked",
    levelLocked: "map_level_locked",
  },
};

//#endregion

//#region 小地图弹窗（当前地图的整图预览）

/** 弹窗尺寸 600×360（稿 19-map：地图画布 558×206 + 提示行，400 档宽高） */

export const mapPreviewDialogLayout = {
  name: "map_preview_dialog",
  eyebrow: "世界地图",
  size: new Size(600, 360),
  /** 标题兜底文案（正常显示当前地图名，见 SmallMap 传入） */
  title: "小地图",
  /**
   * 预览区：地图 preview.jpg **按图自身比例**等比缩放后居中放进这块最大框
   *
   * 这是**最大框**而不是最终尺寸：每张图的 preview.jpg 比例不同（例 512×392 ≈ 1.31、
   * 超宽图 4:1），铺满固定框必然横拉竖压。最终尺寸 = `fitContain(图宽, 图高, maxSize)`
   * （见 `ui/utils/layout/fit`）；点击换算 / 点位 / 路线 / 标记都按**实际尺寸**走。
   *
   * 框的取值（#1494 用户截图反馈「地图宽度没显示满」）：弹窗 720×520，头部下沿 +205、
   * 面板底 -236，中间可用 420 高 —— 稿 19-map 只给了 680×330，图缩到 433×330 后
   * 下方空一大片、横向只占 64%。改成吃满可用区（680×420，中心 -10）后，等比缩放必然
   * **横向或竖向至少顶满一侧**：1.31 的出生城图 → 548×420（顶满高），超宽图则顶满宽，
   * 仍然不裁切、不拉伸。
   *
   * 这一块同时是**缩放视口**的尺寸（`map_viewport`，Mask 按它裁剪）：放大后的图溢出的部分
   * 被裁掉，不会盖到标题栏（#1506）。
   */
  preview: { name: "map_preview", position: new Vec2(0, 21), maxSize: new Size(558, 206) },
  /**
   * 视图缩放（#1506 用户要求「可以自由放大缩小拖拽地图」）
   *
   * 下限 1 = `fitContain` 后的初始视图（图本来就已经至少铺满一侧，再缩小只会露出空白）；
   * 上限 4 足够把出生城广场那簇 NPC 拉开到名字互不重叠。`step` 是滚轮一格的比例增量
   * （乘以当前 zoom，越放大手感越粗），缩放以**指针位置**为锚（缩放前后指针下的地图点不动）。
   *
   * 放大后叠加物（白点/红点/名字）**逆缩放**保持屏幕尺寸恒定 —— 只有底图变大，
   * 点距因此拉开，这才是「不用再怕名字密」的根据（见 MapPreviewDialog.buildMarkers）。
   */
  zoom: { min: 1, max: 4, step: 0.15 },
  /**
   * 操作提示（稿的 `.hint` 叠在预览图底部内侧）
   *
   * 位置不再写死 y：图高随比例变（420 顶满高 / 超宽图更矮），`inset` 是**提示行中心离
   * 图底边的距离**，由 MapPreviewBody 在定尺寸时算 —— 永远贴着自己的图，不会浮在图外。
   */
  hint: {
    /** 稿 19-map 原文（缩放 / 拖拽仍可用，只是不再挤进这一行） */
    text: "左键 点击自动寻路 · 右键 点击直接传送",
    inset: 8,
    size: new Size(558, 17),
    fontSize: T.fontSize.f11,
    color: T.gold[4],
  },
  /**
   * 预览图上的静态文字标记（开窗时按配置快照的点位 / 区域建一次，随预览图一起移动/缩放）
   * 三类标记：NPC 白点 + 点上方紧挨着的名称、刷怪区中心的怪物名称
   */
  marker: {
    /**
     * NPC 名称文案模板（#1489：用户 2026-11-30 改口，推翻 #1453「统一叫传送官」的口径）
     *
     * `{name}` 换成 `npcs` 表的 `label` —— 小地图弹窗上每个 NPC 显示**自己的真名**
     * （图 0：大陆传送官 / 任务使者·壹 / 守灯长老·苍梧 / 仓库管理员），
     * 与世界场景头顶同一来源（`createNpcNode` 也是 `npc.label`）。
     * 名字**贴白点正上方居中**，一个点一个名字，不做避让排版（#1506 用户定：名字缩小 +
     * 地图可放大，点距拉开就自然不挤了 —— #1494 的「两列引线」因此退役）。
     * 模板用 split/join 替换（label 里若出现 `$` 不会被 `String.replace` 当替换模式）。
     */
    npcLabelFormat: "{name}",
    /** 名称文字框尺寸上限（宽按字数收窄、只作上限 —— 「BOSS地图1号」9 字 × 12 ≈ 108） */
    labelSize: new Size(160, 18),
    /** NPC 白点半径（像素；屏幕上恒定 —— 随 zoom 逆缩放，见 MapPreviewDialog.buildMarkers） */
    npcDotRadius: 3,
    /** NPC 白点颜色 */
    npcDotColor: Color.WHITE,
    /**
     * NPC 名称文字颜色与字号（#1506 用户要求「字号缩小」：16 → 12）
     *
     * 字号是**屏幕口径**：放大后标签逆缩放（`scale = 1/zoom`），所以放大地图不会把字吹大，
     * 只是点距拉开 —— 这正是「不用怕名字密」的来源。
     */
    npcLabelColor: T.ember[2],
    npcLabelFontSize: 12,
    /**
     * NPC 名称描边（预览底图有亮有暗：红字贴亮石板上会糊、贴暗地上会闷，
     * 加深色描边后任何底图都读得清 —— 同 tipsLayout.outline 的口径）
     */
    npcLabelOutline: { width: 2, color: T.surface[0] },
    /** NPC 名称与白点的间距（像素：文字底边到白点边缘的距离） */
    npcLabelGap: 2,
    /**
     * 传送点标记（#1541 用户口径：「绿的文字和白色的点」）
     *
     * 与 NPC 白点**同一套几何**（点半径 / 名字贴点正上方 / 逆缩放 / 深色描边，见 `buildMarkers`
     * 里共用的那段），只有颜色不同：NPC 名字是朱红（`npcLabelColor`），门是绿（`T.jade`）——
     * 一眼分得清「哪个能换图」。白点仍用白色，与角色黑点 / 怪物红点区分开。
     */
    teleportDotRadius: 3,
    teleportDotColor: Color.WHITE,
    /** 门名字的颜色（绿）与字号（与 NPC 名字同字号；屏幕口径，放大地图不会把字吹大） */
    teleportLabelColor: T.jade,
    teleportLabelFontSize: 12,
    /**
     * 放置行没填显示名时的兜底文案（`{id}` 换成放置行 id）
     *
     * 放这里而不是写在 UI 里：文案硬编码会被 `audit-config-leak` 拦（中文文案要能查、能改）；
     * 带 id 是为了运营在图上认出「哪个空名字的门」。
     */
    teleportFallbackName: "传送点 {id}",
    /**
     * 点击命中半径（**屏幕像素**，#1541）
     *
     * 点在白点周围这么近就算「点的是这扇门」，不再按点地寻路。取 12 = 白点半径的 4 倍：
     * 手指点得中，又不至于把门口一小片地面全变成「点不动」。放大后标记逆缩放，
     * 命中半径也按 `1/zoom` 折算（见 `pickTeleportMark`）—— 屏幕上永远是这 12px。
     */
    teleportHitRadius: 12,
    /**
     * 走近判定距离（**世界像素**，#1541）：角色离门脚下 ≤ 它，点门直接换图；
     * 否则先自动走过去，进入这个圈再换（与 NPC 点击交互同一条 `requestMoveToNear` 路径）。
     *
     * 120 与 `MapObjectSpawner.POINT_INTERACT_RADIUS` 同值（世界场景点门 #1552 读那一份）：
     * 门有 100×60 的挡位（#1545，与 NPC 同款），角色最近只能贴到盒子边上 —— 盒半对角约 58px，
     * 120 仍然留了一半余量，所以「自动走过去」必能进圈。**两处值改一处必须同步另一处**
     * （`client/tools/test-map-teleports.cjs` 有守点比对）。
     */
    teleportNearRadius: 120,
    /** 刷怪区怪物名称文字颜色与字号 */
    monsterLabelColor: T.gold[4],
    monsterLabelFontSize: 12,
    /**
     * 刷怪区两行文字的行高（**屏幕像素**，#1778）
     *
     * 第一行区域名、第二行怪物等级。`createLabel` 会把 `lineHeight` 设成文本框高度 ——
     * 两行共用这个行高，文本框高按「行高 × 行数」算（见 `MapPreviewDialog.buildMarkers`），
     * 所以这里写的是**单行**高度，不是文本框总高。
     */
    monsterLabelLineHeight: 14,
    /**
     * 等级文案模板（#1778 第二行）：`{level}` 换成该区怪物的 `level`
     *
     * 放配置而不是代码里拼 `Lv.` —— 与 NPC / 传送点名字同一约定（文案可查可改，
     * `audit-config-leak` 也认这一条）。
     */
    monsterLevelFormat: "Lv.{level}",
    /**
     * 刷怪区四角角标（#1778）：手臂长度与线宽都是**屏幕像素**，画的时候按 `1 / zoom` 折算，
     * 放大只拉开角标间距，角标本身不会被吹大（与白点半径、名称逆缩放同一口径）。
     *
     * 为什么不连边：底图是满幅不透明贴图，整圈边框会压住区域内的地形细节（用户口径见 #1778）。
     */
    spawnCornerArm: 10,
    spawnCornerWidth: 1.5,
    /** 角标颜色（与区域文字同色：一眼看出「这四个角和这两行字说的是同一块地」） */
    spawnCornerColor: T.gold[4],
  },
  /**
   * 预览图上的路线指示线样式（自动寻路期间画出的「角色 → 目标」路线）
   * 白色点状线，单位是预览区像素（与黑点/红点同一坐标系，见 MapPreviewDialog.createPreviewMapper）；
   * 预览区比常驻小地图大得多，故点半径/间距单独配置，不共用 configs/smallMap 的 route*
   */
  route: {
    /** 点与终点圆点的颜色 */
    color: T.text[1],
    /** 单个点半径（像素） */
    dotRadius: 2.5,
    /** 相邻点间距（像素） */
    dotGap: 12,
    /** 终点圆点半径（像素）：比途中的点大一圈 */
    endDotRadius: 7,
  },
};

//#endregion

//#region 角色信息弹窗

/**
 * 角色信息弹窗（06-role-info 稿）
 *
 * 面板 660×520：五列结构 = 左装备列 / 内观 / 右装备列 / 属性列 / 入口列
 * （装备列与属性列的几何在 layout/panels，内观是服务端 `equip_in_aligns` 的对齐数据，不在这里摆）。
 */

export const zoneSelectLayout = {
  name: "zone_select_dialog",
  /** 眉题（「副标题必须有」，全弹窗统一 `.panel-eyebrow` 口径） */
  eyebrow: "分区",
  maskColor: T.surface.scrim,
  panel: { name: "zone_select_panel", size: new Size(560, 500) },
  /** 标题文本的位置与样式（配色与通用弹窗标题一致） */
  titleLabel: { name: "zone_select_title", position: new Vec2(0, 220), size: new Size(480, 28), fontSize: T.fontSize.f18, color: T.ember[4] },
  /** 说明行：为什么必须先选一个区（不同区的角色互不相通） */
  hint: { position: new Vec2(0, 188), size: new Size(500, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /** 区列表（纵向滚动，每行固定高、行间距见 row.gap） */
  list: { name: "zone_select_list", position: new Vec2(0, -20), size: new Size(500, 356) },
  row: {
    size: new Size(496, 58),
    /** 行间距（滚动区 content 的 Layout.spacingY） */
    gap: 10,
    fill: T.surface[1],
    border: T.surface[3],
    /** 当前浏览区的高亮描边（与帮会列表「自己那一行」同一口径） */
    currentBorder: T.gold[4],
    /** 进不去的区（维护中 / 已关闭）：底色压暗、区名变灰。点它有提示，不是静默无反应 */
    disabledFill: T.surface[1],
    radius: 6,
    /** 区名（左列，相对行中心） */
    nameX: -178,
    nameSize: new Size(200, 22),
    nameFontSize: 16,
    nameColor: T.text[1],
    disabledNameColor: T.text[4],
    /** 角色数 · 状态（中列） */
    metaX: -18,
    metaSize: new Size(220, 18),
    metaFontSize: 12,
    metaColor: T.text[3],
    /** 角标：从 tagRightX 起往左一个个摆（最多两个：「上次在」「推荐」） */
    tagRightX: 226,
    tagGap: 6,
    tagSize: new Size(56, 20),
    tagFontSize: 11,
    tagFill: T.line[2],
    tagBorder: T.line[3],
    tagColor: T.gold[4],
  },
  /** 取消按钮（面板底部居中）：打开选服窗不等于必须换区 */
  closeButton: { name: "zone_select_close_button", text: "取消", position: new Vec2(0, -218) },
};

/**
 * 选服弹窗**本体** prefab 的节点契约（#1586 批 2c）
 *
 * 这个弹窗没有外壳（自己建全屏遮罩 + `VectorPlate` 面板），所以 prefab 是整块弹窗：
 * 第一个子节点必须是遮罩，`editor_preview` 一律不放（再 mock 一层就是两层叠着）。
 * 行与角标是 **inactive 模板**：`zone` 数据来自 `GET /zones`，行数不定，运行时克隆。
 */
export const zoneSelectDialogPrefab = {
  name: "ZoneSelectDialog",
  nodes: {
    mask: "zone_select_mask",
    panel: "zone_select_panel",
    eyebrow: "zone_select_panel_eyebrow",
    title: "zone_select_title",
    hint: "zone_select_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "zone_select_list",
    content: "zone_select_list_content",
    /** 行模板（inactive）：行底 GlassPanel + 区名 + 状态 + 角标模板 */
    row: "zone_select_row",
    rowName: "zone_select_row_name",
    rowMeta: "zone_select_row_meta",
    tag: "zone_select_tag",
    tagLabel: "zone_select_tag_label",
    close: "zone_select_close_button",
  },
};

//#endregion

//#region 社交 · 帮会（#388）

/**
 * 帮会弹窗（社交面板的第一页；好友 / 敌人 / 附近在 #389 补成同框多页）
 *
 * 两种形态共用一个弹窗，按「有没有帮会」切换：
 * - **未加入**：创建帮会（输入框 + 按钮）+ 全部帮会列表（每行一个「申请」）
 * - **已加入**：帮会信息头 + 公告（干部可改）+ 成员名单 + 待审批（干部可见）+ 退出 / 解散
 *
 * 列表行是「整行一条」的横排（不是网格）：滚动区 content 自带纵向 Layout，
 * 直接 addChild 就按行往下排，行内位置以**行中心**为原点（见 row.*）。
 */

export const channelSelectLayout = {
  name: "channel_select_dialog",
  /** 眉题（「副标题必须有」，全弹窗统一 `.panel-eyebrow` 口径） */
  eyebrow: "频道",
  maskColor: T.surface.scrim,
  panel: { name: "channel_select_panel", size: new Size(420, 400) },
  /** 标题（配色与选服弹窗同一套） */
  titleLabel: { name: "channel_select_title", position: new Vec2(0, 170), size: new Size(360, 28), fontSize: T.fontSize.f18, color: T.ember[4] },
  /** 说明行：告诉玩家换线意味着什么（各线怪物与掉落独立，人挤就换线） */
  hint: { position: new Vec2(0, 142), size: new Size(380, 20), fontSize: T.fontSize.f12, color: T.text[3] },
  /** 线列表（纵向滚动；行高与间距见 row） */
  list: { name: "channel_select_list", position: new Vec2(0, -8), size: new Size(372, 240) },
  row: {
    size: new Size(368, 52),
    /** 行间距（滚动区 content 的 Layout.spacingY） */
    gap: 10,
    fill: T.surface[1],
    border: T.surface[3],
    /** 当前所在线的高亮描边（与选服弹窗「上次在」同一套金色） */
    currentBorder: T.gold[4],
    radius: 6,
    /** 线名（左列） */
    nameX: -120,
    nameSize: new Size(180, 22),
    nameFontSize: 16,
    nameColor: T.text[1],
    /** 「当前」角标（贴右） */
    tagX: 140,
    tagSize: new Size(52, 20),
    tagFontSize: 11,
    tagFill: T.line[2],
    tagBorder: T.line[3],
    tagColor: T.gold[4],
  },
  /** 取消按钮：打开选线窗不等于必须换 */
  closeButton: { name: "channel_select_close_button", text: "取消", position: new Vec2(0, -158) },
};

/** 选线弹窗**本体** prefab 的节点契约（#1586 批 2c；形态同选服：整块弹窗、行是 inactive 模板） */
export const channelSelectDialogPrefab = {
  name: "ChannelSelectDialog",
  nodes: {
    mask: "channel_select_mask",
    panel: "channel_select_panel",
    eyebrow: "channel_select_panel_eyebrow",
    title: "channel_select_title",
    hint: "channel_select_hint",
    /** 滚动视口（Mask + ScrollView）与顶对齐的内容容器（纵向 Layout） */
    list: "channel_select_list",
    content: "channel_select_list_content",
    /** 行模板（inactive）：行底 GlassPanel + 线名 + 「当前」角标模板 */
    row: "channel_select_row",
    rowName: "channel_select_row_name",
    tag: "channel_select_tag",
    tagLabel: "channel_select_tag_label",
    close: "channel_select_close_button",
  },
};

//#endregion
