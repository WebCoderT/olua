import { Label, Node, Prefab } from "cc";
import { Role } from "../../../entities/Role";
import { SkillId } from "../../../types/skill";
import { ShortcutKeys } from "../../../types/role";
import { getCurrentLevelExpRate } from "../../../configs/game-config";
import { getText } from "../../../configs/texts";
import GameUiHelper, { BottomNavButtonConfig } from "../../helpers/GameUiHelper";
import { bottomNavItems } from "../../../configs/bottomNav";
import { bottomBarPrefab } from "../../../configs/hud";
import RoleUIManager from "../../core/RoleUIManager";
import SoundManager from "../../core/SoundManager";
import { blockClickThrough } from "../../utils/input/UiHit";
import RoleInfoDialog from "../dialogs/RoleInfoDialog";
import BagDialog from "../dialogs/BagDialog";
import MallDialog from "../dialogs/MallDialog";
import SkillListDialog from "../dialogs/SkillListDialog";
import ChatDialog from "../dialogs/ChatDialog";
import QuestDialog from "../dialogs/QuestDialog";
import QuestDetailDialog from "../dialogs/QuestDetailDialog";
import PartyDialog from "../dialogs/PartyDialog";
import SocialDialog from "../dialogs/SocialDialog";
import SettingsDialog from "../dialogs/SettingsDialog";
import TitleWardrobeDialog from "../dialogs/TitleWardrobeDialog";
import SoulWardrobeDialog from "../dialogs/SoulWardrobeDialog";
import RankUpgradeDialog from "../dialogs/RankUpgradeDialog";
import RebirthDialog from "../dialogs/RebirthDialog";
import NobleDialog from "../dialogs/NobleDialog";
import FashionDialog from "../dialogs/FashionDialog";
import CardCollectionDialog from "../dialogs/CardCollectionDialog";
import BottomNavButton from "./BottomNavButton";
import RoleExpBarView from "./RoleExpBarView";
import RoleOrbView from "./RoleOrbView";
import ShortcutKeyBar from "./ShortcutKeyBar";
import AutoFightButton from "./AutoFightButton";
import BottomBarView from "./BottomBarView";

/**
 * 「设置」入口的 key（configs/bottomNav.bottomNavItems 里的最后一条）
 *
 * 稿把它单独摆在第二条竖分隔线之后（不在六颗主按钮那一排），所以组装时要把它从
 * 主按钮列表里摘出来、绑到 prefab 的 SettingsButton 锚点实例上（#1361）。
 */
const SETTINGS_KEY = "settings";

/**
 * 底部栏组件（底部 HUD 容器）
 *
 * #1813：底部栏 prefab 已填满 —— 六颗功能按钮 / 十格快捷键 / 经验条 / 血蓝球 /
 * 挂机开关 / 五颗成长入口全部是 prefab 里的嵌套实例（生成器
 * `gen-bottom-bar-prefab.cjs` 是唯一来源）；#1829 起实例直接住在 Game.scene（不再运行时
 * instantiate），本类只负责：
 * 1. 把场景里的 prefab 实例挂到自己下面（几何全在 prefab，门面不再设尺寸 / 挪位置）；
 * 2. 按 `BottomBarView` 的引用把各实例交给对应控制器的**数据接口**（本类自己装配经验条 /
 *    血蓝球 / 成长入口这类「纯转手」子件，只保留有独立生命周期的 AutoFightButton /
 *    BottomNavButton / ShortcutKeyBar 三个控制器，其余薄适配层已并进来）；
 * 3. 持有各功能弹窗（打开入口共用同一实例）。
 */
export default class BottomBar extends Node {
  /** 角色信息弹窗 */
  private roleInfoDialog = new RoleInfoDialog();
  /** 背包弹窗 */
  private bagDialog = new BagDialog();
  /** 商城弹窗 */
  private mallDialog = new MallDialog();
  /** 技能列表弹窗 */
  private skillListDialog = new SkillListDialog();
  /** 聊天弹窗（#395：世界 / 帮会 / 私聊；prefab 由 Game 注入） */
  private chatDialog: ChatDialog;
  /** 任务弹窗（#396：进行中 / 可接，接取与交付都在这里） */
  private questDialog = new QuestDialog();
  /** 任务详情弹窗（#1191：描述 / 进度条 / 奖励 / 交付 NPC；入口是任务追踪栏的「详」） */
  private questDetailDialog = new QuestDetailDialog();
  /** 队伍弹窗（#399：成员 / 邀请 / 退出 / 解散；底部「组队」入口与邀请提示都落到它） */
  private partyDialog = new PartyDialog();
  /**
   * 社交弹窗（稿 13：帮会 / 好友 / 敌人 / 附近 / 黑名单五页签）
   *
   * 稿的「打开：HUD 底栏社交入口」就指这颗「好友」按钮 —— 之前它挂 `comingSoon: true`，
   * 整页只有 NPC 对话能打开（`configs/npcClicks.social`），玩家自己点不到。
   */
  private socialDialog = new SocialDialog();
  /** 设置弹窗（稿 21-settings：选择角色 / 退出登录） */
  private settingsDialog = new SettingsDialog();
  /** 称号总览弹窗（#1406 双槽位：底部成长线入口的正式落点，升级仍在角色信息的称号升级弹窗） */
  private titleDialog = new TitleWardrobeDialog();
  /** 元神总览弹窗（#1406 双槽位：外显改由佩戴槽统一管理，原 WarSoulDialog 勾选框废弃） */
  private warSoulDialog = new SoulWardrobeDialog();
  /** 军阶提升弹窗（底栏成长入口第三颗，直接开 RankUpgradeDialog） */
  private rankUpgradeDialog = new RankUpgradeDialog();
  /** 转生弹窗（#1839 稿 .nav-sub 第三颗；转生口径与门槛见 utils/rebirth 相关链路） */
  private rebirthDialog = new RebirthDialog();
  /** 时装衣柜（#1839 稿 .nav-sub 第四颗） */
  private fashionDialog = new FashionDialog();
  /** 贵族等级弹窗（#1951 设计稿 34，成长入口第五颗） */
  private nobleDialog = new NobleDialog();
  /** 卡片收集弹窗（GrowthEntries 第七颗） */
  private cardCollectionDialog: CardCollectionDialog | null = null;
  /**
   * 入口 key → 按钮实例节点（六颗主按钮，settings 不在内）
   *
   * 记这张表只为一件事：引导要高亮某个入口时按 key 取节点（`navNode()`，见
   * Game.resolveGuideSpot 的 `nav:bag` / `nav:skill`）。
   */
  private navNodes = new Map<string, Node>();
  /** 入口名称的 prefab 烘值（未开发提示只拼它，不再从 configs/bottomNav 读静态中文） */
  private navLabels = new Map<string, string>();
  /** 经验条（缺件时 null：数值不再刷新） */
  private expBar: RoleExpBarView | null = null;
  /** 血量显示（血球 + 血量文字） */
  private hpOrb: RoleOrbView | null = null;
  /** 魔法值显示（魔法球 + 魔法值文字，仅在底部栏显示） */
  private mpOrb: RoleOrbView | null = null;
  /** 技能快捷键栏 */
  private shortcutKeyBar: ShortcutKeyBar | null = null;
  /** 快捷键栏锚点（引导「打怪」那一步指这里） */
  private shortcutAnchor: Node | null = null;
  /** 当前角色 id（卡片收集弹窗拉持有数量用） */
  private roleId: string;

  constructor(role: Role, barNode: Node, chatNode: Node | null, chatRowPrefab: Prefab | null = null, chatPickRowPrefab: Prefab | null = null) {
    super("bottom_bar");
    this.roleId = role.id;
    // 注册弹窗，供数据层刷新：装备穿脱后的槽位/内观（StorageManager 装备变更流程）、背包显示（拾取/使用物品）
    RoleUIManager.registerRoleInfoDialog(this.roleInfoDialog);
    RoleUIManager.registerBagDialog(this.bagDialog);
    // 技能列表（#2129）：拖拽设键后要立刻刷新每行的「快捷键」列 —— 只刷快捷栏图标不够，
    // 那一列读的是 `role.shortcutKeys`，不重建就一直是旧键位（关掉重开才更新）
    RoleUIManager.registerSkillList(this.skillListDialog);
    // 聊天窗的场景实例由 Game 一并注入（#2162：ChatBox.prefab 的常驻实例，ChatDialog 收养）
    this.chatDialog = new ChatDialog(chatNode, chatRowPrefab, chatPickRowPrefab);
    this.cardCollectionDialog = new CardCollectionDialog(this.roleId);
    if (!barNode) {
      console.warn("[bottom-bar] 场景节点未注入：请确认 Game 场景的 bottomBarNode 字段已绑定");
      return;
    }
    // 场景里的 prefab 实例整树挂进来（gen-game-scene.cjs 烘进 Game.scene，#1829）：外观全在 prefab
    barNode.setParent(this);
    const view = barNode.getComponent(BottomBarView);
    if (!view || !view.isComplete()) {
      console.warn("[bottom-bar] prefab 缺 BottomBarView 或零件未绑，底部栏停在骨架");
      return;
    }
    // 子件实例已在 prefab 里摆好位；控制器只对它们传数据 / 绑事件（添加顺序即绘制层级）
    // 入口清单算一次：六颗主按钮走批量绑定，设置那颗（#1361 独立摆在第二条竖分隔线之后）单独绑
    const navItems = this.bottomNavBarButtons;
    this.bindNavButtons(navItems.filter((item) => item.key !== SETTINGS_KEY), view.navButtons);
    const settingsItem = navItems.find((item) => item.key === SETTINGS_KEY);
    if (settingsItem && view.settingsButton) {
      new BottomNavButton(view.settingsButton, settingsItem);
    }
    this.expBar = this.bindExpBar(view.expBar!);
    this.hpOrb = this.bindOrb(view.hpOrb!, "role_orb_hp_caption", "[bottom-bar] 血球");
    this.mpOrb = this.bindOrb(view.mpOrb!, "role_orb_mp_caption", "[bottom-bar] 蓝球");
    this.shortcutKeyBar = new ShortcutKeyBar(view.shortcutSlots, role);
    this.shortcutAnchor = view.shortcutBar;
    // 自动挂机开关（图标随挂机状态切换，状态由 AutoBattle 回调同步；清理自挂 NODE_DESTROYED）
    new AutoFightButton(view.autoFight!);
    // 成长线入口（#1387 → #1839 稿 .nav-sub + 军阶，共六颗）：称号 / 元神 / 军阶 / 转生 / 时装 / 贵族各接对应弹窗
    // 键序 = prefab 里 growthEntries 的节点顺序（bindGrowthEntries 按对象键序取节点，中栏军阶插在元神之后）
    // 贵族等级弹窗（#1951 设计稿 34）：底部「前往商城」复用本类 openMall 同一条路
    this.nobleDialog.setGoMallHandler(() => this.openMall());
    if (view.growthEntries.length) {
      this.bindGrowthEntries(view.growthEntries, {
        title: () => this.titleDialog.open(),
        soul: () => this.warSoulDialog.open(),
        rank: () => this.rankUpgradeDialog.open(),
        rebirth: () => this.rebirthDialog.open(),
        fashion: () => this.fashionDialog.open(),
        noble: () => this.nobleDialog.open(),
        cards: () => this.cardCollectionDialog?.open(),
      });
    }
  }

  /**
   * 六颗主按钮：prefab 实例按入口顺序套上点击 / 快捷键绑定，并把 key → 节点记进表
   * （引导高亮按 key 取，见 `navNode()`；缺实例只告警，不让整块 HUD 停在骨架）
   */
  private bindNavButtons(items: BottomNavButtonConfig[], nodes: Node[]) {
    items.forEach((item, i) => {
      const node = nodes[i];
      if (!node) {
        console.warn(`[bottom-bar] prefab 缺按钮实例: bottom_nav_${item.key}`);
        return;
      }
      this.navNodes.set(item.key, node);
      this.navLabels.set(item.key, node.getChildByName(bottomBarPrefab.nodes.navLabel)?.getComponent(Label)?.string ?? item.key);
      new BottomNavButton(node, item);
    });
  }

  /**
   * 成长线入口（稿 04-hud `.nav-sub` 六颗，含军阶）：kind 与文字都烘在 prefab（真相源 = prefab 序列化，
   * #1911 起运行时不再覆写），这里只按 handlers 键序绑事件与鼠标通道 ——
   * 键序 = 生成器 GROWTH_ENTRIES 快照 = 本方法字面量键序，缺回调只告警不让整块 HUD 崩（#1357）。
   */
  private bindGrowthEntries(nodes: Node[], handlers: Record<string, () => void>) {
    Object.keys(handlers).forEach((key, i) => {
      const btn = nodes[i];
      if (!btn) {
        console.warn(`[bottom-bar] prefab 缺成长入口实例: growth_entry_${key}`);
        return;
      }
      // 鼠标通道登记（点击不穿透到世界）+ 点击音 + 回调
      blockClickThrough(btn);
      SoundManager.bindClick(btn);
      btn.on(Node.EventType.TOUCH_END, handlers[key], this);
    });
  }

  /** 经验条：取 prefab 实例上的视图组件（缺件只告警，数值不再刷新） */
  private bindExpBar(node: Node): RoleExpBarView | null {
    const view = node.getComponent(RoleExpBarView);
    if (view && view.isComplete()) return view;
    console.warn("[bottom-bar] 经验条缺 RoleExpBarView 或零件未绑，数值不再刷新");
    return null;
  }

  /**
   * 血球 / 蓝球：同一份 RoleOrb.prefab 两处用，球体两张图已烘进 prefab（#2201）
   *
   * 这里只把小标题文案交给视图（文案是数据）；液面颜色 / 几何全归 prefab，门面不再碰。
   */
  private bindOrb(node: Node, captionKey: string, warnName: string): RoleOrbView | null {
    const view = node.getComponent(RoleOrbView);
    if (view && view.isComplete()) {
      view.setCaption(getText(captionKey));
      return view;
    }
    console.warn(`${warnName}：实例缺 RoleOrbView 或零件未绑，数值不再刷新`);
    return null;
  }

  /**
   * 底部功能入口（数据见 configs/bottomNav.bottomNavItems）
   * 这里只补「点击做什么」——回调是代码不是配置，按入口 key 关联
   *
   * 还没做的入口（`comingSoon`）与漏接回调的入口都给一句「正在开发中」的飘字：
   * 静默无反应最糟，玩家会以为 UI 坏了（#485）。底栏入口不分等级，没有「N 级开放」的拦截。
   */
  private get bottomNavBarButtons(): BottomNavButtonConfig[] {
    const handlers: Record<string, () => void> = {
      role: () => this.roleInfoDialog.open(),
      bag: () => this.bagDialog.open(),
      group: () => this.partyDialog.open(),
      friend: () => this.socialDialog.open(),
      mall: () => this.mallDialog.open(),
      skill: () => this.skillListDialog.open(),
      settings: () => this.settingsDialog.open(),
    };
    return bottomNavItems.map((item) => {
      const comingSoon = () => this.comingSoonTip(this.navLabels.get(item.key) ?? item.key);
      return { ...item, onClick: item.comingSoon ? comingSoon : (handlers[item.key] ?? comingSoon) };
    });
  }

  /** 还没做的入口统一飘「正在开发中」（#485：静默无反应最糟，玩家会以为 UI 坏了） */
  private comingSoonTip(feature: string) {
    GameUiHelper.createTip("feature_coming_soon", { feature });
  }

  /** 每帧刷新快捷键冷却显示（由组合根驱动） */
  updateCooldowns() {
    this.shortcutKeyBar?.updateCooldowns();
  }

  /** 打开任务面板（任务追踪栏点一下就走这里，见 Game 里的 QuestTracker 接线） */
  openQuests() {
    this.questDialog.open();
  }

  /** 打开商城（#1947：/ 快捷键走这里，与底栏商城入口同一条路） */
  openMall() {
    this.mallDialog.open();
  }

  /** 打开任务详情弹窗（#1191：任务追踪栏标题行的「详」走这里） */
  openQuestDetail() {
    this.questDetailDialog.open();
  }

  /**
   * 开/关聊天小窗（#469：常驻左下角）
   * @param auto true = 只开不关且不推进引导（进游戏自动弹出用）；false = 玩家点入口/Enter 的开关
   */
  openChatBox(auto = false) {
    // BottomBar 是 Node 子类，场景销毁后 Cocos _destruct 会把构造器赋值的字段置 null；
    // 销毁期残余回调（#1188）走到这里时 chatDialog 可能已是 null，直接 no-op 不崩
    if (!this.chatDialog) return;
    this.chatDialog.open(auto);
  }


  /** 打开队伍面板（收到组队邀请时 Game 也会走这里，让玩家直接看到「同意 / 拒绝」） */
  openParty() {
    this.partyDialog.open();
  }

  /** 打开设置弹窗（#1412：ESC 无弹窗可关时的兜底落点；与点击「设置」入口共用同一实例） */
  openSettings() {
    this.settingsDialog.open();
  }

  /** 队伍面板是否开着（邀请提示据此决定是顶到面板上还是只飘一句） */
  isPartyOpen(): boolean {
    return this.partyDialog.isOpen();
  }

  /** 按入口 key 取底部按钮（引导高亮用；`bag` / `skill` 见 configs/bottomNav） */
  navNode(key: string): Node | null {
    // 场景销毁后 Cocos _destruct 会把构造器赋值的字段置 null（同 openChatBox），这里直接判空
    return this.navNodes?.get(key) ?? null;
  }

  /** 技能快捷键栏节点（引导「打怪」那一步指这里 —— 怪会跑，画个洞没意义） */
  shortcutNode(): Node | null {
    return this.shortcutAnchor;
  }

  /** 更新指定快捷键槽的图标与绑定技能 */
  updateShortcutIcon(key: ShortcutKeys, icon?: string, onClick?: Function, skillId?: SkillId) {
    this.shortcutKeyBar?.updateSlotIcon(key, icon, onClick, skillId);
  }

  /** 数据变更后刷新血量、魔法值与经验显示 */
  update(role: Role) {
    if (role.id !== this.roleId) {
      this.roleId = role.id;
      this.cardCollectionDialog = new CardCollectionDialog(this.roleId);
    }
    this.hpOrb?.setValues(`${role.hp} / ${role.maxHp}`, role.hp / role.maxHp);
    this.mpOrb?.setValues(`${role.mp} / ${role.maxMp}`, role.mp / role.maxMp);
    this.expBar?.setValues(role.level, getCurrentLevelExpRate(role.level, role.exp));
  }
}
