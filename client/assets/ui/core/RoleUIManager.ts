import { EQUIPMENT_TYPE } from "../../types/good";
import { Role } from "../../entities/Role";
import type { Node } from "cc";
import type { SkillId } from "../../types/skill";
import type { StatusBadge } from "../../types/status";
import AutoBagService from "./storage/auto-bag-service";

interface RoleInfoBarView {
  updateRole: (role: Role) => void;
}

interface BottomBarView {
  update: (role: Role) => void;
  updateShortcutIcon: (key: number, icon?: string, onClick?: Function, skillId?: SkillId) => void;
}

/** 角色外观视图（主角换装刷新 + 头顶信息栏血量实时刷新 + 战魂/称号外显） */
interface RoleDisplayView {
  /** 主角节点（经验飘字等展示需要它的世界坐标） */
  readonly node: Node;
  updateOutShow: (role: Role) => void;
  updateHead: (role: Role) => void;
  updateSoulShow: () => void;
  updateTitleShow: () => void;
}

/** 角色信息弹窗视图（装备变更后刷新内观与属性） */
interface RoleInfoDialogView {
  updateDialog: (equipmentType: EQUIPMENT_TYPE) => void;
  /** 属性列表单独刷新（#541：roleUpdate 权威快照到达时；弹窗没打开是 no-op） */
  updateAttributes: () => void;
}

/** 背包弹窗视图（物品变更后刷新背包显示；冷却倒计时每帧刷新） */
interface BagDialogView {
  refresh: () => void;
  /** 每帧刷新格子的冷却显示（#2037，Game.update 驱动；弹窗没打开是 no-op） */
  updateCooldowns: () => void;
}

/** 仓库弹窗视图（#1410：物品变更后刷新仓库显示；BagDialog 靠 isOpen 判定「仓库开着 → 右键改存入」） */
interface WarehouseDialogView {
  refresh: () => void;
  /** 仓库弹窗是否开着（引用 + isValid + active 三件套，与弹窗开关范式同一口径） */
  isOpen: () => boolean;
}

/** 状态图标条视图（状态增删后重建图标；实现在 ui/components/hud/StatusIconBar） */
interface StatusIconView {
  updateStatuses: (badges: StatusBadge[]) => void;
}

/**
 * 技能列表视图（设键后即时刷新每行的「快捷键」列，#2129）
 *
 * `refresh` 直接走弹窗自己的 rebuild：列表没打开 / 节点已销毁时内部就是 no-op，
 * 不需要调用方判开没开。
 */
interface SkillListView {
  refresh: () => void;
}

/** 怪物信息面板视图（选中怪物时展示血量/名称/头像/技能） */
interface MonsterInfoView {
  /** 面板节点是否仍存活 */
  isValidNode: () => boolean;
  /** 切换展示的怪物 */
  select: (target: Node) => void;
  /** 每帧刷新，返回 false 表示选中目标已失效（面板将被销毁） */
  update: () => boolean;
  /** 销毁面板节点 */
  destroy: () => void;
}

/** 怪物信息面板创建器（由组合根注入，面板按需动态创建） */
/**
 * 怪物信息面板工厂
 *
 * 返回 `null` = 「这个目标没有信息面板」（#2119：玩家目标只有脚下光圈，没有怪物数值面板）——
 * 工厂是组合根接的，判据也归它（它才知道谁是怪、谁是人）。
 */
type MonsterInfoFactory = (target: Node) => MonsterInfoView | null;

/** 选中指示器视图（选中怪物脚下循环播放的光圈，随选中切换目标） */
interface MonsterSelectView {
  /** 指示器节点是否仍存活 */
  isValidNode: () => boolean;
  /** 切换跟随的怪物 */
  select: (target: Node) => void;
  /** 每帧跟随，返回 false 表示选中目标已失效（指示器将被销毁） */
  update: () => boolean;
  /** 销毁指示器节点 */
  destroy: () => void;
}

/** 选中指示器创建器（由组合根注入，选中怪物时才真正创建） */
type MonsterSelectFactory = (target: Node) => MonsterSelectView;

/**
 * 角色UI管理器
 * 统一注册与刷新角色相关视图（信息栏、底部栏、主角外观、角色信息弹窗），
 * 并管理怪物信息面板的动态创建与销毁，避免数据层与视图层直接互相引用
 */
export default class RoleUIManager {
  private static roleInfoBar: RoleInfoBarView | null = null;
  private static bottomBar: BottomBarView | null = null;
  private static roleDisplay: RoleDisplayView | null = null;
  private static roleInfoDialog: RoleInfoDialogView | null = null;
  private static bagDialog: BagDialogView | null = null;
  /** 仓库弹窗视图（#1410；由 WarehouseDialog.open() 自注册 —— 它的实例由 NPC 点击按需创建） */
  private static warehouseDialog: WarehouseDialogView | null = null;
  /** 状态图标条视图 */
  private static statusIconBar: StatusIconView | null = null;
  /** 技能列表视图（设键后刷新「快捷键」列，#2129；由持有弹窗实例的 BottomBar 注册） */
  private static skillList: SkillListView | null = null;
  /** 当前存活的怪物信息面板（未选中怪物时为 null） */
  private static monsterInfo: MonsterInfoView | null = null;
  private static monsterInfoFactory: MonsterInfoFactory | null = null;
  /** 当前存活的选中指示器（未选中怪物时为 null），与怪物信息面板同一套生命周期 */
  private static monsterSelect: MonsterSelectView | null = null;
  private static monsterSelectFactory: MonsterSelectFactory | null = null;
  /**
   * 角色数据变更观察者（#1972）：打开中的弹窗（贵族这类按现算数据渲染的窗）订阅它做实时刷新
   *
   * `updateRoleData` 是「角色数据变了要刷 UI」的单一汇合点（ui-bridge），观察者在这里分发
   * 就不用每张弹窗自己去挂事件总线；回调在弹窗关闭时退订（返回退订函数），弹窗销毁前不重入。
   */
  private static roleObservers = new Set<(role: Role) => void>();

  /** 注册角色信息栏视图 */
  static registerRoleInfoBar(view: RoleInfoBarView) {
    this.roleInfoBar = view;
  }

  /** 注册底部栏视图 */
  static registerBottomBar(view: BottomBarView) {
    this.bottomBar = view;
  }

  /** 注册技能列表视图（#2129：设键后刷新「快捷键」列，未打开时 refresh 自身 no-op） */
  static registerSkillList(view: SkillListView) {
    this.skillList = view;
  }

  /** 注册主角视图（外观刷新） */
  static registerRoleDisplay(view: RoleDisplayView) {
    this.roleDisplay = view;
  }

  /** 主角节点（经验飘字等展示需要挂在主角世界坐标上）；主角尚未创建时为 null */
  static getRoleDisplayNode(): Node | null {
    return this.roleDisplay?.node ?? null;
  }

  /** 注册角色信息弹窗视图（由持有弹窗实例的 BottomBar 注册） */
  static registerRoleInfoDialog(view: RoleInfoDialogView) {
    this.roleInfoDialog = view;
  }

  /** 注册背包弹窗视图（由持有弹窗实例的 BottomBar 注册） */
  static registerBagDialog(view: BagDialogView) {
    this.bagDialog = view;
  }

  /** 注册仓库弹窗视图（#1410；WarehouseDialog.open() 自注册，后开者覆盖旧引用） */
  static registerWarehouseDialog(view: WarehouseDialogView) {
    this.warehouseDialog = view;
  }

  /** 仓库弹窗是否开着（#1410：BagDialog 右键分流用 —— 开着时背包右键 = 存入，不再穿戴） */
  static isWarehouseDialogOpen(): boolean {
    return this.warehouseDialog?.isOpen() ?? false;
  }

  /** 仓库内容变更后刷新仓库显示（存入/取出/整理后调用；弹窗未打开时忽略） */
  static refreshWarehouse() {
    this.warehouseDialog?.refresh();
  }

  /** 注册状态图标条视图（由 RoleInfoBar 注册，状态增删后重建图标） */
  static registerStatusIconBar(view: StatusIconView) {
    this.statusIconBar = view;
  }

  /** 状态增删后刷新状态图标条（由 StatusManager 调用，徽标列表为其数据来源） */
  static updateStatuses(badges: StatusBadge[]) {
    this.statusIconBar?.updateStatuses(badges);
  }

  /** 物品变更后刷新背包显示（弹窗未打开时忽略），并触发自动使用 / 自动穿戴 */
  static refreshBag() {
    this.bagDialog?.refresh();
    // 自动使用 / 自动穿戴的统一触发点（#1278）：拾取/购买/邮件/整理/回收……
    // 所有背包变化都汇聚到 refreshBag，自动化挂在这里就一处管全部；
    // fire-and-forget：自动化内部有自己的重入闸，还会改背包再走回这里
    AutoBagService.onBagChanged();
  }

  /** 每帧刷新背包格子的使用冷却显示（#2037，Game.update 驱动；弹窗未打开时忽略） */
  static updateBagCooldowns() {
    this.bagDialog?.updateCooldowns();
  }

  /** scheduleBagRefresh 的在途闸（#1385）：闸在时再来的合并请求直接忽略 */
  private static bagRefreshScheduled = false;

  /**
   * 背包刷新合帧（#1385）：同一拍多条背包变化只重建一次背包 UI
   *
   * 全屏自动拾取（#1380）开启后，怪物死亡的一两百毫秒内会涌进几十条 `picked` 应答，
   * 逐条 `refreshBag()` 就是几十次背包弹窗全量重建挤在同一拍 —— 客户端侧的卡顿放大器。
   * 这里把「什么时候刷」与「改了什么」解耦：数据照旧同步落账（revision / 格子即时生效，
   * 不等这一拍），只有 UI 重建合并到下一个宏任务执行一次。pending 闸先复位再刷：
   * 刷新途中又来的变化能排上下一拍，不丢。
   */
  static scheduleBagRefresh(): void {
    if (RoleUIManager.bagRefreshScheduled) return;
    RoleUIManager.bagRefreshScheduled = true;
    setTimeout(() => {
      RoleUIManager.bagRefreshScheduled = false;
      this.refreshBag();
    }, 0);
  }

  /** 设置怪物信息面板创建器（由组合根注入，选中怪物时才真正创建面板） */
  static setMonsterInfoFactory(factory: MonsterInfoFactory) {
    this.monsterInfoFactory = factory;
  }

  /** 设置选中指示器创建器（由组合根注入，选中怪物时才真正创建） */
  static setMonsterSelectFactory(factory: MonsterSelectFactory) {
    this.monsterSelectFactory = factory;
  }

  /**
   * 选中怪物（null 表示取消选中）：动态创建/销毁怪物信息面板与脚下选中光圈
   * 面板与光圈各自独立维护：存活的复用（只切目标，不重建特效），失效/缺失的单独重建。
   * **绝不能用「面板在 → 光圈一定在」的前提一次性重建两个视图**：怪物死亡当帧面板会因数据消失先销毁、
   * 光圈要等节点真正销毁才失效，这一帧的空档里若恰好有新目标接管选中，
   * 旧光圈节点会连同引用一起被丢弃——既不再被更新也不再被销毁，在场上永久残留（就是「怪物死亡后光圈还在」）
   */
  static selectMonster(target: Node | null) {
    // 取消选中：销毁面板与指示器
    if (!target) {
      this.destroyMonsterInfo();
      this.destroyMonsterSelect();
      return;
    }
    // 面板：存活则切换展示目标，否则先销毁残留引用再新建
    if (this.monsterInfo && this.monsterInfo.isValidNode()) {
      this.monsterInfo.select(target);
    } else {
      this.destroyMonsterInfo();
      this.monsterInfo = this.monsterInfoFactory ? this.monsterInfoFactory(target) : null;
    }
    // 光圈：同上，两个视图互不依赖
    if (this.monsterSelect && this.monsterSelect.isValidNode()) {
      this.monsterSelect.select(target);
    } else {
      this.destroyMonsterSelect();
      this.monsterSelect = this.monsterSelectFactory ? this.monsterSelectFactory(target) : null;
    }
  }

  /** 每帧刷新怪物信息面板（目标已死亡/移除则销毁面板） */
  static updateMonsterInfo() {
    const view = this.monsterInfo;
    if (!view) return;
    if (!view.isValidNode() || !view.update()) this.destroyMonsterInfo();
  }

  /** 每帧驱动选中指示器（跟随目标脚下；目标已死亡/移除则销毁指示器） */
  static updateMonsterSelect() {
    const view = this.monsterSelect;
    if (!view) return;
    if (!view.isValidNode() || !view.update()) this.destroyMonsterSelect();
  }

  /** 销毁怪物信息面板并释放引用（取消选中、目标失效、场景卸载时调用） */
  static destroyMonsterInfo() {
    const view = this.monsterInfo;
    this.monsterInfo = null;
    if (view && view.isValidNode()) view.destroy();
  }

  /** 销毁选中指示器并释放引用（取消选中、目标失效、场景卸载时调用） */
  static destroyMonsterSelect() {
    const view = this.monsterSelect;
    this.monsterSelect = null;
    if (view && view.isValidNode()) view.destroy();
  }

  /** 清空全部视图引用（场景卸载时由组合根调用，避免跨场景残留已销毁节点） */
  static clearViews() {
    this.destroyMonsterInfo();
    this.destroyMonsterSelect();
    this.roleInfoBar = null;
    this.bottomBar = null;
    this.skillList = null;
    this.roleDisplay = null;
    this.roleInfoDialog = null;
    this.bagDialog = null;
    this.statusIconBar = null;
  }

  /** 角色数据变更后统一刷新视图 */
  static updateRoleData(role: Role) {
    this.roleInfoBar?.updateRole(role);
    this.bottomBar?.update(role);
    // 头顶信息栏血量实时刷新（与血球同一时机，覆盖怪物普攻/药品/复活等全部变更来源）
    this.roleDisplay?.updateHead(role);
    // 打开中的订阅弹窗（#1972）：贵族弹窗按现算数据渲染，红包用完这里就是它的实时刷新拍
    for (const observer of this.roleObservers) observer(role);
  }

  /**
   * 订阅角色数据变更（#1972），返回退订函数（弹窗关闭 / 销毁时调用）
   *
   * 回调里弹窗自己负责 `isValid` 防护 —— 分发不会等订阅者，销毁时序由退订保证。
   */
  static onRoleDataChange(observer: (role: Role) => void): () => void {
    this.roleObservers.add(observer);
    return () => this.roleObservers.delete(observer);
  }

  /** 更新快捷键图标 */
  static updateShortcutIcon(key: number, icon?: string, onClick?: Function, skillId?: SkillId) {
    this.bottomBar?.updateShortcutIcon(key, icon, onClick, skillId);
  }

  /**
   * 设键成功后刷新技能列表的「快捷键」列（#2129）
   *
   * 列表行显示的是「该技能绑在哪个键」，与快捷栏图标同一条设键结果 —— 只刷快捷栏不刷列表，
   * 拖完那一行还写着旧键位（或不写），得关掉重开才对。
   */
  static refreshSkillList() {
    this.skillList?.refresh();
  }

  /** 装备变更后刷新主角外观 */
  static updateRoleOutShow(role: Role) {
    this.roleDisplay?.updateOutShow(role);
  }

  /** 战魂外显开关/等级变化后刷新主角右上角的战魂动画（按角色数据重建，未勾选即摘除） */
  static updateSoulShow() {
    this.roleDisplay?.updateSoulShow();
  }

  /** 称号等级变化后刷新主角头顶的名牌动画（按角色数据重建，未激活即摘除） */
  static updateTitleShow() {
    this.roleDisplay?.updateTitleShow();
  }

  /** 装备变更后刷新角色信息弹窗内观 */
  static updateEquipmentDialog(equipmentType: EQUIPMENT_TYPE) {
    this.roleInfoDialog?.updateDialog(equipmentType);
  }

  /** 角色属性面板的属性列表刷新（#541：roleUpdate 权威快照到达时；弹窗没打开是 no-op） */
  static refreshRoleAttributes() {
    this.roleInfoDialog?.updateAttributes();
  }
}
