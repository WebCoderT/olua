/**
 * 界面规格表：每一屏的「形态 + 尺寸 + 承载 prefab」唯一来源
 *
 * 为什么要有这张表：
 * 1. 设计稿（`design/olua-ui/screens/*.html`）改尺寸后，客户端最容易「稿改了、配置没改、
 *    prefab 还是老尺寸」三处漂移。这里把设计稿编号、目标尺寸、承载 prefab 与承载配置
 *    写在一行，作为「稿 ↔ 表 ↔ prefab ↔ 配置」三方核对的规格来源。
 *    **注意（#1857）：守点 `tools/audit-design-spec.cjs` 至今未落地，本表当前只作规格登记、
 *    不参与 CI 自动核对**；重开条件 = 实现该审计并接入 make audit（届时逐行核对
 *    设计稿 ⊆ 本表 = prefab 根 = 配置）。此前注释声称「已由脚本核对」不实，已纠正。
 * 2. 形态（form）是重构判据，不是备注：`hud` 常驻件不套 scrim / 关闭壳，`hover` 只读详情
 *    不做居中弹窗，`bottomBar` 贴屏幕底边，`scene` 静态件建在场景里。
 *
 * 维护口径：
 * - 尺寸只写设计稿 `.panel` 上真实声明的 `width:NNNpx;height:NNNpx`（脚本会去稿里核对，
 *   写了稿上没有的尺寸 = 审计红）。场景页没有弹窗尺寸，`size` 写 null。
 * - `asset` 相对 `client/assets/ui/prefabs/`（场景页相对 `client/assets/scenes/`，form = scene）。
 * - `config` 相对 `client/assets/configs/layout/`；审计要求该文件里存在 `new Size(W, H)`。
 * - 同一屏有多个窗（07 列表 + 详情、10 公告板 + 强提示、11 任务 + 详情）就写多行，page 相同。
 */

/** 界面形态（决定「静态件建在哪、要不要遮罩、能不能滚动」） */
export type UiForm =
  /** 场景页：静态件直接建在 .scene 里 */
  | "scene"
  /** 标准弹窗：scrim + 居中 panel（head / body / foot 三段） */
  | "modal"
  /** 常驻 HUD 件：无 scrim、无关闭壳、不进弹窗层 */
  | "hud"
  /** 悬停详情：贴格子/鼠标摆位、移开即收、无操作按钮 */
  | "hover"
  /** 贴屏幕底边的对话条（NPC 对话） */
  | "bottomBar";

export interface UiPageSpec {
  /** 设计稿编号（`design/olua-ui/screens/<screen>.html` 的前两位） */
  page: string;
  /** 设计稿文件名（不含 .html） */
  screen: string;
  /** 中文名（与设计稿 / 索引一致） */
  name: string;
  form: UiForm;
  /** 弹窗/常驻窗尺寸 [宽, 高]；场景页与无法定尺寸的悬停件写 null */
  size: readonly [number, number] | null;
  /** 承载静态件的 prefab（相对 client/assets/ui/prefabs/）或场景（相对 client/assets/scenes/） */
  asset: string;
  /** 承载尺寸的配置（相对 client/assets/configs/layout/）；没有就省略 */
  config?: string;
  /**
   * 全屏遮罩弹窗（scrim 1920×1080 + 居中面板）的**面板节点名**：
   * 尺寸写在面板上不在根（根 = 全屏遮罩），规格守点按它量 prefab；普通弹窗省略。
   */
  panelNode?: string;
}

export const uiPageSpec: readonly UiPageSpec[] = [
  // ── 过场 / 场景页（静态件建在场景里，尺寸由 stage 固定 1920×1080） ──────────
  { page: "01", screen: "01-login", name: "登录", form: "scene", size: null, asset: "Login.scene" },
  { page: "02", screen: "02-role-select", name: "选择角色", form: "scene", size: null, asset: "RoleSelector.scene" },
  { page: "03", screen: "03-loading", name: "加载过场", form: "scene", size: null, asset: "Loading.scene" },
  { page: "04", screen: "04-hud", name: "主界面 HUD", form: "scene", size: null, asset: "Game.scene" },

  // ── 常驻 HUD 件 ──────────────────────────────────────────────────────────
  { page: "14", screen: "14-chat", name: "聊天", form: "hud", size: [356, 302], asset: "hud/ChatBox.prefab", config: "dialogs/social.ts" },

  // ── 标准弹窗（尺寸 = 弹窗整窗尺寸，含 DialogFrame 壳） ─────────────────────
  { page: "05", screen: "05-bag", name: "背包", form: "modal", size: [600, 460], asset: "dialogs/BagDialog.prefab", config: "dialogs/economy.ts" },
  { page: "06", screen: "06-role-info", name: "角色信息", form: "modal", size: [760, 570], asset: "dialogs/RoleInfoDialog.prefab", config: "dialogs/character.ts" },
  { page: "07", screen: "07-skill", name: "技能列表", form: "modal", size: [520, 380], asset: "dialogs/SkillListDialog.prefab", config: "dialogs/character.ts" },
  { page: "07", screen: "07-skill", name: "技能详情", form: "modal", size: [600, 520], asset: "dialogs/SkillDetailDialog.prefab", config: "dialogs/character.ts" },
  { page: "08", screen: "08-mall", name: "商城", form: "modal", size: [600, 480], asset: "dialogs/MallDialog.prefab", config: "dialogs/economy.ts" },
  { page: "09", screen: "09-mail", name: "消息中心", form: "modal", size: [600, 480], asset: "dialogs/MailDialog.prefab", config: "dialogs/mail.ts" },
  { page: "10", screen: "10-announcement", name: "公告板", form: "modal", size: [600, 480], asset: "dialogs/AnnouncementBoardDialog.prefab", config: "dialogs/system.ts" },
  { page: "10", screen: "10-announcement", name: "进服强提示", form: "modal", size: [600, 460], panelNode: "announcement_notice_panel", asset: "dialogs/AnnouncementNoticeDialog.prefab", config: "dialogs/system.ts" },
  { page: "11", screen: "11-quest", name: "任务", form: "modal", size: [600, 480], asset: "dialogs/QuestDialog.prefab", config: "dialogs/system.ts" },
  { page: "11", screen: "11-quest", name: "任务详情", form: "modal", size: [480, 520], asset: "dialogs/QuestDetailDialog.prefab", config: "dialogs/system.ts" },
  { page: "12", screen: "12-party", name: "队伍", form: "modal", size: [600, 460], asset: "dialogs/PartyDialog.prefab", config: "dialogs/social.ts" },
  { page: "13", screen: "13-social", name: "社交与帮会", form: "modal", size: [600, 460], asset: "dialogs/SocialDialog.prefab", config: "dialogs/social.ts" },
  { page: "15", screen: "15-rank", name: "排行榜", form: "modal", size: [600, 460], asset: "dialogs/LeaderboardFrame.prefab", config: "dialogs/system.ts" },
  { page: "16", screen: "16-achievement", name: "成就", form: "modal", size: [600, 460], asset: "dialogs/AchievementDialog.prefab", config: "dialogs/achievement.ts" },
  { page: "17", screen: "17-growth", name: "成长线", form: "modal", size: [800, 460], asset: "dialogs/RankUpgradeDialog.prefab", config: "dialogs/growth.ts" },
  { page: "18", screen: "18-fashion", name: "时装", form: "modal", size: [600, 460], asset: "dialogs/FashionDialog.prefab", config: "dialogs/character.ts" },
  { page: "19", screen: "19-map", name: "地图", form: "modal", size: [600, 300], asset: "dialogs/MapPreviewDialog.prefab", config: "dialogs/world.ts" },
  { page: "21", screen: "21-settings", name: "设置", form: "modal", size: [520, 250], asset: "dialogs/SettingsDialog.prefab", config: "dialogs/system.ts" },
  { page: "24", screen: "24-npc-dialog", name: "NPC 对话", form: "bottomBar", size: [1920, 324], asset: "NpcDialog.prefab", config: "dialogs/npcDialog.ts" },
  { page: "25", screen: "25-title-wardrobe", name: "称号总览", form: "modal", size: [800, 460], asset: "dialogs/WardrobeOverviewDialog.prefab", config: "dialogs/growth.ts" },
  { page: "26", screen: "26-war-soul-wardrobe", name: "元神总览", form: "modal", size: [800, 460], asset: "dialogs/WardrobeOverviewDialog.prefab", config: "dialogs/growth.ts" },
  { page: "27", screen: "27-world-map", name: "世界地图", form: "modal", size: [960, 600], asset: "dialogs/WorldMapDialog.prefab", config: "worldMap.ts" },
  { page: "28", screen: "28-lottery", name: "抽奖", form: "modal", size: [760, 460], asset: "dialogs/LotteryDialog.prefab", config: "dialogs/economy.ts" },
  { page: "29", screen: "29-rebirth", name: "转生", form: "modal", size: [800, 460], asset: "dialogs/RebirthDialog.prefab", config: "dialogs/growth.ts" },
  { page: "30", screen: "30-npc-shop", name: "NPC 商店", form: "modal", size: [600, 460], asset: "dialogs/NpcShopDialog.prefab", config: "dialogs/economy.ts" },
  { page: "31", screen: "31-warehouse", name: "仓库", form: "modal", size: [600, 460], asset: "dialogs/WarehouseDialog.prefab", config: "dialogs/economy.ts" },
  { page: "32", screen: "32-auto-assist", name: "自动回收", form: "modal", size: [520, 460], asset: "dialogs/AutoRecycleDialog.prefab", config: "dialogs/economy.ts" },
  { page: "33", screen: "33-auto-use", name: "自动使用", form: "modal", size: [520, 420], asset: "dialogs/AutoUseDialog.prefab", config: "dialogs/economy.ts" },

  // ── 悬停详情（尺寸随内容，稿里没有固定宽高） ───────────────────────────────
  { page: "23", screen: "23-item-detail", name: "物品详情", form: "hover", size: null, asset: "dialogs/HoverTipDialog.prefab", config: "dialogs/economy.ts" },
];

/** 按编号取当前屏的规格（一屏多窗时取第一条） */
export function specOf(page: string): UiPageSpec | null {
  return uiPageSpec.find((s) => s.page === page) ?? null;
}
