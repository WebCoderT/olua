import { Role } from "../../../entities/Role";
import { RoleApi } from "../../utils/net/Api";
import GameUiHelper from "../../helpers/GameUiHelper";
import { nextRankUpgrade, nextSoulUpgrade, nextTitleUpgrade } from "../../../configs/game-config";
import { withRevision } from "./with-revision";
import RoleUIManager from "../RoleUIManager";
import RoleCache from "./role-cache";
import { updateRoleUi } from "./ui-bridge";
import { missingCostItems } from "../../helpers/parts/cost-parts";

/**
 * 三条成长线（称号 #248 / 战魂 #249 / 军衔 #250）的升级入口（#1115 批次 6 自 StorageManager 拆出）。
 * 扣费与阶位推进都在服务端；本地预检只做即时 UX。
 */
export default class GrowthService {

  /**
   * 三条成长线（称号 #248 / 战魂 #249 / 军衔 #250）共用的服务端升级流程
   *
   * **扣费与阶位推进都在服务端**（role.growthUpgrade）：客户端只报「哪条线、升到哪阶」，
   * 服务端按库里的成长链算下一阶并校验目标一致，扣绑定元宝后原子推进。
   * 本地预检（上一层的 max / 绑定元宝不足提示）只做即时 UX —— 服务端结果才是权威，
   * 预检放行但服务端拒绝时（成长链被运营改过、后台并发改动），服务端的提示会经
   * 请求层的失败出口弹给玩家。
   *
   * 成功后以服务端返回为准刷新本地存档（bindGold / 阶位 / revision），再走既有的
   * 属性重算 → 落盘 → UI 刷新链路（这次 updateOnlineRole 的防抖推回 revision 与
   * 服务端一致，不会撞乐观锁；推的是同一份已推进的状态，幂等）。
   */
  private static async upgradeGrowthOnServer(
    role: Role,
    kind: "title" | "soul" | "rank",
    nextLevel: string | number,
    tipKey: string,
  ): Promise<boolean> {
    const result = await withRevision(role, (revision) =>
      RoleApi.growthUpgrade(role.id, { kind, targetLevel: String(nextLevel), revision }),
    );
    if (!result) return false; // 失败提示已由请求层弹过（非 silent 请求）
    const data = result.data as Record<string, unknown>;
    // 军衔 / 称号 / 战魂升级都按后台配置扣道具（#2377 / #2379）：回执里的背包与账本都是扣减后的权威值。
    // **先写完全部本地状态（账本 / 背包 / 阶位 / 双槽位），再统一刷 UI** ——
    // 之前把 refreshBag 夹在背包与阶位之间：UI 那一步出任何异常都会让后面的阶位赋值、
    // 落盘推送与弹窗刷新整段跳过，表现成「服务端已晋升、界面/背包没跟」的半截状态
    role.bindGold = Number(data.bindGold ?? role.bindGold);
    const bagChanged = Array.isArray(data.bag) && JSON.stringify(data.bag) !== JSON.stringify(role.bag);
    if (Array.isArray(data.bag)) role.bag = data.bag as typeof role.bag;
    if (kind === "title") role.title = typeof data.title === "string" ? data.title : String(nextLevel);
    else if (kind === "soul") role.soulOfWar = Number(data.soulOfWar ?? nextLevel);
    else role.rank = Number(data.rank ?? nextLevel);
    // 双槽位照搬（#1406）：升级会带动「从未手动切换」的佩戴/生效槽跟随到新阶 ——
    // 不抄的话外显刷新（升级弹窗紧接着 updateTitleShow / updateSoulShow）读到的还是旧档，
    // 头顶名牌要等 roleUpdate 帧才换新，闪一下旧的再弹回来
    if (typeof data.titleWorn === "string") role.titleWorn = data.titleWorn;
    if (typeof data.titleEffective === "string") role.titleEffective = data.titleEffective;
    if (typeof data.soulWorn === "number") role.soulWorn = data.soulWorn;
    if (typeof data.soulEffective === "number") role.soulEffective = data.soulEffective;
    // revision 已由 withRevision 壳对齐（下一次落盘不会撞乐观锁）
    // 属性与战斗力不再本地重算（#541 服务端权威）：升级接口已成功 = 服务端在线，
    // 权威值正由 roleUpdate 帧在路上（服务端已重算落库，轮询下一个节拍就推）
    RoleCache.updateOnlineRole(role);
    updateRoleUi(role);
    // 背包真变了才刷界面（军衔扣道具时）：扣完的背包已整份覆盖进本地档，
    // 开着背包弹窗就立刻重建格子，弹窗材料槽 / 缺口提示再读也是扣后的数量
    if (bagChanged) RoleUIManager.refreshBag();
    GameUiHelper.createTip(tipKey, { level: result.gainedLevel, label: result.gainedLabel });
    return true;
  }

  /**
   * 转生（#1781 / #2073）：用**累计等级**换一档属性
   *
   * 规则都在服务端（`RolesService.rebirth`），这里只做三件事：
   * 1. 本地预检（没有下一转 / 累计等级不够）—— 只为即时 UX，放行了也以服务端为准；
   * 2. 报修订号，拿回执；
   * 3. 把回执里的等级 / 经验 / 转生次数 / 累计等级，以及**被服务端扣掉的背包与绑定元宝**、
   *    按新累计等级重算的六项攻防照搬进本地档并刷 UI（背包弹窗与材料缺口提示一起跟上）。
   *
   * 为什么必须抄 `bag` / `bindGold`：转生会按后台配置扣掉材料与转生费用（#2368），
   * 这两项是服务端独占字段（见 `role-authority`），本地不推算也不该留着扣之前的数量 ——
   * 不抄的话，背包界面还显示被扣掉的道具，转生弹窗切到下一转时缺口提示里的「有 N」
   * 也按旧背包算（要等重登才对齐）。与商城购买 / 背包操作同一收尾：整份覆盖 + 刷背包。
   *
   * **不本地推算属性**：属性按累计等级取等级曲线，口径在服务端；
   * 客户端算一遍就是第二个真相。回执里 `data` 已带重算后的属性与血蓝上限，照搬即可，
   * 下一次 `roleUpdate` 帧再下发同值（幂等）。
   */
  static async rebirth(): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    const next = role.nextRebirth;
    if (!next) {
      GameUiHelper.createTip("rebirth_closed_tip");
      return false;
    }
    if (role.totalLevel < next.levelNeed) {
      GameUiHelper.createTip("rebirth_level_tip", { gap: next.levelNeed - role.totalLevel, need: next.levelNeed });
      return false;
    }
    const result = await withRevision(role, (revision) => RoleApi.rebirth(role.id, { revision }));
    if (!result) return false; // 失败提示已由请求层弹过（非 silent 请求）
    // `result` 是回执 DTO（等级三段 + 索引列），`result.data` 才是角色存档本身
    const data = (result.data ?? {}) as Record<string, unknown>;
    // 等级读 **DTO 顶层**：`roles.level` 是唯一权威，存档里的 level 与它同步但以列为准
    if (typeof result.level === "number") role.level = result.level;
    if (typeof result.reborn === "number") role.reborn = result.reborn;
    if (typeof result.totalLevel === "number") role.totalLevel = result.totalLevel;
    role.nextRebirth = result.nextRebirth ?? null;
    if (typeof data.exp === "number") role.exp = data.exp;
    // 背包与绑定元宝是服务端独占字段：转生按管理端配置扣掉道具与费用后，回执整份覆盖
    const bagChanged = Array.isArray(data.bag);
    if (bagChanged) role.bag = data.bag as typeof role.bag;
    if (typeof data.bindGold === "number") role.bindGold = data.bindGold;
    // 服务端转生后按升级惯例补满血蓝：照搬，别让血条停在旧上限
    if (typeof data.maxHp === "number") role.maxHp = data.maxHp;
    if (typeof data.maxMp === "number") role.maxMp = data.maxMp;
    if (typeof data.hpRecover === "number") role.hpRecover = data.hpRecover;
    // 六项攻防由服务端按累计等级重算（#2073 后 1 转 1 级 = 累计 61 级属性）：
    // 回执带的是转生后的值，照搬免得面板 / 战力在下一次 roleUpdate 帧前停在旧档
    (["physicalAttack", "magicAttack", "taoistAttack", "physicalDefense", "magicDefense", "taoistDefense"] as const).forEach((key) => {
      const value = data[key];
      if (Array.isArray(value) && value.length >= 2) role[key] = [Number(value[0]) || 0, Number(value[1]) || 0];
    });
    // combat 不再随应答下发（2026-12-15）：客户端本地自算，不照搬
    if (typeof data.hp === "number") role.hp = data.hp;
    if (typeof data.mp === "number") role.mp = data.mp;
    // revision 已由 withRevision 壳对齐（下一次落盘不会撞乐观锁）
    RoleCache.updateOnlineRole(role);
    updateRoleUi(role);
    // 与商城购买 / 背包操作同一收尾：updateRoleUi 不刷背包弹窗，开着时少这一拍就还显示扣之前的东西
    if (bagChanged) RoleUIManager.refreshBag();
    // 等级回到 1 级、属性按累计等级重算：属性面板与角色信息弹窗都要立刻跟上
    RoleUIManager.refreshRoleAttributes();
    GameUiHelper.createTip("rebirth_done_tip", { label: next.label, level: role.level, total: role.totalLevel });
    return true;
  }

  /**
   * 战魂升级（当前在线角色）：扣费与推进在服务端
   *
   * 「下一阶」按管理端配的成长链取（`nextSoulUpgrade`），不是 `soulOfWar + 1` ——
   * 运营可拖动排序，阶号与链序解耦。预检只做即时 UX，服务端结果才是权威。
   * @returns 是否升级成功（失败原因已用浮动提示告知）
   */
  static async upgradeSoul(): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    const step = nextSoulUpgrade(role.soulOfWar);
    if (step.kind === "maxed") {
      GameUiHelper.createTip("soul_max_tip");
      return false;
    }
    if (step.kind === "closed") {
      GameUiHelper.createTip("soul_growth_closed_tip");
      return false;
    }
    if (step.kind === "locked") {
      GameUiHelper.createTip("soul_chain_locked_tip");
      return false;
    }
    const next = step.config;
    if (role.bindGold < next.bindGold) {
      GameUiHelper.createTip("soul_bind_gold_tip", { need: next.bindGold });
      return false;
    }
    // 所需物品道具（#2379，与军衔/转生同口径）：服务端会原子扣减，本地只做即时提示
    const missing = missingCostItems(next.costs ?? [], role);
    if (missing.length > 0) {
      GameUiHelper.createTip("rebirth_cost_shortage", missing[0]);
      return false;
    }
    return GrowthService.upgradeGrowthOnServer(role, "soul", next.level, "soul_upgrade_tip");
  }

  /**
   * 称号升级/解锁（当前在线角色）：扣费与推进在服务端
   *
   * 「下一级」按管理端配的成长链取（`nextTitleUpgrade`）—— 称号链**只含运营放出的等级**
   * （`acquire_channel = upgrade`），所以链上可能跳号；用 `title + 1` 会指向一个没开放的等级，
   * 服务端会以「目标阶位不合法」拒绝。0 阶升链首即解锁。
   * @returns 是否升级成功（失败原因已用浮动提示告知）
   */
  static async upgradeTitle(): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    const step = nextTitleUpgrade(role.title);
    if (step.kind === "maxed") {
      GameUiHelper.createTip("title_max_tip");
      return false;
    }
    if (step.kind === "closed") {
      GameUiHelper.createTip("title_growth_closed_tip");
      return false;
    }
    if (step.kind === "locked") {
      GameUiHelper.createTip("title_chain_locked_tip");
      return false;
    }
    const next = step.config;
    if (role.bindGold < next.bindGold) {
      GameUiHelper.createTip("title_bind_gold_tip", { need: next.bindGold });
      return false;
    }
    // 所需物品道具（#2379，与军衔/转生同口径）：服务端会原子扣减，本地只做即时提示
    const missing = missingCostItems(next.costs ?? [], role);
    if (missing.length > 0) {
      GameUiHelper.createTip("rebirth_cost_shortage", missing[0]);
      return false;
    }
    // 服务端要的是「目标档的键」：称号是行 id（#1727）
    return GrowthService.upgradeGrowthOnServer(role, "title", next.id, "title_upgrade_tip");
  }

  /**
   * 军衔晋升/授衔（当前在线角色）：扣费与推进在服务端
   *
   * 「下一阶」也走统一的链口径（`nextRankUpgrade`）：军衔没有 `upgrade_order`，
   * 100 阶天然按阶就是链，结果与 `rank + 1` 等价 —— 三条线共用一套写法，少一条特例分支。
   * 军衔的外显就是头顶那行红字，随 updateUi → RoleUIManager.updateRoleData → RoleDisplay.updateHead 自动刷新，
   * 不需要像称号那样另外调一次外显刷新
   * @returns 是否晋升成功（失败原因已用浮动提示告知）
   */
  /**
   * 军衔晋升/授衔（当前在线角色）：扣费与推进在服务端
   *
   * 「下一阶」也走统一的链口径（`nextRankUpgrade`）：军衔没有 `upgrade_order`，
   * 100 阶天然按阶就是链，结果与 `rank + 1` 等价 —— 三条线共用一套写法，少一条特例分支。
   * 军衔的外显就是头顶那行红字，随 updateUi → RoleUIManager.updateRoleData → RoleDisplay.updateHead 自动刷新，
   * 不需要像称号那样另外调一次外显刷新
   * @returns 是否晋升成功（失败原因已用浮动提示告知）
   */
  static async upgradeRank(): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    const step = nextRankUpgrade(role.rank);
    if (step.kind === "maxed") {
      GameUiHelper.createTip("rank_max_tip");
      return false;
    }
    if (step.kind === "closed") {
      GameUiHelper.createTip("rank_growth_closed_tip");
      return false;
    }
    if (step.kind === "locked") {
      GameUiHelper.createTip("rank_chain_locked_tip");
      return false;
    }
    const next = step.config;
    if (role.bindGold < next.bindGold) {
      GameUiHelper.createTip("rank_bind_gold_tip", { need: next.bindGold });
      return false;
    }
    // 所需物品道具（#2377）：服务端会原子扣减，本地只做即时提示
    const missing = missingCostItems(next.costs ?? [], role);
    if (missing.length > 0) {
      GameUiHelper.createTip("rebirth_cost_shortage", missing[0]);
      return false;
    }
    return GrowthService.upgradeGrowthOnServer(role, "rank", next.level, "rank_upgrade_tip");
  }

  /**
   * 成长线佩戴切换（#1406 双槽位；当前在线角色）：校验与写档在服务端
   *
   * 佩戴（外显）与属性生效是两个独立槽位（设计稿 25/26），只切槽位不扣费、不动升级链进度。
   * 本地不预检「已获得」（链序判定要整条链 + 进度，预检只是省一次往返，服务端校验才是权威；
   * 未获得的档在总览列表里本来就是置灰的，正常路径点不到）。
   * 成功后照搬服务端返回的槽位值并刷新外显（佩戴槽变了名牌/灵体立刻跟着换）。
   * @returns 是否切换成功（失败原因已由请求层弹出）
   */
  static async wearGrowth(kind: "title" | "soul", slot: "worn" | "effective", level: string | number): Promise<boolean> {
    const role = RoleCache.findOnlineRole();
    if (!role) return false;
    const result = await withRevision(role, (revision) =>
      RoleApi.growthWear(role.id, { kind, slot, level: String(level), revision }),
    );
    if (!result) return false;
    const data = result.data as Record<string, unknown>;
    if (typeof data.titleWorn === "string") role.titleWorn = data.titleWorn;
    if (typeof data.titleEffective === "string") role.titleEffective = data.titleEffective;
    if (typeof data.soulWorn === "number") role.soulWorn = data.soulWorn;
    if (typeof data.soulEffective === "number") role.soulEffective = data.soulEffective;
    // revision 已由 withRevision 壳对齐；属性变化由 roleUpdate 帧带回（服务端已重算落库）
    RoleCache.updateOnlineRole(role);
    updateRoleUi(role);
    return true;
  }
}
