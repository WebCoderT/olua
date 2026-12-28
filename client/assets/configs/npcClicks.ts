import { npcFeatureHandlers, npcs, type NpcFeatureKey } from "./game-config";
import NpcDialog from "../ui/components/dialogs/NpcDialog";
import AchievementDialog from "../ui/components/dialogs/AchievementDialog";
import AnnouncementBoardDialog from "../ui/components/dialogs/AnnouncementBoardDialog";
import RoleInfoDialog from "../ui/components/dialogs/RoleInfoDialog";
import AutoRecycleDialog from "../ui/components/dialogs/AutoRecycleDialog";
import AutoUseDialog from "../ui/components/dialogs/AutoUseDialog";
import BagDialog from "../ui/components/dialogs/BagDialog";
import WarehouseDialog from "../ui/components/dialogs/WarehouseDialog";
import FashionDialog from "../ui/components/dialogs/FashionDialog";
import LeaderboardDialog from "../ui/components/dialogs/LeaderboardDialog";
import MailDialog from "../ui/components/dialogs/MailDialog";
import MallDialog from "../ui/components/dialogs/MallDialog";
import MapTeleportDialog from "../ui/components/dialogs/MapTeleportDialog";
import PartyDialog from "../ui/components/dialogs/PartyDialog";
import RankUpgradeDialog from "../ui/components/dialogs/RankUpgradeDialog";
import RebirthDialog from "../ui/components/dialogs/RebirthDialog";
import SettingsDialog from "../ui/components/dialogs/SettingsDialog";
import SkillListDialog from "../ui/components/dialogs/SkillListDialog";
import SocialDialog from "../ui/components/dialogs/SocialDialog";
import SoulWardrobeDialog from "../ui/components/dialogs/SoulWardrobeDialog";
import TitleUpgradeDialog from "../ui/components/dialogs/TitleUpgradeDialog";
import TitleWardrobeDialog from "../ui/components/dialogs/TitleWardrobeDialog";
import WarSoulDialog from "../ui/components/dialogs/WarSoulDialog";
import WorldMapDialog from "../ui/components/dialogs/WorldMapDialog";

/**
 * NPC 点击功能 → 弹窗工厂（#1369 起源，/#1454 扩成 22 个动作）
 *
 * **单独一个文件**是因为它会引 UI 组件链，而 `configs/game-config` 要被生成器与客户端单测
 * 在 Node 垫片里加载 —— 两者必须分开（#258 的老约束）。
 *
 * 谁 import 了它注册就生效：目前是 `ui/components/map/MapObjectSpawner`（建 NPC 节点的地方）。
 * `npc.onClick` 在点击那一刻才查注册表，所以加载顺序不影响结果。
 *
 * 口径（#1454）：
 * - **空串 = 默认对话**，不进这张表（由 `QuestTalk` 弹底部对话条）；
 * - 配了功能的 NPC 点击**只开这个窗**，不再叠默认对话条，但 `talk` 型任务进度照旧上报；
 * - **不互斥**：同一功能可以挂在多个 NPC 上（东西南北各一个传送官是常态）；
 * - `warehouse`（仓库）：#1410 起进 feature 表 —— 仓库管理员（9100）点击开仓库弹窗。
 *
 * 表类型是 `Record<NpcFeatureKey, () => void>`（**不是 Partial**）：服务端值域经
 * `gen:api` 生成成联合类型，漏补一个 key 直接编译不过 —— 「加功能必须两端同时加」的守点。
 */
const HANDLERS: Record<NpcFeatureKey, (npcId: string) => void> = {
  teleport: () => new MapTeleportDialog().open(),
  mall: () => new MallDialog().open(),
  mail: () => new MailDialog().open(),
  bag: () => new BagDialog().open(),
  worldmap: () => new WorldMapDialog().open(),
  achievement: () => new AchievementDialog().open(),
  leaderboard: () => new LeaderboardDialog().open(),
  // 任务面板已删：任务进度只在 QuestTracker HUD 显示，完成后自动提交并自动接下一环
  quest: () => undefined,
  title: () => new TitleUpgradeDialog().open(),
  soul: () => new WarSoulDialog().open(),
  rank: () => RankUpgradeDialog.shared().open(),
  rebirth: () => new RebirthDialog().open(),
  party: () => new PartyDialog().open(),
  social: () => new SocialDialog().open(),
  settings: () => SettingsDialog.shared().open(),
  fashion: () => new FashionDialog().open(),
  // 衣柜没有独立弹窗：引擎 GrowthWardrobeDialog 必须带一份数据配置，
  // 两个现成形态分别是称号总览与战魂总览（#1406 / #1428）
  titleWardrobe: () => new TitleWardrobeDialog().open(),
  soulWardrobe: () => new SoulWardrobeDialog().open(),
  // 属性面板：NPC 功能入口开角色弹窗看基础属性（加点/洗点已删，2026-12-16）
  attr: () => new RoleInfoDialog().open(),
  skill: () => new SkillListDialog().open(),
  announcement: () => new AnnouncementBoardDialog().open(),
  autoRecycle: () => new AutoRecycleDialog().open(),
  autoUse: () => new AutoUseDialog().open(),
  // 仓库管理员（#1410）：仓库是固有行为（没有可配的参数），点 NPC 开仓库弹窗，再点一次 = 关闭
  warehouse: () => new WarehouseDialog().open(),
  // 打开副本：不直接进本，先弹 NPC 对话框；Footer 的「打开副本」按钮才发 dungeonEnter
  openDungeon: (npcId) => {
    const npc = npcs.get(npcId);
    if (!npc?.dungeonId) {
      console.warn(`[npc-clicks] NPC ${npcId} 配了 openDungeon 但没有配置副本 id`);
      return;
    }
    NpcDialog.open(npcId, npc.dialog);
  },
};

Object.assign(npcFeatureHandlers, HANDLERS);

export {};
