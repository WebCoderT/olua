/**
 * prefab 分类登记（#1795）
 *
 * 「按功能区分 prefab、区分公用件与基础件」的落地形式：**物理分夹 + 一份登记数据**。
 * prefab 与其 ts 脚本按功能域同放在 `client/assets/ui/features/<功能域>/`
 * （如 `base/`、`card/`、`map-teleport/`、`growth-title/`），移动时 `.meta` 同步保留 UUID；
 * 三层与功能域仍以本文件为唯一登记来源，守点据此拦住「新加一份弹窗忘了登记」这类事。
 *
 * ## 三层
 *
 * - `base` **基础件**：可直接用的原子件（文字 / 按钮 / 底板 / 遮罩 / 分隔线 / 滚动区 / 槽位…）。
 *   内部允许内联（它就是原子），但**不许**引用别的 base 件之外的东西。
 * - `part` **公用组合件**：由基础件拼出来的可复用块（行 / 卡片 / 页签 / 标题栏…）。
 * - `feature` **功能件**：具体界面的 prefab（弹窗 / HUD 部件）。
 *
 * ## 域（只对 feature 有意义）
 *
 * `system` 通用系统（确认 / 设置 / 举报 / 公告 / 死亡）、`role` 角色养成、
 * `item` 背包与商城、`social` 社交帮会、`quest` 任务与排行、`world` 地图与传送、
 * `skill` 技能、`hud` 常驻 HUD、`shell` 弹窗外壳。
 * （#1815 曾有 `scene` 场景整版域，#1819 起登录界面直接建进场景、不再单独成 prefab，
 * 域随之撤销。）
 *
 * 新加 prefab 必须在这里登记，否则 `tools/audit-prefab-composition.cjs` 会报
 * 「未登记」—— 这一条替代了「按目录猜归属」。
 */

/** 基础件：可以直接被任何一层引用 */
const BASE = [
  "TextLabel",
  // 唯一按钮（原通用 ToneButton 与 9 枚档位按钮均已删除，全部统一到这一份）
  "PrimaryButton",
  "Panel",
  "Scrim",
  "Divider",
  "Slot",
  "Badge",
  "Dot",
  "Card",
  "ScrollArea",
  // 第二批（#1795 收尾）：Graphics / Sprite 三种载体
  "RoundPlate",
  "Circle",
  "SpriteSlot",
  "SpriteButton",
  // 第三批（#1819）：输入框（EditBox + 引擎约定的 TEXT_LABEL / PLACEHOLDER_LABEL 子节点）
  "InputField",
  // 第四批（#2061）：菜单行（透明行 + 悬停染色 + 单字图标，设计稿 38 号 .ctx-item）
  "MenuRow",
  // 自动回收弹窗的静态勾选开关（两态贴图 + 文字 + 整行点击）
  "CheckToggle",
  // #2281：物品 / 掉落 / 动态特效 / 仓库静态格子的公共视觉骨架
  // 动态特效三件套（DragGhost / DragHighlight / UpgradeEffect）已拆成独立 prefab
  "DropItem",
  "GoodIcon",
  // 统一物品格（good_icon / equipment_border / good_stack_badge / good_cooldown）
  "GoodSlot",
  "DragGhost",
  "DragHighlight",
  "UpgradeEffect",
  "WarehouseGrid",
  // #2287：飘字 / 技能·状态特效 / 状态图标的公共视觉骨架
  "FloatingText",
  "SkillEffect",
  "StatusIcon",
  // #2213 选角左栏属性 chip 转为公用展示件（lib/Chip.prefab，只写动态文本）
  "Chip",
];

/** 公用组合件（由基础件拼成；名字留在这里，后续新增就加一行） */
// #2214：ListRow 死代码链路已下线，PARTS 暂时为空（保留空数组，tierOf 结构不变）
const PARTS = [];

/** 功能件 → 功能域 */
const FEATURES = {
  // 弹窗外壳
  DialogFrame: "shell",
  WardrobeFrame: "shell",
  LeaderboardFrame: "shell",

  // 通用系统
  ConfirmDialog: "system",
  DeathDialog: "system",
  ReportDialog: "system",
  SettingsDialog: "system",
  AnnouncementBoardDialog: "system",
  AnnouncementItem: "system",
  AnnouncementNoticeDialog: "system",
  // #2213：勾选行的底板 / 两态勾选图 / 行文字 / 点击区全烘进 prefab，两个自动弹窗共用
  CheckRow: "system",
  // 物品详情弹窗本体：底板 / 图标 / 标题 / 信息·属性·对比·溯源行模板都在 prefab
  GoodDetailDialog: "item",
  // 背包物品通用右键菜单（#2058，设计稿 38 号）：根即九宫格 + 收拢 Layout，按 configs/context-menu 实例化可用行
  ContextMenuDialog: "system",
  RankUpgradeDialog: "system",
  TitleUpgradeDialog: "system",
  RebirthDialog: "system",
  WarSoulDialog: "system",
  // 贵族等级弹窗（#1951 设计稿 34；右栏特权卡已烘进弹窗，#2213 子项脚本已下线）
  NobleDialog: "system",
  NpcDialog: "system",
  // 新手引导遮罩层（#1943：气泡静态骨架进 prefab；mask/frame Graphics 载体 + 气泡 + 两按钮）
  GuideOverlay: "system",

  // 角色
  RoleInfoDialog: "role",
  JewelryBoxDialog: "role",
  RoleCard: "role",
  // #2213 P0 压轴：选角页两件（创角弹窗 / 属性 chip）全烘进 prefab，运行时只例化 + apply
  CreateRoleDialog: "role",
  // #2276：选角立绘三态（站立 / 展示 / 脚下特效）烘进 prefab，运行时只播动画与切 active
  RolePreview: "role",
  FashionDialog: "role",
  FashionCard: "role",
  WardrobeOverviewDialog: "role",
  // #2178：两窗中栏几何不同，拆成独立 prefab（不再共用 WardrobeOverviewDialog）
  TitleWardrobeDialog: "role",
  SoulWardrobeDialog: "role",
  AchievementDialog: "role",

  // 物品与经济
  BagDialog: "item",
  WarehouseDialog: "item",
  MallDialog: "item",
  // #2220：商城可变长骨架（卡片 / 分类页签），运行时只实例化 + 填数据；页签用 lib/PrimaryButton
  MallCard: "item",
  NpcShopDialog: "item",
  NpcShopCard: "item",
  NpcShopCardRow: "item",
  AutoUseDialog: "item",
  AutoRecycleDialog: "item",
  LotteryDialog: "item",
  LotteryItemCell: "item",
  LotteryResultDialog: "item",

  // 社交
  SocialDialog: "social",
  // 段落（标题 + 计数 + 通栏线 + 空态 + 行容器）与列表行：社交窗与帮会页共用（#1853）
  SocialSection: "social",
  SocialRow: "social",
  GuildMemberTop: "social",
  PartyDialog: "social",
  PartyRow: "social",
  GuildPanel: "social",
  MailDialog: "social",

  // 任务与排行
  LeaderboardRow: "quest",

  // 地图
  WorldMapDialog: "world",
  MapPreviewDialog: "world",
  // #2213：地图预览的动态标记文字模板（NPC / 传送点 / 刷怪区），样式全烘在 prefab
  MapNpcLabel: "world",
  MapTeleportLabel: "world",
  MapSpawnAreaLabel: "world",
  MapTeleportDialog: "world",
  MapTeleportGrid: "world",
  MapTeleportCell: "world",
  MapTeleportGroupTitle: "world",
  ZoneSelectDialog: "world",

  // 技能
  SkillListDialog: "skill",
  SkillDetailDialog: "skill",
  SkillRow: "skill",

  // HUD
  /** #2161：单颗活动入口（图标位 lib/SpriteSlot + 红点），三砖共用母版 */
  ActEntryButton: "hud",
  ActStrip: "hud",
  AnnouncementMarquee: "hud",
  AutoBattleTip: "hud",
  AutoFightButton: "hud",
  BottomBar: "hud",
  BottomNavButton: "hud",
  ChatBox: "hud",
  // #2229：屏幕气泡与 Layout 容器；底板两态 / Label / 截断口径烘在气泡 prefab
  ChatBubble: "system",
  ChatBubbleStack: "system",
  ChatMessageRow: "hud",
  GrowthEntryButton: "hud",
  MapEntryButton: "hud",
  /** #2160：功能入口条（五颗 MapEntryButton 实例 + 红点），从小地图拆出的独立常驻 HUD */
  MapEntryRail: "hud",
  MonsterInfoPanel: "hud",
  /** #2339：怪物本体（可选中根节点 + 动画槽 + 头顶槽） */
  Monster: "world",
  /** 2D 粒子火苗（单发射器持续燃烧，随机跳动；Cocos 编辑器手工调参） */
  FlameFire: "world",
  MonsterSelectIndicator: "hud",
  /** #2284：网络诊断文本（坐标/字号/行高/字色烘死，运行时只写动态诊断字符串） */
  NetDiagnostics: "hud",
  /** #2230：NPC 头顶金 `!` / 玉 `?` 两态烘死的标记，地图层实例化后只摆位与切 active */
  QuestNpcMark: "hud",
  QuestTracker: "hud",
  RoleExpBar: "hud",
  RoleInfoBar: "hud",
  RoleOrb: "hud",
  RouteLine: "hud",
  ShortcutKeySlot: "hud",
  SmallMap: "hud",
};

/** prefab 名（不带 `.prefab`）→ 层级 */
function tierOf(name) {
  if (BASE.includes(name)) return "base";
  if (PARTS.includes(name)) return "part";
  return "feature";
}

/** 功能域（基础件 / 公用件没有域） */
function domainOf(name) {
  const tier = tierOf(name);
  if (tier !== "feature") return tier;
  return FEATURES[name] ?? null;
}

module.exports = { BASE, PARTS, FEATURES, tierOf, domainOf };
