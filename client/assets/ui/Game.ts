import { _decorator, Camera, Component, EventKeyboard, Input, input, isValid, KeyCode, Node, Prefab, screen, Vec3 } from "cc";
import { PREVIEW } from "cc/env";
import { Role } from "../entities/Role";
import { OECCUPATION } from "../types/role";
import { getText } from "../configs/texts";
import { ActivityController } from "./controllers/ActivityController";
import GameMap from "./components/map/GameMap";
import BottomBar from "./components/hud/BottomBar";
import RoleInfoBar from "./components/hud/RoleInfoBar";
import MonsterInfoPanel from "./components/hud/MonsterInfoPanel";
import MonsterSelectIndicator from "./components/hud/MonsterSelectIndicator";
import SmallMap from "./components/hud/SmallMap";
import ActivityStrip from "./components/hud/ActivityStrip";
import MapEntryRail from "./components/hud/MapEntryRail";
import AnnouncementMarquee from "./components/hud/AnnouncementMarquee";
import QuestTracker from "./components/hud/QuestTracker";
import RoleDisplay from "./components/role/RoleDisplay";
import RoleParts, { setRolePartsPrefab } from "./components/role/RoleParts";
import ScreenClickInput from "./components/input/ScreenClickInput";
import CursorInput from "./components/input/CursorInput";
import ConfirmDialogBody from "./components/dialogs/ConfirmDialogBody";
import DeathDialog from "./components/dialogs/DeathDialog";
import DeathDialogBody from "./components/dialogs/DeathDialogBody";
import SettingsDialogBody from "./components/dialogs/SettingsDialogBody";
import MapTeleportBody from "./components/dialogs/MapTeleportBody";
import GoodDetailBody from "./components/dialogs/GoodDetailBody";
import GoodDetailRowView from "./components/dialogs/GoodDetailRowView";
import ContextMenuBody from "./components/dialogs/ContextMenuBody";
import ReportDialogBody from "./components/dialogs/ReportDialogBody";
import SkillListBody from "./components/dialogs/SkillListBody";
import SkillDetailBody from "./components/dialogs/SkillDetailBody";
import AutoUseBody from "./components/dialogs/AutoUseBody";
import WarehouseBody from "./components/dialogs/WarehouseBody";
import BagBody from "./components/dialogs/BagBody";
import FashionBody from "./components/dialogs/FashionBody";
import AutoRecycleBody from "./components/dialogs/AutoRecycleBody";
import WarSoulBody from "./components/dialogs/WarSoulBody";
import TitleUpgradeBody from "./components/dialogs/TitleUpgradeBody";
import RankUpgradeBody from "./components/dialogs/RankUpgradeBody";
import RebirthBody from "./components/dialogs/RebirthBody";
import NobleBody from "./components/dialogs/NobleBody";
import TitleWardrobeBody from "./components/dialogs/TitleWardrobeBody";
import SoulWardrobeBody from "./components/dialogs/SoulWardrobeBody";
import AchievementBody from "./components/dialogs/AchievementBody";
import PartyBody from "./components/dialogs/PartyBody";
import AnnouncementBoardBody from "./components/dialogs/AnnouncementBoardBody";
import SocialBody from "./components/dialogs/SocialBody";
import GuildBody from "./components/dialogs/GuildBody";
import MailBody from "./components/dialogs/MailBody";
import CardCollectionBody from "./components/dialogs/CardCollectionBody";
import MallBody from "./components/dialogs/MallBody";
import LotteryFrame from "./components/dialogs/LotteryFrame";
import LotteryResultFrame from "./components/dialogs/LotteryResultFrame";
import NpcShopBody from "./components/dialogs/NpcShopBody";
import NpcDialog from "./components/dialogs/NpcDialog";
import DialogFrame from "./components/dialogs/DialogFrame";
import MapPreviewBody from "./components/dialogs/MapPreviewBody";
import RoleInfoBody from "./components/dialogs/RoleInfoBody";
import JewelryBoxDialog from "./components/dialogs/JewelryBoxDialog";
import WorldMapBody from "./components/dialogs/WorldMapBody";
import WardrobeFrame from "./components/dialogs/WardrobeFrame";
import LeaderboardFrame from "./components/dialogs/LeaderboardFrame";
import LeaderboardRow from "./components/dialogs/LeaderboardRow";
import ToneButton from "./components/common/ToneButton";
import Badge from "./components/common/Badge";
import Card from "./components/common/Card";
import DropItemView from "./components/common/DropItemView";
import GoodSlotView from "./components/common/GoodSlotView";
import Slot from "./components/common/Slot";
import ItemFxView from "./components/common/ItemFxView";
import FloatingTextView from "./components/common/FloatingTextView";
import SkillEffectView from "./components/common/SkillEffectView";
import StatusIconView from "./components/common/StatusIconView";
import WarehouseGridView from "./components/panel/WarehouseGridView";
import GameHelper from "./core/GameHelper";
import StorageManager from "./core/StorageManager";
import MapTransition from "./core/storage/map-transition";
import SceneManager from "./core/SceneManager";
import LayerManager from "./core/LayerManager";
import ActorYSort from "./core/ActorYSort";
import CursorManager from "./core/CursorManager";
import DropManager from "./core/DropManager";
import MonsterManager from "./core/MonsterManager";
import OtherPlayerManager from "./core/OtherPlayerManager";
import SocialStore from "./core/SocialStore";
import PartyStore from "./core/PartyStore";
import LeaderboardStore from "./core/LeaderboardStore";
import AchievementStore from "./core/AchievementStore";
import MailStore from "./core/MailStore";
import GuideStore from "./core/GuideStore";
import GuideOverlay from "./components/GuideOverlay";
import { GUIDE_SPOT } from "../types/guide";
import { installSiblingSortGuard } from "./utils/node/SiblingSortGuard";
import type { GuideSpot } from "../types/guide";
import { SEX } from "../types/role";
import ChatStore from "./core/ChatStore";
import ChatBubbles from "./core/ChatBubbles";
import QuestStore from "./core/QuestStore";
import QuestNpcMarks from "./core/QuestNpcMarks";
import MonsterAI from "./core/MonsterAI";
import AutoBattle from "./core/AutoBattle";
import { isAltPressed } from "./utils/input/ModifierKeys";
import { isTextEditing } from "./utils/input/TextInputState";
import AutoBattleTips from "./core/AutoBattleTips";
import RouteIndicator from "./core/RouteIndicator";
import NetDiagnostics from "./utils/net/NetDiagnostics";
import PreloadManager from "./core/PreloadManager";
import RoleUIManager from "./core/RoleUIManager";
import SkillManager from "./core/SkillManager";
import SoundManager from "./core/SoundManager";
import StatusManager from "./core/StatusManager";
import HoverTipManager from "./core/HoverTipManager";
import GameUiHelper from "./helpers/GameUiHelper";
import { dropRuntime } from "../configs/drop";
import { RoleApi } from "./utils/net/Api";
import { partyTexts } from "../configs/social";
import RoleSync from "./utils/net/RoleSync";
import RealtimeClient, { RealtimeStatus } from "./utils/net/RealtimeClient";
import CombatChannel from "./utils/net/CombatChannel";
import { getDirectionIndex } from "../configs/animation";
import { toSkillEffect } from "../configs/game-config";
import { QuestApi } from "./utils/net/Api";
import { installNetwork } from "./utils/net/NetworkSetup";
import { loadGameConfig } from "./utils/net/ConfigLoader";
import { describeError } from "./utils/net/ApiError";
const { ccclass, property } = _decorator;

// 引擎坑兜底（#1184）：兄弟重排队列里残留已销毁节点会让 AFTER_UPDATE 抛异常、整页停在 Error 页。
// 编辑器里单独跑 Game 场景时不会经过 Loading，所以这里也装一次（installSiblingSortGuard 幂等）
installSiblingSortGuard();

/**
 * 移动脚步音「起步一声 → 接循环」的间隔（毫秒，#685）
 *
 * 口径（用户定）：左右键点击地面 = 播放一次；长按持续移动 = 循环播放。
 * 实现是「起步先单次播一遍，移动持续超过这个间隔再接上循环」——间隔取到脚步音
 * 本体长度（438ms）之后一点，单击永远不会听到循环接管的接缝，长按只在尾音
 * 自然落下的位置无缝续上。换文件后不用同步这个值：差个几十毫秒听不出来。
 */
const MOVE_LOOP_AFTER_MS = 450;

/**
 * 站立后多久才真把移动循环音停掉（毫秒，#1631）
 *
 * 自动战斗**走到技能范围就会 `setAutoMove(null)` 停下出手、出完手再走**，所以打怪时
 * `moving` 是高频 true/false 抖动。早期实现「一不动就停循环」，结果是每打一下就停一次、
 * 再重开一次：每次重开都要让引擎重建一个 `<audio>`，既是白开销，也是「起播还没落地就被停」
 * 的温床（那条 Promise 会被引擎在下次点击时补播，形成一个再没人停得掉的循环元素）。
 *
 * 给一个几百毫秒的宽限，抖一下就过去的站立不再重启循环；真站住了照样会停。
 * 死亡不走这个宽限（见 `tickMoveSound`）：死人不该有脚步声。
 */
const MOVE_LOOP_STOP_GRACE_MS = 220;

@ccclass("Game")
export class Game extends Component {
  @property({ type: Camera })
  camera: Camera;
  /**
   * 通用 NPC 对话框 prefab（#1348）：代码资产放 ui/prefabs，编辑器里拖引用进来；
   * start 时注入给 NpcDialog，不再走 resources.load（resources 整体不入库）
   */
  @property({ type: Prefab })
  npcDialogPrefab: Prefab | null = null;
  /**
   * 地图实体 prefab（#2166）：NPC / 传送点本体外观全烘在 prefab，
   * start 注入给 GameUiHelper.createNpcNode / createTeleportNode（instantiate + 填后端数据）
   */
  @property({ type: Prefab })
  npcEntityPrefab: Prefab | null = null;
  @property({ type: Prefab })
  teleportEntityPrefab: Prefab | null = null;
  /** 怪物本体 prefab（#2339）：根节点 = 可选中节点，动画与头顶信息都在根内 */
  @property({ type: Prefab })
  monsterPrefab: Prefab | null = null;
  /**
   * 完整角色 prefab（#2174）：裸模 / 名字 / 头顶栏 / 外观图层烘在 prefab，
   * 主角与远端玩家共用这一份（RoleParts.spawnCharacter），不代码拼样式
   */
  @property({ type: Prefab })
  basicRolePrefab: Prefab | null = null;
  /**
   * 角色信息栏（#1353 HUD prefab 化样板）：静态外观在 prefab（#1829 起实例直接住在
   * Game.scene），start 时把场景节点交给 RoleInfoBar（收养子件），不再运行时实例化。
   */
  @property({ type: Node })
  roleInfoBarNode: Node | null = null;

  /** 小地图（#1361 右上角骨架；#1829 起实例住在 Game.scene） */
  @property({ type: Node })
  smallMapNode: Node | null = null;

  /**
   * 功能入口条（#2160 从小地图拆出：排行榜 / 成就 / 消息中心 / 设置 / 声音）
   *
   * 五颗按钮与红点全烘在 `MapEntryRail.prefab`，作为独立 HUD 实例住在 Game.scene
   * （不在 small_map 子树里）；构造时把场景节点交给 MapEntryRail 收养。
   */
  @property({ type: Node })
  mapEntryRailNode: Node | null = null;

  /** 活动入口条（#1958 拆自 SmallMap：小地图上方一行，实例住在 Game.scene） */
  @property({ type: Node })
  actStripNode: Node | null = null;

  /** 底部栏（#1361 底衬锚点 + 七个子组件挂点；#1829 起实例住在 Game.scene） */
  @property({ type: Node })
  bottomBarNode: Node | null = null;

  /**
   * 公告跑马灯（#1955 顶部满宽横条；实例住 Game.scene，默认隐藏）
   *
   * 静态件全烘在 AnnouncementMarquee.prefab；收到 realtime 的 `announcementMarquee` 帧
   * 才写文字 + 滚一遍，客户端零存储。构造时把场景节点交给 AnnouncementMarquee 收养。
   */
  @property({ type: Node })
  announcementMarqueeNode: Node | null = null;

  /**
   * 聊天窗场景实例（#2162：`ChatBox.prefab` 的常驻实例，住在 `game_ui` 下，编辑器可见）
   *
   * 以前只注入 prefab、开窗时 `instantiate` 现建 —— 场景里看不到、版式只能改 prefab 猜效果。
   * 现在交给 `ChatDialog` 收养：开/关只切 active，不再销毁重建。
   */
  @property({ type: Node })
  chatBoxNode: Node | null = null;

  /** 聊天消息行 prefab（#1416：时间戳/发送者/正文三列，每条消息实例化一份） */
  @property({ type: Prefab })
  chatMessageRowPrefab: Prefab | null = null;

  /** 私聊选人行 prefab（#2164：整行静态件在 prefab，ChatDialog 只实例化填名字） */
  @property({ type: Prefab })
  chatPickRowPrefab: Prefab | null = null;

  /**
   * 聊天气泡 prefab（#2229）：底板两态 / 边框 / Label / 截断口径全烘在 ChatBubble.prefab；
   * ChatBubbleStack.prefab 是 Game 层的 Layout 容器，位置 / 间距 / 槽位数烘死。
   */
  @property({ type: Prefab })
  chatBubbleStackPrefab: Prefab | null = null;
  @property({ type: Prefab })
  chatBubblePrefab: Prefab | null = null;

  /** 「自动战斗中 / 自动寻路中」提示胶囊 prefab（#1632 批 1：一份样式，运行时实例化两份只传文字与强调色） */
  @property({ type: Prefab })
  autoBattleTipPrefab: Prefab | null = null;

  /** 自动寻路路线绘制层 prefab（#1632 批 1：只承载节点与 Graphics，点线仍每帧现算） */
  @property({ type: Prefab })
  routeLinePrefab: Prefab | null = null;

  /** 网络诊断文本 prefab（#2284：坐标/字号/行高/字色烘在 prefab，运行时只写动态诊断字符串） */
  @property({ type: Prefab })
  netDiagnosticsPrefab: Prefab | null = null;

  /** NPC 头顶任务标记 prefab（#2230 / #2213：金 `!` / 玉 `?` 两态、字号与文本框全烘进 prefab） */
  @property({ type: Prefab })
  questNpcMarkPrefab: Prefab | null = null;

  /** 怪物信息面板 prefab（#1632 批 3：底板 / 名称 / 等级 / 血条槽 / 血量文字在 prefab，头像与技能行仍运行时生成） */
  @property({ type: Prefab })
  monsterInfoPanelPrefab: Prefab | null = null;

  /** 选中怪物指示器 prefab（#1632 批 3：光圈节点在 prefab，图集帧运行时播） */
  @property({ type: Prefab })
  monsterSelectIndicatorPrefab: Prefab | null = null;

  /** 任务追踪栏（#1632 批 4：标题行 / 计数 / 渐隐细线 / 「详」按钮在 prefab；#1829 起实例住在 Game.scene，任务行仍运行时生成） */
  @property({ type: Node })
  questTrackerNode: Node | null = null;

  /**
   * 通用弹窗骨架 prefab（#1386）：底板/眉题/标题/关闭键/拖拽柄与摆位在 prefab，
   * start 时注入给 DialogFrame 组件；`GameUiHelper.createDialog` 实例化它，代码只写文案与尺寸。
   */
  @property({ type: Prefab })
  dialogFramePrefab: Prefab | null = null;

  /**
   * 弹窗空宿主（#2202）：统一「本体 prefab 自带 DialogFrame」后，运行时只实例化这份
   * 空节点承载本体；外观零像素，标题 / 底板 / 关闭键全在本体内嵌的 DialogFrame 里。
   */
  @property({ type: Prefab })
  dialogHostPrefab: Prefab | null = null;

  /**
   * 新手引导遮罩层 prefab（#1943）：气泡静态骨架（底板/三 Label/两按钮）与遮罩、描边的
   * Graphics 载体全在 prefab；start 时注入给 GuideOverlay（fail-fast），代码只写文案/挖洞/功能定位。
   */
  @property({ type: Prefab })
  guideOverlayPrefab: Prefab | null = null;

  /**
   * 小地图弹窗**本体** prefab（#1490）：预览图 + 路线/点位/标记三层 + 提示行在 prefab，
   * 预览图按图片比例自适应（fitContain）；外壳仍复用 DialogFrame.prefab（页脚 #1673 已整体退役）。
   * start 时注入给 MapPreviewBody。
   */
  @property({ type: Prefab })
  mapPreviewDialogPrefab: Prefab | null = null;

  /**
   * 角色信息弹窗**本体** prefab（#1517）：13 个装备槽 / 10 行基础属性 / 属性·社交·时装三个入口
   * 在 prefab，外加一块只在编辑器可见的 `editor_preview` 预览块（真底板 + 标题，
   * 运行时 RoleInfoBody.onLoad 整块隐藏 —— 外壳仍由 DialogFrame 提供）。
   * start 时注入给 RoleInfoBody；未注入时 RoleInfoDialog 退回代码手拼（不会打不开）。
   */
  @property({ type: Prefab })
  roleInfoDialogPrefab: Prefab | null = null;

  /**
   * 首饰盒弹窗**本体** prefab：根即背景动画、子节点 CloseButton，不走 DialogFrame 外壳。
   * start 时注入给 JewelryBoxDialog；由角色信息弹窗的 jewelry_box 按钮点击开关。
   */
  @property({ type: Prefab })
  jewelryBoxDialogPrefab: Prefab | null = null;

  /**
   * 世界地图弹窗**本体** prefab（#1572）：地图区 / 右栏 / 城卡与聚合卡模板 / 「你在」条
   * 在 prefab，外加一块只在编辑器可见的 `editor_preview`（真底板 + 标题 + 示意地图与右栏，
   * 运行时 WorldMapBody.onLoad 整块隐藏 —— 外壳仍由 DialogFrame 提供）。
   * start 时注入给 WorldMapBody；未注入时 WorldMapDialog 退回代码手拼（不会打不开）。
   */
  @property({ type: Prefab })
  worldMapDialogPrefab: Prefab | null = null;

  /**
   * 通用确认框**本体** prefab（#1578）：这块弹窗不走 DialogFrame（面板自己画），
   * 遮罩 / 底板 / 眉题 / 标题 / 金线 / 关闭键 / 正文 / 双按钮全在 prefab。
   * start 时注入给 ConfirmDialogBody；未注入时 ConfirmDialog 退回代码手拼（不会打不开）。
   * 注意：确认框在选角页也用（删角色），那份由 `RoleSelector` 场景自己注入。
   */
  @property({ type: Prefab })
  confirmDialogPrefab: Prefab | null = null;

  /**
   * 死亡遮罩弹窗**本体** prefab（#1578）：遮罩 / 三层面板（深底 + 上半暗朱亮带 + 描边）/
   * 眉题 / 标题 / 说明 / 两枚复活键全在 prefab。start 时注入给 DeathDialogBody；
   * 未注入时 DeathDialog 退回代码手拼（死亡界面不能打不开）。
   */
  @property({ type: Prefab })
  deathDialogPrefab: Prefab | null = null;

  /**
   * 设置弹窗**本体** prefab（#1582 批 2b）：外壳走 DialogFrame，两行动作
   * （静态底板 / 名称 / 说明 / 行内按钮）在 prefab。start 时注入给 SettingsDialogBody；
   * 未注入时 SettingsDialog 退回代码手拼。
   */
  @property({ type: Prefab })
  settingsDialogPrefab: Prefab | null = null;

  /**
   * 大陆传送官**本体** prefab（#1582 批 2b）：外壳走 DialogFrame，滚动视口与
   * 分组标题 / 网格 / 地图格三份模板在 prefab（地图数据仍按服务端快照克隆）。
   * start 时注入给 MapTeleportBody；未注入时 MapTeleportDialog 退回代码手拼。
   */
  @property({ type: Prefab })
  mapTeleportDialogPrefab: Prefab | null = null;

  /**
   * 物品详情弹窗**本体** prefab：矢量底板 + 固定头部（图标 / 名字 / 介绍）+ 属性容器。
   * start 时注入给 GoodDetailBody；属性行由 GoodDetailRow prefab 动态生成挂进容器。
   */
  @property({ type: Prefab })
  goodDetailDialogPrefab: Prefab | null = null;

  /**
   * 详情弹窗「属性行」prefab：根节点挂 GoodDetailRowView，两个 Label（key / value）。
   * start 时注入给 GoodDetailRowView；所有实体（物品 / 技能 / 称号 / 特效）共用这一行模板。
   */
  @property({ type: Prefab })
  goodDetailRowPrefab: Prefab | null = null;

  /**
   * 背包物品通用右键菜单**本体** prefab（#2058，设计稿 38 号）：9 项固定骨架 /
   * 标题 / 两道分隔 / 脚注全在 prefab；start 时注入 ContextMenuBody，
   * 按物品类型亮灰的内容来自 configs/context-menu（一处看全）。
   */
  @property({ type: Prefab })
  contextMenuPrefab: Prefab | null = null;

  /**
   * 举报弹窗**本体** prefab（#1586 批 2c）：遮罩 / 面板 / 四个类别按钮（TabItem）/ 说明槽位 /
   * 提交与取消全在 prefab。由社交面板「附近」打开（Game 场景）。
   */
  @property({ type: Prefab })
  reportDialogPrefab: Prefab | null = null;

  /**
   * 技能列表弹窗**本体** prefab（#1593 批 3a）：外壳走 DialogFrame，技能点行与技能滚动列表
   * 在 prefab（技能行由本体 prefab 自己的 `rowPrefab` 槽实例化，#1655）。start 时注入给 SkillListBody；
   * 未注入时 SkillListDialog 退回代码手拼。
   */
  @property({ type: Prefab })
  skillListDialogPrefab: Prefab | null = null;

  /**
   * 技能详情弹窗**本体** prefab（#1711）：展示后台全量技能配置 + 升级入口。
   * 外壳走 DialogFrame，四段详情行按快照运行时铺；未注入时 SkillDetailDialog 退回代码手拼。
   */
  @property({ type: Prefab })
  skillDetailDialogPrefab: Prefab | null = null;

  /**
   * 自动使用弹窗**本体** prefab（#1593 批 3a）：外壳走 DialogFrame，说明行 / 勾选清单滚动区 /
   * 空态在 prefab（勾选行仍按物品总表运行时生成）。start 时注入给 AutoUseBody。
   */
  @property({ type: Prefab })
  autoUseDialogPrefab: Prefab | null = null;

  /**
   * 仓库弹窗**本体** prefab（#1593 批 3a）：外壳走 DialogFrame，滚动网格区 / 一键整理 /
   * 计数行在 prefab（格子网格仍按 role.warehouse 运行时生成）。start 时注入给 WarehouseBody。
   */
  @property({ type: Prefab })
  warehouseDialogPrefab: Prefab | null = null;

  /**
   * 背包弹窗**本体** prefab（#1599 批 3b）：外壳走 DialogFrame，底部四键 / 网格槽位 / 计数行 /
   * 计数行在 prefab（7×11 格子网格仍按 role.bag 运行时生成）。start 时注入给 BagBody。
   */
  @property({ type: Prefab })
  bagDialogPrefab: Prefab | null = null;

  /**
   * #2281 运行时 UI 收敛的公共件：掉落物 / 统一物品格 / 动态特效 / 仓库静态格子。
   * 全部由场景静态注入，缺注入在取用时 fail-fast（不留手拼兜底）。
   */
  @property({ type: Prefab })
  dropItemPrefab: Prefab | null = null;
  @property({ type: Prefab })
  goodSlotPrefab: Prefab | null = null;
  /** 通用插槽底图 prefab（Slot.prefab，转生材料等动态槽位运行时实例化；与 GoodSlot 分离） */
  @property({ type: Prefab })
  slotPrefab: Prefab | null = null;
  @property({ type: Prefab })
  dragGhostPrefab: Prefab | null = null;
  @property({ type: Prefab })
  dragHighlightPrefab: Prefab | null = null;
  @property({ type: Prefab })
  upgradeEffectPrefab: Prefab | null = null;
  @property({ type: Prefab })
  warehouseGridPrefab: Prefab | null = null;

  /**
   * #2287 tip-fx 静态 UI 收敛的三份公共件：飘字 / 技能·状态特效 / 状态图标。
   * 全部由场景静态注入，缺注入在取用时 fail-fast（不留手拼兜底）。
   */
  @property({ type: Prefab })
  floatingTextPrefab: Prefab | null = null;
  @property({ type: Prefab })
  skillEffectPrefab: Prefab | null = null;
  @property({ type: Prefab })
  statusIconPrefab: Prefab | null = null;

  /**
   * 时装弹窗**本体** prefab（#1599 批 3b）：外壳走 DialogFrame，当前穿戴行与
   * 卡片滚动区在 prefab（20 套卡片仍按 configs + 拥有状态运行时生成）。start 时注入给 FashionBody。
   */
  @property({ type: Prefab })
  fashionDialogPrefab: Prefab | null = null;

  /**
   * 自动回收弹窗**本体** prefab（#1599 批 3b）：外壳走 DialogFrame，说明行 / 勾选清单滚动区 /
   * 一键回收在 prefab（部位×等级段清单与自动回收开关仍运行时生成）。start 时注入给 AutoRecycleBody。
   */
  @property({ type: Prefab })
  autoRecycleDialogPrefab: Prefab | null = null;

  /**
   * 战魂弹窗**本体** prefab（#1603 批 3c）：外壳走 DialogFrame，中栏容器 / 左列表滚动区 /
   * 三个槽位 / 消耗余额 / 提示行 / 升级按钮在 prefab（卡片、动画、属性行仍运行时生成）。
   * start 时注入给 WarSoulBody。
   */
  @property({ type: Prefab })
  warSoulDialogPrefab: Prefab | null = null;

  /**
   * 称号升级弹窗**本体** prefab（#1603 批 3c）：结构与战魂窗同源（中栏换成名牌动画）。
   * start 时注入给 TitleUpgradeBody。
   */
  @property({ type: Prefab })
  titleUpgradeDialogPrefab: Prefab | null = null;

  /**
   * 军衔进阶弹窗**本体** prefab（#1603 批 3c）：结构与战魂窗同源（中栏换成军衔徽记）。
   * start 时注入给 RankUpgradeBody。
   */
  @property({ type: Prefab })
  rankUpgradeDialogPrefab: Prefab | null = null;

  /**
   * 转生弹窗**本体** prefab（#1787）：结构与军衔窗同源（中栏是转生徽记，
   * 消耗区换成「消耗等级 / 当前等级」）。start 时注入给 RebirthBody。
   */
  @property({ type: Prefab })
  rebirthDialogPrefab: Prefab | null = null;

  /**
   * 贵族等级弹窗**本体** prefab（#1951 设计稿 34）：三栏静态件 + 底部「前往商城」在 prefab，
   * 档位行 / 徽记 / 特权图标运行时按快照重建。start 时注入给 NobleBody。
   */
  @property({ type: Prefab })
  nobleDialogPrefab: Prefab | null = null;

  /**
   * 称号总览 / 战魂总览本体 prefab（#2178 拆分）：两窗中栏几何不同（名牌 300×110 /
   * 立绘 300×224、信息行位置不同），各自一份 prefab 把几何烘死，编辑器所见即所得。
   * 静态件（页签 / 中栏 / 左列表样例 / 信息三行 / 属性八行 / 双按钮 / 提示行）都在 prefab，
   * 引擎按 `GrowthWardrobeConfig` 只填数据。
   */
  @property({ type: Prefab })
  titleWardrobeDialogPrefab: Prefab | null = null;
  @property({ type: Prefab })
  soulWardrobeDialogPrefab: Prefab | null = null;

  /**
   * 成就弹窗**本体** prefab（#1607 批 3d）：三分类页签 / 顶部小结 / 成就滚动列表。
   * start 时注入给 AchievementBody。
   */
  @property({ type: Prefab })
  achievementDialogPrefab: Prefab | null = null;

  /**
   * 队伍弹窗**本体** prefab（#1617 批 4b）：两页签 + 顶部小结 + 成员/候选列表 + 底部三枚动作键。
   * 成员行仍运行时生成（`PartyStore`）。start 时注入给 PartyBody。
   */
  @property({ type: Prefab })
  partyDialogPrefab: Prefab | null = null;

  /**
   * 公告板**本体** prefab（#1617 批 4b）：左公告列表 + 右详情栏（外框 / 标题 / 元信息 / 分隔线 /
   * 正文滚动区）。公告条目仍运行时生成。start 时注入给 AnnouncementBoardBody。
   */
  @property({ type: Prefab })
  announcementBoardDialogPrefab: Prefab | null = null;

  /**
   * 社交弹窗**本体** prefab（#1620 批 4c）：五枚页签 + 五块页容器（好友 / 敌人 / 附近 /
   * 黑名单四页的段落标题、滚动视口、输入槽、底部小键）。行仍运行时生成，
   * 「帮会」页内容由 `guildPanelPrefab` 填。start 时注入给 SocialBody。
   */
  @property({ type: Prefab })
  socialDialogPrefab: Prefab | null = null;

  /**
   * 帮会页**本体** prefab（#1620 批 4c）：内嵌在社交窗「帮会」页，未加入 / 已加入两形态。
   * 帮会行 / 成员 / 待审批行仍运行时生成。start 时注入给 GuildBody。
   */
  @property({ type: Prefab })
  guildPanelPrefab: Prefab | null = null;

  /**
   * 邮件弹窗**本体** prefab（#1627 批 4d）：小结 / 一键领取 / 公告入口 + 五枚频道页签
   * （含未读角标）+ 邮件列表视口。邮件行仍运行时生成。start 时注入给 MailBody。
   */
  @property({ type: Prefab })
  mailDialogPrefab: Prefab | null = null;

  /** 卡片收集弹窗本体 prefab（分类 / 10 张卡槽 / 翻页条全在 prefab，start 注入 Body） */
  @property({ type: Prefab })
  cardCollectionDialogPrefab: Prefab | null = null;

  /**
   * 商城弹窗**本体** prefab（#1627 批 4d）：绑定元宝胶囊 + 分类页签容器 + 卡片区 +
   * 空态提示 + 分页五件。分类页签与商品卡片仍运行时生成。start 时注入给 MallBody。
   */
  @property({ type: Prefab })
  mallDialogPrefab: Prefab | null = null;
  /**
   * NPC 商店弹窗**本体** prefab（#1820 设计稿）：余额胶囊 + 商品滚动列表 +
   * 空态提示；货单（npc_shops 表）与购买接口接入留给后续 issue。start 时注入给 NpcShopBody。
   */
  @property({ type: Prefab })
  npcShopDialogPrefab: Prefab | null = null;

  /**
   * 抽奖弹窗**本体** prefab（#1818）：小结 + 余额胶囊 + 页签锚点 + 奖品滚动列表 +
   * 空态 + 页脚三件。奖池页签与奖品行仍运行时生成。start 时注入给 LotteryFrame。
   */
  @property({ type: Prefab })
  lotteryDialogPrefab: Prefab | null = null;

  /** 抽奖结果独立弹窗 prefab（#1989）：一行最多 10 格 + 确定键，start 时注入给 LotteryResultFrame。 */
  @property({ type: Prefab })
  lotteryResultDialogPrefab: Prefab | null = null;

  /**
   * 成长线总览弹窗骨架 prefab（#1406）：头部五件 + 三栏内容锚点在 prefab，
   * start 时注入给 WardrobeFrame；称号/战魂两个总览弹窗共用这一份骨架。
   */
  @property({ type: Prefab })
  wardrobeFramePrefab: Prefab | null = null;

  /**
   * 排行榜弹窗 prefab（#1474）：静态骨架（顶部小结 + 页签条 + 我的名次条 + 列表锚点）与榜单行。
   * start 时注入给 LeaderboardFrame / LeaderboardRow。
   */
  @property({ type: Prefab })
  leaderboardFramePrefab: Prefab | null = null;
  @property({ type: Prefab })
  leaderboardRowPrefab: Prefab | null = null;

  /**
   * 组件库基础件 prefab（#1422）：矢量底板按钮（tone 五档）；
   * start 时注入给 ToneButton，旧工厂已废止。
   */
  @property({ type: Prefab })
  toneButtonPrefab: Prefab | null = null;

  /**
   * 组件库基础件 prefab（#1436 批次二样板）：通用角标（设计稿 BADGE 六档 + 背包数量角标），
   * start 时注入给 Badge；先在背包数量角标接入验证，旧工厂 createGoodStackBadge 保留降级。
   */
  @property({ type: Prefab })
  badgePrefab: Prefab | null = null;

  /**
   * 组件库基础件 prefab（#1436 批次二）：成长卡。
   * start 时注入给 Card；旧工厂保留降级。
   * 背包格子已全量静态烘进 BagDialog.prefab，不再需要 slotPrefab 注入。
   * 列表行（ListRow）已随 #2214 下线：无运行时调用方，样例行也一并移除。
   */
  @property({ type: Prefab })
  cardPrefab: Prefab | null = null;

  /** 地图组件 */
  private gameMap: GameMap;
  /** 主角组件 */
  private roleDisplay: RoleDisplay;
  /** 屏幕点击输入 */
  private screenClickInput: ScreenClickInput;
  /** 鼠标指针输入（上报鼠标位置，指针样式由 CursorManager 判定） */
  private cursorInput: CursorInput;
  /** 底部栏（含功能按键区/血球/经验条/快捷键栏） */
  private bottomBar: BottomBar | null = null;
  /** 角色信息栏 */
  private roleInfoBar: RoleInfoBar | null = null;
  /** 小地图（右上角：地图名称/世界坐标/角色黑点/附近怪物红点） */
  private smallMap: SmallMap | null = null;
  /** 活动入口条（#1958：小地图上方一行，三砖接线与红点在 ActivityStrip） */
  private activityStrip: ActivityStrip | null = null;
  /** 功能入口条（#2160：小地图下方一行，五颗按钮接线与红点在 MapEntryRail） */
  private mapEntryRail: MapEntryRail | null = null;
  /** 任务追踪栏（左侧常驻，进行中的任务与进度；点一下开任务面板） */
  private questTracker: QuestTracker | null = null;
  /** 公告跑马灯（#1955：顶部满宽；收到播放帧滚一遍，客户端零存储） */
  private announcementMarquee: AnnouncementMarquee | null = null;
  /** 死亡遮罩弹窗（进入死亡流程时创建、复活后销毁） */
  private deathDialog: DeathDialog | null = null;
  /** 场景是否已就绪（start 中的资源预加载完成前，update 不做任何事） */
  private ready = false;
  /** 位置上报的累积计时（#323：CombatChannel.sendPosition 内部也节流，这里是帧累计的触发点） */
  private positionReportTimer = 0;
  /** 上次上报的位置（#324：与本次差量判「是否在移动」，随 pos 帧上报给互见广播） */
  private lastReportedPosition: { x: number; y: number } | null = null;
  /**
   * 上次上报判出的移动标记（#1983：决定下一拍的上报间隔）
   *
   * 远端插值只在采样点之间画直线——采样间隔多长，「切角」就有多远（#1983 排查的漂移主因）。
   * 移动中按广播同频 10Hz 上报（渲染时刻 120ms 永远落在插值区，外插与周期卡顿一并消失）；
   * 站立时 4Hz 足够（转身上报、AI 目标检测都不需要逐帧精度）。
   */
  private lastReportMoving = false;
  /** 窗口尺寸变化的取消监听函数（场景销毁时调用；只用来把相机拉回主角，不重排布局） */
  private offWindowResize: (() => void) | null = null;
  /** 引导进度订阅（#469：走完/跳过的那一刻补开聊天窗；离场退订） */
  private offGuideChange: (() => void) | null = null;
  /** 聊天气泡订阅（#1857：离场退订，避免 ChatStore.reset emit 时回调已销毁节点） */
  private offChatBubble: (() => void) | null = null;
  /** 新手引导遮罩（#402；挂在 UI 层最上面，只在有步骤可显示时 active） */
  private guideOverlay: GuideOverlay | null = null;
  /** 上一帧的主角世界坐标（引导「先动起来」按实际走过的距离判，不看按键） */
  private guideLastPosition: Vec3 | null = null;
  /** 移动脚步音：本帧之前是否在移动（#685；只在状态翻转时动作，见 tickMoveSound） */
  private moveSoundMoving = false;
  /** 移动脚步音：本次移动开始的时间戳（超过 MOVE_LOOP_AFTER_MS 才接循环） */
  private moveSoundStartedAt = 0;
  /** 移动脚步音：循环是否已接上（接上后不再重复调 startLoop） */
  private moveLoopRunning = false;
  /** 移动脚步音：本轮「站住」的起始时刻（0 = 还在移动；超过宽限才真停，#1631） */
  private moveSoundIdleSince = 0;
  /** 上一次存档撞乐观锁的时刻（#1133：窗口内撞两次才弹提示，单次冲突静默重拉） */
  private roleSyncConflictAt = 0;
  private lastQuestSyncAt = 0;
  /** 乐观锁冲突的「连续」判定窗口（毫秒） */
  private static readonly ROLE_SYNC_CONFLICT_WINDOW_MS = 10_000;

  async start() {
    // 图层必须先初始化：ChatBubbles.setPrefab 等注入会立即实例化并 addToGameLayer（#2313），
    // 放在后段会导致 GameLayer 仍为 null，主场景预览直接抛 addChild 空指针。
    LayerManager.initLayer(this.node, this.camera);
    ActorYSort.init(LayerManager.ActorSortLayer);
    // 通用 NPC 对话框 prefab 静态注入（#1348）：编辑器里把 ui/prefabs/NpcDialog 拖到本组件字段
    NpcDialog.setPrefab(this.npcDialogPrefab);
    // 地图实体 prefab 静态注入（#2166）：NPC / 传送点 instantiate + 填快照数据，不再代码拼控件
    GameUiHelper.setMapEntityPrefabs(this.npcEntityPrefab, this.teleportEntityPrefab);
    MonsterManager.setMonsterPrefab(this.monsterPrefab);
    // 角色静态子件模板静态注入（#2171）：名字条 / 头顶栏 / 外观图层 instantiate + 填数据
    setRolePartsPrefab(this.basicRolePrefab);
    // 弹窗骨架 prefab 静态注入（#1386）：createDialog 实例化它
    DialogFrame.setPrefab(this.dialogFramePrefab);
    DialogFrame.setHostPrefab(this.dialogHostPrefab);
    // 新手引导遮罩层静态骨架（#1943）：气泡底板/三 Label/两按钮在 prefab，缺注入时构造直接抛错
    GuideOverlay.setPrefab(this.guideOverlayPrefab);
    // 小地图弹窗本体（#1490）：预览图按图比例自适应 + 三层绘制层都在这份 prefab 里
    MapPreviewBody.setPrefab(this.mapPreviewDialogPrefab);
    // 角色信息弹窗本体（#1517）：装备槽 / 属性行 / 三个入口都在 prefab，代码只填数据
    RoleInfoBody.setPrefab(this.roleInfoDialogPrefab);
    // 首饰盒弹窗本体（根即背景动画 + CloseButton，无 DialogFrame 外壳）
    JewelryBoxDialog.setPrefab(this.jewelryBoxDialogPrefab);
    // 世界地图弹窗本体（#1572）：地图区 / 右栏 / 卡片模板 / 「你在」条都在 prefab
    WorldMapBody.setPrefab(this.worldMapDialogPrefab);
    // 确认框 / 死亡遮罩本体（#1578）：这两个弹窗不走 DialogFrame，整块界面都在自己的 prefab 里
    ConfirmDialogBody.setPrefab(this.confirmDialogPrefab);
    DeathDialogBody.setPrefab(this.deathDialogPrefab);
    // 壳内本体两窗（#1582 批 2b）：设置 / 大陆传送官走 DialogFrame 外壳
    SettingsDialogBody.setPrefab(this.settingsDialogPrefab);
    MapTeleportBody.setPrefab(this.mapTeleportDialogPrefab);
    // 物品详情弹窗本体（悬停背包 / 商城 / NPC 商店卡共用）：骨架与行模板都在 prefab
    GoodDetailBody.setPrefab(this.goodDetailDialogPrefab);
    GoodDetailRowView.setPrefab(this.goodDetailRowPrefab);
    // 背包右键通用菜单本体（#2058）：固定 9 项在 prefab，亮灰按 configs/context-menu 现算
    ContextMenuBody.setPrefab(this.contextMenuPrefab);
    // 整块弹窗两窗（#1586 批 2c）：选线与举报都自己画面板，不走 DialogFrame
    ReportDialogBody.setPrefab(this.reportDialogPrefab);
    // 单列表三窗（#1593 批 3a）：技能列表 / 自动使用 / 仓库都走 DialogFrame 外壳（快捷键设置已删 #1837）
    SkillListBody.setPrefab(this.skillListDialogPrefab);
    // 技能详情弹窗本体（#1711）：与技能列表同场景注入，缺注入时走代码手拼
    SkillDetailBody.setPrefab(this.skillDetailDialogPrefab);
    AutoUseBody.setPrefab(this.autoUseDialogPrefab);
    WarehouseBody.setPrefab(this.warehouseDialogPrefab);
    BagBody.setPrefab(this.bagDialogPrefab);
    FashionBody.setPrefab(this.fashionDialogPrefab);
    AutoRecycleBody.setPrefab(this.autoRecycleDialogPrefab);
    WarSoulBody.setPrefab(this.warSoulDialogPrefab);
    TitleUpgradeBody.setPrefab(this.titleUpgradeDialogPrefab);
    RankUpgradeBody.setPrefab(this.rankUpgradeDialogPrefab);
    RebirthBody.setPrefab(this.rebirthDialogPrefab);
    NobleBody.setPrefab(this.nobleDialogPrefab);
    // 总览双窗（#2178 拆分）：各自 Body + 各自 prefab（中栏几何烘死，运行时不改 UI）
    TitleWardrobeBody.setPrefab(this.titleWardrobeDialogPrefab);
    SoulWardrobeBody.setPrefab(this.soulWardrobeDialogPrefab);
    AchievementBody.setPrefab(this.achievementDialogPrefab);
    // 队伍 + 公告板（#1617 批 4b）：页签 / 小结 / 底部三键 / 右栏详情在 prefab，行与条目仍运行时生成
    PartyBody.setPrefab(this.partyDialogPrefab);
    AnnouncementBoardBody.setPrefab(this.announcementBoardDialogPrefab);
    // 社交 + 帮会页（#1620 批 4c）：页签 / 页容器 / 静态件在 prefab，行与帮会页内容仍运行时生成
    SocialBody.setPrefab(this.socialDialogPrefab);
    GuildBody.setPrefab(this.guildPanelPrefab);
    // 邮件 + 商城（#1627 批 4d）：静态件在 prefab，邮件行 / 分类页签 / 商品卡片仍运行时生成
    MailBody.setPrefab(this.mailDialogPrefab);
    CardCollectionBody.setPrefab(this.cardCollectionDialogPrefab);
    MallBody.setPrefab(this.mallDialogPrefab);
    // 抽奖（#1818）：静态件在 prefab，奖池页签 / 奖品行仍运行时生成
    LotteryFrame.setPrefab(this.lotteryDialogPrefab);
    // 抽奖结果独立弹窗（#1989）：开奖后另开展示窗，原抽奖窗停在奖池页
    LotteryResultFrame.setPrefab(this.lotteryResultDialogPrefab);
    // NPC 商店（#1820 设计稿）：静态件在 prefab，货单 / 购买链路接入后由调用方填数据
    NpcShopBody.setPrefab(this.npcShopDialogPrefab);
    // 聊天气泡（#2229）：容器与单枚气泡 prefab 由组合根注入，缺件 fail-fast，不再手拼 UI
    ChatBubbles.setPrefab(this.chatBubbleStackPrefab, this.chatBubblePrefab);
    // HUD 固定件（#1632 批 1）：两条自动战斗提示 / 路线绘制层
    // （挂机开关 / 底栏按钮 / 快捷键格 / 经验条 / 血蓝球 #1813 起烘进 BottomBar.prefab，不再单独注入）
    AutoBattleTips.setPrefab(this.autoBattleTipPrefab);
    RouteIndicator.setPrefab(this.routeLinePrefab);
    // 网络诊断文本（#2284）：prefab 注入，缺件 fail-fast（默认关，开着才 instantiate）
    NetDiagnostics.setPrefab(this.netDiagnosticsPrefab);
    // NPC 头顶任务标记（#2230 / #2213）：两态文字与配色烘在 prefab，attach 只实例化与摆位
    QuestNpcMarks.setPrefab(this.questNpcMarkPrefab);
    // HUD 固定件（#1632 批 3）：怪物信息面板 / 选中光圈（状态图标条 #1760 起直接住 RoleInfoBar）
    MonsterInfoPanel.setPrefab(this.monsterInfoPanelPrefab);
    MonsterSelectIndicator.setPrefab(this.monsterSelectIndicatorPrefab);
    // 任务追踪栏 / 底栏 / 信息栏 / 小地图（#1829）：prefab 实例住场景，
    // 构造时收场景节点（不再走 setPrefab 静态注入 + instantiate）
    WardrobeFrame.setPrefab(this.wardrobeFramePrefab);
    LeaderboardFrame.setPrefab(this.leaderboardFramePrefab);
    LeaderboardRow.setPrefab(this.leaderboardRowPrefab);
    ToneButton.setPrefab(this.toneButtonPrefab);
    Badge.setPrefab(this.badgePrefab);
    Card.setPrefab(this.cardPrefab);
    // #2281：统一物品格 / 掉落 / 动态特效 / 仓库格子的 prefab 静态注入
    DropItemView.setPrefab(this.dropItemPrefab);
    GoodSlotView.setPrefab(this.goodSlotPrefab);
    Slot.setPrefab(this.slotPrefab);
    // 动态特效三件套拆成独立 prefab；内观节点已进 RoleInfoDialog.prefab
    ItemFxView.setPrefabs(this.dragGhostPrefab, this.dragHighlightPrefab, this.upgradeEffectPrefab);
    WarehouseGridView.setPrefab(this.warehouseGridPrefab);
    // #2287：飘字 / 技能·状态特效 / 状态图标的 prefab 静态注入
    FloatingTextView.setPrefab(this.floatingTextPrefab);
    SkillEffectView.setPrefab(this.skillEffectPrefab);
    StatusIconView.setPrefab(this.statusIconPrefab);
    // 网络层接线（幂等，登录场景已调过一次）：令牌失效回登录场景、请求失败统一飘字
    installNetwork();
    // 角色进度同步的失败出口：同步请求是静默的（不弹通用提示），
    // 这里接上「只提示一次」的飘字，避免后端挂了之后打怪期间被刷屏（见 utils/net/RoleSync）
    RoleSync.onFailed = (error) => GameUiHelper.createErrorTipText(describeError(error));
    // 同步成功：把服务端刚给的修订号记回本地（下一次推送带着它做乐观锁，否则会拿旧版本撞自己）
    RoleSync.onSaved = (roleId, revision) => StorageManager.applyServerRevision(roleId, revision);
    // 撞上乐观锁：以服务端最新数据为基线（后台改动优先），静默重拉即可。
    // 绝大多数冲突是战斗在途存档与击杀经验等写入赛跑（#1133），不是后台真改了 ——
    // 不弹提示；只有短时间内连续撞（两次间隔 < 10s）才算异常，弹一次让玩家知道对齐过。
    RoleSync.onConflict = (fresh) => {
      const role = StorageManager.cacheServerRole(fresh);
      const now = Date.now();
      const repeated = now - this.roleSyncConflictAt < Game.ROLE_SYNC_CONFLICT_WINDOW_MS;
      this.roleSyncConflictAt = now;
      if (repeated) GameUiHelper.createTip("role_sync_conflict_tip");
      if (role) RoleUIManager.updateRoleData(role);
    };
    // 角色已被后台删除：本地不该继续玩一个不存在的角色（否则会卡在永远同步失败的游戏里）
    RoleSync.onMissing = (roleId) => {
      GameUiHelper.createTip("role_sync_missing_tip");
      StorageManager.deleteRole(roleId);
      SceneManager.loadScene("RoleSelector");
    };
    // 被管理员下线（后台点了「踢下线」）：角色**还在**，只是账号的在线角色被清了 ——
    // 只清本地的在线标记，绝不能删角色数据，然后回选角界面让他重选一次（选了会重新认领在线角色）
    RoleSync.onKicked = () => {
      GameUiHelper.createTip("role_sync_kicked_tip");
      StorageManager.clearOnlineRole();
      SceneManager.loadScene("RoleSelector");
    };
    // 实时通道（WebSocket）：进游戏才连、离开游戏就断（见 utils/net/RealtimeClient）。
    // 提示只在「状态真的变了」时发一次 —— 服务端挂掉期间每隔几秒重连失败一次，
    // 每次都弹就成了刷屏（这就是 RealtimeClient 把 lost / reconnected / willRetry 分开给的原因）
    RealtimeClient.onStatusChange = (change) => {
      if (change.status === RealtimeStatus.Connected) {
        if (change.reconnected) GameUiHelper.createTip("realtime_reconnected_tip");
        return;
      }
      if (change.status !== RealtimeStatus.Disconnected || !change.lost) return;
      GameUiHelper.createTip(change.willRetry ? "realtime_disconnected_tip" : "realtime_replaced_tip");
    };
    // 伤害结算上移服务端（#34）：settle 帧的结果由怪物管理器落到目标身上（扣血/飘字/死亡）
    CombatChannel.onSettle = MonsterManager.applyServerSettle.bind(MonsterManager);
    // 出手被拒（#1133）：蓝量权威在服务端（本地不扣蓝），被拒帧是唯一的反馈通道 ——
    // mp 拒绝飘「蓝不足」（帧里带权威的 have/need）；cooldown 拒绝按 remainMs 对齐本地
    // 冷却钟（防两个时钟漂移后反复被拒）；其余拒绝（dead/range/…）只落日志不弹字
    CombatChannel.onCastRejected = ({ skillId, rejected, remainMs, need, have }) => {
      if (rejected === "cooldown" && skillId) SkillManager.alignCooldown(skillId, remainMs ?? 0);
      if (rejected === "mp") GameUiHelper.createErrorTip("skill_mp_tip", { mp: have ?? 0, cost: need ?? 0 });
    };
    // 世界权威（#35）：world 帧的快照由怪物管理器与场上节点做差量合并（播种落场/重生补场）
    // 地面掉落物也在这一帧里（#802）：进图 / 断线重连**先清再按快照重建**，旧图的东西不跟过来
    CombatChannel.onWorld = (snapshot) => {
      // 服务端发起的换图（聊天指令测试进副本 / 副本收场送回原图）：快照里的图不是角色记录的
      // 当前图，说明服务端已经把人挪过去了 —— 本地跟着重载场景，旧场景不用再套这份快照
      //（新场景的 worldJoin 会拿新图的权威全量；副本房会留在原来那一场）。
      if (MapTransition.relocateByServer(snapshot.mapId)) return;
      MonsterManager.applyWorldState(snapshot);
      DropManager.applySnapshot(snapshot.drops, snapshot.mapId);
    };
    // NPC「打开副本」按钮的判定回执：放行时关掉对话框（随后的 world 帧由 onWorld 重载进本）；
    // 拒绝时按服务端 field 取动态提示文案，服务端不生产中文句子
    CombatChannel.onDungeonEnterResult = (result) => {
      if (result.ok) {
        NpcDialog.close();
        return;
      }
      const reject = GameHelper.dungeonEnterRejectText(result);
      if (reject) GameUiHelper.createTipText(getText(reject.key, reject.params));
      else GameUiHelper.createTip("dungeon_enter_reject", { label: result.label || "" });
    };
    // 本人状态快照（#826 第三批）：被怪物挂上眩晕 / 灼烧时服务端主动推，不经过 settle。
    // 与 settle 回执里的 statuses 走同一个落点（整表重建图标栏），不做增量
    CombatChannel.onStatuses = (statuses) => StatusManager.applyFromServer(statuses);
    // 怪物 AI 权威（#323）：monster-ai 帧由怪物管理器落点（位置趋近演出 + 自己的受击事件），
    // 受击的血量入账/飘字在这里做（服务端已落账，客户端只演）
    CombatChannel.onMonsterAi = MonsterManager.applyServerAi.bind(MonsterManager);
    // 玩家互见（#324）：players 帧由远端玩家管理器落场（占位节点 + 名字 + 血条，纯演出）；
    // 自己按账号 id 过滤（广播的收件人是同图观看者，服务端不保证剔除发送者）
    CombatChannel.onPlayers = (frame) => OtherPlayerManager.applyPlayersFrame(frame, RealtimeClient.onlineUserId ?? "");
    // AOI 进出视野（#810）：服务端把广播按格子裁过之后，「刚走进来 / 刚走出去」走这对帧。
    // 两个管理器各自认领自己那半（帧里有 monsters 与 players 两个数组），组合根只做分发
    CombatChannel.onEntityEnter = (frame) => {
      MonsterManager.applyEntityEnter(frame);
      OtherPlayerManager.applyEntityEnter(frame.players, RealtimeClient.onlineUserId ?? "");
    };
    CombatChannel.onEntityLeave = (frame) => {
      MonsterManager.applyEntityLeave(frame);
      OtherPlayerManager.applyEntityLeave(frame.players);
    };
    // 拾取权威（#325）：picked 帧由掉落管理器落账（入包格子照搬 + 收掉地面节点）
    CombatChannel.onPicked = (data) => {
      DropManager.applyPickedFrame(data);
      this.syncQuestsForCollect();
    };
    // 掉落铺地 / 收场 / 公告（#802 / #804）：三条帧都归掉落管理器，**铺地只有一条路** ——
    // 击杀者与旁观者收的是同一条广播，不再有「自己杀的走 settle、别人杀的走 monster-ai」
    CombatChannel.onDropSpawn = (frame) => DropManager.onDropSpawn(frame);
    CombatChannel.onDropRemove = (frame) => DropManager.onDropRemove(frame);
    CombatChannel.onDropNotice = (frame) => DropManager.onDropNotice(frame);
    // 公告跑马灯（#1955）：服务端把「标题：正文」拼好随帧推下来，客户端只写文字 + 滚一遍；
    // 零存储 —— 不落本地、不记已读、重连不补播。连点 N 次 = N 帧 = 依次播 N 遍。
    CombatChannel.onAnnouncementMarquee = (frame) => this.announcementMarquee?.play(frame.seq, frame.text);
    // 位置修正（#811）：服务端不认我刚才上报的位置 → 拉回权威坐标（近距插值 / 远距瞬移 + 飘字）。
    // 飘字只说一次「网络波动」：不说玩家会以为游戏坏了，多说一句他就会被反复打断
    CombatChannel.onPosCorrect = (frame) => {
      AutoBattle.applyServerCorrection(frame.x, frame.y);
      GameUiHelper.createTip("position_corrected_tip");
    };
    // 服务端寻路（#811）：路点由服务端下发，取代本地 A* 的结果（本地那份只作即时预判与离线兜底）
    CombatChannel.onPath = (frame) => AutoBattle.applyServerPath(frame);
    // 聊天（#395）：chat 帧只喂 ChatStore（回显即成功——自己的消息也从服务端回来），
    // 气泡订阅同一个仓；弹窗开着时它自己挂起气泡并增量上屏
    ChatStore.setSelf(RealtimeClient.onlineUserId ?? "");
    // #1857：补上 #395 就设计好却一直没接的气泡订阅（ChatBubbles.show 此前全仓零调用）。
    // ChatStore.onMessage 只推非自己的新消息；弹窗开着时 ChatDialog.setSuppressed(true) 自会挂起。
    this.offChatBubble = ChatStore.onMessage((entry) => ChatBubbles.show(entry));
    CombatChannel.onChat = (entry) => ChatStore.applyEntry(entry);
    // 任务（#396）：quest 帧只推给本人，落进 QuestStore（追踪栏 / 弹窗 / NPC 标记都读它）
    CombatChannel.onQuest = (frame) =>
      QuestStore.applyState({ questId: frame.questId, status: frame.status as "accepted" | "ready", progress: frame.progress, target: frame.target });
    // 队伍（#399）：三条帧都落进 PartyStore（面板 / 队友名字上色 / 队标都读它）。
    // 进队与离队各飘一句 —— 服务端只在**变化时**推快照，前后一比就知道是不是刚发生的事。
    CombatChannel.onParty = (snapshot) => {
      const before = PartyStore.partyId();
      PartyStore.applySnapshot(snapshot);
      const after = PartyStore.partyId();
      if (!before && after) {
        const leader = (PartyStore.current()?.members ?? []).find((member) => member.leader);
        // 队长是**我自己** = 这支队是我刚建的（邀请别人时顺手建队）→ 不飘「已加入」：
        // 那等于对自己说「你加入了你的队伍」，而邀请成功的「已邀请」已经给了反馈（#498 同族）
        const myRoleId = SocialStore.get()?.myRoleId ?? "";
        if (!leader || leader.roleId !== myRoleId) {
          // 队长那一行理论上一定在（服务端每份快照都标了 leader），找不到就退回「队长」这个词
          GameUiHelper.createTipText(partyTexts.joinedTip.split("{name}").join(leader ? leader.name : partyTexts.stateLeader));
        }
      } else if (before && !after) {
        GameUiHelper.createTipText(partyTexts.endedTip);
      }
    };
    CombatChannel.onPartyInvite = (invite) => {
      PartyStore.applyInvite(invite);
      // 面板开着就不飘字（邀请行已经顶在成员页最上面了，再飘一句是重复提示）
      if (this.bottomBar?.isPartyOpen()) return;
      GameUiHelper.createTipText(partyTexts.inviteReceivedTip.split("{name}").join(invite.fromName));
    };
    // 队友击杀分到的那一份经验：服务端已入账，这里只把经验条 / 修订号接上（不碰血量）
    CombatChannel.onExpGain = (gain) => {
      const exp = StorageManager.applyPartyExpGain(gain);
      if (exp > 0) GameUiHelper.createTipText(partyTexts.expGainTip.split("{exp}").join(`${exp}`));
    };
    // 角色权威快照（#541）：战斗力 / 属性 / 货币 / 等级血蓝以服务端为准 —— 客户端不再自己算，
    // 收到就照搬刷新（换装、任务发奖、后台改动、升级……全都在这一条上汇合）
    CombatChannel.onRoleUpdate = (update) => {
      StorageManager.applyServerRoleUpdate(update);
      // 冷却表随帧整表对齐（#1137 批次 2）：进图 / 重连的存量冷却从这里来；
      // 表外技能 = 服务端判定已就绪，本地残留倒计时一并清掉
      SkillManager.applyServerCooldowns(update.cooldowns);
    };
    // 出手被接受（#1137 批次 2）：settle-ok 带回服务端记的权威冷却结束时刻，
    // 冷却显示以它起表 —— 本地不再自起时钟（与 roleUpdate 冷却表、拒绝帧 remainMs 共三条写路径）
    CombatChannel.onCastAccepted = ({ skillId, cooldownUntilMs }) => {
      if (skillId) SkillManager.noteServerCooldown(skillId, cooldownUntilMs);
    };
    // 服务端拒绝（#495：聊天限频 / 组队失败 / 参数不合法…）：把服务端给的原因飘出来。
    // 不接这条的话动作被拒等于没反应（玩家只会反复点），所以文案直接用服务端的 message。
    // 用**错误色**（#498）：拒绝不是普通提示，绿色小字和「已邀请」「经验 +N」混在一起分不出来。
    CombatChannel.onServerError = (error) => GameUiHelper.createErrorTipText(error.message);
    // 玩家受击反馈（#13 / #323）：怪物普攻命中由**服务端**判定（monster-ai 帧的 hits），
    // 这里做血量入账 + 飘字 + 受击动作（优先级规则在 RoleDisplay.playInjured：
    // 施法/死亡不播，其余情况一次性抖一下不打断任何事）。#670 删掉本地怪物 AI 后，
    // 这是玩家挨打的**唯一**一条路 —— 本地既不结算也不再自己判断命中。
    // 全屏红闪已删（#1176 用户拍板：受击反馈只要伤害飘字，整屏闪红太吵）
    MonsterManager.onPlayerServerHit = (hit) => {
      StorageManager.applyMonsterHit({ hp: hit.hp, maxHp: hit.m });
      if (!this.roleDisplay) return;
      GameUiHelper.showDamageText(this.roleDisplay.node, hit.d);
      this.roleDisplay.playInjured();
    };
    // 别人挨打的演出（#1981）：同一批 hits 里的别人那一份路由给互见视图（播一次性受击动画）
    MonsterManager.onOtherPlayerHit = (accountId) => OtherPlayerManager.playInjuredFor(accountId);
    // 玩家互殴（#2119 PVP）：自己被打走「扣血 + 飘字 + 受击」三件套（与怪物命中同一条链），
    // 别人被打在他头上飘字并抖一下
    MonsterManager.onPlayerPvpHit = (hit) => {
      StorageManager.applyMonsterHit({ hp: hit.hp, maxHp: hit.m });
      if (!this.roleDisplay) return;
      GameUiHelper.showDamageText(this.roleDisplay.node, hit.d);
      this.roleDisplay.playInjured();
    };
    MonsterManager.onOtherPlayerPvpHit = (hit) => OtherPlayerManager.playPvpHit(hit);
    // 服务端配置快照（#294 / #573）：管理端改的运营配置（成长线文案/价格/属性、商城定价、地图玩法配置…）
    // 进游戏拉一次，覆写进本地 configs（消费点零改动）；静默失败回落本地静态值，游戏照常能玩。
    // **这里必须 await**（#573）：地图的「名称 / 类型 / 进入条件」已经不在客户端了 ——
    // 传送弹窗与小地图直接读这份数据，不等它就会出现「进了游戏但地图全叫『地图 0』」。
    // 资源预加载不依赖它（路径由 mapSrcOf 按目录约定算），所以网络慢也只是名字晚到。
    const config = await loadGameConfig();
    // #604：配置是硬依赖，没就绪就别构建世界（客户端出厂表已随 #603 退场，带病进图 = 全空）。
    // 正常路径走不到这里 —— Loading 场景在进图前已经拉过；只有「直接在编辑器里跑 Game 场景」会命中，
    // 那时回 Loading 重走一遍（那边会显示明确原因并等玩家点屏幕重试）。
    if (!config.ok) {
      console.error(`[Game] 运营配置未就绪，回 Loading 重试：${config.message ?? ""}`, config.problems ?? []);
      SceneManager.loadScene("Game");
      return;
    }
    RealtimeClient.start();
    // 音效（#683）：建常驻节点（跨场景不销毁，见 core/SoundManager）。配置已在上面那份快照里落库，
    // 所以这里不拉任何东西 —— 之后每次 `SoundManager.play(key)` 都只是查表 + 播放。
    SoundManager.init();
    // 获取角色信息（本地缓存由选角场景进游戏前写入，见 ui/RoleSelector.enterGame；
    // 旧存档缺失的字段由 StorageManager 在读取时统一补齐）
    let role = StorageManager.findOnlineRole();
    // 编辑器直接预览 Game.scene 时没走登录选角，本地没有 selectedRole → findOnlineRole 返回
    // undefined，下面 new GameMap() 里读 role.onMap 就炸。**仅编辑器预览**造一个测试角色走
    // 正常缓存入口注入（cacheRole + onlineRole），让 GameMap / RoleDisplay / BottomBar 以及各处
    // findOnlineRole() 拿到同一个对象；PREVIEW 是编译期常量，构建发布后恒 false，线上不会触发。
    if (PREVIEW && !role) {
      const previewRole = new Role("预览角色", OECCUPATION.ZHAN, SEX.BOY);
      previewRole.onMap = "0";
      StorageManager.cacheRole(previewRole);
      StorageManager.onlineRole(previewRole.id);
      role = StorageManager.findOnlineRole()!;
    }
    // 任务（#396）：等级用于「可接」判定（服务端只下发有进度行的任务），
    // 进图拉一次全量进度；之后的变化走 quest 帧（打怪）、拾取对账（收集）与自动提交响应
    QuestStore.setLevel(role?.level ?? 0);
    void QuestApi.mine()
      .then((snapshot) => QuestStore.applyStates(snapshot.quests))
      .catch(() => undefined);
    // 网络诊断层（#767 / #2284）：默认关 —— 关着时 mount 空操作；开着才从 prefab 实例化左上角的诊断文本
    NetDiagnostics.mount(LayerManager.UILayer);
    // 预加载：地图信息 → 地图内 NPC/怪物帧动画 → 当前角色穿戴的帧动画（见 core/PreloadManager）
    // **不在这里 await 完整预加载**（#黑屏 A 方案）：先起任务，接着立刻建图 ——
    // GameMap 与预加载共用地图资源的那一份 Promise，TMX 一到就同步挂图，
    // 不再等后面几十个帧动画目录；那段时间差正是「HUD 已显示但画面黑一下」的空窗。
    // 走 Loading 过渡场景进来时地图资源已在缓存，GameMap 在构造器中同步挂图。
    const preloading = role
      ? PreloadManager.preloadGame(role.onMap, role).catch((error) => console.error("资源预加载失败：", error))
      : Promise.resolve();
    // 创建地图与主角（互不直接依赖，怪物由地图侧的刷怪区域一次性生成）
    this.gameMap = new GameMap();
    await preloading;
    // 预加载是异步的，期间场景可能已被切换/销毁（组件失效）——此时不再创建其它节点
    if (!isValid(this)) return;
    const spawned = RoleParts.spawnCharacter();
    this.roleDisplay = spawned.display;
    LayerManager.addToActorSortLayer(spawned.node);
    ActorYSort.register(spawned.node, 0, "player");
    this.roleDisplay.bind(role);
    // 复活点定位：每次进入地图（含大陆传送）都在该地图 npc 对象组的 revive 点位出生
    // 地图是异步加载的、主角在其后创建，故以回调注册，地图先就绪时会立刻回调一次
    this.gameMap.setReviveHandler((worldPosition) => this.roleDisplay.setWorldPositionByTransfer(worldPosition));
    RoleUIManager.registerRoleDisplay(this.roleDisplay);
    this.screenClickInput = new ScreenClickInput(this.roleDisplay);
    this.cursorInput = new CursorInput();
    // 初始化底部栏（#1813：外观全部在填满的 BottomBar.prefab 里，门面只绑数据 / 事件，并持有各弹窗；
    // #1829 起实例直接住在 Game.scene，这里只把场景节点交给门面）
    this.bottomBar = new BottomBar(role, this.bottomBarNode!, this.chatBoxNode, this.chatMessageRowPrefab, this.chatPickRowPrefab);
    LayerManager.addToUILayer(this.bottomBar);
    RoleUIManager.registerBottomBar(this.bottomBar);
    /** 将角色信息栏加入游戏UI（#2301：逻辑挂 prefab 实例根，根尺寸/位置全归 prefab） */
    if (!this.roleInfoBarNode) throw new Error("[Game] Game.scene 未绑定 roleInfoBarNode（RoleInfoBar.prefab 实例）");
    this.roleInfoBar = this.roleInfoBarNode.addComponent(RoleInfoBar);
    this.roleInfoBar.bind(role);
    LayerManager.addToUILayer(this.roleInfoBarNode);
    RoleUIManager.registerRoleInfoBar(this.roleInfoBar);
    /** 任务追踪栏（左侧常驻；任务完成自动提交，行内传送走服务端落点） */
    if (!this.questTrackerNode) throw new Error("[Game] Game.scene 未绑定 questTrackerNode（QuestTracker.prefab 实例）");
    this.questTracker = this.questTrackerNode.addComponent(QuestTracker);
    this.questTracker.bind();
    LayerManager.addToUILayer(this.questTrackerNode);
    /** 小地图（右上角常驻，依赖主角组件取世界坐标；功能入口条已独立成 MapEntryRail） */
    // #2264：静态件全烘在 SmallMap.prefab（Game.scene 里的 smallMapNode 实例），逻辑组件直接挂 prefab 根，
    // 根尺寸/位置以 prefab 为准；LayerManager.addToUILayer 收养 prefab 根（局部坐标保持 prefab 原值）
    if (!this.smallMapNode) throw new Error("[Game] Game.scene 未绑定 smallMapNode（SmallMap.prefab 实例）");
    this.smallMap = this.smallMapNode.addComponent(SmallMap);
    this.smallMap.bind(this.roleDisplay);
    LayerManager.addToUILayer(this.smallMapNode);
    /** 功能入口条（#2160：小地图下方一行，独立 HUD 实例，五颗按钮与红点全在 prefab） */
    if (!this.mapEntryRailNode) throw new Error("[Game] Game.scene 未绑定 mapEntryRailNode（MapEntryRail.prefab 实例）");
    this.mapEntryRail = this.mapEntryRailNode.addComponent(MapEntryRail);
    this.mapEntryRail.bind();
    LayerManager.addToUILayer(this.mapEntryRailNode);
    /** 活动入口条（#1958：小地图上方一行，独立 HUD 实例；第一砖开抽奖、锁定砖弹提示） */
    if (!this.actStripNode) throw new Error("[Game] Game.scene 未绑定 actStripNode（ActStrip.prefab 实例）");
    this.activityStrip = this.actStripNode.addComponent(ActivityStrip);
    this.activityStrip.bind();
    LayerManager.addToUILayer(this.actStripNode);
    // 公告跑马灯（#1955）：顶部满宽常驻实例，默认隐藏；收到播放帧才滚一遍，客户端零存储。
    // 首帧可能在实例创建前到达（sink 已先接好）——那种帧被可选链丢弃，属正常（重连也不补播）。
    if (!this.announcementMarqueeNode) throw new Error("[Game] Game.scene 未绑定 announcementMarqueeNode（AnnouncementMarquee.prefab 实例）");
    this.announcementMarquee = this.announcementMarqueeNode.addComponent(AnnouncementMarquee);
    this.announcementMarquee.bind();
    LayerManager.addToUILayer(this.announcementMarqueeNode);
    // 新手引导（#402）：遮罩最后加 → 盖在 HUD 之上；进度从存档读（老档补成「已完成」，不会弹）。
    // 位置解析交给本类（底部按钮都在这里持有），所以先注册 provider 再 open
    GuideStore.start(role);
    // 全屏自动拾取开启提示（#1380）：每次进游戏说一次，屏幕正上方飘字（玩家要知道「为什么我没走过去东西就没了」）
    if (dropRuntime.fullScreenPickup) GameUiHelper.createTip("full_screen_pickup_tip");
    this.guideOverlay = new GuideOverlay();
    GuideOverlay.setSpotProvider((spot) => this.resolveGuideSpot(spot));
    LayerManager.addToUILayer(this.guideOverlay);
    if (GuideStore.visible()) {
      this.guideOverlay.open();
    } else {
      // 引导已走完/跳过：聊天窗常驻左下角（#469，用户口径「其他网游都放在屏幕左下角」）；
      // auto=true 只开不关、不推进引导（「别一个人玩」那步仍要玩家自己点）
      this.bottomBar?.openChatBox(true);
    }
    // 引导在本次会话里走完/跳过的那一刻也补开（新号引导结束不该等到下次进游戏才有聊天窗）
    this.offGuideChange = GuideStore.onChange(() => {
      if (!GuideStore.visible()) this.bottomBar?.openChatBox(true);
    });
    // 窗口尺寸变化时**不重排任何布局**：本作只有 1920×1080 一个分辨率，HUD 坐标都是常量
    // （见 configs/hudLayout 与 ScreenLayout.designResolution），重排只会算出同一批数字。
    // 唯一要处理的是相机：引擎的 Canvas 在尺寸变化时会把相机世界坐标拽回 Canvas 节点位置
    // （canvas-resize），而相机 / UI 层本该跟着主角 —— 角色站着不动时没有哪一次 LayerManager.move
    // 会把它拉回来，视野就永久错位，所以这条监听留着，且只做这一件事。
    const realignCamera = () => {
      if (this.roleDisplay && isValid(this.roleDisplay)) LayerManager.move(this.roleDisplay.getWorldPosition());
    };
    screen.on("window-resize", realignCamera);
    this.offWindowResize = () => screen.off("window-resize", realignCamera);
    /** 目标信息面板创建器（选中怪物 / 远端玩家时动态创建，取消选中即销毁） */
    RoleUIManager.setMonsterInfoFactory((target) => {
      // 面板自己分流：怪物读 `MonsterManager` 的实例数据，远端玩家读互见视图（#2131）——
      // 以前这里对玩家直接 return null（面板读的是 monsters 表、人是空的），
      // 结果是点人只有光圈没有面板；现在面板两种目标都认（玩家等级 / 血量来自互见帧）
      const monsterInfoPanel = new MonsterInfoPanel(target);
      LayerManager.addToUILayer(monsterInfoPanel);
      return monsterInfoPanel;
    });
    /** 选中指示器创建器（怪物脚下的循环光圈，与信息面板同一套生命周期；口径见 configs/effect.selectIndicator） */
    RoleUIManager.setMonsterSelectFactory((target) => {
      const indicator = new MonsterSelectIndicator(target);
      LayerManager.addToEffectLayer(indicator);
      return indicator;
    });
    // 战魂外显（上次勾选过则进图直接挂上，见 RoleDisplay.updateSoulShow）
    this.roleDisplay.updateSoulShow();
    // 称号外显（已激活称号则进图直接挂上，见 RoleDisplay.updateTitleShow）
    this.roleDisplay.updateTitleShow();
    // 传送成功音（#685）：**角色摆出来之后**才响（标记由 StorageManager.changeOnMap 留下）。
    // 放这里的三个理由：init() 走完主角外观动画已在播、外显也挂好了，玩家眼里「人到了」；
    // 登录 / 选角进来的没有标记，不会误响；被地图门槛拦下的传送在 changeOnMap 里就 return 了，也不会响
    if (StorageManager.consumeTeleportArrival()) void SoundManager.play("map_teleport");
    // 自动战斗（快速攻击/自动挂机）以主角为载体走位与出手
    AutoBattle.setRoleDisplay(this.roleDisplay);
    // 技能触发上下文（施法者/选中目标/怪物容器由主角组件提供）
    SkillManager.setContextProvider(() => this.roleDisplay.buildSkillContext());
    // 状态归属主角（状态特效跟随主角移动，见 core/StatusManager）
    StatusManager.setOwner(this.roleDisplay.node);
    // 状态特效的 8 方向偏移按主角当前朝向取（#1685，与技能特效同一套记录）
    StatusManager.setFacingProvider(() => getDirectionIndex(this.roleDisplay.facing));
    // 贵族常驻特效（#1957 自动生效）：读档带回的记录进图就挂上（之后只有升档 / 降档的帧会重建）
    const onlineRole = StorageManager.findOnlineRole();
    if (onlineRole?.nobleEffect) StatusManager.applyNoble(toSkillEffect(onlineRole.nobleEffect) ?? null);
    // 初始化游戏全局工具
    GameHelper.init(this.camera);
    /** 挂载全局点击事件 */
    this.screenClickInput.init();
    /** 接管鼠标指针样式（指针配置见 configs/cursor；无鼠标/原生环境自动跳过） */
    CursorManager.init();
    this.cursorInput.init();
    // 挂载活动控制器
    this.node["addComponent"](ActivityController);
    // ESC 全权归这里一处决策（#1408/#1412）：有关着的弹窗就关最上层那扇，一扇都没有 →
    // 打开设置弹窗。设置入口自己**不再监听** ESC（navKeyCode 对 "ESC" 返回 null）——
    // 两个监听按注册序各自响应同一次按键，曾出现「入口刚把设置打开、这里随后 closeTopDialog
    // 把它关掉」的同键竞态，净效果是按 ESC 没反应（#1412）。ConfirmDialog / 死亡遮罩不在关窗范围。
    input.on(Input.EventType.KEY_DOWN, this.onEscKeyDown, this);
    // 上面全部就绪后才开始驱动每帧逻辑
    this.ready = true;
  }

  /** 拾取后对账一次任务快照：collect 目标由服务端按背包实有量算进度，客户端不自己数（800ms 节流防连拾刷请求） */
  private syncQuestsForCollect(): void {
    const now = Date.now();
    if (now - this.lastQuestSyncAt < 800) return;
    this.lastQuestSyncAt = now;
    void QuestApi.mine({ silent: true })
      .then((snapshot) => QuestStore.applyStates(snapshot.quests))
      .catch(() => undefined);
  }

  /** 全局键盘按下：ESC 先关最上层弹窗，关不掉（没有开着的弹窗）→ 打开设置弹窗（#1412） */
  private onEscKeyDown(event: EventKeyboard) {
    // 输入框编辑时整组让路（#2041）：ESC / M / Tab / // / Alt+Z 都是玩家在打字，
    // ESC 归引擎 EditBox 自己结束编辑，不能顺手关窗或开地图
    if (isTextEditing()) return;
    if (event.keyCode === KeyCode.ESCAPE) {
      // ESC 是用户主动取消选中的唯一按键（点地面移动、走位都不再清选中）
      // ——先清选中再处理弹窗：即使这一下 ESC 顺便关了弹窗，取消选中也照样生效
      this.roleDisplay?.setTarget(null);
      if (LayerManager.closeTopDialog()) return;
      this.bottomBar?.openSettings();
      return;
    }
    // M 键：开关小地图弹窗（#1947 用户口径；整图预览，左键寻路 / 右键传送）
    // 世界地图总览仍走 rail「世界」入口与小地图弹窗内「世界地图」按钮，不随 M 键走。
    if (event.keyCode === KeyCode.KEY_M) this.smallMap?.toggleMapPreview();
    // Tab 键（键盘左侧）：同样开关小地图弹窗（#1845），两条快捷键共用一份决策
    if (event.keyCode === KeyCode.TAB) this.smallMap?.toggleMapPreview();
    // / 键：商城（#1947）——转发给底栏门面，与点底栏商城入口同一条路
    if (event.keyCode === KeyCode.SLASH) this.bottomBar?.openMall();
    // Alt+Z：开/关自动挂机（#1991 用户口径）；纯 Z 的组队入口归 BottomNavButton
    // （其 onKeyDown 里 Alt 按住时让路），组合键全权归这里。外观随状态切换由
    // AutoBattle 的挂机回调统一刷新（AutoFightButton 与屏幕提示都听它）。
    if (event.keyCode === KeyCode.KEY_Z && isAltPressed()) {
      AutoBattle.setHangEnabled(!AutoBattle.isHangEnabled());
    }
  }

  /** 场景卸载：清理全局监听、动态面板与视图引用（图层容器与相机由 LayerManager 在下次 initLayer 重建） */
  onDestroy() {
    // ESC 关窗是全局键盘监听（input），节点销毁不自动回收，必须显式摘掉
    input.off(Input.EventType.KEY_DOWN, this.onEscKeyDown, this);
    // 把防抖窗口里还没推给服务端的角色进度推掉（切地图/退出都会走到这里销毁本场景，
    // 不 flush 的话这几秒内的改动会随场景一起丢；失败与否都由 RoleSync 自己处理，不阻塞卸载）
    void RoleSync.flush();
    // 场景卸载后飘字出口可能失效（场景根都要没了），先摘掉回调
    RoleSync.onFailed = null;
    RoleSync.onSaved = null;
    RoleSync.onConflict = null;
    RoleSync.onMissing = null;
    RoleSync.onKicked = null;
    // 实时通道：离开游戏就断（回选角/登录不该还挂着一条连接；先摘回调再断，避免收尾时又提示一句）
    CombatChannel.onSettle = null;
    CombatChannel.onCastRejected = null;
    CombatChannel.onCastAccepted = null;
    CombatChannel.onWorld = null;
    CombatChannel.onDungeonEnterResult = null;
    CombatChannel.onMonsterAi = null;
    CombatChannel.onPlayers = null;
    CombatChannel.onEntityEnter = null;
    CombatChannel.onEntityLeave = null;
    CombatChannel.onPicked = null;
    CombatChannel.onDropSpawn = null;
    CombatChannel.onDropRemove = null;
    CombatChannel.onDropNotice = null;
    CombatChannel.onAnnouncementMarquee = null;
    CombatChannel.onPosCorrect = null;
    CombatChannel.onPath = null;
    CombatChannel.onChat = null;
    CombatChannel.onQuest = null;
    CombatChannel.onParty = null;
    CombatChannel.onPartyInvite = null;
    CombatChannel.onExpGain = null;
    CombatChannel.onServerError = null;
    // 换线（#1016）：在途的请求撤掉（不回调），上一次的线号清掉 —— 新会话的标题不该带旧线的后缀
    CombatChannel.cancelChangeChannel();
    CombatChannel.resetChannel();
    MonsterManager.onPlayerServerHit = null;
    MonsterManager.onPlayerPvpHit = null;
    MonsterManager.onOtherPlayerPvpHit = null;
    OtherPlayerManager.reset();
    // 世界实体（#1857 批 7）：切图由 GameMap 走同一组 reset，但退场景 / 回选角那条路径
    // 不经过它 —— 节点随场景销毁，静态 Map 不会，下一局进图会带着上一局的怪物 / 掉落账本。
    MonsterManager.reset();
    DropManager.reset();
    // 社交快照（好友 / 敌人 / 帮会）是「这个角色」的，离开游戏就不该留给下一个角色
    SocialStore.clear();
    // 队伍同理（#399）：队伍是「这个角色此刻」的状态，留着只会让下一角色看到别人的队友
    PartyStore.clear();
    // 榜单缓存（#400）：里面存着「我的名次」，换角色后必须重拉，否则底部那行会写上一个角色的名次
    LeaderboardStore.clear();
    // 成就快照（#401）：达成状态与进度都是「这个角色」的，留着会让下一个角色看到别人的成就墙
    AchievementStore.clear();
    // 收件箱（#429）：邮件是发给具体角色的，换角色后不清会把上一个角色的信显示给下一个
    MailStore.clear();
    // 新手引导（#402）：进度是「这个角色走到第几步」，换角色必须重新 start；
    // 遮罩也随 UI 层一起销毁，这里摘掉解析器并释放引用（不清会指向已销毁的 HUD 节点）
    this.guideOverlay?.close();
    this.guideOverlay = null;
    this.guideLastPosition = null;
    GuideOverlay.setSpotProvider(null);
    GuideOverlay.setPrefab(null);
    // 引导进度订阅必须先摘再 reset（#1188）：reset 会 emit，挂在 GuideStore 的回调里
    // 会走 bottomBar.openChatBox —— 而 bottomBar 已随场景销毁（Cocos _destruct 把
    // 构造器赋值字段置 null），退订写在后面就是 null.open 崩溃。
    this.offGuideChange?.();
    this.offGuideChange = null;
    GuideStore.reset();
    // 气泡订阅同 #1188 口径：先退订再 reset（reset 会清 messageListeners，但退订写前面更稳）
    this.offChatBubble?.();
    this.offChatBubble = null;
    // 角色信息栏的实时状态指示灯（#1324）：同样先退订再拆场景（#1188 口径）——
    // 换角色/回登录时 RealtimeClient.stop() 还会 emit 一次 Idle，退订晚了回调就摸到已销毁的节点
    this.roleInfoBar?.dispose();
    this.roleInfoBar = null;
    // 聊天的消息 / 未读 / 气泡同理（消息不跨会话持久是服务端定好的口径，客户端跟着清）
    ChatStore.reset();
    ChatBubbles.reset();
    // 任务同理（进度行不跨角色；NPC 头顶标记挂在地图层，随场景一起清）
    this.questTracker?.dispose();
    this.questTracker = null;
    QuestStore.reset();
    QuestNpcMarks.reset();
    // 通用 NPC 对话条（#1337）：键盘监听是全局的，换场景/换角色前必须摘掉
    NpcDialog.clear();
    // 公告跑马灯（#1955）：停掉在途 tween（节点随 UI 层一起销毁）；不写任何存储，无状态可清
    this.announcementMarquee?.dispose();
    this.announcementMarquee = null;
    // 活动入口条（#1958）：节点随 UI 层一起销毁；接线与红点无外部资源，引用清掉即可
    this.activityStrip = null;
    // 功能入口条（#2160）：同理，弹窗与红点都跟着节点走，无外部订阅要退
    this.mapEntryRail = null;
    RealtimeClient.onStatusChange = null;
    // 切图重载（2026-12-16）：保活标记命中时不断连 —— stop() 的 close 会让服务端清空状态，
    // 换张图不该丢 buff。其余场景态照常清理，socket 跨场景留着，新场景 start() 幂等复用。
    if (RealtimeClient.consumeKeepAlive()) {
      console.info("[Game] 切图重载：保留实时连接，不清状态");
    } else {
      RealtimeClient.stop();
    }
    // 窗口尺寸监听挂在 screen 单例上（不随节点销毁），必须显式取消
    this.offWindowResize?.();
    this.offWindowResize = null;
    this.screenClickInput?.destroy();
    this.cursorInput?.destroy();
    CursorManager.destroy();
    AutoBattle.reset();
    AutoBattleTips.reset();
    // 移动脚步音的循环是常驻节点上的一路（不随本场景销毁），离开游戏必须显式停掉
    this.stopMoveSound();
    RouteIndicator.reset();
    // 诊断文本的引用摘掉（节点本身随 UI 层随场景销毁；重进 Game 会重新 mount）
    NetDiagnostics.unmount();
    HoverTipManager.hide();
    // 物品详情悬停是全局复用的一份实例（不随格子销毁）：场景卸载时清掉引用与在途收起定时器
    GameUiHelper.resetGoodDetailHover();
    StatusManager.reset();
    RoleUIManager.clearViews();
    // 死亡弹窗随 UI 层一起随场景销毁，这里只释放引用
    this.deathDialog = null;
  }

  update(deltaTime: number) {
    // 资源预加载完成前（start 里在 await）不驱动任何逻辑，避免用到还没创建的组件
    if (!this.ready) return;
    // 角色死亡检测（怪物普攻把血量扣到 0 即进入死亡流程：死亡动画 + 复活弹窗）
    this.checkRoleDeath();
    // 鼠标指针样式（每帧最多判定一次：鼠标未移动且悬停目标未变化时不做任何事）
    CursorManager.tick();
    // 自动战斗每帧驱动（快速攻击/自动挂机：写入自动移动方向、按冷却出手；玩家手动移动时由玩家接管）
    // 先于主角 update：本帧写入的自动移动方向当帧即生效
    AutoBattle.tick(this.roleDisplay?.isManualMoving() ?? false);
    // 主角每帧驱动（选中目标失效校验 + 位移）
    this.roleDisplay?.tick();
    // 移动脚步音（#685：点地面走一步 = 播一声，长按持续移动 = 循环，停下即停）
    this.tickMoveSound();
    // 血蓝自然回复归服务端（#1136 批次 1）：服务端 status-tick 每秒结算全体在线角色
    // 并落库（不推 revision、推进 updated_at）→ roleUpdate 帧回流刷条。客户端不再本地
    // recover —— 本地算一份再被权威帧覆盖就是「数值弹回」的根源（#1133 同款）。
    // 自动战斗提示（屏幕中间：「自动战斗中」挂机期间 /「自动寻路中」自动寻路期间；两者互斥、寻路优先，挂特效层）
    AutoBattleTips.update(this.roleDisplay);
    // 路线指示线（自动寻路期间在大地图地面上画出「角色 → 目标」的路线；无路线时清空）
    RouteIndicator.update(this.roleDisplay);
    // 待落场怪物分帧建节点（进图首帧 world 是全量快照，几百只一帧全建会卡几秒；
    // 先建离角色近的，视野外的在第一拍 AOI 里就被撤掉，不必白建）
    MonsterManager.flushPendingSpawns(this.roleDisplay?.getWorldPosition() ?? null);
    // 怪物表现每帧驱动（#670：位置趋近 + 走路/待机；目标选择 / 游走 / 追击 / 普攻全在服务端，
    // 客户端不再有第二套 AI —— 两套并存时同图两个人看到的怪在两个地方）
    MonsterAI.tick(MonsterManager.getMonsterMap());
    // 玩家互见（#324）每帧驱动：向广播位置插值 + 按位移差量定朝向/动作
    OtherPlayerManager.tick(deltaTime);
    // 地图实体 Y 排序：本帧所有位移完成后统一刷一次绘制顺序（位置没变则不重排）
    ActorYSort.flush();
    // 网络诊断层（#767）：每帧驱动（内部 0.5s 节流重写文本；关着时第一行就返回，零开销）
    NetDiagnostics.tick(deltaTime);
    // 自身位置上报（服务端 AI 的目标检测输入 + 互见数据源；通道没连上时是空操作）
    this.reportPosition(deltaTime);
    // 小地图每帧驱动（内部按刷新间隔节流：地图名称/世界坐标文本与角色黑点/怪物红点重绘）
    this.smallMap?.tick();
    // 掉落物自动拾取（角色走到掉落物上即收入背包，用位移后的最新位置判定）
    const rolePosition = this.roleDisplay?.getWorldPosition();
    if (rolePosition) DropManager.autoPickup(rolePosition);
    // 掉落的本地到期兜底 + 保护期到点撤归属标记（#804）：只做这两件事，不画任何倒计时
    DropManager.update();
    // 新手引导（#402）：「先动起来」按**实际走过的距离**判，不看按键 ——
    // 摇杆、方向键、点地面走的都算（这些都是「我在移动」的同一种事实）
    if (rolePosition) {
      if (this.guideLastPosition) {
        GuideStore.notifyMove(Vec3.distance(rolePosition, this.guideLastPosition));
      }
      this.guideLastPosition = rolePosition.clone();
    }
    // 快捷键冷却显示
    this.bottomBar?.updateCooldowns();
    // 背包格子的使用冷却显示（#2037：物品冷却钟驱动置灰 + 倒计时，与技能同一套口径）
    RoleUIManager.updateBagCooldowns();
    // 状态每帧驱动（到期移除 + 身上特效跟随主角）
    StatusManager.tick();
    // 控制状态同步到移动层（#826 第三批）：眩晕 / 麻痹 / 定身期间本地停输入 ——
    // 服务端同时也在丢弃 `pos` 帧，这里是表现层双保险（不加就会出现「本地能走、
    // 服务端不动、解除瞬间被硬拉回」的鬼畜回弹）
    if (this.roleDisplay && isValid(this.roleDisplay)) {
      this.roleDisplay.setControlLocked(StatusManager.isMoveLocked());
    }
    // 悬停详情弹窗每帧驱动（剩余时间/冷却剩余刷新；图标销毁或状态到期时收起）
    HoverTipManager.tick();
    // 怪物信息面板血量刷新（选中怪物期间一直显示，目标失效时自动销毁）
    RoleUIManager.updateMonsterInfo();
    // 选中指示器跟随目标脚下（目标失效时自动销毁）
    RoleUIManager.updateMonsterSelect();
  }

  /**
   * 移动脚步音（#685，口径来自用户：左右键点击地面 = 播放一次，长按持续移动 = 循环播放）
   *
   * 判的是「角色真的在移动」这个事实（手动 + 自动走位都算），不是某个输入事件 ——
   * 鼠标点击、键盘、摇杆、挂机走位都是同一种「我在移动」，声音跟着事实走就不会漏。
   * 单击的短暂移动天然只够播起步的一声；移动持续超过 MOVE_LOOP_AFTER_MS（脚步音
   * 本体长度之后）才接上循环 —— 长按才有循环，单击永远听不到循环接管的接缝。
   *
   * 停止分三种情况（#1631，现象是「挂机被怪打死时脚步音卡住一直响」）：
   * - **死亡：立刻硬停**，一秒都不多留。死人不该有脚步声，而且这是唯一「玩家会盯着看很久」
   *   的静止状态 —— 循环音一旦漏停，听感就是「卡住一直响」；
   * - **站住不动：宽限 MOVE_LOOP_STOP_GRACE_MS 再停**。自动战斗在技能范围内会不停
   *   「停下出手 → 再走」，硬停等于每打一下重启一次循环音（每次重启都要引擎重建一个
   *   `<audio>`，也是「起播还没落地就被停」的来源）；
   * - **兜底**：不管状态机怎么走，只要「没在移动」且循环音还在响，超过宽限就停。
   *   漏掉的停止最多活一个宽限周期，不会留到下次移动。
   *
   * 停止是幂等的（`stopMoveSound` 内部判重），所以每帧调用没有代价。
   */
  private tickMoveSound() {
    const alive = !!this.roleDisplay && !this.roleDisplay.isDead();
    const moving =
      alive && (this.roleDisplay.isManualMoving() || this.roleDisplay.isAutoMoving());
    if (moving) {
      this.moveSoundIdleSince = 0;
      if (!this.moveSoundMoving) {
        // 起步：先单次播一声（单击的移动到这里就结束了，听感就是「点一下响一声」）
        this.moveSoundMoving = true;
        this.moveSoundStartedAt = Date.now();
        // 宽限期内又动起来、循环还挂着：直接续上，不叠起步音也不重开循环
        if (!this.moveLoopRunning || !SoundManager.isLoopPlaying()) {
          this.moveLoopRunning = false;
          void SoundManager.playMove();
        }
        return;
      }
      // 持续移动：起步的一声放完人还没停，接上循环（只接一次，之后每帧都是空转判断）
      if (!this.moveLoopRunning && Date.now() - this.moveSoundStartedAt >= MOVE_LOOP_AFTER_MS) {
        this.moveLoopRunning = true;
        void SoundManager.startLoop("move");
      }
      return;
    }
    // 死亡：立刻停（不走宽限）。起步的一声不掐 —— 那一小段让它自然播完
    if (!alive) {
      this.stopMoveSound();
      return;
    }
    // 站住：起步的一声自己会播完，标记立刻落下来 —— 宽限期内再点一次地面照样有「响一声」，
    // 只有循环音才需要宽限（它一停就要重开，重开要重建 player）
    this.moveSoundMoving = false;
    if (!this.moveLoopRunning && !SoundManager.isLoopPlaying()) {
      this.moveSoundIdleSince = 0;
      return;
    }
    if (this.moveSoundIdleSince === 0) this.moveSoundIdleSince = Date.now();
    if (Date.now() - this.moveSoundIdleSince < MOVE_LOOP_STOP_GRACE_MS) return;
    this.stopMoveSound();
  }

  /** 停脚步音（幂等）：清掉状态机的两个标记并把循环音的循环停掉 */
  private stopMoveSound() {
    this.moveSoundIdleSince = 0;
    const hadState = this.moveSoundMoving || this.moveLoopRunning;
    this.moveSoundMoving = false;
    this.moveLoopRunning = false;
    // 兜底那一支进来时状态可能已经清了、循环却还在响，所以不能只看 hadState
    if (hadState || SoundManager.isLoopPlaying()) SoundManager.stopLoop();
  }

  /**
   * 上报自身位置给服务端（#323 AI 目标检测输入 + #324 玩家互见数据源；内部按 4Hz 再节流一层）。
   * 死亡也照报（hp 会是 0，服务端据此停止追击）——「死了还占着位置」比「位置消失」好处理。
   * 是否在移动按「与上次上报的位置差」判（移动是玩家自己的事，客户端自报；自动战斗走位也算移动）。
   */
  /**
   * 引导「语义位」→ 真实节点（#402）
   *
   * 写死坐标在贴边重排的 HUD 上必然错位，所以 `configs/guide` 里存的是语义位，
   * 由这里换成节点；**取不到就返回 null**（`GuideOverlay` 会退化成只显示气泡），
   * 不该因为某个入口还没建出来就让引导整层不显示。
   */
  private resolveGuideSpot(spot: GuideSpot): Node | null {
    switch (spot) {
      case GUIDE_SPOT.NAV_BAG:
        return this.bottomBar?.navNode("bag") ?? null;
      case GUIDE_SPOT.NAV_SKILL:
        return this.bottomBar?.navNode("skill") ?? null;
      case GUIDE_SPOT.NAV_CHAT:
        return this.bottomBar?.navNode("chat") ?? null;
      case GUIDE_SPOT.SHORTCUT:
        return this.bottomBar?.shortcutNode() ?? null;
      default:
        return null;
    }
  }

  /** 上报节拍——移动中（秒，#1983）：10Hz 与广播同频，远端采样点间隔决定切角幅度 */
  private static readonly REPORT_TICK_MOVING = 0.1;
  /** 上报节拍——站立（秒）：4Hz，转身上报与 AI 目标检测够用 */
  private static readonly REPORT_TICK_IDLE = 0.25;
  /** 上报移动判据的最小差量（px）：两次上报间位移超过它算在移动 */
  private static readonly REPORT_MOVE_EPSILON = 0.5;

  private reportPosition(deltaTime: number) {
    this.positionReportTimer += deltaTime;
    // 节拍自适应（#1983）：上一拍判出移动就用 10Hz——广播 10Hz 增量转发，采样间隔
    // 等于上报间隔，间隔越长远端插值「切角」越远（漂移主因）；站立回落 4Hz 省流量。
    const tick = this.lastReportMoving ? Game.REPORT_TICK_MOVING : Game.REPORT_TICK_IDLE;
    if (this.positionReportTimer < tick) return;
    this.positionReportTimer = 0;
    const role = StorageManager.findOnlineRole();
    const position = this.roleDisplay?.getWorldPosition();
    if (!role || !position) return;
    const moving = this.lastReportedPosition === null ||
      Math.hypot(position.x - this.lastReportedPosition.x, position.y - this.lastReportedPosition.y) > Game.REPORT_MOVE_EPSILON;
    this.lastReportedPosition = { x: position.x, y: position.y };
    this.lastReportMoving = moving;
    // 朝向一并上报（#1978）：方向是上报者声明的意图，别人屏幕上照着播 ——
    // 不再让每个观看者从快照差量各自反推（斜向分量 / 静止瞬间各自猜出不同方向）
    CombatChannel.sendPosition(role.onMap, position.x, position.y, role.hp, moving, this.roleDisplay?.facing ?? "");
  }

  //#region 死亡与复活

  /**
   * 角色死亡检测（每帧校验）：角色血量归零即进入死亡流程——
   * 停自动战斗 → 播死亡动画并锁全部操控（见 RoleDisplay.die）→ 弹出复活选择弹窗
   * 血量归零也可能来自上一次会话的存档（死亡时退出游戏），进图后同样会在这里补上死亡流程
   */
  private checkRoleDeath() {
    const role = StorageManager.findOnlineRole();
    if (!role || role.hp > 0 || !this.roleDisplay || this.roleDisplay.isDead()) return;
    AutoBattle.cancel();
    // 死亡音（#683）：男女各一首，按角色性别取 —— 两个 key 都在管理端可配，
    // 没配 / 停用的那个 `audioConfigOf` 会返回 null，这里不用判
    void SoundManager.play(role.sex === SEX.GRIL ? "role_die_woman" : "role_die_man");
    this.roleDisplay.die();
    this.deathDialog = new DeathDialog({
      onReviveInPlace: () => this.reviveRole(false),
      onReviveSafe: () => this.reviveRole(true),
    });
    LayerManager.addToUILayer(this.deathDialog);
  }

  /**
   * 复活（#596 血蓝收权：满血由服务端落账，本地只负责演出）
   *
   * 先调 `POST /roles/:id/revive` 拿服务端结算的满血值（照搬进本地档并落盘），
   * 成功后才起身 —— 服务端拒绝（20015 未死亡 / 20007 被下线）或网络失败时保持死亡弹窗
   * 可重试，避免「本地起身、服务端还是 0 血」的两边不一致。
   *
   * 按复活方式收尾——原地复活：留在死亡位置直接起身；安全复活：先传送回当前地图的复活点再起身
   * （复活点定位走 GameMap 的 revive 回调，与进图定位同一套换算）。
   */
  private reviveRole(safe: boolean) {
    const role = StorageManager.findOnlineRole();
    if (!role) return;
    void RoleApi.revive(role.id)
      .then((result) => {
        const current = StorageManager.findOnlineRole();
        if (!current) return;
        // 血蓝照搬服务端（上限也可能因等级 / 装备在死亡期间变化而与本地不同）
        current.hp = result.hp;
        current.mp = result.mp;
        if (result.maxHp > 0) current.maxHp = result.maxHp;
        if (result.maxMp > 0) current.maxMp = result.maxMp;
        StorageManager.updateOnlineRole(current);
        RoleUIManager.updateRoleData(current);
        // 安全复活先传送（复活点定位走 GameMap 的 revive 回调，与进图定位同一套换算）
        if (safe) this.gameMap?.revive();
        this.roleDisplay?.revive();
        this.deathDialog?.destroy();
        this.deathDialog = null;
      })
      .catch(() => GameUiHelper.createTip("revive_failed_tip"));
  }

  //#endregion
}
