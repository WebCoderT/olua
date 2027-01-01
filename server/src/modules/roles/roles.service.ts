import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BizCode } from "../../common/constants/biz-code";
import { OCCUPATION_LABELS } from "../../common/constants/game-enums";
import { NO_STATUS_RATIOS } from "../../common/constants/status-level-ratio";
import { cooldownLevelCountOf } from "../../common/constants/skill-cooldown";
import { mpCostLevelCountOf } from "../../common/constants/skill-mp-cost";
import { ROLE_MAX_PER_ACCOUNT_DEFAULT } from "../../common/constants/role";
import { todayResetDay } from "../../common/utils/daily-clock";
import { newId } from "../../common/utils/id.util";
import { BizException } from "../../common/errors/biz.exception";
import { nobleDiscountActive } from "../../common/constants/nobles";
import { bindOnDropOf, nobleTierOf, nobleTiersAtOrBelow } from "../../common/runtime-config-cache";
import { gainBroadcastPathOfSource } from "../../common/constants/announcement-template";
import { GainBroadcastService } from "../announcement/gain-broadcast.service";
import { roleAttributeSourceOf, summarizeRoleAttributes, summarizeOnlineAttributes, applyAttributeSummary } from "../combat/role-attributes";
import { isNeutralRatios } from "../../common/constants/status-level-ratio";
import { MallPricingService } from "../game-config/mall-pricing.service";
import { GameConfigService } from "../game-config/game-config.service";
import { RuntimeParamsService } from "../game-config/runtime-params.service";
import type { ItemUseKind, ItemUseParams } from "../../common/constants/runtime-params";
import {
  equipmentLevelOf,
  equipmentOccupationOf,
  equipmentSexOf,
  equipmentSlotOf,
  growthScalarOf,
  isEquipmentSlot,
  itemLabelOf,
  itemTypeOf,
  nextRebirthOf,
  parseRebirthCosts,
  resolveMaxStack,
  roleLevelCurveMaxLevel,
  roleLevelExpOf,
  sellPriceOf,
  skillOf,
  statusOf,
} from "../../common/runtime-config-cache";
import type { RebirthCost } from "../../common/runtime-config-cache";
import { AccountRepository } from "../../database/repositories/account.repository";
import { DrugRepository } from "../../database/repositories/drug.repository";
import { MoneyItemRepository } from "../../database/repositories/money-item.repository";
import { MapType } from "../../common/constants/map-config";
import { LevelScrollRepository } from "../../database/repositories/level-scroll.repository";
import { SkillBookRepository } from "../../database/repositories/skill-book.repository";
import { ReturnStoneRepository } from "../../database/repositories/return-stone.repository";
import { RedPacketRepository } from "../../database/repositories/red-packet.repository";
import { LotteryRepository } from "../../database/repositories/lottery.repository";
import { ActivityRepository } from "../../database/repositories/activity.repository";
import { ExchangeRateRepository } from "../../database/repositories/exchange-rate.repository";
import { MallRepository } from "../../database/repositories/mall.repository";
import { FashionRepository } from "../../database/repositories/fashion.repository";
import { AcquireChannel } from "../../common/constants/game-config";
import { MONEY_KINDS, MoneyKind } from "../../common/constants/money-items";
import { GrowthRepository } from "../../database/repositories/growth.repository";
import { RankRepository } from "../../database/repositories/rank.repository";
import { RoleCardRepository } from "../../database/repositories/role-card.repository";
import { MonsterCardRepository } from "../../database/repositories/monster-card.repository";
import { MonsterCardStarRepository } from "../../database/repositories/monster-card-star.repository";
import { CardLevelThresholdRepository } from "../../database/repositories/card-level-threshold.repository";
import { computeCardAttributes } from "../../common/utils/card-attributes.util";
import { RoleRepository } from "../../database/repositories/role.repository";
import { RoleStatusService } from "./role-status.service";
import { UseCooldown } from "./use-cooldown";
import { NO_STATUS_MODIFIERS, RoleStatusModifiers } from "../combat/status-combat";
import { SoulRepository } from "../../database/repositories/soul.repository";
import { TitleRepository } from "../../database/repositories/title.repository";
import { AccountRow, LotteryItemRow, RoleRow } from "../../database/rows";
import { CreateRoleDto, SaveRoleDto } from "./dto/create-role.dto";
import { BagOpDto, BagOpResultDto } from "./dto/bag-op.dto";
import { SetShortcutKeyDto } from "./dto/shortcut-key.dto";
import { EventLogService } from "../event-log/event-log.service";
import { EVENT_TYPE } from "../../common/constants/event-type";
import { DrugUseDto, DrugUseResultDto } from "./dto/drug-use.dto";
import { MoneyUseDto, MoneyUseResultDto } from "./dto/money-use.dto";
import { GiftUseDto, GiftUseResultDto } from "./dto/gift-use.dto";
import { parseGiftItemsJson, weightedPick } from "../../common/config-json";
import { LevelScrollUseDto, LevelScrollUseResultDto } from "./dto/level-scroll-use.dto";
import { ReturnStoneUseDto, ReturnStoneUseResultDto } from "./dto/return-stone-use.dto";
import { RedPacketUseDto, RedPacketUseResultDto } from "./dto/red-packet-use.dto";
import { ActivityEntryViewDto, ActivityListDto, LotteryDrawDto, LotteryDrawResponseDto, LotteryDrawResultDto, LotteryInfoDto, LotteryPoolViewDto } from "./dto/lottery.dto";
import {
  BAG_USE_BATCH_MAX_APPLY,
  BagUseBatchDto,
  BagUseBatchItemDto,
  BagUseBatchResultDto,
} from "./dto/bag-use-batch.dto";
import { SkillUpgradeDto, SkillUpgradeResultDto } from "./dto/skill-upgrade.dto";
import { SkillBookUseDto, SkillBookUseResultDto } from "./dto/skill-book-use.dto";
import { RebirthRequestDto, RebirthResultDto } from "./dto/rebirth.dto";
import { GrowthUpgradeDto, GrowthKind } from "./dto/growth-upgrade.dto";
import { GrowthWearDto } from "./dto/growth-wear.dto";
import {
  GROWTH_WEAR_FIELD,
  growthKeyOf,
  growthProgressOf,
  type GrowthKey,
  type GrowthTarget,
  growthWearFollowsUpgrade,
  growthWearRejectReason,
  materializeGrowthWear,
} from "./role-growth-wear";
import { GrowthUpgradeResultDto, RoleDto, RoleSummaryDto } from "./dto/role.dto";
import { MallPurchaseDto, MallPurchaseResultDto } from "./dto/mall-purchase.dto";
import { MallLimitsDto } from "../game-config/dto/mall.dto";
import { FashionBuyDto, FashionBuyResultDto, FashionWearDto, FashionWearResultDto } from "./dto/fashion.dto";
import { ReviveResultDto } from "./dto/revive.dto";
import { SellGoodsDto, SellGoodsResultDto, SellLineDto } from "./dto/sell-goods.dto";
import { decodeStoredRoleData, decodeStoredRoleDataStrict, normalizeBagCells, normalizeEnum, normalizeLevel, normalizeName, parseRoleData, applyBagCells, ROLE_OCCUPATIONS, ROLE_SEXES, WAREHOUSE_COLS, WAREHOUSE_ROWS } from "./role-data.util";
import { migrateRoleData } from "./role-migration";
import { clampVitals, enforceServerAuthority, settleVitalsAuthority } from "./role-authority";
import { buildInitialRoleData } from "./initial-role";
import { GameEventsService } from "../../common/events/game-events.service";
import { MapService } from "../map/map.service";
import { resolveLevelUp, type LevelUpOutcome } from "./level-up";
import {
  SKILL_POINTS_PER_LEVEL,
  skillLevelsOf,
  skillMaxLevelOf,
  skillPointsOf,
  skillUpgradeCost,
} from "../../common/utils/skill-upgrade.util";
import { upgradeLevelReqOf } from "../../common/constants/skill-upgrade-level-req";
import { rebirthsOf, totalLevelOf } from "../../common/utils/rebirth.util";
import {
  BagGrid,
  BagOrigin,
  cellAt,
  discardAt,
  equipAt,
  findOverstackedCell,
  firstEmptyCell,
  normalizeWarehouseGrid,
  readBagGrid,
  readWornEquipments,
  reconcileBagCells,
  sameBagContent,
  sameGridShape,
  sanitizeEquipments,
  unequipSlot,
} from "./role-inventory";
import { equipRefusalOf } from "./equip-rules";
import { WarehouseOpDto, WarehouseOpResultDto } from "./dto/warehouse-op.dto";

/** 一次击杀经验入账后的角色状态（settle 帧的 reward 据此组装） */
export interface KillExpResult {
  level: number;
  expNow: number;
  expNeed: number;
  leveledUp: boolean;
  revision: number;
}

/** 一次拾取入包的结果（picked 帧的 ok 应答据此组装） */
export interface PickDropResult {
  revision: number;
  /** 实际入包的物品与数量（#802：逐帧飘字用它，客户端不再从地面节点上取） */
  goodId: string;
  count: number;
  /** 实际写入的格子；`bound` / `from` 随格子一起回给客户端（详情弹窗要显示） */
  placed: Array<{ row: number; col: number; id: string; count: number; bound?: boolean; from?: BagOrigin }>;
}

/** 拾取时随物品写入格子的元数据（#789：绑定与溯源，由掉落结算判定，客户端说了不算） */
export interface PickDropMeta {
  /** 是否绑定角色（不可交易） */
  bound?: boolean;
  /** 掉落溯源（只有装备会带） */
  from?: BagOrigin;
  /** 掉落来源怪物名（取掉落账本 source.label，供怪物掉落播报模板的 {monster} 占位符） */
  monsterName?: string;
}

/** 把 `costs` 归并成 `id → 总数量`（军衔晋升 / 转生共用的预检口径；空清单 = 空 Map） */
function goodsNeedMap(
  costs: ReadonlyArray<{ id: string; count: number }> | undefined,
): Map<string, number> {
  const need = new Map<string, number>();
  for (const cost of costs ?? []) need.set(cost.id, (need.get(cost.id) ?? 0) + cost.count);
  return need;
}

/**
 * 货币道具的最小使用间隔（#847，毫秒）
 *
 * 写成常量而不是 `money_items` 的配置列：那张表进快照，加一列要动
 * DTO / `snapshot()` / 客户端 `game-config` / 管理端表单 / `configs-sandbox` 五处，
 * 只为「点一下别太快」不划算。C1 之后这些 legacy 币种本来就不再投放。
 */
/**
 * 角色业务（玩家侧）
 *
 * 所有方法都带 accountId：**归属校验在这里**（越权访问别人的角色一律 403），
 * 控制器只从令牌取 accountId，绝不接受请求体里的账号 id。
 */
@Injectable()
export class RolesService {
  private readonly logger = new Logger(RolesService.name);

  /** 等级上限缺失的 error 是否已经打过（#832：每级查一次，不节流等于没有日志） */
  private maxLevelWarned = false;

  /**
   * 上次清理「更早天号」限购计数的天号（#846）
   *
   * 限购只对今天有意义，历史行没人读；但每买一件都跑一次全表 DELETE 就太浪费了 ——
   * 记住上次跑过的天号，一天只跑一次（进程重启会再跑一次，重复执行也无害）。
   */
  private lastSalesPurgeDay = 0;

  /**
   * 物品冷却（#2055 建，#2062 按类型分组）：每类物品各一道闸，键是「角色 + 类型」。
   *
   * 旧的「角色 + 道具 id」冷却（#847 / #848）与 #2055 的「全背包共用一道」都已退场：
   * 用户拍板的口径是**同类互斥、跨类不干扰** —— 用掉一个红包只锁红包，
   * 药品 / 装备 / 时装 / 背包操作照常可用。
   * 进程内一份，重启即丢（代价只是重登后能立刻用一次，没有数据后果）；
   * 时长每次现读 `runtime_params.item_use` 的对应字段（管理端改完即生效）。
   */
  private readonly useCooldowns = new UseCooldown();

  constructor(
    private readonly roles: RoleRepository,
    private readonly accounts: AccountRepository,
    private readonly titles: TitleRepository,
    private readonly souls: SoulRepository,
    private readonly ranks: RankRepository,
    private readonly mallPricing: MallPricingService,
    private readonly gameConfig: GameConfigService,
    /** 物品冷却配置（#2062）：与快照同一份配置，每次判定现读库，改完即生效 */
    private readonly runtimeParams: RuntimeParamsService,
    private readonly lottery: LotteryRepository,
    /** 客户端活动入口（读取开启中的活动，决定按钮显隐） */
    private readonly activity: ActivityRepository,
    /**
     * 商城限购 / 库存计数（#846）：购买要在**同一个事务**里占库存 + 占今日名额 + 扣款入包。
     *
     * 事务透传放在仓储上（`MallRepository.transaction()`）—— 业务 service 不直接注入
     * `DatabaseService`，那是 `audit-server-boundaries` 的白名单规则。与时装同一取向：
     * 「拥有才给穿」与「买得着才卖」都必须在服务端判。
     */
    private readonly malls: MallRepository,
    private readonly drugs: DrugRepository,
    private readonly fashions: FashionRepository,
    private readonly growth: GrowthRepository,
    /** 货币道具（#785）：使用结算读库里的面值与币种 —— 运营改完立刻生效 */
    private readonly moneyItems: MoneyItemRepository,
    /** 升级卷轴（#787）：使用结算读库里的等级区间 —— 运营改完立刻生效 */
    private readonly levelScrolls: LevelScrollRepository,
    /** 技能书（#2164）：使用后教会哪个技能读库 —— 运营改书立刻生效 */
    private readonly skillBooks: SkillBookRepository,
    /** 回城石（#1780）：目标图读库 —— 运营把石头改指别的城，下一次使用就按新目标走 */
    private readonly returnStones: ReturnStoneRepository,
    /** 红包（#1798）：额度读库 —— 运营改完立刻生效 */
    private readonly redPackets: RedPacketRepository,
    /** 兑换比例（#1798）：单行配置，使用时现读 —— 改完下一颗红包按新比例到账 */
    private readonly exchangeRates: ExchangeRateRepository,
    /** 角色状态（#822）：结算读数值，死亡 / 下线清空 —— 都在这个域里，不跨域 */
    private readonly statuses: RoleStatusService,
    /** 卡片累积属性（#2189）：发卡 / 重算时读持有量与配置，算好写进存档 */
    private readonly roleCards: RoleCardRepository,
    private readonly monsterCards: MonsterCardRepository,
    private readonly monsterCardStars: MonsterCardStarRepository,
    private readonly cardThresholds: CardLevelThresholdRepository,
    /** 配置（#878 起用它读 `ROLE_MAX_PER_ACCOUNT`：上限进配置，e2e 才压得小） */
    private readonly config: ConfigService,
    /** 玩家行为流水（#886）：拾取 / 获得 / 消耗在各自的写入口记一条 */
    private readonly eventLogs: EventLogService,
    /**
     * 新角色落地地图（#1449）
     *
     * 建号写 `onMap` 与「还没有位置记录只准进这张」的准入闸必须读**同一个值**，
     * 所以走地图域的服务而不是在这里拼常量 —— 两处不一致新号就落在一张自己进不去的图上。
     */
    private readonly maps: MapService,
    /** 游戏事件总线（@Global）：建号完成后 emit `role:created`，欢迎邮件等订阅方各自消费 */
    private readonly events: GameEventsService,
    /** 物品获取播报（统一入包算子落库成功后按途径入队；与手动 / 定时公告互不影响） */
    private readonly gainBroadcast: GainBroadcastService,
  ) {}

  /**
   * 落库成功后才入队物品获取播报
   *
   * 刻意放在 `persistOrConflict` / 事务之后：背包满或乐观锁 409 时物品没真正到手，
   * 绝不能先广播再回滚。`GainBroadcastService` 内部还会过「物品勾了播报 + 模板启用」两道闸。
   */
  private broadcastGains(roleName: string, gains: Array<{ goodId: string; count: number; path: string; monsterName?: string }>): void {
    for (const gain of gains) {
      this.gainBroadcast.enqueue({
        roleName, goodId: gain.goodId, count: gain.count, path: gain.path, monsterName: gain.monsterName,
      });
    }
  }

  /**
   * 一个账号最多几个角色（#878 / I3）
   *
   * 脏值回落出厂默认：上限读错不该让「建号」变成「一个也建不了」。
   */
  private roleLimitPerAccount(): number {
    const raw = Number(this.config.get<number>("roleMaxPerAccount") ?? ROLE_MAX_PER_ACCOUNT_DEFAULT);
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : ROLE_MAX_PER_ACCOUNT_DEFAULT;
  }

  /**
   * 存档里服务端自己记下的位置（`data.mapAt`）
   *
   * 行为流水用它标「在哪」—— 位置只认服务端记的那一份（#606 定的口径：客户端报 OnMap 是
   * 客户端的事），读不到就是 null，不拿别的字段猜。
   */
  private mapAtOf(data: Record<string, unknown>): string | null {
    const value = data.mapAt;
    return typeof value === "string" && value ? value : null;
  }

  /** 当前账号的角色列表（按创建时间升序，与客户端站位顺序一致） */
  list(accountId: string): RoleSummaryDto[] {
    const account = this.mustAccount(accountId);
    // #957：选角页只拉「当前浏览区」的角色。角色属于区，账号只是身份。
    return this.roles
      .findByAccountAndZone(account.active_zone_id, accountId)
      .map((row) => RoleSummaryDto.from(row, account.online_role_id));
  }

  /**
   * 账号当前所在区（#957）
   *
   * 进图后**角色就是权威**（`roles.zone_id`）；还没选角色时退回账号的「当前浏览区」。
   * 实时与战斗结算都走这一个入口 —— 以前它们各自去读 `accounts.zone_id`，
   * 那是「账号属于区」时代的读法，多区建角之后会读到错的区。
   */
  zoneOf(accountId: string): number {
    const account = this.accounts.findById(accountId);
    if (!account) return 1;
    return this.onlineZoneOf(accountId) ?? account.active_zone_id;
  }

  /**
   * **在线角色**所在的区；还没选角色（或角色已删）返回 `null`
   *
   * 与 `zoneOf` 的差别只在「没有在线角色时」：`zoneOf` 退回账号的浏览区（结算 / 进图这类
   * 动作总要落到一个区上，不能没有答案），而这里返回 null 表示「这个人现在还不属于任何区」。
   * 按区决定**可见内容**的地方要用这一个：一个还没建角的新号只是「在浏览 1 区」，
   * 把 1 区的公告推给他等于替他把区选了（#963 的公告板就是这种情况）。
   */
  onlineZoneOf(accountId: string): number | null {
    const account = this.accounts.findById(accountId);
    if (!account || !account.online_role_id) return null;
    return this.roles.findByIdAnyZone(account.online_role_id)?.zone_id ?? null;
  }

  /** 当前选中（在线）角色；未选或角色已被删返回 null */
  online(accountId: string): RoleDto | null {
    const account = this.mustAccount(accountId);
    const roleId = account.online_role_id;
    if (!roleId) return null;
    const row = this.roles.findById(account.active_zone_id, roleId);
    return row ? RoleDto.from(row, roleId) : null;
  }

  /** 角色详情 */
  detail(accountId: string, roleId: string): RoleDto {
    const account = this.mustAccount(accountId);
    return RoleDto.from(this.mustOwnRole(accountId, roleId), account.online_role_id);
  }

  /**
   * 按角色名找人（社交用：#389；#958 起**只在指定区里**找）
   *
   * 名字只在同一账号内唯一，所以可能返回多个 —— 社交那边据此返回 50116，
   * 让玩家改从「附近」或帮会成员里加，而不是替他随便挑一个。
   *
   * 带区是必须的：跨区重名会让「按名字加好友」解析到别区的角色（那边的人从没听说过
   * 这个请求），也会把别区的角色规模透出去。找不到 = 这个人不存在，与「他在别区」同一种回复。
   */
  idsByName(zoneId: number, name: string): string[] {
    return this.roles.findIdsByName(zoneId, name.trim());
  }

  /**
   * 某角色**属于哪个区**（#958 社交 / 组队的第一步：先问「他在哪个区」，再决定后续）
   *
   * 返回 null = 这个 id 根本不存在。调用方拿到区之后自己比 —— 比「本区取不到」
   * 多了一种可区分的说法（组队要给 `PARTY_ZONE_MISMATCH` 而不是「查无此人」）。
   *
   * 一次索引列查询，不解析存档；比「本区查不到 → 再全库查一次」省一条 SQL。
   */
  zoneOfRole(roleId: string): number | null {
    const row = this.roles.findByIdAnyZone(roleId);
    return row ? row.zone_id : null;
  }

  /**
   * 按 id 取角色，**只在本区**（跨区 = 不存在，返回 null）
   *
   * 社交动作的目标解析（加好友 / 标敌人 / 拉黑 / 举报）走这里：拿别区的 roleId 进来
   * 得到的是「这个角色不存在」（`SOCIAL_ROLE_NOT_FOUND`），而不是 403 ——
   * 403 等于告诉对方「这个 id 存在，只是你看不到」，遍历一遍就能摸出别区的规模。
   */
  roleInZone(zoneId: number, roleId: string): RoleRow | null {
    const row = this.roles.findById(zoneId, roleId);
    return row ?? null;
  }

  /**
   * 这个角色 id 是否存在（游戏内邮件投递前的存在性校验：#436）
   *
   * **刻意跨区**：邮件是服务端内部投递（成就奖励 / 帮会维护通知 / 运营补发），
   * 发件方手里只有一个 roleId，没有「区上下文」也不该有 —— 它不是玩家侧读接口。
   * 玩家侧的「按 id 取角色」一律走 `roleInZone`。
   */
  existsById(roleId: string): boolean {
    return Boolean(this.roles.findByIdAnyZone(roleId));
  }

  /**
   * 某角色的等级（`roles.level` 索引列；角色不存在返回 0）
   *
   * 给「按等级判门槛」用（#497 组队邀请）：调用方要的是**一个数字**，不是整份存档 ——
   * 只读索引列，不解析 data JSON。0 同时代表「不存在」和「0 级」，两者在门槛判定里
   * 都是「不够级」，调用方不需要区分（要区分存在的先调 `existsById`）。
   */
  levelOf(roleId: string): number {
    // 同 existsById：目标角色的区要由调用方给（#958）
    const row = this.roles.findByIdAnyZone(roleId);
    return row ? Math.max(0, Math.floor(Number(row.level) || 0)) : 0;
  }

  /**
   * 群发筛中的角色数（#438：管理端「预计影响 N 人」）
   *
   * 走 `RoleRepository.count`，与角色列表页**同一套条件**（`RoleFilter`）——
   * 管理端看到的 N 与它自己筛一遍人数必须一致，两套 WHERE 就会「预计 3000、实发 2987」。
   * 区必填（管理端一次只在一个区里干活）；「全服」由群发服务按区逐个累加。
   */
  countForBroadcast(zoneId: number, range: { minLevel?: number; maxLevel?: number }): number {
    return this.roles.count({ zoneId, minLevel: range.minLevel, maxLevel: range.maxLevel });
  }

  /**
   * 群发收件人 id（#438，keyset 分页）
   *
   * `afterId` 传上一批的最后一个 id；返回空数组表示这一区发完了。
   * 只读 `roles.id` 一列 —— 群发不需要存档内容（正文在批次表里，附件由玩家领取时才入包）。
   */
  listIdsForBroadcast(
    zoneId: number,
    range: { minLevel?: number; maxLevel?: number },
    afterId: string | null,
    limit: number,
  ): string[] {
    return this.roles.listIdsForBroadcast(zoneId, range, afterId, limit);
  }

  /**
   * 创建角色
   *
   * #597 起建号职责整体在服务端：客户端只传**名称 / 职业 / 性别**三样（它自己才知道的：
   * 输入框与选中态），初始数据（背包 / 装备 / 货币 / 技能 / 引导…）由 `buildInitialRoleData()`
   * 构造 —— 背包、装备、货币全空不赠物品，技能全解锁 1 级，等级钉 1。
   *
   * 校验顺序：同账号是否重名 → 该账号角色数是否已达上限（#878：默认 6，`ROLE_MAX_PER_ACCOUNT`）。
   * 第一个角色自动设为在线（与客户端「建完就能进游戏」的体验一致）。
   */
  create(accountId: string, dto: CreateRoleDto): RoleDto {
    const account = this.mustAccount(accountId);
    const name = normalizeName(dto.name);
    const occupation = normalizeEnum(dto.occupation, ROLE_OCCUPATIONS, "职业");
    const sex = normalizeEnum(dto.sex, ROLE_SEXES, "性别");

    // 区（#957）：建角落在「当前浏览区」，玩家先用 POST /zones/select 选好区再建
    const zoneId = account.active_zone_id;
    if (this.roles.findByAccountZoneAndName(zoneId, accountId, name)) {
      throw BizException.conflict(BizCode.ROLE_NAME_EXISTS, "该区下已存在同名角色");
    }

    // 角色数上限（#878 / I3）：先数再插。并发下两道请求可能同时通过这一关 ——
    // 兜底是表上的 `UNIQUE(account_id, zone_id, name)`（重名）与「先到先得」的语义：
    // 真撞上也只是多一个角色，不会变成无限建号（这一道闸挡的是脚本刷行）
    // 上限按**区**算（#957）：每区 6 个，玩家进新区应当拿到完整角色位
    const limit = this.roleLimitPerAccount();
    if (this.roles.countByAccountAndZone(zoneId, accountId) >= limit) {
      throw new BizException(BizCode.ROLE_LIMIT_EXCEEDED, `每个区最多 ${limit} 个角色，请先删除一个再建`, HttpStatus.BAD_REQUEST);
    }

    const id = this.generateRoleId();
    const now = Date.now();
    // 初始文档由服务端构造（#597）：客户端入参里没有 data，自然也没有「改包开号满级 /
    // 建号塞绑定元宝」这条路 —— 此前的 clampInitialCurrency / pinInitialLevel 随之整体退场。
    // 落地地图读管理端配置（#1449）：没配过就是 0 号青溪村，与准入闸同一个值
    const data = buildInitialRoleData(id, name, occupation, sex, this.maps.startMapId());
    // 战斗属性与战斗力在落库前由服务端重算（权威值），血蓝按满值起
    this.applyAuthoritativeAttributes(1, data, id);
    data.hp = data.maxHp;
    data.mp = data.maxMp;
    data.hpRecoverAccumulator = 0;
    data.mpRecoverAccumulator = 0;
    // 回复结算游标（#596）：从建号这一刻起算，之后每次服务端写档按经过时间补回复
    data.vitalsSettledAt = now;
    const row: RoleRow = {
      id,
      account_id: accountId,
      zone_id: zoneId,
      name,
      occupation,
      sex,
      level: 1,
      // 新角色的击杀数从 0 起（#400）：这一列只由结算路径 +1
      kills: 0,
      data: JSON.stringify(data),
      revision: 1,
      // 新号不可能是坏档（data 是本进程刚构造的 JSON）
      corrupted: 0,
      // 转生索引列（#1781）：建号一定是 0 次 / 0 偏移，第一次转生才由 `rebirth()` 改写
      reborn: 0,
      reborn_offset: 0,
      // 充值额度（#1798）：新号 0 元；与 `data.rechargeTotal` 同源，由红包使用动作推进
      recharge_total: 0,
      created_at: now,
      updated_at: now,
    };
    this.roles.insert(row);
    // 在线标记一律走 `setOnlineRole`（#547）：它顺带写心跳，否则这一行会被在线清算判成「没人」。
    if (!account.online_role_id) this.accounts.setOnlineRole(accountId, row.id);
    // 建号欢迎邮件等订阅方走事件总线（同步分发，返回前已投递；订阅方异常由总线兜住，不影响建号）
    this.events.emit("role:created", { accountId, roleId: row.id, roleName: row.name, zoneId: row.zone_id });
    return RoleDto.from(row, account.online_role_id ?? row.id);
  }

  /**
   * 生成一个不冲突的角色 id
   *
   * 沿用客户端时代的「时间戳字符串」形态（对玩家与运营都是不透明的 id，形态无需兼容什么，
   * 但保持同类外观）；同毫秒撞车（同一账号狂点建号）时补随机后缀重试。
   */
  /** 角色 id：统一走 UUID（与账号 / 审计等主键同一口径，不再用时间戳串） */
  private generateRoleId(): string {
    return newId();
  }

  /**
   * 保存角色进度（全量覆盖；id 以路径参数为准，避免换 id 写别人角色）
   *
   * **乐观锁（B62 / #820 起 revision 必填且原子）**：与服务端当前值不一致即拒收（20006）。
   * 典型场景是玩家在游戏里、管理员在后台改了这个角色 —— 若放行，
   * 客户端那份「改之前」的存档会把后台的改动整体覆盖掉（谁最后写谁赢，后台改动静默丢失）。
   *
   * 比对分两道：本函数先比一次（省掉后面的结算），落库时 SQL 里还有 `WHERE revision = ?`
   * 再比一次（见 `role.repository.replace`）—— 第一道给正常路径一个清楚的错误，
   * 第二道保证「读 → 算 → 写」整段之间没有人插进来。
   * 客户端收到 20006 应拉一次角色详情、以最新数据为基线后再继续推（见 utils/net/RoleSync）。
   */
  save(accountId: string, roleId: string, dto: SaveRoleDto): RoleDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 已被管理员踢下线（不再是账号当前的在线角色）→ 拒收这次存档
    //
    // 为什么必须拦：踢下线只是清掉账号上的在线标记，客户端**本地那份存档还在跑**，
    // 不拦的话它会一直把进度写回来 —— 踢了等于没踢。客户端收到 20007 应当提示并回选角。
    // 这条判定要放在乐观锁之前：被踢的玩家需要的是「回选角」，而不是反复重试同一个冲突。
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }
    // 存档结构版本（#818）：客户端手上那份可能还是老版本（它本地缓存的形状），
    // 先按链迁到当前再规整 —— 否则老形状会被当成「当前版本」写回去，版本号就永远不前进。
    // **客户端报的版本只决定「跑不跑链」，不构成信任**：迁移链只做形状变换，
    // 哪个字段该由客户端写由 role-authority 判（收权不在这一层）。
    // 版本比代码新（回滚发布）直接拒 20028，不能把新字段当未知键静默丢掉
    //
    // 身份三字段（#879 / I4）：`name` / `occupation` / `sex` 归服务端独占 —— 存档里报什么都不看，
    // 一律按库里的值写回文档。所以这里把库里那份**作为解析入参**传进去（而不是解析完再覆盖）：
    // 否则改包塞一个非法职业（`occupation: "9"`）会先被 `normalizeEnum` 拒成 20003，
    // 整份存档保存不了 —— 那就不是「忽略」而是「拿一个我们本来不认的字段把玩家卡死」。
    // 改名暂时放置（重开条件：改名卡道具 / 改名接口落地后，那才是唯一的改名入口）；
    // 转职同理（重开条件：做转职系统时另设接口，而不是让存档顺手改）。
    const { data } = parseRoleData(
      migrateRoleData({ ...dto.data, id: roleId }, { wornBoundOf: bindOnDropOf }).data,
      { name: existing.name, occupation: existing.occupation, sex: existing.sex },
    );

    // 权威边界（见 role-authority.ts）：账本 / 成长线阶位 / 进度以库为准，客户端报上来的一律丢弃；
    // 老存档里没有这些键时按空值回填（#819 起不再「缺字段就采纳客户端那份」）。
    // `level` 另有索引列（`roles.level`）压过文档里的那份 —— 列表排序与筛选读的是列，列才是真相
    //
    // 解析**必须用严格版**：坏档折成 `{}` 的话，收权会认为「库里什么都没有」，于是客户端
    // 上报的 bindGold / bag / equipments 全部放行 —— 那正是 B61 的提权通道（#819 堵的就是它）
    const storedParsed = decodeStoredRoleDataStrict(existing.data);
    if (!storedParsed.ok) {
      this.roles.markCorrupted(roleId, true);
      this.logger.error(`角色 ${roleId} 的存档无法解析（${storedParsed.reason}），已标记 corrupted 并拒绝这次存档`);
      throw BizException.conflict(BizCode.ROLE_DATA_CORRUPTED, "存档已损坏，暂时无法保存，请联系客服");
    }
    if (existing.corrupted) this.roles.markCorrupted(roleId, false);
    const stored = storedParsed.data;
    this.enforceAuthority({ ...stored, level: existing.level }, data);
    // 等级可能被上面回填改掉，索引列必须从**回填后**的文档重取：
    // 否则 `row.level`（客户端报的）与 `data.level`（库里的）各说一套，列表与详情对不上
    const level = normalizeLevel(data.level);
    // 充值额度（#1798）同一口径：`data.rechargeTotal` 是账本字段（刚被 enforceAuthority 按库覆盖），
    // 索引列按**回填后**的文档重取，避免列与文档在下次存档时被写岔。
    const rechargeTotal = Math.max(0, Math.floor(Number(data.rechargeTotal) || 0));
    // 装备槽位的脏数据（部位不符 / 同一件穿在多个槽位）必须在重算**之前**清掉：
    // 属性重算是遍历 `equipments` 的所有值累加的，不看键 —— 同一件算三遍就是三倍战力
    // （收权之前的老存档没经过这层校验，清理只打日志，不打扰玩家）
    const cleanedWorn = sanitizeEquipments(readWornEquipments(data.equipments), (id) => equipmentSlotOf(id));
    if (cleanedWorn.dropped.length) {
      this.logger.warn(
        `角色 ${roleId} 的装备槽位有脏数据，已清理：` +
          cleanedWorn.dropped.map((item) => `${item.slot}=${item.id}（${item.reason}）`).join("；"),
      );
    }
    data.equipments = cleanedWorn.equipments;
    // 落库的一定是服务端重算的：客户端那份自 #541 起只是演，谁强由这里的公式说了算
    this.applyAuthoritativeAttributes(level, data, existing.id);
    // 成长线双槽位（#1406）：落库前把 4 个槽位键写实并夹回链序合法域 ——
    // 老档缺键按回落规则补（见 role-growth-wear.ts），管理端把进度改小后的脏槽位在这里被夹回
    this.materializeWearSlots(data, existing);
    // 血蓝收权（#596）：以库里上次落账值为基线，按经过时间结算自然回复后**覆盖**客户端上报值
    // （客户端那份只是血条平滑用的演出预测）。死亡不回复 —— 满血复活必须走 revive 接口。
    // 必须在重算之后：回复上限要用刚算出的 maxHp / maxMp
    //
    // 上限吃状态倍率（#1674 / #1713）：上面那步重算写进文档的是**基数**（存档只放基数，理由见
    // `summarizeOnlineAttributes`），而这一次结算必须按**在线上限**夹 —— 否则挂着「+30% 血」
    // 的盾存一次档，血条就从 1300 掉回 1000，玩家看到的是「存档偷偷掉血」。
    // 所以把在线上限塞进一份临时对象里结算，结算完只把结果抄回 `data`（`maxHp` / `maxMp`
    // 仍是基数，上限永远由这里现算，不由文档记住）。
    const onlineLimits = this.resolveResourceLimits(existing, data, level);
    const settled: Record<string, unknown> = {
      ...data,
      maxHp: onlineLimits.maxHp,
      maxMp: onlineLimits.maxMp,
      hpRecover: onlineLimits.hpRecover,
    };
    settleVitalsAuthority(stored, settled, Date.now(), this.mpRecoverPerSecond());
    // 上限是上面那步算出来的（在线上限），夹在它之后；血蓝已由 settle 结算（这里纯防御）
    clampVitals(settled);
    for (const key of ["hp", "mp", "hpRecoverAccumulator", "mpRecoverAccumulator", "vitalsSettledAt"]) {
      data[key] = settled[key];
    }
    const row: RoleRow = {
      ...existing,
      // 身份三字段取库里的（#879）：`fields` 里那份已经把客户端上报值换成了库值，两者同源 ——
      // 这里显式写 `existing.*` 是为了让「这一列只认库」在行构造处一眼可见
      name: existing.name,
      occupation: existing.occupation,
      sex: existing.sex,
      level,
      recharge_total: rechargeTotal,
      data: JSON.stringify(data),
      // 与 replace() 里的 `revision = revision + 1` 对齐：SQL 只是落库，这里要给出**落库后**的值，
      // 否则响应里的 revision 比库里小 1，客户端拿它做基线会立刻撞乐观锁（自锁死循环）
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "保存存档");
    return RoleDto.from(row, account.online_role_id);
  }

  /**
   * 三条成长线在角色存档 data 里的阶位字段（与 ROLE_PATCH_NUMBER_FIELDS 同名）
   */
  private static readonly GROWTH_FIELD: Record<GrowthKind, string> = {
    title: "title",
    soul: "soulOfWar",
    rank: "rank",
  };

  /**
   * 成长线升级（称号 #248 / 战魂 #249 / 军衔 #250）
   *
   * **扣费与阶位推进都在服务端**：客户端只报「哪条线、升到哪阶」，这里算出升级链上的
   * 下一阶并校验目标一致（防跳级、防并发错位），扣绑定元宝后原子推进（revision +1）。
   *
   * 下一阶怎么算（与客户端 configs 的「+1」习惯解耦，以服务端库为准）：
   * - 称号走 **upgrade_order 成长链**（管理端拖动列表改的就是它）——档位 id 与顺序解耦，
   *   链本身只含可升级的行（listUpgrade 已按渠道过滤）。
   * - 战魂 / 军衔按阶升序（战魂没有成长列表，与军衔同口径，下一阶 = 链上阶数的下一行）。
   *
   * 返回值带 `consumed / gainedLevel / gainedLabel`：客户端弹提示、重算战力都要用，
   * 免得它再回头查一遍配置。
   */
  upgradeGrowth(accountId: string, roleId: string, dto: GrowthUpgradeDto): GrowthUpgradeResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与 save 同一纪律：被踢下线的角色不能再推进度（升级也是一种写）
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    const field = RolesService.GROWTH_FIELD[dto.kind];
    const rawCurrent = data[field];
    const current: GrowthKey =
      typeof rawCurrent === "string" ? rawCurrent : Math.max(0, Math.floor(Number(rawCurrent) || 0));
    const target = this.resolveGrowthTarget(dto.kind, current);
    // 称号的键是行 id（UUID），战魂 / 军衔是阶数（线上统一按字符串传）
    const targetKey: GrowthKey =
      dto.kind === "title" ? dto.targetLevel : Math.max(0, Math.floor(Number(dto.targetLevel) || 0));
    // 链上没有下一阶（已满阶）或目标与算出的下一阶不一致 → 同一个失败语义（目标不合法）
    if (!target || target.key !== targetKey) {
      throw BizException.conflict(
        BizCode.GROWTH_TARGET_INVALID,
        target ? `目标档位不合法：下一档是 ${target.key}（${target.label}）` : "已处于成长链顶端，没有下一档",
      );
    }

    const bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0));
    const bindGoldNeed = Math.max(0, Math.floor(Number(target.bind_gold) || 0));
    const costGoods = goodsNeedMap(target.costs);
    const missingGoods = this.missingGoodsOf(data, costGoods);
    if (bindGold < bindGoldNeed) {
      throw BizException.conflict(BizCode.GROWTH_BIND_GOLD_NOT_ENOUGH, `绑定元宝不足：还需 ${bindGoldNeed - bindGold}`);
    }
    // 后台配的升级 / 晋升道具（#2377 军衔，#2379 称号 / 战魂）：预检全部够才扣 ——
    // 绑定元宝与道具任一项不足整单拒绝、不扣任何东西
    const actionLabel = dto.kind === "rank" ? "晋升" : "升级";
    if (missingGoods.length > 0) {
      const detail = missingGoods.map((item) => `${item.id}（需 ${item.need} / 有 ${item.have}）`).join("、");
      throw new BizException(
        BizCode.GROWTH_COST_NOT_ENOUGH,
        `${actionLabel}所需道具不足：${detail}`,
        HttpStatus.CONFLICT,
        { missing: missingGoods, targetLevel: target.key },
      );
    }

    data[field] = target.key;
    data.bindGold = bindGold - bindGoldNeed;
    for (const [id, count] of costGoods) {
      this.takeGoodsFromBag(data, id, count, {
        code: BizCode.GROWTH_COST_NOT_ENOUGH,
        message: `${actionLabel}所需道具不足：${id}`,
      });
    }
    // 双槽位跟随（#1406）：从未手动切换过的槽位（仍等于推进前进度）跟着进度走到新阶，
    // 与「升级称号头顶立刻变新的」现状体验一致；手动切到别的档之后进度再涨，槽位留在手选值。
    // materialize 先把老档缺键写实（回落值 = 推进前进度），跟随判定才不会漏掉它们
    this.materializeWearSlots(data, existing);
    for (const kind of ["title", "soul"] as const) {
      for (const slot of ["worn", "effective"] as const) {
        const key = GROWTH_WEAR_FIELD[kind][slot];
        if (growthWearFollowsUpgrade(growthKeyOf(data[key]), current)) data[key] = target.key;
      }
    }
    // 阶位变了，属性与战斗力跟着变 —— 同样由服务端重算落库
    this.applyAuthoritativeAttributes(existing.level, data, existing.id);

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "成长线升级");
    const result = GrowthUpgradeResultDto.fromRow(row, account.online_role_id, target.bind_gold, String(target.key), target.label);
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 成长线佩戴（#1406 双槽位）：佩戴（外显）与属性生效各一个槽位，可分别指向不同档位
   *
   * 只切槽位不扣费、不动进度：升级链进度仍只有 `upgradeGrowth` 能推进（稿 25/26 页脚
   * 「佩戴切换不影响升级链进度」）。effective 变了属性就变 —— 重算落库（worn 只管外显，
   * 不必重算，但统一走一次无妨：输入没变输出就不变）。
   *
   * 校验全在服务端（客户端按钮置灰只是提前提示）：
   * - 目标档必须在该线成长链上且**链序 ≤ 进度链序**（称号运营拖过 upgrade_order 后档位 id
   *   大小不再等于先后，按数值比较会放行「拖到后面的高阶」；战魂按阶升序，链序即阶数）；
   * - `worn` 允许 0（不佩戴，隐藏名牌 / 灵体）；`effective` 不允许 0。
   */
  wearGrowth(accountId: string, roleId: string, dto: GrowthWearDto): RoleDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与升级同一纪律：被踢下线的角色不能再切槽位（也是一种写）
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    this.materializeWearSlots(data, existing);
    const kind = dto.kind;
    const chain = this.growthChainKeys(kind);
    // 链外已获得档（#1957）：贵族自动获得的称号允许写进两个槽位（佩戴 / 激活属性）
    const bonusKeys = kind === "title" ? this.bonusTitleKeys(existing) : [];
    const progress = growthProgressOf(data, kind);
    // 称号的档位键是行 id（UUID 字符串）；战魂是阶数（线上统一按字符串传，这里转回数字）
    const level: GrowthKey = kind === "title" ? dto.level : Math.max(0, Math.floor(Number(dto.level) || 0));
    const reason = growthWearRejectReason(kind, dto.slot, level, progress, chain, bonusKeys);
    if (reason) {
      throw BizException.conflict(BizCode.GROWTH_WEAR_INVALID, reason);
    }

    data[GROWTH_WEAR_FIELD[kind][dto.slot]] = level;
    // 生效档变了属性就变；佩戴档不变时重算是无谓功，但输入没变输出也不变，统一走一次
    this.applyAuthoritativeAttributes(existing.level, data, existing.id);

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "成长线佩戴");
    const result = RoleDto.from(row, account.online_role_id);
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 把 4 个槽位键写实并夹回链序合法域（#1406；写档路径统一入口）
   *
   * 链取自库（title / soul 各一条），老档缺键的回落规则见 `role-growth-wear.ts`。
   * save / upgradeGrowth / wearGrowth 三条写档路径都过这里，读侧（帧 / 属性计算）
   * 只做缺键回落兜底、不再各自 clamp。
   */
  private materializeWearSlots(data: Record<string, unknown>, row: RoleRow): void {
    materializeGrowthWear(
      data,
      this.growthChainKeys("title"),
      this.growthChainKeys("soul"),
      // 链外已获得档（#1957 贵族自动获得 + 成就奖励称号）：两个槽位都合法
      this.bonusTitleKeys(row),
    );
  }

  /**
   * 角色的链外已获得称号（#1957 / #1993）：**达过的每一档**贵族自动获得的称号。
   *
   * #1993 起升档不再回收低档称号（运营给 1 / 2 级各配一个，升到 2 级两个都属于这个角色），
   * 佩戴与属性生效两个槽位都放行清单内任意一条 —— 仍是一次只选一档，属性不叠加。
   *
   * 配置指到已删称号（管理端删了行但贵族档没改）时安静跳过 —— 与读侧
   * `nobleGrantOf` 的兜底同一口径，不让一条脏配置把写档路径 500。
   */
  private nobleBonusTitleKeys(row: RoleRow): string[] {
    const keys: string[] = [];
    for (const tier of nobleTiersAtOrBelow(row.recharge_total)) {
      const titleId = tier.titleId ? String(tier.titleId) : "";
      if (!titleId || keys.includes(titleId)) continue;
      if (this.titles.findById(titleId)) keys.push(titleId);
    }
    return keys;
  }

  /**
   * 角色在成长链之外已获得的称号（贵族自动获得 ∪ 成就奖励获得）
   *
   * 两个来源都放行佩戴与生效两个槽位，一次只选一档、属性不叠加。
   * 成就来源以存档 `achievementTitles` 为准（领取成就时与元宝/物品同一写档落键），
   * 配置指到已删称号时安静跳过，与贵族来源同口径。
   */
  private bonusTitleKeys(row: RoleRow): string[] {
    const keys = this.nobleBonusTitleKeys(row);
    const data = decodeStoredRoleData(row.data);
    if (Array.isArray(data.achievementTitles)) {
      for (const raw of data.achievementTitles) {
        const id = typeof raw === "string" ? raw.trim() : "";
        if (!id || keys.includes(id)) continue;
        if (this.titles.findById(id)) keys.push(id);
      }
    }
    return keys;
  }

  /**
   * 一条成长线的「链序键序列」
   *
   * 称号的键是 `titles.id`（#1727：等级号已下线，行 id 只是身份），链序只认 `upgrade_order`；
   * 战魂的键是阶数，按阶数升序（没有成长列表，与军衔同口径）。
   */
  private growthChainKeys(kind: "title" | "soul"): GrowthKey[] {
    return kind === "title"
      ? this.titles.listUpgrade().map((row) => row.id)
      : this.souls.listAll().map((row) => row.level);
  }

  /**
   * 算出某条成长线从 current 出发的下一阶
   *
   * @returns 下一阶的 `{ key, label, bind_gold, costs }`（key = 称号 id / 战魂阶数 / 军衔阶数）；
   *   已满阶返回 null
   * @throws GROWTH_CHANNEL_LOCKED 当前档不在升级链上（称号被切出 upgrade 渠道导致
   *   upgrade_order 清空，或战魂 / 军衔当前阶已被删除）——此时无法定位下一阶，拒绝续升
   */
  private resolveGrowthTarget(kind: GrowthKind, current: GrowthKey): GrowthTarget | null {
    if (kind === "rank") {
      // 军衔天然按阶：下一阶 = level + 1，没有 0 阶行（1 阶即起点）；#2377 起带上该阶所需道具
      const rankLevel = typeof current === "number" ? current : 0;
      const row = this.ranks.findByLevel(rankLevel + 1);
      return row ? { key: row.level, label: row.label, bind_gold: row.bind_gold, costs: parseRebirthCosts(row.costs) } : null;
    }
    const chain: GrowthTarget[] =
      kind === "title"
        ? this.titles.listUpgrade().map((row) => ({ key: row.id, label: row.label, bind_gold: row.bind_gold, costs: parseRebirthCosts(row.costs) }))
        : this.souls.listAll().map((row) => ({ key: row.level, label: row.label, bind_gold: row.bind_gold, costs: parseRebirthCosts(row.costs) }));
    if (current === 0 || current === "") return chain[0] ?? null;
    const currentIndex = chain.findIndex((row) => row.key === current);
    if (currentIndex < 0) {
      throw BizException.conflict(
        BizCode.GROWTH_CHANNEL_LOCKED,
        kind === "title" ? "当前称号不在可升级的成长链上，无法续升" : "当前战魂阶已不存在，无法续升",
      );
    }
    return chain[currentIndex + 1] ?? null;
  }

  /**
   * 商城购买（玩家侧 #304）：扣费与入包都在服务端
   *
   * 价格与商城定价管理端**同源**（mall_prices 特殊价优先，未定价走 mall_settings 统一价）——
   * 后台改价立即对购买生效。商品由 MallPricingService 目录决定（装备 / 药品 / 技能书 / 时装），
   * 非装备 id 一律 404（没有「玩家能买到别的东西」的口子）。
   *
   * 入包：存档 `data.bag` 是客户端按配置重塑的**固定尺寸网格**（Array<Array<{id,count}|null>>，
   * 见客户端 items.normalizeBagGrid），装备不可叠加、每件占一格 —— 行优先找第一个空格放入。
   * 服务端**不扩容**：网格尺寸归客户端配置管，网格里没有空格就是真的满了（20012）。
   */
  purchaseMallGood(accountId: string, roleId: string, dto: MallPurchaseDto): MallPurchaseResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与升级同一纪律：被踢下线的角色不能继续购买
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    // 商品不存在（不在上架清单）→ 404，消息经请求层弹给玩家
    const price = this.mallPricing.priceOf(dto.goodId);
    // 定价不变式（#814 / C3）：上架与改价时已经拦过，这里兜的是**导入 / 历史脏行** ——
    // `config-import` 与直接改库都能造出「售价 ≤ 回收价」的行，而那一行就是印钞机。
    // 拒绝购买而不是夹取价格：夹取会让客户端看到的价与实扣不一致（#545 的老问题）。
    this.mallPricing.ensurePriceSane(dto.goodId, price);
    // 贵族折扣（#1957，真实参与结算）：按当前贵族档的 discount 倍率乘价。
    // 折扣只作用于**售价**，不改变 ensurePriceSane 的定价不变式（那条管的是配置本身）。
    // 取整口径：floor（向玩家让利，33 × 0.9 = 29.7 收 29），最低收 1 —— 配出 0 折等于白送，
    // 印钞机风险见上面那条不变式，这里只保证不出现 0 元扣款。
    const tier = nobleTierOf(existing.recharge_total);
    const discount = tier ? tier.discount : 0;
    const payable = nobleDiscountActive(discount) ? Math.max(1, Math.floor(price * discount)) : price;
    // 购买等级服务端权威校验（#758）：客户端按钮置灰只是提前提示，不是防线
    const requiredLevel = this.mallPricing.requiredLevelOf(dto.goodId);
    // 商城门槛按**累计等级**（#1781）：转生后资格不倒退
    if (requiredLevel > totalLevelOf(existing.level, existing.reborn_offset)) {
      throw BizException.conflict(
        BizCode.MALL_LEVEL_NOT_ENOUGH,
        `购买等级不足：该商品需要 Lv.${requiredLevel}，当前 Lv.${existing.level}`,
      );
    }

    // 限购与库存（#846）：配置读库（改完立刻生效），计数在运行时表
    const { dailyLimit, lifetimeLimit, stock } = this.mallPricing.limitsOfGood(dto.goodId);
    const day = todayResetDay();
    this.purgeStaleSales(day);

    // 占位与扣款**同一个事务**：库存占上了但扣款失败（背包满 / 乐观锁冲突），
    // 必须把名额退回去 —— 否则一次失败购买就白吃一个名额，限量商品会被空转吃光。
    return this.malls.transaction(() => {
      const data = decodeStoredRoleData(existing.data);
      const bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0));
      if (bindGold < payable) {
        throw BizException.conflict(BizCode.MALL_BIND_GOLD_NOT_ENOUGH, `绑定元宝不足：还需 -e`);
      }

      // 库存：条件自增（`sold < stock` 才 +1），卖完就 false
      if (!this.malls.reserveStock(dto.goodId, stock)) {
        throw new BizException(
          BizCode.MALL_OUT_OF_STOCK,
          `该商品已售罄（全服 ${stock} 件已卖完）`,
          HttpStatus.BAD_REQUEST,
          { sold: this.malls.soldOf(dto.goodId), stock },
        );
      }
      // 今日限购：条件自增，买满就 false。`dailyLimit <= 0` = 不限购（不占位也不计数）
      if (!this.malls.reserveDaily(roleId, dto.goodId, day, dailyLimit)) {
        throw new BizException(
          BizCode.MALL_DAILY_LIMIT,
          `这件商品每天限购 ${dailyLimit} 件，明天 05:00 之后再来`,
          HttpStatus.BAD_REQUEST,
          { bought: this.malls.dailyCountOf(roleId, dto.goodId, day), dailyLimit },
        );
      }
      // 终生限购：与每日限购互斥，跨天不清；条件自增，买满就 false
      if (!this.malls.reserveLifetime(roleId, dto.goodId, lifetimeLimit)) {
        throw new BizException(
          BizCode.MALL_LIFETIME_LIMIT,
          `这件商品终生限购 ${lifetimeLimit} 件，你已经买满了`,
          HttpStatus.BAD_REQUEST,
          { bought: this.malls.lifetimeCountOf(roleId, dto.goodId), lifetimeLimit },
        );
      }

      data.bindGold = bindGold - payable;
      // #2088：时装是「外观-only」商品 —— 买进拥有清单（fashionsOwned），不进背包。
      // 判断依据是 fashions 表（目录第三条腿）：它既不是装备变体也不会被 itemTypeOf 认出，
      // 所以必须在入包分支之前单独截住，否则会走下面的「物品不存在」拒绝。
      // 渠道不受 acquire_channel 限制 —— 那是时装弹窗自己那条购买链路的开关；商城卖不卖
      // 由 mall_goods 上架行决定。价格也用商城价（上面算的 payable），不是 fashions.sell_price。
      const fashion = this.fashions.findByKey(dto.goodId);
      if (fashion) {
        const owned = this.readFashionOwned(data);
        if (owned.includes(fashion.id)) {
          throw BizException.conflict(BizCode.FASHION_NOT_OFFERED, `已拥有该时装，无需重复购买：${fashion.id}`);
        }
        owned.push(fashion.id);
        data.fashionsOwned = owned;
      } else {
        // #840：购买与拾取/发奖共用同一个入包算子（placeGoodsIntoBag）—— 之前这里是
        // putGoodIntoBag（只查 drugs、查不到按 1、不经过绑定判定），两套实现已经漂了。
        // 商品是装备变体 / 药品 / 技能书（MallPricingService 目录），itemType 认不出按脏行拒绝；
        // 技能书的职业限制只在使用时判（书不绑定，可以买给对应职业的小号），这里只管入包；
        // 装备一格一件（#837 口径），入包语义与拾取完全一致
        const itemType = itemTypeOf(dto.goodId);
        if (!itemType) {
          throw BizException.conflict(BizCode.ROLE_DATA_INVALID, `商品对应的物品不存在：${dto.goodId}`);
        }
        this.placeGoodsIntoBag(data, dto.goodId, itemType, 1);
      }

      const row: RoleRow = {
        ...existing,
        data: JSON.stringify(data),
        revision: existing.revision + 1,
        updated_at: Date.now(),
      };
      this.persistOrConflict(row, existing.revision, "购买商品");
      if (!fashion) this.broadcastGains(existing.name, [{ goodId: dto.goodId, count: 1, path: "mall" }]);
      // 行为流水（#886）：购买是「非拾取途径的物品入账」—— 地上捡的走 pick，这里走 gain
      this.eventLogs.record({
        type: EVENT_TYPE.GAIN,
        accountId,
        roleId,
        roleName: existing.name,
        mapId: this.mapAtOf(data),
        target: dto.goodId,
        amount: 1,
        detail: { source: "mall", price: payable },
      });
      // 回执带上买完之后的运行数：客户端据此就地更新「今日 2/3」「终生 1/1」「仅剩 5 件」，
      // 不用为了刷新再拉一次 mall-limits
      return MallPurchaseResultDto.fromRow(row, account.online_role_id, payable, dto.goodId, {
        dailyBought: this.malls.dailyCountOf(roleId, dto.goodId, day),
        dailyLimit,
        lifetimeBought: this.malls.lifetimeCountOf(roleId, dto.goodId),
        lifetimeLimit,
        sold: this.malls.soldOf(dto.goodId),
        stock,
      });
    });
  }

  /**
   * 清掉更早天号的限购计数（#846）：一天一次，失败只 warn
   *
   * 不清的后果是每个角色每天每件商品留一行，玩家越多长得越快；但这属于「卫生」而非
   * 「正确性」—— 表长大了也不能让购买失败，所以吞掉异常继续卖。
   */
  private purgeStaleSales(day: number): void {
    if (this.lastSalesPurgeDay === day) return;
    this.lastSalesPurgeDay = day;
    try {
      this.malls.purgeSalesBefore(day);
    } catch (error) {
      this.logger.warn(`清理过期限购计数失败（不影响购买）：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * 商城的限购 / 库存视图（#846）：客户端打开商城弹窗时拉一遍
   *
   * 只读、不动存档，所以不校验在线标记也不校验 revision —— 「能不能买」由购买链路自己判。
   * 返回**全部上架商品**（运营手挑的几十行），不按商品逐个查：一屏陈列十几件，
   * 逐件请求会出现「一半旧数一半新数」的中途态。
   */
  mallLimits(accountId: string, roleId: string): MallLimitsDto {
    this.mustOwnRole(accountId, roleId);
    return this.mallPricing.limitsOf(roleId);
  }

  /**
   * 出售 / 回收（玩家侧 #397，epic #394）：扣物与入账都在服务端
   *
   * 价格走 `sellPriceOf`（#545）：**先查运营库覆盖层，缺省回落生成物的出厂价签
   * `SELL_PRICES`**（装备 = 回收价曲线已含前后缀倍率，其余 = 条目价签）——
   * 客户端报多少都无效，它只报「卖什么、卖几件」。没有任何价签的 id 就是**不可卖**
   * （任务物 / 关键道具靠这条拦住，20018），与商城「目录之外的 id 一律 404」同口径：
   * 白名单在数据里，不在代码里。
   *
   * #545 之前这里直接读生成物：管理端把某种材料的卖价从 2 调到 20，客户端背包显示 20
   * （快照覆写生效），服务端仍按 2 付钱 —— 玩家看到的是「价签不对」，我们看到的应该是
   * 「这条链路还没接库」。
   *
   * **整单结算**：任何一条不合法（不可卖 / 数量不够）都不落库，不存在「卖了一半」的存档
   * （与 grantQuestRewards 的校验期抛错语义一致）。同 id 的多条先合并 —— 一键回收会把
   * 同一件装备的多个格子拆成多条报上来。
   */
  sellGoods(accountId: string, roleId: string, dto: SellGoodsDto): SellGoodsResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与购买 / 升级同一纪律：被踢下线的角色不能继续结算
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    const wanted = new Map<string, number>();
    for (const entry of dto.entries) {
      const count = Math.max(1, Math.floor(entry.count));
      wanted.set(entry.goodId, (wanted.get(entry.goodId) ?? 0) + count);
    }

    // 1) 计价：价签读运营库（缺省回落出厂价签），客户端报的价一概不看
    const sold: SellLineDto[] = [];
    let total = 0;
    for (const [goodId, count] of wanted) {
      const unitPrice = Math.max(0, Math.floor(sellPriceOf(goodId) ?? 0));
      if (unitPrice <= 0) {
        throw BizException.conflict(BizCode.SELL_NOT_SELLABLE, `该物品不可出售：${goodId}`);
      }
      const line = new SellLineDto();
      line.goodId = goodId;
      line.count = count;
      line.unitPrice = unitPrice;
      line.total = unitPrice * count;
      sold.push(line);
      total += line.total;
    }

    // 2) 扣物：先点数后扣，任何一条不够都整单拒绝（异常路径不落库）
    for (const line of sold) {
      this.takeGoodsFromBag(data, line.goodId, line.count, {
        code: BizCode.SELL_NOT_ENOUGH,
        message: `背包里的物品不够出售：${line.goodId}`,
      });
    }

    // 3) 入账（绑定元宝，与背包「一键回收」的展示口径一致）
    // **绑定件与未绑定件都进 `bindGold`**（#845 / B2）：绑定物品可以卖店，给的是绑定元宝。
    // 这里不需要看格子的 `bound` —— #845 收窄后从未有过「卖进流通货币」这条路
    // （2026-11-11 货币收敛后连流通货币字段都不存在了）。
    data.bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0)) + total;

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "出售物品");
    // 行为流水（#886）：一件一行（「卖了哪几件、各多少、什么价」事后要能逐条对账）。
    // 整单一次 recordMany —— 一键回收会报上几十条，逐条提交等于几十次 WAL 提交
    const mapId = this.mapAtOf(data);
    this.eventLogs.recordMany(
      sold.map((line) => ({
        type: EVENT_TYPE.CONSUME,
        accountId,
        roleId,
        roleName: existing.name,
        mapId,
        target: line.goodId,
        amount: line.count,
        detail: { reason: "sell", unitPrice: line.unitPrice, total: line.total },
      })),
    );
    return SellGoodsResultDto.fromRow(row, account.online_role_id, sold, total);
  }

  /**
   * 拾取入包（#325：地面掉落物的格子级入包，权威在服务端）
   *
   * 与商城购买同一套格子语义，多一层**叠加**：可叠加物品（药品/材料）先吃已有堆
   * （单格上限 maxStack 封顶，与客户端 StorageManager.addGood / tidyBagGrid 同口径），
   * 吃不下再占空格；装备不可叠加，每件一格。整份放不下 → 20012 拒拾，
   * **存档一个字节都不动**（地面掉落物保留，玩家腾出格子后可再拾）。
   *
   * 调用方（实时通道的 pick 帧）已按账本校验过归属 —— 账本按账号隔离，别的账号
   * 既看不到这次掉落也没有账可查；这里只对「当前在线角色」入包。
   *
   * @returns 入包后的修订号与实际写入的格子（客户端照搬合并进本地背包 + revision 基线）
   */
  pickDrop(accountId: string, goodId: string, count: number, meta: PickDropMeta = {}): PickDropResult {
    const account = this.mustAccount(accountId);
    const roleId = account.online_role_id;
    if (!roleId) throw BizException.conflict(BizCode.ROLE_NOT_FOUND, "当前没有在线角色，无法拾取");
    const existing = this.roles.findById(account.active_zone_id, roleId);
    if (!existing || existing.account_id !== accountId) {
      throw BizException.conflict(BizCode.ROLE_NOT_FOUND, "当前没有在线角色，无法拾取");
    }

    // 物品类型来自三张配置表（装备变体 / 药品 / 材料）：掉落表是管理端可改的数据，
    // 里面配上不存在的 id 要在这里拦下
    const itemType = itemTypeOf(goodId);
    if (!itemType) throw BizException.conflict(BizCode.ROLE_DATA_INVALID, `掉落物品不存在：${goodId}`);

    const data = decodeStoredRoleData(existing.data);
    const placed = this.placeGoodsIntoBag(data, goodId, itemType, Math.max(1, Math.floor(count)), meta);

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "拾取物品");
    this.broadcastGains(existing.name, [{
      goodId, count: Math.max(1, Math.floor(count)), path: "monster_drop", monsterName: meta.monsterName,
    }]);
    // 行为流水（#886）：记「捡到了什么」。地图取存档里服务端自己记下的位置 ——
    // pick 的入参里没有坐标（客户端只报 goodId 与数量），位置从 mapAt 读
    this.eventLogs.record({
      type: EVENT_TYPE.PICK,
      accountId,
      roleId,
      roleName: existing.name,
      mapId: this.mapAtOf(data),
      target: goodId,
      amount: Math.max(1, Math.floor(count)),
      detail: meta.bound ? { bound: true } : null,
    });
    return { revision: row.revision, placed, goodId, count: Math.max(1, Math.floor(count)) };
  }

  /**
   * 往存档的背包网格里放一份物品（叠加优先，行优先占空格）
   *
   * 叠加语义与客户端 `StorageManager.addGood` 完全同口径：可叠加物品先找同 id 的
   * 已有堆吃（单格 maxStack 封顶），吃不下再找空格按 maxStack 分堆；不可叠加每格一件。
   * 放不下整份时抛 20012 —— data 已被就地修改，但调用方在异常路径上不会落库，
   * 存档不受影响。
   *
   * **#789 起多一条合并条件**：绑定状态不同的两份**不合并**（`bound` 参与判定）。
   * 否则「捡到一堆绑定的药」会并进未绑定的那堆，绑定就从有变成没有（或反过来 —— 那更糟，
   * 等于白送一堆可交易品）。同状态的才并堆，于是同一种物品在背包里最多分成两堆。
   *
   * @param meta 掉落结算判定的绑定与溯源，原样写进新格子上（`from` 只对装备有意义）
   * @throws MALL_BAG_FULL 背包剩余空间放不下整份（或网格结构不合法）
   */
  private placeGoodsIntoBag(
    data: Record<string, unknown>,
    goodId: string,
    itemType: string,
    count: number,
    meta: PickDropMeta = {},
  ): Array<{ row: number; col: number; id: string; count: number; bound?: boolean; from?: BagOrigin }> {
    const bag = data.bag;
    if (!Array.isArray(bag)) throw BizException.conflict(BizCode.MALL_BAG_FULL, "背包数据不完整，无法放入物品");
    // 单格上限：唯一出口 `resolveMaxStack`（#841）—— 装备恒 1（#837 口径：装备永不重叠），
    // 药品/材料/货币道具/升级卷轴各读自己表里的 max_stack，认不出的按 99 放行
    const maxStack = resolveMaxStack(goodId);

    const placed: Array<{ row: number; col: number; id: string; count: number; bound?: boolean; from?: BagOrigin }> = [];
    let remaining = count;
    const grid = bag as unknown[][];
    /** 这一份物品自身的元数据（同一份物品写进每一格都一样，除了 count） */
    const bound = meta.bound === true;
    const from = itemType === "equipment" && meta.from ? meta.from : undefined;
    const metaColumns = (): { bound?: boolean; from?: BagOrigin } => ({
      ...(bound ? { bound: true } : {}),
      ...(from ? { from } : {}),
    });

    // 第一轮：吃已有堆（单格上限 ≥ 2 才有得吃；**绑定状态不同不并**）
    if (maxStack > 1) {
      for (let row = 0; row < grid.length && remaining > 0; row++) {
        const line = grid[row];
        if (!Array.isArray(line)) continue;
        for (let col = 0; col < line.length && remaining > 0; col++) {
          const cell = line[col];
          if (!cell || typeof cell !== "object" || (cell as Record<string, unknown>).id !== goodId) continue;
          const record = cell as Record<string, unknown>;
          // 绑定状态必须是同一桶才允许并堆（见方法注释）
          if ((record.bound === true) !== bound) continue;
          const current = Math.max(1, Math.floor(Number(record.count) || 1));
          const room = maxStack - current;
          if (room <= 0) continue;
          const take = Math.min(room, remaining);
          line[col] = { ...record, id: goodId, count: current + take } as Record<string, unknown>;
          placed.push({ row, col, id: goodId, count: current + take, ...metaColumns() });
          remaining -= take;
        }
      }
    }

    // 第二轮：占空格（可叠加按 maxStack 分堆，不可叠加每格一件）
    for (let row = 0; row < grid.length && remaining > 0; row++) {
      const line = grid[row];
      if (!Array.isArray(line)) continue;
      for (let col = 0; col < line.length && remaining > 0; col++) {
        const cell = line[col];
        if (cell && typeof cell === "object" && (cell as Record<string, unknown>).id) continue;
        const take = Math.min(maxStack, remaining);
        line[col] = { id: goodId, count: take, ...metaColumns() } as Record<string, unknown>;
        placed.push({ row, col, id: goodId, count: take, ...metaColumns() });
        remaining -= take;
      }
    }

    if (remaining > 0) throw BizException.conflict(BizCode.MALL_BAG_FULL, "背包已满，无法放入物品");
    return placed;
  }

  /** 当前在线角色的修订号（不在线返回 null）—— 拾取幂等重放应答要用 */
  onlineRevision(accountId: string): number | null {
    const account = this.accounts.findById(accountId);
    const row =
      account?.online_role_id && account
        ? this.roles.findById(account.active_zone_id, account.online_role_id)
        : undefined;
    return row ? row.revision : null;
  }

  //#region 玩家侧「用掉一件东西」的共用规则（单条接口与批量接口同一份）

  /** 每类物品对应的运行时参数键（#2062）：一张表锁死「类型 ↔ 配置字段」，加类型漏改会编译报错 */
  private static readonly ITEM_USE_PARAM_KEY: Record<ItemUseKind, keyof ItemUseParams> = {
    drug: "drugMs",
    money: "moneyMs",
    scroll: "scrollMs",
    returnStone: "returnStoneMs",
    redPacket: "redPacketMs",
    equipment: "equipmentMs",
    fashion: "fashionMs",
    bagOp: "bagOpMs",
  };

  /** 类型的中文名（拒绝文案要告诉玩家是哪一类在冷却） */
  private static readonly ITEM_USE_KIND_LABEL: Record<ItemUseKind, string> = {
    drug: "药品",
    money: "货币道具",
    scroll: "升级卷轴",
    returnStone: "回城石",
    redPacket: "红包",
    equipment: "装备",
    fashion: "时装",
    bagOp: "背包操作",
  };

  /** 批量接口里的物品 kind（DTO 那套名字）→ 冷却类型（#2062）：未登记的不占冷却 */
  private static readonly BATCH_KIND_TO_ITEM_USE: Record<string, ItemUseKind | undefined> = {
    drug: "drug",
    money: "money",
    levelScroll: "scroll",
    redPacket: "redPacket",
  };

  /** 物品冷却的键：角色 + 类型（#2062：同类互斥、跨类不干扰） */
  private itemCooldownKeyOf(roleId: string, kind: ItemUseKind): string {
    return `item-use:${roleId}:${kind}`;
  }

  /** 该类型当前配置的冷却时长（毫秒；0 = 不限制） */
  private itemUseCooldownMsOf(kind: ItemUseKind): number {
    const params = this.runtimeParams.params().itemUse;
    if (!params) return 0;
    return Math.max(0, Math.floor(Number(params[RolesService.ITEM_USE_PARAM_KEY[kind]]) || 0));
  }

  /** 造一条「某类还在冷却」的业务拒绝（`details` 带类型，客户端只灰那一类） */
  private itemCooldownBlocked(kind: ItemUseKind, remainingMs: number, cooldownMs: number): BizException {
    return new BizException(
      BizCode.ITEM_TYPE_COOLING,
      `操作太快：${RolesService.ITEM_USE_KIND_LABEL[kind]}冷却中，还需 ${(remainingMs / 1000).toFixed(1)} 秒`,
      HttpStatus.BAD_REQUEST,
      { kind, remainingMs, cooldownMs },
    );
  }

  /**
   * 占一次某类型的冷却（#2055 建，#2062 按类型）
   *
   * 调用点必须在**全部业务校验之后、写库之前**：失败请求不该吃冷却，并发请求不能
   * 都过检查。配置 0 = 不限制：立刻退掉该类型旧占位（管理端关闸要即时生效），
   * 放行且不登记。
   */
  private takeItemCooldown(roleId: string, kind: ItemUseKind): string {
    const cooldownMs = this.itemUseCooldownMsOf(kind);
    const key = this.itemCooldownKeyOf(roleId, kind);
    if (cooldownMs === 0) {
      this.useCooldowns.release(key);
      return key;
    }
    const remaining = this.useCooldowns.take(key, cooldownMs);
    if (remaining > 0) throw this.itemCooldownBlocked(kind, remaining, cooldownMs);
    return key;
  }

  /**
   * 批量接口：按**实际涉及的每类**各占一次（#2062）
   *
   * 同类整堆连用只算一次（一批 99 瓶药不该叠 99 道冷却）；涉及的多个类型互不冲突。
   * 先 `peek` 全部预检，任一类型在冷却中就整单拒绝（一个都不占），全通过再逐个占位 ——
   * 预检与占位之间没有 `await`，不会插进别的请求。
   *
   * @returns 已占位的键清单（写库失败由调用方逐个 `release`）
   */
  private takeItemCooldowns(roleId: string, kinds: readonly ItemUseKind[]): string[] {
    const unique = [...new Set(kinds)];
    for (const kind of unique) {
      const cooldownMs = this.itemUseCooldownMsOf(kind);
      if (cooldownMs === 0) continue;
      const remaining = this.useCooldowns.peek(this.itemCooldownKeyOf(roleId, kind));
      if (remaining > 0) throw this.itemCooldownBlocked(kind, remaining, cooldownMs);
    }
    const taken: string[] = [];
    for (const kind of unique) {
      const cooldownMs = this.itemUseCooldownMsOf(kind);
      const key = this.itemCooldownKeyOf(roleId, kind);
      if (cooldownMs === 0) {
        this.useCooldowns.release(key);
        continue;
      }
      this.useCooldowns.take(key, cooldownMs);
      taken.push(key);
    }
    return taken;
  }

  /**
   * 玩家侧写入口的公共前置：账号 → 归属 → 在线 → 修订号，全过才解码存档
   *
   * 四条顺序固定，且每条使用路径都**必须**全做：少任何一条就是
   * 「改包能替别人的角色用药」「被管理员踢下线还能继续用东西」「并发写入互相覆盖」。
   * 抽出来是为了让单条（drug-use / money-use / level-scroll-use）与批量（bag-use-batch）
   * 四条入口不可能漏掉其中一步。
   */
  private beginUseWrite(accountId: string, roleId: string, revision: number) {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与升级 / 购买 / 背包操作同一纪律：被踢下线的角色不能继续写
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }
    return { account, existing, data: decodeStoredRoleData(existing.data) };
  }

  /** 背包某格现在是什么 id（空格 / 越界返回空串；只读，不抛）—— 批量使用按 id 判「走哪条规则」 */
  private peekBagId(data: Record<string, unknown>, row: number, col: number): string {
    const bag = data.bag;
    const line = Array.isArray(bag) ? (bag as unknown[])[row] : undefined;
    const cell = Array.isArray(line) ? (line as unknown[])[col] : undefined;
    if (!cell || typeof cell !== "object") return "";
    const id = (cell as Record<string, unknown>).id;
    return typeof id === "string" ? id : "";
  }

  /**
   * 用药结算一次（#308 / #848；#2055 起冷却由调用方按类型判）：回复 → 各自封顶 → 扣一格，全部落在 `data` 上
   *
   * 口径与客户端 `resolveDrugRecovery` 对齐（drugs 表存的是**按键求和后的单值**）：
   * hp = effect_hp + effect_hp_percent ÷ 100 × maxHp，魔法同理，四舍五入，负值按 0。
   * maxHp / maxMp 用**服务端重算**的战斗属性；重算不出（旧存档 / 等级不在曲线里）退回存档值 ——
   * 用药是恢复性操作，兜底比拒绝更符合玩家预期。
   *
   * 失败一律抛 BizException（20013 目标不合法 / 20014 血蓝已满；冷却由调用方按类型判（药品类）后抛 20048），
   * 由调用方决定「整单失败」还是「记一条跳过」。调用前必须已经结算过自然回复（见 settleVitalsAuthority）。
   */
  private applyDrugUse(
    data: Record<string, unknown>,
    existing: RoleRow,
    level: number,
    row: number,
    col: number,
  ): { drugId: string; recoveredHp: number; recoveredMp: number } {
    const cell = this.readBagCell(data, row, col);
    // 格子里必须是药品表里登记过的 id：背包里也可能有装备 / 材料，那些不走用药
    const drug = this.drugs.findByKey(cell.id);
    if (!drug) throw BizException.conflict(BizCode.DRUG_USE_TARGET_INVALID, "该格子不是可使用的药品");

    // 有没有可生效的回复分量（配置四项全 0 的药等于没实现）
    const healsHp = drug.effect_hp > 0 || drug.effect_hp_percent > 0;
    const healsMp = drug.effect_mp > 0 || drug.effect_mp_percent > 0;
    if (!healsHp && !healsMp) {
      throw BizException.conflict(BizCode.DRUG_USE_TARGET_INVALID, "该药品没有任何生效的回复效果");
    }

    const { maxHp, maxMp } = this.resolveResourceLimits(existing, data, level);
    const hp = Math.max(0, Math.floor(Number(data.hp) || 0));
    const mp = Math.max(0, Math.floor(Number(data.mp) || 0));
    // 血蓝都已满（该药对应的资源都回不动）→ 拒用不扣药（与客户端预检同一判定式）
    const hpFull = hp >= maxHp;
    const mpFull = mp >= maxMp;
    if ((!healsHp || hpFull) && (!healsMp || mpFull)) {
      throw BizException.conflict(BizCode.DRUG_RESOURCE_FULL, healsHp ? "血量已满，无需使用" : "魔法值已满，无需使用");
    }

    // 冷却改由调用方按类型判（#2062）：在所有校验之后、写库之前占该类的一次，
    // 这里只结算回复量与扣格 —— `drugs.cooldown` 不再产生独立的单品冷却。

    // 未封顶期望回复量（负值按 0 —— 配置写错不会倒扣血蓝）
    const expectHp = healsHp ? Math.max(0, Math.round(drug.effect_hp + (drug.effect_hp_percent / 100) * maxHp)) : 0;
    const expectMp = healsMp ? Math.max(0, Math.round(drug.effect_mp + (drug.effect_mp_percent / 100) * maxMp)) : 0;
    // 各自封顶后生效（血满蓝不满也照用，只回蓝的部分）
    const recoveredHp = healsHp && !hpFull ? Math.min(maxHp, hp + expectHp) - hp : 0;
    const recoveredMp = healsMp && !mpFull ? Math.min(maxMp, mp + expectMp) - mp : 0;
    if (healsHp && !hpFull) data.hp = hp + recoveredHp;
    if (healsMp && !mpFull) data.mp = mp + recoveredMp;

    // 扣减数量（药品可叠加，减到 0 清格；**只改 count，bound / from 原样保留** —— #816）
    this.writeBagCount(data, row, col, Math.max(1, cell.count) - 1);
    return { drugId: drug.id, recoveredHp, recoveredMp };
  }

  /**
   * 货币道具结算一次（#785 / #847）：金额与币种只读 `money_items` 表 → 入账 → 扣一格
   *
   * 客户端只报「用哪一格」：运营把 100000 改成 1，玩家下次使用就只加 1，改包也改不出钱。
   * 与用药的区别：不结算血蓝、不判「已满」。失败抛 20023（目标不合法）；
   * 冷却由调用方按类型判（药品类）后抛 20048（#2055，批内只占一次）。
   */
  private applyMoneyUse(
    data: Record<string, unknown>,
    row: number,
    col: number,
  ): { itemId: string; currency: MoneyKind; amount: number; balance: number } {
    const cell = this.readBagCell(
      data,
      row,
      col,
      BizCode.MONEY_ITEM_USE_TARGET_INVALID,
      "该格子为空，没有可使用的货币道具",
    );
    const item = this.moneyItems.findByKey(cell.id);
    if (!item) {
      throw BizException.conflict(BizCode.MONEY_ITEM_USE_TARGET_INVALID, "该格子不是可使用的货币道具");
    }
    if (!(MONEY_KINDS as readonly string[]).includes(item.currency)) {
      // 2026-11-11 货币收敛（#843、#844）：只认 bindGold 一种。库里存的 legacy 币种
      // （手改库 / 旧币种行没清干净）→ 拒用，不往不存在的字段上写钱。
      throw BizException.conflict(BizCode.MONEY_ITEM_USE_TARGET_INVALID, "该货币道具的币种不合法");
    }
    const currency = item.currency as MoneyKind;
    const amount = Math.max(0, Math.floor(Number(item.amount) || 0));
    if (amount <= 0) {
      throw BizException.conflict(BizCode.MONEY_ITEM_USE_TARGET_INVALID, "该货币道具没有配置入账金额");
    }

    // 冷却由调用方按类型判（#2062）：这里只做入账与扣格，旧的固定 1 秒单品冷却已退场。

    // 入账（负数存量按 0 起算 —— 与升级 / 购买处的账本读法同一式）
    const balance = Math.max(0, Math.floor(Number(data[currency]) || 0)) + amount;
    data[currency] = balance;

    // 扣减数量（可叠加，减到 0 清格；**只改 count，bound / from 原样保留** —— #816）
    this.writeBagCount(data, row, col, Math.max(1, cell.count) - 1);
    return { itemId: item.id, currency, amount, balance };
  }

  /**
   * 升级卷轴结算一次（#787）：**硬性 +1 级**（不看经验），属性重算 + 补满血蓝，扣一格
   *
   * 三条判定，顺序有意义：
   * 1. **区间**（`min_level ~ max_level`，读库，改完立刻生效）：用出这段就 20025「该换卷了」；
   * 2. **等级上限**（`roleMaxLevel`）：到顶给 20026（「抬上限」与「加卷轴」是两件事）；
   * 3. 属性重算 + 补满血蓝（A7「升级统一回满」），并把 `data.level` 一起写（B11）。
   *
   * `fromLevel` 由调用方给：批量里可能连着升几级，必须用**当前**等级判区间，不能用请求进来时那份。
   * 失败抛 20024 / 20025 / 20026。
   */
  private applyLevelScroll(
    roleId: string,
    data: Record<string, unknown>,
    fromLevel: number,
    /** 累计等级的门槛和（#1781）：区间按「累计等级」判，不按当前等级 —— 转生后当前 10 级，
     * 累计 1010，该用 1000 段的卷，而不是又能拿 Lv1 卷一路刷回去 */
    rebornOffset: number,
    row: number,
    col: number,
  ): { scrollId: string; fromLevel: number; toLevel: number; exp: number } {
    const cell = this.readBagCell(
      data,
      row,
      col,
      BizCode.LEVEL_SCROLL_USE_TARGET_INVALID,
      "该格子为空，没有可使用的升级卷轴",
    );
    const scroll = this.levelScrolls.findByKey(cell.id);
    if (!scroll) {
      throw BizException.conflict(BizCode.LEVEL_SCROLL_USE_TARGET_INVALID, "该格子不是可使用的升级卷轴");
    }

    const minLevel = Math.floor(Number(scroll.min_level) || 0);
    const maxLevel = Math.floor(Number(scroll.max_level) || 0);
    // 区间本身坏掉（手改库 / 老数据 0 值）→ 拒用而不是「任何等级都能用」
    if (minLevel < 1 || maxLevel < minLevel) {
      throw BizException.conflict(BizCode.LEVEL_SCROLL_USE_TARGET_INVALID, "该升级卷轴的等级区间配置不合法");
    }
    const judgeLevel = totalLevelOf(fromLevel, rebornOffset);
    if (judgeLevel < minLevel || judgeLevel > maxLevel) {
      // 转生角色「当前等级」与「累计等级」不是同一个数（面板上是「3转300级」，判定用的是
      // 累计 1000 级，#1781）—— 只报累计等级玩家会以为算错了，两个都报出来
      const levelText =
        rebornOffset > 0 ? `累计 ${judgeLevel} 级，当前 ${fromLevel} 级` : `当前 ${judgeLevel} 级`;
      throw BizException.conflict(
        BizCode.LEVEL_SCROLL_LEVEL_OUT_OF_RANGE,
        `「${scroll.label}」只能在 ${minLevel} ~ ${maxLevel} 级使用（${levelText}）`,
      );
    }

    const cap = this.roleMaxLevel();
    if (fromLevel >= cap) {
      throw BizException.conflict(BizCode.LEVEL_SCROLL_MAX_LEVEL_REACHED, `已达到等级上限（${cap} 级），升级卷轴用不了`);
    }

    const toLevel = fromLevel + 1;
    const exp = Math.max(0, Math.floor(Number(data.exp) || 0));
    // 等级变了属性就变：服务端重算写回存档（权威值），血蓝按升级惯例补满。
    // `data.level` 也要一起写（B11）—— 卷轴以前只改列，文档里那份停在旧等级
    data.level = toLevel;
    // 硬性 +1 级也是「升一级」：技能点照 +1（#828 的「每级 +1」一把尺子）
    data.skillPoints = skillPointsOf(data.skillPoints) + SKILL_POINTS_PER_LEVEL;
    this.applyAuthoritativeAttributes(toLevel, data, roleId);
    data.hp = typeof data.maxHp === "number" ? data.maxHp : data.hp;
    data.mp = typeof data.maxMp === "number" ? data.maxMp : data.mp;

    // 扣减数量（可叠加，减到 0 清格；**只改 count，bound / from 原样保留** —— #816）
    this.writeBagCount(data, row, col, Math.max(1, cell.count) - 1);
    return { scrollId: scroll.id, fromLevel, toLevel, exp };
  }

  //#endregion

  /**
   * 药品使用（玩家侧 #308）：回复结算与格子扣减都在服务端
   *
   * 客户端只报「用背包哪一格」，这里完成整条链：格子校验 → 查 drugs 表（管理端改回复量
   * 即时生效，与 #258 怪物数值读库同一取向）→ 回复量合成 → 血蓝各自封顶 → 扣减格子 →
   * revision 原子 +1。
   *
   * 回复量口径与客户端 `resolveDrugRecovery` 对齐（drugs 表存的是**按键求和后的单值**）：
   * hp = effect_hp + effect_hp_percent ÷ 100 × maxHp，魔法同理，四舍五入，负值按 0。
   * maxHp / maxMp 用**服务端重算**的战斗属性（与 combat 比对同源，客户端报多少不算数）；
   * 等级不在成长曲线里（重算不出）时退回存档里客户端上报的那份 —— 用药是恢复性操作，
   * 兜底比拒绝更符合玩家预期。
   *
   * 失败路径：20013 格子为空 / 非药品 / 无生效回复量；20014 血蓝均已满（回复不动任何一项）；
   * 冷却由**服务端按类型判**（20048，`runtime_params.item_use.drugMs`，#2062），
   * 客户端那份倒计时只是省往返 —— 改包绕不过服务端。
   */
  useDrug(accountId: string, roleId: string, dto: DrugUseDto): DrugUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    // 先结算自然回复再判「已满」（#596）：两次用药之间攒的回复要先入账，
    // 否则攒一会儿就够满的药会被误判成「无需使用」拒掉
    settleVitalsAuthority(data, data, Date.now(), this.mpRecoverPerSecond());
    // 回复 / 封顶 / 扣格都在助手里面（与批量接口同一份规则）；校验全过才占药品冷却
    const outcome = this.applyDrugUse(data, existing, Math.max(1, Math.floor(existing.level)), dto.row, dto.col);
    const cooldownKey = this.takeItemCooldown(roleId, "drug");

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "使用药品", cooldownKey);
    // 行为流水（#886）：药是消耗品，「用了什么、回了多少」记一条
    this.eventLogs.record({
      type: EVENT_TYPE.CONSUME,
      accountId,
      roleId,
      roleName: existing.name,
      mapId: this.mapAtOf(data),
      target: outcome.drugId,
      amount: 1,
      detail: { reason: "drug", hp: outcome.recoveredHp, mp: outcome.recoveredMp },
    });
    const result = DrugUseResultDto.fromRow(
      row,
      account.online_role_id,
      outcome.drugId,
      outcome.recoveredHp,
      outcome.recoveredMp,
    );
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 货币道具使用（玩家侧 #785）：入账与扣减都在服务端
   *
   * 货币直接对应角色存档的唯一账本字段（`role-authority.ts` 的 `SERVER_LEDGER_FIELDS`）：
   * `bindGold`（绑定元宝；2026-11-11 收敛后只剩 bindGold 一种，#843、#844）。客户端只报「用背包哪一格」，**金额与币种一律读
   * `money_items` 表** —— 运营把 100000 改成 1，玩家下次使用就只加 1，改包也改不出钱。
   *
   * 与用药的区别：不结算血蓝、不判「已满」；冷却只锁货币道具这一类（#2062，与换装 / 红包互不干扰），
   * 时长读 `runtime_params.item_use.moneyMs` —— 改包不能再把 999 个道具在一秒内变现（#847）。
   *
   * 失败路径：20023 格子为空 / 格子里不是货币道具 / 该行没有配置入账金额；
   * 20048 货币道具冷却中；
   * 带上 revision 时乐观锁语义与 role.save 相同（20006）；被踢下线 20007。
   */
  useMoneyItem(accountId: string, roleId: string, dto: MoneyUseDto): MoneyUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    // 校验 / 入账 / 扣格都在助手里面（与批量接口同一份规则）；校验全过才占货币道具冷却
    const outcome = this.applyMoneyUse(data, dto.row, dto.col);
    const cooldownKey = this.takeItemCooldown(roleId, "money");

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "使用货币道具", cooldownKey);
    return MoneyUseResultDto.fromRow(
      row,
      account.online_role_id,
      outcome.itemId,
      outcome.currency,
      outcome.amount,
      outcome.balance,
    );
  }

  /**
   * 礼包使用（玩家侧 #2170）：扣一格礼包 → 展开内容走统一发奖
   *
   * 客户端只报「用哪一格」，礼包内容一律读 `gift_packs` 表 —— 运营改了内容，
   * 玩家下次使用就按新清单发。发奖主体复用 `applyRewards`（与任务 / 成就 / 邮件同一出口），
   * 因此入包 / 流水 / 升级口径完全一致；礼包自身只做「定位 + 扣格 + 展开」。
   *
   * 三道判定：格子不是礼包 → 20040；礼包 id 没配过 → 404（50178）；内容里有物品已不存在 →
   * 20003（发奖处拦，整单拒绝、不扣格）。
   */
  useGift(accountId: string, roleId: string, dto: GiftUseDto): GiftUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    const cell = this.readBagCell(data, dto.row, dto.col, BizCode.GIFT_USE_TARGET_INVALID, "该格子为空，没有可使用的礼包");
    const giftId = cell.id;
    const pack = this.gameConfig.findGiftPack(giftId);
    if (!pack) {
      throw BizException.conflict(BizCode.GIFT_USE_TARGET_INVALID, "该格子不是可使用的礼包");
    }
    // 按礼包配的获取方式展开：all = 全部；random = 按权重不放回随机抽 N 种整条发
    const allItems = parseGiftItemsJson(pack.items);
    const items = pack.mode === "random"
      ? weightedPick(allItems, Math.max(0, pack.random_count))
      : allItems;
    // 扣一格礼包（可叠加，减到 0 清格；bound / from 原样保留）
    this.writeBagCount(data, dto.row, dto.col, Math.max(1, cell.count) - 1);

    // 构造扣格后的临时行，交给统一发奖主体：入包 / 升级 / 流水 / 落库一次完成
    const afterConsume: RoleRow = { ...existing, data: JSON.stringify(data) };
    const rewards = {
      bindGold: 0,
      exp: 0,
      items: items.map((item) => ({ goodId: item.goodId, count: item.count })),
    };
    this.applyRewards(afterConsume, null, rewards, `gift:${giftId}`);

    // applyRewards 已落库并 revision+1，再从库重读这份权威行作为应答
    const saved = this.roles.findById(account.active_zone_id, roleId) ?? existing;
    return GiftUseResultDto.fromRow(
      saved,
      account.online_role_id,
      giftId,
      items.map((item) => ({ goodId: item.goodId, count: item.count })),
    );
  }

  /**
   * 升级卷轴使用（玩家侧 #787）：**硬性 +1 级**，不扣经验
   *
   * 与经验升级的区别就在「不看 `exp` 够不够」：攒够不够是运营的另一条线（打怪 / 泡点），
   * 卷轴是花钱买的一级 —— 所以经验原样保留（下次打怪入账时继续按曲线判定），也不清零。
   *
   * 三条判定，顺序有意义：
   * 1. **区间**（`min_level ~ max_level`，读库，改完立刻生效）：Lv1 用完正好到 1000 级，
   *    再点就是 20025「该换卷了」—— 这是卷轴的核心规则，不是配错；
   * 2. **等级上限**（`roleMaxLevel`）：到顶了给 20026（「抬上限」与「加卷轴」是两件事，
   *    运维看到码要知道去改哪个）；
   * 3. 属性重算 + 补满血蓝：与经验升级同一个惯例（A7「升级统一回满」，四条路径一致），
   *    血蓝上限也跟着新等级走；同时把 `data.level` 与列一起写（B11）。
   *
   * 失败路径：20024 格子为空 / 不是升级卷轴 / 区间配置不合法；20025 等级不在区间内；
   * 20026 已到等级上限；带 revision 时乐观锁与 role.save 同义（20006）；被踢下线 20007。
   */
  useLevelScroll(accountId: string, roleId: string, dto: LevelScrollUseDto): LevelScrollUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    // 区间 / 上限 / 属性重算 / 扣格都在助手里面（与批量接口同一份规则）
    const outcome = this.applyLevelScroll(
      roleId,
      data,
      Math.max(1, Math.floor(existing.level)),
      Math.max(0, Math.floor(Number(existing.reborn_offset) || 0)),
      dto.row,
      dto.col,
    );
    const cooldownKey = this.takeItemCooldown(roleId, "scroll");

    const row: RoleRow = {
      ...existing,
      level: outcome.toLevel,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "使用升级卷轴", cooldownKey);
    const result = LevelScrollUseResultDto.fromRow(
      row,
      account.online_role_id,
      outcome.scrollId,
      outcome.fromLevel,
      outcome.exp,
      this.expNeedOf(outcome.toLevel),
    );
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 技能书使用（#2164）：扣一格 + 把教会技能写进 `data.skills`
   *
   * 服务端权威：`skill_books` 表决定这本书教什么技能，客户端只报「用哪一格」。
   * 已学会时**不扣书**地拒掉 —— 扣了只会让玩家手里少一本没用的书；
   * 配置里技能不存在 / 指向基础攻击也拒用（那种书学不到东西）；
   * 书的 occupation 限定职业时，非该职业的角色同样不扣书地拒用（4 = 全职业）。
   * 成功后只写 `data.skills` 与格子数量，revision 原子 +1；不重算属性、不动技能点。
   */
  useSkillBook(accountId: string, roleId: string, dto: SkillBookUseDto): SkillBookUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    const cell = this.readBagCell(
      data,
      dto.row,
      dto.col,
      BizCode.SKILL_BOOK_USE_TARGET_INVALID,
      "该格子为空，没有可使用的技能书",
    );
    const book = this.skillBooks.findByKey(cell.id);
    const skillId = String(book?.skill_id ?? "");
    const skill = skillId ? skillOf(skillId) : null;
    if (!book || !skill || skill.isBasicAttack === true) {
      throw BizException.conflict(BizCode.SKILL_BOOK_USE_TARGET_INVALID, "该格子不是可使用的技能书");
    }
    // 职业限制（#2164）：4 = 全职业；其余必须与角色职业同码。职业不符**不扣书** ——
    // 这本书可以给对应职业的小号用，别让玩家白白损失一份道具。
    const bookOccupation = String(book.occupation ?? "4");
    if (bookOccupation !== "4" && bookOccupation !== existing.occupation) {
      const label = OCCUPATION_LABELS[bookOccupation] ?? `职业 ${bookOccupation}`;
      throw BizException.conflict(
        BizCode.SKILL_BOOK_OCCUPATION_MISMATCH,
        `这本书仅限${label}使用，当前角色用不了`,
      );
    }
    const levels = skillLevelsOf(data.skills);
    if (levels[skillId] !== undefined) {
      throw BizException.conflict(BizCode.SKILL_ALREADY_LEARNED, `已经学会「${skill.label ?? skillId}」了，不用再用这本书`);
    }
    levels[skillId] = 1;
    data.skills = levels;
    this.writeBagCount(data, dto.row, dto.col, Math.max(1, cell.count) - 1);

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "使用技能书");
    this.eventLogs.record({
      type: EVENT_TYPE.CONSUME,
      accountId,
      roleId,
      roleName: existing.name,
      mapId: this.mapAtOf(data),
      target: book.id,
      amount: 1,
      detail: { reason: "skillBook", skillId },
    });
    return SkillBookUseResultDto.fromRow(row, account.online_role_id, book.id, skillId);
  }

  /**
   * 回城石使用（#1780）：扣一格 + 把 `mapAt` 写成目标安全图
   *
   * 与服务端换图链路的关系：这里**只写位置**（`data.mapAt`），真正的进图还走客户端那条
   * `mapEnter` → `worldJoin`。这不是「客户端说了算」—— 服务端先把 `mapAt` 写成目标图，
   * 于是 `mapEnterRejectOf` 判「目标图 == 服务端记的位置」直接放行、`transferOf` 判
   * 「不算换图」既不收钱也不吃冷却；客户端拿回执里的 `mapId / landing` 只是去加载资源。
   *
   * 目标图**每次现读库**（不是快照）：运营把石头改指别的城、把目标图改成野外、
   * 或关掉「允许被拉人 / 回城」，下一次使用立刻按新配置判。
   *
   * 失败路径：
   * - 20032 格子为空 / 不是回城石；
   * - 20035 目标图不存在 / 不是安全地图 / 关了 `allow_recall` / 没设复活点（**不扣数量**）；
   * - 20033 已经站在目标图上（同样不扣 —— 扣了却什么都没发生，玩家会以为道具坏了）；
   * - 带 revision 时乐观锁语义与 role.save 相同（20006）；被踢下线 20007。
   *
   * **不受「战斗中禁止传送」限制**：回城石是逃命道具，与普通传送的代价不是一回事
   * （`map_rules.deny_transfer_in_combat` 只管 `worldJoin` 那条路）。
   */
  useReturnStone(accountId: string, roleId: string, dto: ReturnStoneUseDto): ReturnStoneUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    const outcome = this.applyReturnStoneUse(data, dto.row, dto.col);
    const cooldownKey = this.takeItemCooldown(roleId, "returnStone");

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "使用回城石", cooldownKey);
    // 行为流水（#886）：记「从哪张图回哪张图」，出纠纷时能对上
    this.eventLogs.record({
      type: EVENT_TYPE.CONSUME,
      accountId,
      roleId,
      roleName: existing.name,
      mapId: outcome.fromMapId,
      target: outcome.stoneId,
      amount: 1,
      detail: { reason: "return-stone", toMapId: outcome.mapId },
    });
    return ReturnStoneUseResultDto.fromRow(
      row,
      account.online_role_id,
      outcome.stoneId,
      outcome.mapId,
      outcome.mapLabel,
      outcome.x,
      outcome.y,
    );
  }

  /**
   * 回城石结算一次（#1780）：校验 → 写 `mapAt` → 扣一格，全部落在 `data` 上
   *
   * 判据都要现读库（`maps` / `map_rules` / `return_stones`）：配置改完立刻生效，
   * 所以使用路径不能只看保存那一刻的结论。
   *
   * 目标图没设复活点时**拒用而不是「落到图心」**：图心可能是墙里，玩家会卡住；
   * 而且「回城石把人扔进墙」这件事在日志里看不出原因。拒用 + 点名「去地图页点复活点」
   * 是运营能立刻处理的状态。
   */
  private applyReturnStoneUse(
    data: Record<string, unknown>,
    row: number,
    col: number,
  ): {
    stoneId: string;
    mapId: string;
    mapLabel: string;
    x: number;
    y: number;
    fromMapId: string | null;
  } {
    const cell = this.readBagCell(
      data,
      row,
      col,
      BizCode.RETURN_STONE_USE_TARGET_INVALID,
      "该格子为空，没有可使用的回城石",
    );
    const stone = this.returnStones.findByKey(cell.id);
    if (!stone) {
      throw BizException.conflict(BizCode.RETURN_STONE_USE_TARGET_INVALID, "该格子不是可使用的回城石");
    }
    const mapId = stone.target_map_id;
    if (!mapId || !this.maps.exists(mapId)) {
      throw BizException.conflict(
        BizCode.RETURN_STONE_TARGET_UNAVAILABLE,
        `「${stone.label}」的目标地图 ${mapId || "(空)"} 不存在 —— 请管理员在「回城石」页改一个目标图`,
      );
    }
    const detail = this.maps.detail(mapId);
    if (detail.type !== MapType.NORMAL) {
      throw BizException.conflict(
        BizCode.RETURN_STONE_TARGET_UNAVAILABLE,
        `「${stone.label}」的目标地图「${detail.label}」已经不是安全地图 —— 回城石只能回城`,
      );
    }
    if (!this.maps.rulesConfigOf(mapId).allowRecall) {
      throw BizException.conflict(
        BizCode.RETURN_STONE_TARGET_UNAVAILABLE,
        `「${detail.label}」当前不接受回城（地图规则里「允许被拉人 / 回城」是关的）`,
      );
    }
    const revive = detail.revivePoint;
    if (!revive) {
      throw BizException.conflict(
        BizCode.RETURN_STONE_TARGET_UNAVAILABLE,
        `「${detail.label}」还没设复活点 —— 请管理员在「地图管理」里给它点一个复活点，回城石才有落点`,
      );
    }
    const fromMapId = this.mapAtOf(data);
    // #2404：历史上可能出现 `mapAt`（服务端权威）与 `onMap`（客户端加载场景读的图）不一致的脏档
    // （副本收场只写 mapAt、旧存档延迟保存把 onMap 带回副本地图）。此时玩家画面上**不在**目标图，
    // 不能拿 mapAt 一句「你已经在城里」把回城石拒掉 —— 那正是卡死在副本里出不去的现场。
    // 只有两份位置一致时才算「已在该图」，不一致就放行并顺手把 onMap 纠回目标图。
    if (fromMapId === mapId && (!data.onMap || data.onMap === mapId)) {
      throw BizException.conflict(
        BizCode.RETURN_STONE_SAME_MAP,
        `你已经在「${detail.label}」，不用使用回城石`,
      );
    }
    // 位置由服务端写（#606 的口径）：`mapAt` 是「他本来就在这」的唯一判据，
    // 写成目标图之后，客户端那条 worldJoin 才算「回到自己的图」，而不是「新去一张图」。
    // `onMap` 一并写（#2404）：客户端重载场景读的是它，不能让服务端承认的位置与客户端场景各说一套。
    data.mapAt = mapId;
    data.onMap = mapId;
    // 扣减数量（可叠加，减到 0 清格；**只改 count，bound / from 原样保留** —— #816）
    this.writeBagCount(data, row, col, Math.max(1, cell.count) - 1);
    return { stoneId: stone.id, mapId, mapLabel: detail.label, x: revive.cx, y: revive.cy, fromMapId };
  }

  /**
   * 红包使用（玩家侧 #1798）：额度换算入账 + 累计充值额度，两笔都在服务端
   *
   * 与货币道具（#785）的差异就在第二笔账：红包除了把绑定元宝写进 `data.bindGold`，
   * 还要按「元」累进 `data.rechargeTotal`（服务端账本字段，贵族档位按它判）。
   * 客户端只报「用背包哪一格」，**额度与比例一律读库** —— 比例是单行配置
   * （`exchange_rates`），每次使用现读：运营改了比例，下一颗红包立刻按新比例到账。
   *
   * 红包自有一道闸（#2062，时长读 `runtime_params.item_use.redPacketMs`），与药品 / 换装互不干扰：
   * 兑换是资金路径，没有间隔改包就能把 999 颗红包在一秒内变现。
   *
   * 失败路径：20043 格子为空 / 格子里不是红包 / 红包行已被删 / 额度没配；
   * 20044 兑换比例还没配置（管理端先去设）；20048 货币道具冷却中；
   * 带 revision 时乐观锁语义与 role.save 相同（20006）；被踢下线 20007。
   */
  useRedPacket(accountId: string, roleId: string, dto: RedPacketUseDto): RedPacketUseResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    const outcome = this.applyRedPacketUse(data, dto.row, dto.col);
    const cooldownKey = this.takeItemCooldown(roleId, "redPacket");

    const rechargeTotal = outcome.rechargeTotal;
    const row: RoleRow = {
      ...existing,
      recharge_total: rechargeTotal,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "使用红包", cooldownKey);
    // 行为流水（#886）：记「额度 × 比例 = 到账」，出纠纷时能对上账
    this.eventLogs.record({
      type: EVENT_TYPE.CONSUME,
      accountId,
      roleId,
      roleName: existing.name,
      mapId: this.mapAtOf(data),
      target: outcome.itemId,
      amount: 1,
      detail: { reason: "red-packet", amountYuan: outcome.amountYuan, bindGoldPerYuan: outcome.bindGoldPerYuan, bindGoldGranted: outcome.bindGoldGranted, rechargeTotal },
    });
    return RedPacketUseResultDto.fromRow(
      row,
      account.online_role_id,
      outcome.itemId,
      outcome.amountYuan,
      outcome.bindGoldPerYuan,
      outcome.bindGoldGranted,
      outcome.balance,
      rechargeTotal,
    );
  }

  /**
   * 红包结算一次（#1798）：校验 → 比例换算 → 双账入账 → 扣一格
   *
   * 比例与红包行都**现读库**（配置改完立刻生效）；两笔账写**同一个存档文档**：
   * `bindGold` 与 `rechargeTotal` 都是服务端账本字段（`SERVER_LEDGER_FIELDS`），
   * 任何一条客户端上报值都会被 `enforceAuthority` 按库覆盖。
   */
  private applyRedPacketUse(
    data: Record<string, unknown>,
    row: number,
    col: number,
  ): { itemId: string; amountYuan: number; bindGoldPerYuan: number; bindGoldGranted: number; balance: number; rechargeTotal: number } {
    const cell = this.readBagCell(
      data,
      row,
      col,
      BizCode.RED_PACKET_USE_TARGET_INVALID,
      "该格子为空，没有可使用的红包",
    );
    const packet = this.redPackets.findByKey(cell.id);
    if (!packet) {
      throw BizException.conflict(BizCode.RED_PACKET_USE_TARGET_INVALID, "该格子不是可使用的红包");
    }
    const amountYuan = Math.max(0, Math.floor(Number(packet.amount_yuan) || 0));
    if (amountYuan <= 0) {
      throw BizException.conflict(BizCode.RED_PACKET_USE_TARGET_INVALID, "该红包没有配置额度（元）");
    }
    const bindGoldPerYuan = Math.max(0, Math.floor(Number(this.exchangeRates.get()?.bind_gold_per_yuan) || 0));
    if (bindGoldPerYuan <= 0) {
      throw BizException.conflict(
        BizCode.EXCHANGE_RATE_NOT_CONFIGURED,
        "兑换比例还没配置 —— 请管理员在「兑换比例」页设一个「1 元 = N 绑定元宝」",
      );
    }
    const bindGoldGranted = amountYuan * bindGoldPerYuan;

    // 冷却由调用方按类型判（#2062）：这里只做双账入账与扣格，旧的固定 1 秒单品冷却已退场。

    // 双账入账：绑定元宝（余额按 0 起算，与升级 / 购买处的账本读法同一式）+ 累计充值额度
    const balance = Math.max(0, Math.floor(Number(data.bindGold) || 0)) + bindGoldGranted;
    data.bindGold = balance;
    const rechargeTotal =
      Math.max(0, Math.floor(Number(data.rechargeTotal) || 0)) + amountYuan;
    data.rechargeTotal = rechargeTotal;

    // 扣减数量（可叠加，减到 0 清格；**只改 count，bound / from 原样保留** —— #816）
    this.writeBagCount(data, row, col, Math.max(1, cell.count) - 1);
    return { itemId: packet.id, amountYuan, bindGoldPerYuan, bindGoldGranted, balance, rechargeTotal };
  }

  //#region 抽奖（#1818）

  /**
   * 奖池清单（玩家侧）：回全部**启用中**的池（空池也下发，available=false），概率与今日已抽都由服务端算好
   *
   * 现读库不进快照：限抽计数是运行时数据，配置快照永远到不了它；消耗 / 权重也是
   * 「点一下就到账」的资金路径，打开弹窗现拉一次最稳（#739 的判据反过来用）。
   */
  lotteryInfo(accountId: string, roleId: string): LotteryInfoDto {
    const existing = this.onlineRoleOrThrow(accountId, roleId);
    const day = todayResetDay();
    const pools = this.lottery.listAll().filter((row) => row.enabled === 1);
    const itemsByPool = new Map<string, LotteryItemRow[]>();
    for (const item of this.lottery.listItemsOfPools(pools.map((row) => row.id))) {
      const list = itemsByPool.get(item.pool_id) ?? [];
      list.push(item);
      itemsByPool.set(item.pool_id, list);
    }
    const views: LotteryPoolViewDto[] = [];
    for (const pool of pools) {
      const items = itemsByPool.get(pool.id) ?? [];
      const totalWeight = items.reduce((sum, item) => sum + Math.max(1, item.weight), 0);
      const itemViews = items.map((item) => ({
        goodId: item.good_id,
        count: item.count,
        chancePct: totalWeight > 0 ? Math.round((Math.max(1, item.weight) / totalWeight) * 10000) / 100 : 0,
        isGrand: item.is_grand === 1,
      }));
      views.push({
        id: pool.id,
        name: pool.name,
        activityKey: pool.activity_key ?? "",
        costBindGold: pool.cost_bind_gold,
        dailyLimit: pool.daily_limit,
        drawnToday: this.lottery.dailyCountOf(existing.id, pool.id, day),
        available: items.length > 0,
        items: itemViews,
        // 客户端只展示勾选为大奖的条目；小奖仍按权重参与 roll，但不下发给展示框
        grandItems: itemViews.filter((item) => item.isGrand),
      });
    }
    return { pools: views };
  }

  /** 开启中的客户端活动入口（现读库，运营改完开关下一次读就生效） */
  activities(accountId: string, roleId: string): ActivityListDto {
    this.onlineRoleOrThrow(accountId, roleId);
    const enabled = this.activity.listEnabled();
    const pools = this.lottery.listAll().filter((row) => row.enabled === 1);
    const poolByKey = new Map<string, string>();
    for (const pool of pools) {
      if (!pool.activity_key || poolByKey.has(pool.activity_key)) continue;
      if (this.lottery.countItems(pool.id) > 0) poolByKey.set(pool.activity_key, pool.id);
    }
    const views: ActivityEntryViewDto[] = enabled.map((row) => ({
      key: row.key,
      name: row.name,
      lotteryPoolId: poolByKey.get(row.key) ?? "",
    }));
    return { activities: views };
  }

  /**
   * 抽奖（#1818）：服务端权威加权随机，一次落库
   *
   * 判序（每一步失败都不写库，存档一个字节不动）：
   * ① 池存在且启用且**有物品**（20046）→ ② 今日剩余次数（先读一遍给出准确文案，
   * 权威占位在事务里）→ ③ 绑定元宝足额（20011）→ ④ 逐次 roll 并**先试放背包**
   * （放不下 20012 整单拒绝，此时还没扣钱）→ ⑤ 事务里「限抽占位 → 扣钱 → 落库」，
   * 占位没占到（并发抢最后一抽）整体回滚 → ⑥ 行为流水 `source: "lottery"`。
   *
   * 装备基础件在 roll 的那一刻按前后缀掉落权重抽档（#1286 掉落同口径）；
   * 十连逐次独立 roll、可重复，同 id 合并后一次入包。
   */
  drawLottery(accountId: string, roleId: string, dto: LotteryDrawDto): LotteryDrawResponseDto {
    const existing = this.onlineRoleOrThrow(accountId, roleId);
    const data = decodeStoredRoleData(existing.data);

    // ① 池
    const pool = this.lottery.findByKey(dto.poolId);
    const items = pool && pool.enabled === 1 ? this.lottery.listItems(pool.id) : [];
    if (!pool || pool.enabled !== 1 || items.length === 0) {
      throw BizException.conflict(BizCode.LOTTERY_POOL_UNAVAILABLE, "奖池不可用（不存在、已停用或还没配奖品）");
    }

    // ② 今日次数（先读一遍，满员时给准确文案；权威占位在事务里做）
    const day = todayResetDay();
    if (pool.daily_limit > 0 && this.lottery.dailyCountOf(existing.id, pool.id, day) + dto.count > pool.daily_limit) {
      throw BizException.conflict(BizCode.LOTTERY_DAILY_FULL, "今日在该奖池的抽奖次数已用完");
    }

    // ③ 扣费能力
    const totalCost = Math.max(1, pool.cost_bind_gold) * dto.count;
    const balance = Math.max(0, Math.floor(Number(data.bindGold) || 0));
    if (balance < totalCost) {
      throw BizException.conflict(BizCode.MALL_BIND_GOLD_NOT_ENOUGH, "绑定元宝不足，无法抽奖");
    }

    // ④ roll + 试放背包（十连同 id 合并；装备直接出基础件，不抽前后缀变体）
    const rolled = new Map<string, number>();
    for (let i = 0; i < dto.count; i++) {
      const item = this.rollLotteryItem(items);
      rolled.set(item.good_id, (rolled.get(item.good_id) ?? 0) + Math.max(1, item.count));
    }
    for (const [goodId, count] of rolled) {
      const itemType = itemTypeOf(goodId);
      if (!itemType) {
        // 保存时已拦，这里是兜底（快照 / 库被旁路改过）：把这一单挡在写库前，不让坏行变成「扣了钱没货」
        throw BizException.conflict(BizCode.LOTTERY_ITEM_INVALID, `奖池里配了不存在的物品 ${goodId}`);
      }
      this.placeGoodsIntoBag(data, goodId, itemType, count);
    }

    // ⑤ 事务：限抽占位是闸门（没占到 = 别人抢走了最后一抽 → 整体回滚），扣钱与落库同生同死
    let revision = 0;
    this.lottery.transaction(() => {
      const ok = this.lottery.incrementDaily(existing.id, pool.id, day, dto.count, pool.daily_limit);
      if (!ok) throw BizException.conflict(BizCode.LOTTERY_DAILY_FULL, "今日在该奖池的抽奖次数已用完");
      data.bindGold = balance - totalCost;
      const row: RoleRow = {
        ...existing,
        data: JSON.stringify(data),
        revision: existing.revision + 1,
        updated_at: Date.now(),
      };
      this.persistOrConflict(row, existing.revision, "抽奖");
      revision = row.revision;
    });
    this.broadcastGains(existing.name, [...rolled].map(([goodId, count]) => ({ goodId, count, path: "lottery" })));

    // ⑥ 行为流水：物品逐种记一条（事务外 —— recordMany 自吞异常，进了事务会把失败藏进回滚里，#868 的教训）
    const results: LotteryDrawResultDto[] = [];
    const gained = [];
    for (const [goodId, count] of rolled) {
      results.push({ goodId, count });
      gained.push({
        type: EVENT_TYPE.GAIN,
        accountId: existing.account_id,
        roleId: existing.id,
        roleName: existing.name,
        mapId: this.mapAtOf(data),
        target: goodId,
        amount: count,
        detail: { source: "lottery", poolId: pool.id, poolName: pool.name },
      });
    }
    if (gained.length > 0) this.eventLogs.recordMany(gained);
    // 余额与背包一并下发（商城购买同口径）：客户端不做本地扣减 / 入包推演，以服务端这份为准
    return { results, bindGold: Math.max(0, Math.floor(Number(data.bindGold) || 0)), bag: data.bag, revision };
  }

  /** 加权随机一次：Σweight 为分母，权重越大概率越高（保存时已保证 weight ≥ 1） */
  private rollLotteryItem(items: LotteryItemRow[]): LotteryItemRow {
    const total = items.reduce((sum, item) => sum + Math.max(1, item.weight), 0);
    let cursor = Math.random() * total;
    for (const item of items) {
      cursor -= Math.max(1, item.weight);
      if (cursor < 0) return item;
    }
    return items[items.length - 1];
  }

  //#endregion

  /**
   * 批量使用背包物品（自动使用的热路径）
   *
   * 与三条单条接口的关系：**规则同一份**（`applyDrugUse` / `applyMoneyUse` / `applyLevelScroll`），
   * 区别只有两点：
   * 1. **一次解码、一次落库、revision 只 +1** —— 单条路径用 N 件就是 N 次
   *    「全量 decode → 改一格 → 全量 encode → UPDATE」（自动使用时挂机捡一堆卷轴就是几十次），
   *    这里一次做完；实时进程与 3100 共用同一行，写次数直接决定两边撞乐观锁的概率。
   * 2. **逐条失败不整单回滚**：自动使用的语义是「能用的都用了，用不动的留着」，
   *    所以失败的格子记一条 `{ok:false, code, message}` 继续下一条；但**一条都没成功时**
   *    抛第一条的异常 —— 单条接口的错误码语义不能因为走了批量就变成含糊的「失败」。
   *
   * 每条规则的边界都还在服务端：客户端只报「哪几格、每格几件」，
   * 回血量 / 入账金额 / 等级区间一律读库现算。`count` 逐次扣减，用不动就停在那一格。
   *
   * 按类型分闸（#2062）：批内**实际用到的每一类**在写库前各占一次，同类整堆连用
   * （药 / 钱 / 卷 / 红包）只算一次；紧挨的第二批同类会撞 20048。失败请求不占闸。
   *
   * 行为流水（#886）按「一种药一条、amount = 实际用掉件数」记 —— 不按次刷 60 条。
   */
  useBagBatch(accountId: string, roleId: string, dto: BagUseBatchDto): BagUseBatchResultDto {
    const { account, existing, data } = this.beginUseWrite(accountId, roleId, dto.revision);
    // 与单条用药同一纪律（#596）：先结算自然回复，再逐条判「血蓝已满」——
    // 否则一批药里第一瓶把血回满、后面的全被判满拒掉，与「攒了一会儿的回复」口径不一致
    settleVitalsAuthority(data, data, Date.now(), this.mpRecoverPerSecond());

    const uses: BagUseBatchItemDto[] = [];
    /** 药品消耗按 id 合并，收尾时一条一种写行为流水 */
    const drugLogs = new Map<string, { count: number; hp: number; mp: number }>();
    /** 红包消耗按 id 合并（#2033 自动使用）：一条一种写行为流水（资金路径要对账） */
    const redPacketLogs = new Map<string, { count: number; amountYuan: number; bindGoldPerYuan: number; bindGoldGranted: number }>();
    let usedCount = 0;
    let recoveredHp = 0;
    let recoveredMp = 0;
    let bindGoldGained = 0;
    let levelsGained = 0;
    /** 红包本次累进的充值额度（元）合计（#2033：与 bindGold 同为账本字段，落库时写列） */
    let rechargeGained = 0;
    /** 批内运行中的等级：同一批里可能连着用几卷，后一件必须按升完之后的等级判区间与上限 */
    let level = Math.max(1, Math.floor(existing.level));
    let firstError: BizException | null = null;
    /** 批内实际用成的物品类型（#2062：每类各占一次冷却，同类整堆只算一次） */
    const usedKinds = new Set<ItemUseKind>();

    for (const target of dto.uses) {
      const times = Math.min(Math.max(1, Math.floor(Number(target.count) || 1)), BAG_USE_BATCH_MAX_APPLY);
      let applied = 0;
      let kind: BagUseBatchItemDto["kind"] = "unknown";
      let id = "";
      let error: BizException | null = null;

      for (let i = 0; i < times && usedCount < BAG_USE_BATCH_MAX_APPLY; i++) {
        try {
          const cellId = this.peekBagId(data, target.row, target.col);
          if (!cellId) {
            throw BizException.conflict(BizCode.BAG_TARGET_INVALID, "该格子已经空了，没有可使用的物品");
          }
          id = cellId;
          if (this.drugs.findByKey(cellId)) {
            kind = "drug";
            const outcome = this.applyDrugUse(data, existing, level, target.row, target.col);
            recoveredHp += outcome.recoveredHp;
            recoveredMp += outcome.recoveredMp;
            const log = drugLogs.get(outcome.drugId) ?? { count: 0, hp: 0, mp: 0 };
            log.count += 1;
            log.hp += outcome.recoveredHp;
            log.mp += outcome.recoveredMp;
            drugLogs.set(outcome.drugId, log);
          } else if (this.moneyItems.findByKey(cellId)) {
            kind = "money";
            // 按类型分闸（#2062）：批内整堆连用只占货币道具这一类的一次
            const outcome = this.applyMoneyUse(data, target.row, target.col);
            bindGoldGained += outcome.amount;
          } else if (this.levelScrolls.findByKey(cellId)) {
            kind = "levelScroll";
            const outcome = this.applyLevelScroll(
                roleId,
                data,
                level,
                Math.max(0, Math.floor(Number(existing.reborn_offset) || 0)),
                target.row,
                target.col,
              );
            level = outcome.toLevel;
            levelsGained += 1;
          } else if (this.redPackets.findByKey(cellId)) {
            // #2033 自动使用：红包走批量接口（复用单条结算：比例现读、双账入账）。
            // 按类型分闸（#2062）：批内整堆连用只占红包这一类的一次，不锁药品与换装
            kind = "redPacket";
            const outcome = this.applyRedPacketUse(data, target.row, target.col);
            bindGoldGained += outcome.bindGoldGranted;
            rechargeGained += outcome.amountYuan;
            const log = redPacketLogs.get(outcome.itemId) ?? { count: 0, amountYuan: 0, bindGoldPerYuan: 0, bindGoldGranted: 0 };
            log.count += 1;
            log.amountYuan += outcome.amountYuan;
            log.bindGoldPerYuan = outcome.bindGoldPerYuan;
            log.bindGoldGranted += outcome.bindGoldGranted;
            redPacketLogs.set(outcome.itemId, log);
          } else {
            throw BizException.conflict(BizCode.BAG_TARGET_INVALID, "该格子里的物品不能直接使用");
          }
          applied += 1;
          usedCount += 1;
          // 记下这一件属于哪一类（#2062）：收尾按「实际用到的类型集合」各占一次冷却
          const usedKind = RolesService.BATCH_KIND_TO_ITEM_USE[kind];
          if (usedKind) usedKinds.add(usedKind);
        } catch (caught) {
          // 只吞业务拒绝（码与中文文案原样带回给客户端）；真异常照旧往上抛
          if (!(caught instanceof BizException)) throw caught;
          error = caught;
          break;
        }
      }

      if (applied === 0 && error && !firstError) firstError = error;
      uses.push({
        row: target.row,
        col: target.col,
        id,
        kind,
        count: applied,
        ok: applied > 0,
        code: applied > 0 ? null : (error?.code ?? null),
        message: applied > 0 ? null : (error?.message ?? null),
      });
    }

    if (usedCount === 0) {
      // 一件都没用成：还没占冷却（占位在写库前），按第一条的码抛（单条接口的错误语义不能丢）
      throw firstError ?? BizException.conflict(BizCode.BAG_TARGET_INVALID, "没有任何可使用的物品");
    }

    // 按类型分闸（#2062）：批内实际用到的每一类各占一次（同类整堆连用只算一次）；
    // 写入前占位，落库失败在下面逐键退掉。批里可能同时含药品与红包（自动使用），
    // 两类的闸互不干扰
    const cooldownKeys = this.takeItemCooldowns(roleId, [...usedKinds]);
    const row: RoleRow = {
      ...existing,
      // 等级列与存档同步（B11）：批里升了几级就写最终值
      level,
      // #2033 红包批内累进了充值额度：账本字段以存档那份为准写列（贵族档位按它判）
      recharge_total: Math.max(0, Math.floor(Number(data.rechargeTotal) || 0)),
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    try {
      this.persistOrConflict(row, existing.revision, "批量使用物品");
    } catch (error) {
      // 落库失败（409 或写入异常）= 这批没真的用掉，占到的冷却一并退掉
      for (const key of cooldownKeys) this.useCooldowns.release(key);
      throw error;
    }
    for (const [drugId, log] of drugLogs) {
      this.eventLogs.record({
        type: EVENT_TYPE.CONSUME,
        accountId,
        roleId,
        roleName: existing.name,
        mapId: this.mapAtOf(data),
        target: drugId,
        amount: log.count,
        detail: { reason: "drug", hp: log.hp, mp: log.mp },
      });
    }
    // #2033：红包流水与单条使用同格式（reason "red-packet"，额度 × 比例 = 到账，对账用）
    for (const [packetId, log] of redPacketLogs) {
      this.eventLogs.record({
        type: EVENT_TYPE.CONSUME,
        accountId,
        roleId,
        roleName: existing.name,
        mapId: this.mapAtOf(data),
        target: packetId,
        amount: log.count,
        detail: { reason: "red-packet", amountYuan: log.amountYuan, bindGoldPerYuan: log.bindGoldPerYuan, bindGoldGranted: log.bindGoldGranted, rechargeTotal: Math.floor(Number(data.rechargeTotal) || 0) },
      });
    }
    const result = BagUseBatchResultDto.fromRow(row, account.online_role_id, uses, {
      usedCount,
      recoveredHp,
      recoveredMp,
      bindGoldGained,
      levelsGained,
    });
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 技能升级（#828）：一条技能点换成一级伤害系数
   *
   * 为什么必须收在服务端：`data.skills` 是**伤害系数的下标来源**
   * （`combat-settlement` 的 `readDamageCoefficient` 取 `damageCoefficients[level - 1]`）。
   * 客户端能改技能等级 = 能直接把 1 档倍率改成 11 档倍率 —— 与「背包归服务端」同一个理由。
   *
   * 客户端只报「升哪个技能」（+ 修订号）：**等级、花费、上限一概不报**。
   * 报花费就等于让改包自己定价，报等级就等于让它跳级。
   *
   * 五条判定，顺序有意义（玩家看到的提示完全不同）：
   * 1. **技能认不出 / 系数为空**（20034）：1008 十步一杀这类 `damageCoefficients` 为空的技能，
   *    升上去不会让任何数字变大 —— 允许升就是白吃玩家的点，所以按「目标不合法」拒，
   *    而不是按「已到顶」拒（后者会让人以为「再加档就能升」）；
   * 2. **没学过**（20034）：`data.skills` 里没有这个 id；
   * 3. **已到顶**（20036）：上限 = 系数档数，到顶了再攒点也没用，要运营加档；
   * 4. **角色累计等级不够**（20050）：`skills.upgrade_level_reqs` 按目标等级配的条件，
   *    `details` 带 `need` / `level`（所需 / 当前累计等级）；0 / 未配 = 不限；
   * 5. **点数不足**（20035）：`details` 带 `need` / `owned`，客户端据此提示差额。
   *
   * 成功路径只改两个值：`data.skills[id]` +1、`data.skillPoints` 扣掉花费，
   * revision 原子 +1（与升级卷轴 / 背包操作同一纪律：失败一律不落库）。
   * 不重算属性、不补血蓝 —— 升级只改「下一次出手」用的档位；已经挂在身上的状态留着它
   * 挂上时的 `skill_level`（#1674），所以面板不会因为升了一级就跳动。
   */
  upgradeSkill(accountId: string, roleId: string, dto: SkillUpgradeDto): SkillUpgradeResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与用药 / 用卷轴 / 背包操作同一纪律：被踢下线的角色不能继续写
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const skill = skillOf(dto.skillId);
    if (!skill) {
      throw new BizException(BizCode.SKILL_UPGRADE_TARGET_INVALID, `认不出的技能：${dto.skillId}`);
    }
    const label = typeof skill.label === "string" && skill.label ? skill.label : dto.skillId;
    // 基础攻击技能（2026-12-26 放开）：与其余技能一样按档位升级，不再写死 1 级
    // 等级上限照常由伤害系数 / 状态 / 按等级冷却 / 蓝耗的档数决定（见下方 maxLevel）
    // 状态技能的档位在状态行上（#1674）：它们没有伤害系数，只认系数的话永远升不了级
    const statusLevels = typeof skill.statusId === "string" && skill.statusId ? (statusOf(skill.statusId)?.levelRatios.length ?? 0) : 0;
    // 按等级冷却 / 蓝耗的档数也算来源（#1674 / #1684）：一个纯增益技能可能只配了这两条曲线
    const cooldownLevels = cooldownLevelCountOf(skill);
    const mpCostLevels = mpCostLevelCountOf(skill);
    const maxLevel = skillMaxLevelOf({ coefficients: skill.damageCoefficients, statusLevels, cooldownLevels, mpCostLevels });
    if (maxLevel <= 0) {
      throw new BizException(
        BizCode.SKILL_UPGRADE_TARGET_INVALID,
        `「${label}」没有可升的档位（伤害系数、状态等级表、按等级冷却 / 蓝耗都是空的），升级不会让它变强`,
      );
    }

    const data = decodeStoredRoleData(existing.data);
    const levels = skillLevelsOf(data.skills);
    const fromLevel = levels[dto.skillId];
    if (fromLevel === undefined) {
      throw new BizException(BizCode.SKILL_UPGRADE_TARGET_INVALID, `还没有学会「${label}」，升不了级`);
    }
    if (fromLevel >= maxLevel) {
      throw BizException.conflict(BizCode.SKILL_MAX_LEVEL_REACHED, `「${label}」已经练到顶（${maxLevel} 级）`);
    }

    // 角色累计等级门槛（2026-12-26）：所有技能（含基础攻击）升级都按目标等级查
    // `skills.upgrade_level_reqs`，未配 / 0 = 不限。累计等级口径与转生一致，转生后不被重置。
    // 放在点数检查之前：先告诉玩家「要练级」，别让他攒了点才发现还差等级。
    const toLevel = fromLevel + 1;
    const requiredLevel = upgradeLevelReqOf(skill, toLevel);
    const totalLevel = totalLevelOf(existing.level, existing.reborn_offset);
    if (requiredLevel > totalLevel) {
      throw new BizException(
        BizCode.SKILL_ROLE_LEVEL_NOT_ENOUGH,
        `角色累计等级不足：把「${label}」升到 ${toLevel} 级需要累计 ${requiredLevel} 级，当前累计 ${totalLevel} 级`,
        HttpStatus.BAD_REQUEST,
        { need: requiredLevel, level: totalLevel },
      );
    }

    const cost = skillUpgradeCost(fromLevel);
    const owned = skillPointsOf(data.skillPoints);
    if (owned < cost) {
      // 400 而不是 409：这是「条件不满足，攒够再来」，不是「你的存档版本过期了」。
      // `details` 带 need / owned，客户端据此提示差额（而不是干等一句「点数不足」）
      throw new BizException(
        BizCode.SKILL_POINTS_NOT_ENOUGH,
        `技能点不足：把「${label}」升到 ${fromLevel + 1} 级需要 ${cost} 点，当前 ${owned} 点`,
        HttpStatus.BAD_REQUEST,
        { need: cost, owned },
      );
    }

    levels[dto.skillId] = toLevel;
    data.skills = levels;
    const remainPoints = owned - cost;
    data.skillPoints = remainPoints;

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "技能升级");
    return SkillUpgradeResultDto.fromRow(row, account.online_role_id, {
      skillId: dto.skillId,
      fromLevel,
      toLevel,
      cost,
      remainPoints,
      // 到顶之后还有没有下一级：有就给下一级的价格，没有给 0（客户端据此去掉「再升一级」的提示）
      nextCost: toLevel >= maxLevel ? 0 : skillUpgradeCost(toLevel),
      maxLevel,
    });
  }

  /**
   * 转生（#1781 / #2073）：把「累计等级」变成属性
   *
   * 规则（用户 2026-12-10 拍板，#2073）：
   * 1. 第 N 转要求**累计等级 >= 门槛**（门槛 = 60 × N），转完**当前等级回到 1 级**；
   * 2. 累计等级基准（`reborn_offset`）= 本转门槛，所以 1 转后 1 级 = 累计 61 级；
   * 3. 属性按**累计等级**取等级曲线（1 转 1 级 = 61 级属性），**没有转生倍率**；
   * 4. 经验**清零**；
   * 5. 四维点数**不回收** —— 口径从「总点数 = 等级」变成「总点数 = 累计等级」，
   *    转生不扣点、升级仍每级 +1，两边自然对上；
   * 6. 扣掉这一转后台配置的**消耗道具**（`rebirths.costs`：绑定元宝 / 货币道具 / 物品道具），
   *    三类缺一不可，全部预检通过才一次落库。
   *
   * ## 为什么经验必须清零
   * 不清的话，60 级那一档剩下的经验会套在 1 级上：`resolveLevelUp` 的 while 循环
   * 会一次连升几十级（1 级升一级只要 120 点，而存档里可能还躺着几万）——
   * 等于转生白送一次冲榜，且玩家会看到等级原地暴涨，完全不像「重新修炼」。
   *
   * ## 为什么门槛按累计等级判
   * 转生后当前等级回到 1，如果还按「当前等级」判，第 2 转要 120 级而上限只有 60 ——
   * 永远打不开。按累计等级判，「1 转后练回 60 级」正好等于累计 120，台阶才接得上。
   *
   * ## 失败路径
   * - 20007 角色被踢下线；
   * - 20006 修订号对不上（与存档 / 加点同一把锁）；
   * - 50156 没有下一转（没配 / 已到最后一转）；
   * - 50157 等级不够（`data` 带 `need` / `level`，客户端显示「还差 N 级」）；
   * - 50181 消耗道具不足（`details` 带 `missing` 明细，一点都不扣）。
   *
   * 写档一次完成：`level` 列 + `reborn` / `reborn_offset` 两列 + `data.level` / `data.exp` /
   * `data.rebirths` + `data.bindGold` / `data.bag` 一起落，`revision + 1`。中间任何一步失败
   * 都不会留下「扣了道具没转生」或「扣了级没加次数」这种半截状态（`persistOrConflict` 是唯一的写点）。
   */
  rebirth(accountId: string, roleId: string, dto: RebirthRequestDto): RebirthResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与加点 / 用药 / 用卷轴同一纪律：被踢下线的角色不能继续写
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    const history = rebirthsOf(data.rebirths);
    const reborn = history.length;
    const next = nextRebirthOf(reborn);
    if (!next) {
      throw new BizException(
        BizCode.REBIRTH_NOT_AVAILABLE,
        reborn > 0 ? `已经是第 ${reborn} 转，没有更多转生了` : "转生还没开放（运营还没有配置转生门槛）",
      );
    }

    const level = Math.max(1, Math.floor(Number(existing.level) || 1));
    // #2073：门槛判**累计等级**（当前等级 + 最后一转的累计门槛）。第 N 转门槛 = 60 × N，
    // 所以 1 转后 1 级 = 累计 61，练到 60 级 = 累计 120，正好够第 2 转。
    const totalLevel = totalLevelOf(level, existing.reborn_offset);
    if (totalLevel < next.level_need) {
      throw new BizException(
        BizCode.REBIRTH_LEVEL_NOT_ENOUGH,
        `第 ${next.times} 转需要累计 ${next.level_need} 级，当前累计 ${totalLevel} 级`,
        HttpStatus.BAD_REQUEST,
        { need: next.level_need, level: totalLevel, times: next.times },
      );
    }

    // 后台配置的转生费用与所需道具：先预检全部够，再统一扣；任何一项不足整单拒绝（50181）
    this.consumeRebirthCosts(data, next.bind_gold_cost, next.costs, next.times);

    // #2073：转生后当前等级**回到 1 级**（不再「等级 -= 门槛」），属性按累计等级取曲线值。
    // 存进 0 级会让等级曲线查不到属性，所以下限仍是 1。
    const levelAfter = 1;
    data.rebirths = [...history, { times: next.times, levelNeed: next.level_need }];
    // B11：列与文档两份等级一起写
    data.level = levelAfter;
    // 经验清零（见方法注释：不清会一次连升几百级）
    data.exp = 0;
    // 属性按「新等级 + 新倍率」重算（内部读的是刚写进去的 data.rebirths），血蓝按升级惯例补满
    this.applyAuthoritativeAttributes(levelAfter, data, existing.id);
    data.hp = typeof data.maxHp === "number" ? data.maxHp : data.hp;
    data.mp = typeof data.maxMp === "number" ? data.maxMp : data.mp;

    const row: RoleRow = {
      ...existing,
      level: levelAfter,
      reborn: reborn + 1,
      // #2073：门槛本身**就是累计等级**，所以这里直接覆盖成本转门槛（不再累加）：
      // 1 转后 offset = 60（累计 61）、2 转后 offset = 120（累计 121）……
      reborn_offset: next.level_need,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "转生");
    const result = RebirthResultDto.fromRow(row, account.online_role_id, { levelBefore: level, levelSpent: next.level_need });
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 预检所需物品道具是否够（不写 data）：返回缺口的 `{ kind:"item", id, need, have }` 明细
   *
   * 转生（50181）与军衔晋升（20049）共用这一份判据：调用方先遍历完所有项再决定抛错 / 扣减，
   * 保证「任一项不足 = 整单拒绝、一件都不扣」。
   */
  private missingGoodsOf(
    data: Record<string, unknown>,
    goodsNeed: ReadonlyMap<string, number>,
  ): Array<{ kind: "item"; id: string; need: number; have: number }> {
    const missing: Array<{ kind: "item"; id: string; need: number; have: number }> = [];
    for (const [id, count] of goodsNeed) {
      const have = this.countGoods(data, id);
      if (have < count) missing.push({ kind: "item", id, need: count, have });
    }
    return missing;
  }

  /**
   * 扣除这一转后台配置的消耗道具（先全部预检、再统一扣）
   *
   * 三类消耗共用一份清单：绑定元宝走账本、货币道具与物品道具走背包格子。
   * 与出售 / 任务交付同一条 `takeGoodsFromBag` 出口 —— 只改格子的 count，
   * `bound` / `from` 格子元数据原样保留（#816）。任何一项不足都抛 50181，
   * 此时 `data` 尚未落库，玩家一个道具都不会少。
   */
  private consumeRebirthCosts(
    data: Record<string, unknown>,
    bindGoldCost: number,
    costs: ReadonlyArray<RebirthCost>,
    times: number,
  ): void {
    const bindGoldNeed = Math.max(0, Math.floor(Number(bindGoldCost) || 0));
    const goodsNeed = goodsNeedMap(costs);
    if (bindGoldNeed <= 0 && goodsNeed.size === 0) return;

    const bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0));
    const missing: Array<{ kind: string; id: string; need: number; have: number }> = [];
    if (bindGold < bindGoldNeed) missing.push({ kind: "bindGold", id: "", need: bindGoldNeed, have: bindGold });
    missing.push(...this.missingGoodsOf(data, goodsNeed));
    if (missing.length) {
      const details = missing
        .map((item) => `${item.kind === "bindGold" ? "转生费用（绑定元宝）" : item.id}（需 ${item.need} / 有 ${item.have}）`)
        .join("、");
      throw new BizException(BizCode.REBIRTH_COST_NOT_ENOUGH, `第 ${times} 转所需材料不足：${details}`, HttpStatus.BAD_REQUEST, {
        missing,
        times,
      });
    }

    if (bindGoldNeed > 0) data.bindGold = bindGold - bindGoldNeed;
    for (const [id, count] of goodsNeed) {
      this.takeGoodsFromBag(data, id, count, {
        code: BizCode.REBIRTH_COST_NOT_ENOUGH,
        message: `第 ${times} 转所需道具不足：${id}`,
      });
    }
  }

  /**
   * 背包与穿戴（#556）：穿戴 / 卸下 / 丢弃 / 整理 / 搬运五个动作共用一条写路径
   *
   * **为什么这五个动作要收到服务端**：`bag` / `equipments` 从这一版起进权威清单
   * （见 `role-authority.ts`）。收权之后，客户端本地改的背包会在下一次存档被回填成库里的值 ——
   * 所以每一个「改背包」的动作都必须先有一个服务端写点，否则那个动作会变成「按下去没反应」。
   *
   * **服务端自己算的三个**（穿 / 脱 / 丢）与**只验守恒的两个**（整理 / 搬运）：
   * 前者决定数值或者销毁物品，后者只是换位置。复刻一遍客户端的 move/merge/swap 会让
   * 两端慢慢漂开（本地那份还带着「合并超过上限留在原格」这类细节），所以改成
   * 「客户端给排布、服务端验内容守恒」—— 少一件多一件都过不去，算子见 `role-inventory.ts`。
   *
   * 失败路径：20020 目标不合法（空格子 / 空槽位）/ 20021 穿不上（不是装备 / 认不出 /
   * 等级不够 / 性别不符 / 职业不符，判据见 `equip-rules.ts` #838）/ 20022 排布与库里对不上 /
   * 20012 背包满（卸下时没有空格）。
   */
  bagOp(accountId: string, roleId: string, dto: BagOpDto): BagOpResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与升级 / 购买 / 用药同一纪律：被踢下线的角色不能继续改背包
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    let grid: BagGrid = readBagGrid(data.bag);
    // 老存档的装备槽位可能是收权之前写进去的：顺手清掉「部位不符 / 同一件穿多格」的脏数据，
    // 否则属性重算会把它算进战力（见 sanitizeEquipments 的注释）
    const cleaned = sanitizeEquipments(readWornEquipments(data.equipments), (id) => equipmentSlotOf(id));
    if (cleaned.dropped.length) {
      this.logger.warn(
        `角色 ${roleId} 的装备槽位有脏数据，已清理：` +
          cleaned.dropped.map((item) => `${item.slot}=${item.id}（${item.reason}）`).join("；"),
      );
    }
    const worn = cleaned.equipments;
    let slot: string | null = null;
    /** 丢弃的物品（#886）：记在 switch 里、落库**之后**再写流水 —— 乐观锁失败时不能留假记录 */
    let discarded: { id: string; count: number } | null = null;

    switch (dto.action) {
      case "equip": {
        const cell = cellAt(grid, dto.row, dto.col);
        if (!cell) throw new BizException(BizCode.BAG_TARGET_INVALID, "这一格没有可以穿戴的装备");
        const equipmentSlot = equipmentSlotOf(cell.id);
        if (!equipmentSlot) throw new BizException(BizCode.BAG_EQUIP_REJECTED, "这件物品不是装备，无法穿戴");
        const required = equipmentLevelOf(cell.id);
        if (required === null) throw new BizException(BizCode.BAG_EQUIP_REJECTED, `认不出的装备：${cell.id}`);
        // #838：等级 → 性别 → 职业，判据的唯一副本在 `equip-rules.ts`。
        // 客户端 `GameHelper.getEquipmentRejectReason` 是同一套顺序的提前提示（可以改包跳过，
        // 跳过之后照样撞在这里）—— 所以两边的顺序与文案必须一起改。
        const refusal = equipRefusalOf(
          { level: required, occupation: equipmentOccupationOf(cell.id), sex: equipmentSexOf(cell.id) },
          {
            level: totalLevelOf(existing.level, existing.reborn_offset),
            occupation: existing.occupation,
            sex: existing.sex,
          },
        );
        if (refusal) throw new BizException(BizCode.BAG_EQUIP_REJECTED, refusal);
        equipAt(grid, worn, Number(dto.row), Number(dto.col), equipmentSlot);
        slot = equipmentSlot;
        break;
      }
      case "unequip": {
        if (!dto.slot) throw new BizException(BizCode.BAG_TARGET_INVALID, "缺少装备槽位");
        // 槽位名不在客户端那套清单里（改包塞了个 other99）→ 连脱都不用脱，直接拒绝
        if (!isEquipmentSlot(dto.slot)) {
          throw new BizException(BizCode.BAG_TARGET_INVALID, `没有这个装备槽位：${dto.slot}`);
        }
        unequipSlot(grid, worn, dto.slot);
        slot = dto.slot;
        break;
      }
      case "discard": {
        discarded = discardAt(grid, Number(dto.row), Number(dto.col));
        break;
      }
      case "move":
      case "tidy": {
        if (!dto.cells) throw new BizException(BizCode.BAG_TARGET_INVALID, "缺少操作后的背包内容");
        const arranged = applyBagCells(grid, normalizeBagCells(dto.cells)) as BagGrid;
        // 位置听客户端的，**绑定与溯源听服务器的**（#789）：先把旧网格里的元数据认领回来。
        // 顺序很关键 —— 上报的格子契约里没有 `bound`（客户端只知道 id/count），若拿原始
        // arranged 去比守恒，绑定的那一堆一挪位置就会被当成「凭空冒出几个可交易的」而拒绝。
        // 认领之后再比：交叉合并（绑定 2 + 未绑定 4 报成一格 6 个）会因另一桶归零被抓到。
        const reconciled = reconcileBagCells(grid, arranged);
        // 守恒判据只有两条：形状不变、（绑定状态 + id）的总件数不变
        // （搬运的合并 / 交换、整理的重排都满足；绑定堆与未绑定堆互换会被这里拦下）
        if (!sameGridShape(grid, reconciled) || !sameBagContent(grid, reconciled)) {
          throw new BizException(BizCode.BAG_ARRANGE_INVALID, "背包内容与服务器不一致，请重新打开背包");
        }
        // #842：守恒只保证「总件数不变」，把 10 格 99 件报成一格 999 件也守恒 ——
        // maxStack 不变式要单独扫一遍（装备格 count > 1 也在这里被拒，#837 口径）
        const over = findOverstackedCell(reconciled, resolveMaxStack);
        if (over) {
          throw new BizException(
            BizCode.BAG_ARRANGE_INVALID,
            `「${itemLabelOf(over.id) ?? over.id}」单格最多 ${over.max} 件，这一格放了 ${over.count} 件`,
          );
        }
        grid = reconciled;
        break;
      }
      default: {
        // DTO 的 @IsIn 已经拦过一遍，这里是给「将来加了动作却忘了写分支」留的显式出口
        throw new BizException(BizCode.BAG_TARGET_INVALID, `不支持的背包操作：${String(dto.action)}`);
      }
    }

    data.bag = grid;
    data.equipments = worn;
    // 按类型分闸（#2062）：穿脱装备归「装备」，丢弃 / 整理 / 搬运归「背包操作」——
    // 这两类互不干扰，丢一件装备不会把换装锁住。校验全过之后、写库之前占一次
    const cooldownKey = this.takeItemCooldown(
      roleId,
      dto.action === "equip" || dto.action === "unequip" ? "equipment" : "bagOp",
    );
    // 穿戴 / 卸下改了 `equipments` —— 它是属性重算的输入，必须当场重算（血蓝上限跟着变）
    if (dto.action === "equip" || dto.action === "unequip") {
      this.applyAuthoritativeAttributes(existing.level, data, existing.id);
      clampVitals(data);
    }

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "整理背包", cooldownKey);
    // 行为流水（#886）：只有「丢弃」是物品离手（穿戴 / 卸下 / 整理只是位置变化，不记）
    if (discarded) {
      this.eventLogs.record({
        type: EVENT_TYPE.CONSUME,
        accountId,
        roleId,
        roleName: existing.name,
        mapId: this.mapAtOf(data),
        target: discarded.id,
        amount: Math.max(1, Math.floor(Number(discarded.count) || 1)),
        detail: { reason: "discard" },
      });
    }
    const result = BagOpResultDto.fromRow(row, account.online_role_id, dto.action, slot);
    this.strokeOnlineVitals(result, roleId);
    return result;
  }

  /**
   * 设置快捷键（#2019）：槽位数组改为服务端权威写入，客户端不再本地预写 + 防抖推送
   *
   * 竞态背景：旧口径下 `changeShortcutKey` 先改本地 `role.shortcutKeys`、再靠 RoleSync 防抖
   * （1.5s）推服务端，且设键不改 revision。玩家设完键立刻切图 / 重进 → 场景重建重连 WS →
   * 服务端推 `roleUpdate` 基线帧（此时那次防抖还没落库，帧里是旧数组）→ 客户端整份覆盖回空，
   * 共享引用让 flush 也把空值落库，丢失固化。「有时候是一个不见了」是同一竞态的中间态。
   *
   * 新口径：整份对齐后的槽位数组由这条接口读改写存档、revision+1 立即落库；客户端按应答回填
   * 本地镜像，不再写本地当真相。落库后 roleUpdate 帧带回的就是新值，切图 / 重进的基线帧再也
   * 不会把新键冲掉；跨设备仍能靠帧看到另一台设备设的键（#596 语义保留）。
   *
   * 槽位的 label / key / skillId 内容服务端不认识（技能清单是客户端配置），只验结构与体量：
   * 数组长度 ≤ SHORTCUT_SLOT_MAX、每格 key 是合法键码、label / skillId 是定长字符串或 null。
   * 与 bag-op 的 move/tidy 同一取向 —— 排布听客户端的，服务端只验结构。
   *
   * 失败路径：20006 乐观锁冲突 / 20007 被踢下线 / 40000 结构不合法（DTO 层）。
   */
  setShortcutKey(accountId: string, roleId: string, dto: SetShortcutKeyDto): RoleDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与 bagOp 同一纪律：被踢下线的角色不能再改快捷键
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    // DTO 已验过结构；这里把 class-transformer 的实例摊成纯对象再存（不把 DTO 原型写进存档）
    data.shortcutKeys = dto.keys.map((slot) => ({
      label: slot.label,
      key: slot.key,
      skillId: slot.skillId ?? null,
    }));

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "设置快捷键");
    return RoleDto.from(row, account.online_role_id);
  }

  /**
   * 仓库操作（#1410）：存入 / 取出 / 整理，全部走这一条写路径
   *
   * 仓库是存档里的 `data.warehouse`，与 `bag` 同形状的网格，但**尺寸归服务端**
   * （#1830：固定 28 行 × 11 列 = 308 格，见 `role-data.util.WAREHOUSE_ROWS`）——
   * 客户端上报什么形状都不理，老档的空数组在这里铺满再搬货。
   * 三个动作的分工：
   *
   * - `deposit`：背包格 → 仓库**第一个空格**（服务端找，落点不信任客户端）；
   *   仓库满 → 20040。绑定与溯源跟着格子走（整格搬运，元数据原样）。
   * - `withdraw`：仓库格 → 背包第一个空格；背包满 → 20012（与卸下装备同一提示口径）。
   * - `tidy`：与 bag-op 的 tidy 同一纪律 —— 排布听客户端的，服务端只验
   *   「形状不变 + （绑定状态 + id）总件数不变 + maxStack 不变式」（算子全部复用 bag 的）。
   *
   * 存取**不动 `equipments`**（穿戴只能从背包走，仓库不是第二个穿戴入口），也就无需重算属性；
   * 也不记流水 —— 存取只是同一角色两个容器之间的位置变化，物品没有离手。
   *
   * 失败路径：20040 仓库满 / 20041 目标格为空或整理排布对不上 / 20012 背包满（取出时）/
   * 20006 乐观锁冲突 / 20007 被踢下线。
   */
  warehouseOp(accountId: string, roleId: string, dto: WarehouseOpDto): WarehouseOpResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    // 与 bagOp 同一纪律：被踢下线的角色不能继续改仓库
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    const bag = readBagGrid(data.bag);
    // 仓库形状归服务端（#1830）：固定 28×11 = 308 格。老档的 `warehouse: []` / 形状不对，
    // 一律在这里铺成 308 格空网格再搬货 —— 不再等客户端上报形状（否则 0 行网格会让
    // 第一次存入误报「仓库已满」）。界外物品会被搬进空格，不静默丢。
    const warehouse = normalizeWarehouseGrid(data.warehouse);

    switch (dto.action) {
      case "deposit": {
        const cell = cellAt(bag, dto.row, dto.col);
        if (!cell) throw new BizException(BizCode.WAREHOUSE_TARGET_INVALID, "这一格没有可以存入的物品");
        const target = firstEmptyCell(warehouse);
        if (!target) throw new BizException(BizCode.WAREHOUSE_FULL, "仓库已满，先取出或整理一些物品");
        warehouse[target.row][target.col] = cell;
        bag[Number(dto.row)][Number(dto.col)] = null;
        break;
      }
      case "withdraw": {
        const cell = cellAt(warehouse, dto.row, dto.col);
        if (!cell) throw new BizException(BizCode.WAREHOUSE_TARGET_INVALID, "仓库这一格是空的");
        const target = firstEmptyCell(bag);
        if (!target) throw new BizException(BizCode.MALL_BAG_FULL, "背包已满，先清理出空格再取出");
        bag[target.row][target.col] = cell;
        warehouse[Number(dto.row)][Number(dto.col)] = null;
        break;
      }
      case "tidy": {
        if (!dto.cells) throw new BizException(BizCode.WAREHOUSE_TARGET_INVALID, "缺少操作后的仓库内容");
        const arranged = applyBagCells(warehouse, normalizeBagCells(dto.cells, "仓库", { rows: WAREHOUSE_ROWS, cols: WAREHOUSE_COLS })) as BagGrid;
        // 与 bag-op 的 tidy 同一套守恒判据（绑定与溯源由服务端认领，见 reconcileBagCells 的注释）
        const reconciled = reconcileBagCells(warehouse, arranged);
        if (!sameGridShape(warehouse, reconciled) || !sameBagContent(warehouse, reconciled)) {
          throw new BizException(BizCode.WAREHOUSE_TARGET_INVALID, "仓库内容与服务器不一致，请重新打开仓库");
        }
        const over = findOverstackedCell(reconciled, resolveMaxStack);
        if (over) {
          throw new BizException(
            BizCode.WAREHOUSE_TARGET_INVALID,
            `「${itemLabelOf(over.id) ?? over.id}」单格最多 ${over.max} 件，这一格放了 ${over.count} 件`,
          );
        }
        warehouse.length = 0;
        warehouse.push(...reconciled);
        break;
      }
      default: {
        // DTO 的 @IsIn 已经拦过一遍，这里是给「将来加了动作却忘了写分支」留的显式出口
        throw new BizException(BizCode.WAREHOUSE_TARGET_INVALID, `不支持的仓库操作：${String(dto.action)}`);
      }
    }

    data.bag = bag;
    data.warehouse = warehouse;
    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "仓库操作");
    return WarehouseOpResultDto.fromRow(row, account.online_role_id, dto.action);
  }

  /** 读存档背包网格的指定格子（网格不是数组 / 坐标越界 / 格子为空 → 同一个 20013 失败语义） */
  private readBagCell(
    data: Record<string, unknown>,
    row: number,
    col: number,
    code: number = BizCode.DRUG_USE_TARGET_INVALID,
    message = "该格子为空，没有可使用的药品",
  ): { id: string; count: number } {
    const bag = data.bag;
    const line = Array.isArray(bag) ? (bag as unknown[])[row] : undefined;
    const cell = Array.isArray(line) ? (line as unknown[])[col] : undefined;
    if (!cell || typeof cell !== "object" || typeof (cell as Record<string, unknown>).id !== "string") {
      throw BizException.conflict(code, message);
    }
    const record = cell as Record<string, unknown>;
    return { id: record.id as string, count: Math.max(1, Math.floor(Number(record.count) || 1)) };
  }

  /**
   * 改写某格数量，**其余字段原样保留**（#816）
   *
   * 以前这里是 `{ id: cell.id, count: remaining }` —— 重建对象等于把这一格上的
   * `bound` / `from` 一起抹掉：5 瓶「掉落即绑定」的药用到剩 1 瓶就变成可交易的了，
   * 溯源同理。`bound` 是**格子级**元数据（同一 id 的两堆可以一堆绑定一堆不绑定），
   * 所以它不能从物品配置反推，只能原样搬运。
   *
   * 换新对象而不是原地改 `count`：`readBagCell` 给出去的是副本，就地改不会落回 `data`；
   * 且换新对象能保证写回的那格与任何外部引用都不共享（沿用原写法）。
   */
  private writeBagCount(data: Record<string, unknown>, row: number, col: number, remaining: number): void {
    const bag = data.bag;
    const line = Array.isArray(bag) ? (bag as unknown[])[row] : undefined;
    if (!Array.isArray(line)) return;
    const cells = line as unknown[];
    const cell = cells[col];
    if (remaining <= 0 || !cell || typeof cell !== "object") {
      cells[col] = null;
      return;
    }
    cells[col] = { ...(cell as Record<string, unknown>), count: remaining };
  }

  /**
   * 把玩家侧写操作应答里的三项资源上限覆成「在线值」（含状态倍率），与 roleUpdate 帧同源（#2163）
   *
   * 存档 `data.maxHp/maxMp/hpRecover` 永远是 `summarizeRoleAttributes` 算出的**基数**（不带状态倍率），
   * `RoleDto.from` 直接 decode 它，于是写操作应答带的是基数；而 roleUpdate 帧走
   * `summarizeOnlineAttributes`，带状态倍率。客户端在升级 / 转生 / 换装应答里照搬 `data.maxHp`，
   * 就把面板上限先压到基数、下一帧又被带状态的值顶回来 —— 表现为「升一级血上限降一下又弹回」。
   *
   * 这里只改应答 DTO 那份 `data`（`RoleDto.from` 里 decode 出的新对象，**不碰落库的基数**），
   * 把三项上限换成在线值；`hp/mp` 当前值不动（帧里也取存档那一份，两路本来就同口径）。
   * `revive` 已经是这个口径（走 `resolveResourceLimits`），这里把其余写操作补齐，保证
   * 「应答」与「帧」同一把尺子。无状态时 ratios 全 1 → 在线值 == 基数，天然 no-op。
   */
  private strokeOnlineVitals(dto: RoleDto, roleId: string): void {
    const ratios = this.statuses.modifiersOf(roleId).ratios;
    if (isNeutralRatios(ratios)) return;
    const summary = summarizeOnlineAttributes(roleAttributeSourceOf(dto.level, dto.data), ratios);
    if (!summary) return;
    dto.data.maxHp = summary.maxHp;
    dto.data.maxMp = summary.maxMp;
    dto.data.hpRecover = summary.hpRecover;
  }

  /**
   * 用药的资源上限：服务端重算（与 combat 比对同源）优先，重算不出退回存档里客户端上报的值
   * （等级不在成长曲线里属于旧存档边角情况，恢复性操作走兜底而不是拒绝）
   *
   * `levelOverride` 给批量使用用：同一批里先用升级卷轴升了级，后面那瓶药的上限必须按**新的**等级算，
   * 不能用请求进来时那一行（`existing.level`）的旧值。
   */
  private resolveResourceLimits(
    existing: RoleRow,
    data: Record<string, unknown>,
    levelOverride?: number,
  ): { maxHp: number; maxMp: number; hpRecover: number } {
    // 上限吃状态的倍率调整（#1674 / #1713）：护体神盾写着「×1.2 血」就该在血条上看得见，
    // 而存档里的 `data.maxHp` 仍然是基数（见 `summarizeOnlineAttributes` 的注释）
    const summary = summarizeOnlineAttributes(
      roleAttributeSourceOf(levelOverride ?? existing.level, data),
      this.statuses.modifiersOf(existing.id).ratios,
    );
    if (summary) return { maxHp: summary.maxHp, maxMp: summary.maxMp, hpRecover: summary.hpRecover };
    return {
      maxHp: Math.max(1, Math.floor(Number(data.maxHp) || 0)),
      maxMp: Math.max(1, Math.floor(Number(data.maxMp) || 0)),
      hpRecover: Math.max(0, Math.floor(Number(data.hpRecover) || 0)),
    };
  }

  /**
   * 怪物普攻的玩家受击落账（#323：玩家血量的权威在服务端）
   *
   * 结算侧（MonsterAiService）算出伤害后交给这里：扣 `data.hp`、封 0、立即落库。
   * **刻意不推进 revision** —— 血量在实时模式下以服务端帧为准（客户端收到 hit 帧
   * 照搬），revision 只由「进度型」写入（升级 / 购买 / 用药 / 击杀经验）推进；
   * 若每次受击都 +1，战斗期间的防抖存档会频繁撞乐观锁，玩家存档反而不停失败。
   * 代价是「落库的血量」与「客户端在途存档的血量」有一个防抖窗口的竞态，
   * 以服务端后续的 hit 帧为准自愈 —— 窗口内旧值回写只影响一拍，不积累。
   *
   * @returns 受击后的血量与服务端重算的资源上限；角色不在线 / 已死亡返回 null
   *          （调用方据此停止追击，不视为错误）
   */
  applyMonsterHit(accountId: string, damage: number): { hp: number; maxHp: number } | null {
    const account = this.accounts.findById(accountId);
    const existing =
      account && account.online_role_id
        ? this.roles.findById(account.active_zone_id, account.online_role_id)
        : undefined;
    if (!account || !existing || account.online_role_id !== existing.id) return null;

    const data = decodeStoredRoleData(existing.data);
    // 先结算自然回复再扣伤害（#596）：两次受击之间攒的回复不能被这一次落账吃掉
    // （这里 stored 与 incoming 是同一个对象，函数内先读后写，顺序安全）
    settleVitalsAuthority(data, data, Date.now(), this.mpRecoverPerSecond());
    const previous = Math.max(0, Math.floor(Number(data.hp) || 0));
    if (previous <= 0) return null; // 已经死了：不再扣也不再报
    const { maxHp } = this.resolveResourceLimits(existing, data);
    const hp = Math.max(0, previous - Math.max(0, Math.floor(damage)));
    data.hp = hp;
    // 不推进修订号（见方法注释）：血量以实时帧为准，revision 留给进度型写入
    this.roles.updateDataKeepRevision(existing.id, JSON.stringify(data), Date.now());
    // 死了就把状态清空（docs/22 §5）：复活后不该带着旧 buff，也不该让「死了还挂加速」成立。
    // 放在落库之后：清状态失败不该影响这一刀的血量（它是演出侧的事实，血量是权威）
    if (hp <= 0) this.statuses.clearOfRole(existing.id);
    return { hp, maxHp };
  }

  //#region 角色状态（#822：结算与受击的权威数值来源）

  /**
   * 本账号在线角色此刻生效中的状态（settle 帧与客户端图标栏的权威快照）
   *
   * 不在线返回空数组而不是抛错：调用方（结算 / 受击）只关心「有没有 buff」，
   * 人不在线时那就是没有。
   */
  statusSnapshotOf(
    accountId: string,
  ): Array<{ id: string; stacks: number; remainingMs: number; permanent?: boolean }> {
    const row = this.onlineRoleRow(accountId);
    return row ? this.statuses.snapshotOf(row.id) : [];
  }

  /**
   * 管理端实时监控的状态明细委托（2026-12-16）：带状态名 / 技能等级 / 来源技能 / 到期时刻。
   * 与 statusSnapshotOf 同一份 activeEntriesOf，不另起口径；不在线返回空数组。
   */
  statusDetailOf(accountId: string): ReturnType<RoleStatusService["detailSnapshotOf"]> {
    const row = this.onlineRoleRow(accountId);
    return row ? this.statuses.detailSnapshotOf(row.id) : [];
  }

  /**
   * 给本账号在线角色施加一个状态（状态型技能的唯一落点）
   *
   * @param skillLevel 释放这个状态的技能等级（#1674）：决定按 `statuses.levels` 的哪一档倍率。
   *                   `0` = 不知道（老调用方 / 怪物顺手挂的），读侧按第 1 档
   * @returns 施加后的完整快照；`null` = 不在线，或配置里没有这个状态 / 持续时间配成 0
   *          （后者是运营配错，调用方应当当场报错而不是静默放行）
   */
  applyStatusToOnlineRole(
    accountId: string,
    statusId: string,
    skillId: string,
    skillLevel = 0,
  ): Array<{ id: string; stacks: number; remainingMs: number; permanent?: boolean }> | null {
    const row = this.onlineRoleRow(accountId);
    if (!row) return null;
    const applied = this.statuses.apply(row.id, statusId, { skillId, skillLevel });
    return applied ? this.statuses.snapshotOf(row.id) : null;
  }

  /**
   * 本账号在线角色的状态签名（#1674）：挂上 / 掉 / 叠层 / 等级变化都会变
   *
   * roleUpdate 的轮询判据只比角色行（`revision:updated_at`），而**挂状态不改角色行** ——
   * 没有这个签名，「+20% 血」的状态挂上去之后面板要等到下一次角色行变化才刷新。
   */
  statusStateSignatureOf(accountId: string): string {
    const row = this.onlineRoleRow(accountId);
    return row ? this.statuses.stateSignatureOf(row.id) : "";
  }

  /**
   * 本账号在线角色的状态面板倍率（#1713 起不再有格挡 / 攻防倍率）
   *
   * 不在线 → 中性值（全 1；调用方前面的闸已经拒了，这里只是不给 undefined）
   */
  statusModifiersOf(accountId: string): RoleStatusModifiers {
    const row = this.onlineRoleRow(accountId);
    // 中性值也要给**新对象**（`ratios` 单独摊开）：共享 `NO_STATUS_MODIFIERS` 里的那个子对象
    // 等于把常量本身漏给调用方，谁就地改一格就会污染所有后续结算
    return row ? this.statuses.modifiersOf(row.id) : { ...NO_STATUS_MODIFIERS, ratios: { ...NO_STATUS_RATIOS } };
  }

  /** 清空本账号在线角色的状态（下线 / 被踢；换图不清 —— 换图不是死亡） */
  clearStatusesOf(accountId: string): void {
    const row = this.onlineRoleRow(accountId);
    if (row) this.statuses.clearOfRole(row.id);
  }

  /**
   * 本账号在线角色此刻能不能动 / 能不能出手（#826 第三批）
   *
   * 转发给状态层，让出手闸与移动校验都不必自己引 `RoleStatusService`（那里还没被
   * 别的模块直接依赖，多一条跨模块边要登记白名单）。不在线按「没被控制」返回：
   * 那种情况前面的「角色在线」闸早就拒了，这里不该再造一个拒绝理由。
   */
  controlOf(accountId: string): { stunned: boolean; rooted: boolean; silenced: boolean } {
    const row = this.onlineRoleRow(accountId);
    return row ? this.statuses.controlOf(row.id) : { stunned: false, rooted: false, silenced: false };
  }

  /**
   * 自然回复收权（#1136 批次 1）：每秒对全体在线角色按经过时间结算血蓝回复并落库
   *
   * #1136 之前回复由客户端本地算（`Game.ts` 每秒 recover + 落盘），服务端只在每次写档
   * 时 lazy 结算（`settleVitalsAuthority`，客户端上报的血蓝一律丢弃）。客户端删掉本地
   * 回复之后，库里的血蓝必须由服务端自己持续更新 —— 否则空闲挂机时（没有任何写档）
   * `roleUpdate` 轮询比不出变化，血蓝条就停住不动了。
   *
   * 为什么走 `updateDataKeepRevision`：这是「实时型状态」写入通道，
   * 推 revision 会跟客户端的防抖存档撞乐观锁（#1133 的「已在后台被修改」误报就是这么来的）。
   *
   * **只在 hp / mp 整数位有变化时写库**：累加器的零头（不足 1 点）不值得每秒一次写，
   * 结算游标由下一次真实写档（存档 / 施法 / 受击）lazy 补齐 —— `settleVitalsAuthority`
   * 按经过时间算、上限夹取，离开多久也只补到满，不会溢出。血蓝满时这一拍零写入，
   * `roleUpdate` 也不会空转。
   *
   * 死亡（基线 hp ≤ 0）不回复血量 —— 满血复活必须走 revive 接口；魔法照常回复
   * （与 `settleVitalsAuthority` 的口径一致）。
   */
  applyRegenTicks(now = Date.now()): Array<{ accountId: string; roleId: string; hp: number; mp: number }> {
    const results: Array<{ accountId: string; roleId: string; hp: number; mp: number }> = [];
    for (const account of this.accounts.listOnline()) {
      if (!account.online_role_id) continue;
      const row = this.onlineRoleRow(account.id);
      if (!row) continue;
      const stored = decodeStoredRoleData(row.data);
      const { maxHp, maxMp, hpRecover } = this.resolveResourceLimits(row, stored);
      // 上限要先进 incoming 再结算：settleVitalsAuthority 用 incoming 里的上限做夹取；
      // `hpRecover` 同样要进（#1674）：回血比例只在上限里生效而不进这里，
      // 表现就是「面板写着回血 +30%，实际一点没快」
      const incoming: Record<string, unknown> = { ...stored, maxHp, maxMp, hpRecover };
      settleVitalsAuthority(stored, incoming, now, this.mpRecoverPerSecond());
      const hp = Math.max(0, Math.floor(Number(incoming.hp) || 0));
      const mp = Math.max(0, Math.floor(Number(incoming.mp) || 0));
      const hpBefore = Math.max(0, Math.floor(Number(stored.hp) || 0));
      const mpBefore = Math.max(0, Math.floor(Number(stored.mp) || 0));
      if (hp === hpBefore && mp === mpBefore) continue;
      const written = this.roles.updateDataKeepRevision(row.id, JSON.stringify(incoming), now);
      if (!written) {
        this.logger.warn(`自然回复结算写库失败（角色 ${row.id}）—— 这一拍跳过`);
        continue;
      }
      results.push({ accountId: account.id, roleId: row.id, hp, mp });
    }
    return results;
  }

  //#endregion

  /**
   * 当前血蓝（服务端权威值；把自然回复算进去，但**不落库**）
   *
   * 给施法前的「血够不够 / 蓝够不够」判据用（#813）。与 `applyMonsterHit` 同一套结算：
   * 先 `settleVitalsAuthority` 把两次写入之间攒的回复算上，再夹上限 —— 否则「刚回满蓝」
   * 的玩家在库里还是旧值，蓝耗闸会把合法出手误判成蓝不足。
   *
   * 只读：算出来的值不写回存档；真正扣蓝走 `spendCastMp`（它才写库）。
   * 读不到在线角色返回 null（调用方据此拒绝，不要拿 0 当“没蓝”以外的东西）。
   */
  vitalsOf(accountId: string): { hp: number; mp: number; maxHp: number; maxMp: number } | null {
    const row = this.onlineRoleRow(accountId);
    if (!row) return null;
    const stored = decodeStoredRoleData(row.data);
    const { maxHp, maxMp } = this.resolveResourceLimits(row, stored);
    // 上限要先进 incoming 再结算：settleVitalsAuthority 用 incoming 里的上限做夹取
    const incoming: Record<string, unknown> = { ...stored, maxHp, maxMp };
    settleVitalsAuthority(stored, incoming, Date.now(), this.mpRecoverPerSecond());
    return {
      hp: Math.max(0, Math.floor(Number(incoming.hp) || 0)),
      mp: Math.max(0, Math.floor(Number(incoming.mp) || 0)),
      maxHp,
      maxMp,
    };
  }

  /**
   * 施法扣蓝（#813 的耗蓝闸：法力归服务端，客户端改包上报无效）
   *
   * 顺序：先结算自然回复（攒的那部分不能被这一次消耗吃掉），再比、再扣、再落库。
   * - 蓝不足 → null，且**不写库**：回复累加器还在存档里，下次结算照旧算对；
   * - `cost <= 0` → 不写库（绝大多数技能不耗蓝，每次出手写一遍库没有必要）；
   * - **刻意不推进 revision**：与 `applyMonsterHit` 同一纪律 —— 法力是实时型状态，
   *   推进会跟客户端的防抖存档撞乐观锁，玩家反而一直存档失败。
   */
  spendCastMp(accountId: string, cost: number): { mp: number; maxMp: number } | null {
    const account = this.accounts.findById(accountId);
    const existing =
      account && account.online_role_id
        ? this.roles.findById(account.active_zone_id, account.online_role_id)
        : undefined;
    if (!account || !existing) return null;

    const data = decodeStoredRoleData(existing.data);
    settleVitalsAuthority(data, data, Date.now(), this.mpRecoverPerSecond());
    const { maxMp } = this.resolveResourceLimits(existing, data);
    const price = Math.max(0, Math.floor(cost));
    const current = Math.max(0, Math.floor(Number(data.mp) || 0));
    if (current < price) return null;
    if (price <= 0) return { mp: current, maxMp };

    const remaining = current - price;
    data.mp = remaining;
    this.roles.updateDataKeepRevision(existing.id, JSON.stringify(data), Date.now());
    return { mp: remaining, maxMp };
  }

  /**
   * 复活（#596：满血由服务端落账，客户端改包上报满血无效）
   *
   * 死亡状态（hp ≤ 0）时把血蓝补到服务端重算的上限、清零两个回复累加器并重置结算游标；
   * 未死亡时拒收（20015）—— 客户端应当在死亡弹窗里调这个接口，而不是本地把血改满。
   *
   * **刻意不推进 revision**（与 `applyMonsterHit` 同一纪律）：血量型写入走实时帧同步，
   * revision 只由「进度型」写入推进。返回值带上下限，客户端直接照搬刷新血球。
   */
  revive(accountId: string, roleId: string): ReviveResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }

    const data = decodeStoredRoleData(existing.data);
    if (Math.max(0, Math.floor(Number(data.hp) || 0)) > 0) {
      throw BizException.conflict(BizCode.ROLE_NOT_DEAD, "角色未死亡，无需复活");
    }
    const { maxHp, maxMp } = this.resolveResourceLimits(existing, data);
    data.hp = maxHp;
    data.mp = maxMp;
    data.hpRecoverAccumulator = 0;
    data.mpRecoverAccumulator = 0;
    data.vitalsSettledAt = Date.now();
    this.roles.updateDataKeepRevision(existing.id, JSON.stringify(data), Date.now());
    return { hp: maxHp, mp: maxMp, maxHp, maxMp };
  }

  /**
   * 购买时装（#596：扣费与拥有清单都在服务端）
   *
   * 渠道 = `fashions.acquire_channel === "upgrade"` 且 `sell_price > 0` 才可买
   * （与称号的渠道语义同源：upgrade = 玩家花绑定元宝获得；grant = 运营发放，走管理端
   * PATCH `fashionsOwned`；unavailable = 未开放）。价格只认 fashions 表（管理端改价即时生效）。
   *
   * 拥有清单 `fashionsOwned` 是**独占字段**（`SERVER_EXCLUSIVE_FIELDS`）：客户端上报无效，
   * 只能由这里与管理端写。重复购买拒收（20016，不做「已拥有转退款」——那是新需求）。
   *
   * 失败路径：20016 渠道未开放 / 售价为 0 / 已拥有；20011 绑定元宝不足；20006 / 20007 同 save。
   */
  fashionBuy(accountId: string, roleId: string, dto: FashionBuyDto): FashionBuyResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const fashion = this.fashions.findByKey(dto.fashionId);
    if (!fashion) throw BizException.conflict(BizCode.FASHION_NOT_OFFERED, "该时装不存在");
    const price = Math.max(0, Math.floor(fashion.sell_price));
    if (fashion.acquire_channel !== AcquireChannel.UPGRADE || price <= 0) {
      throw BizException.conflict(BizCode.FASHION_NOT_OFFERED, "该时装未开放购买");
    }

    const data = decodeStoredRoleData(existing.data);
    const owned = this.readFashionOwned(data);
    if (owned.includes(fashion.id)) {
      throw BizException.conflict(BizCode.FASHION_NOT_OFFERED, "已拥有该时装，无需重复购买");
    }

    const bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0));
    if (bindGold < price) {
      throw BizException.conflict(BizCode.MALL_BIND_GOLD_NOT_ENOUGH, `绑定元宝不足，购买需要 ${price}`);
    }
    data.bindGold = bindGold - price;
    owned.push(fashion.id);
    data.fashionsOwned = owned;
    const bindGoldAfter = bindGold - price;
    const cooldownKey = this.takeItemCooldown(roleId, "fashion");

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "购买时装", cooldownKey);
    return { fashionId: fashion.id, price, bindGold: bindGoldAfter, owned, revision: row.revision };
  }

  /**
   * 花掉一笔绑定元宝（**服务端内部动作**，不接受客户端上报的 revision，#872）
   *
   * 与 `fashionBuy` 的差别只有一处：那边是玩家点「购买」直接改自己的档，基线由请求体带上；
   * 这里是**别的域的动作顺带扣钱**（建帮），基线只能取服务端自己那份在线快照 ——
   * 客户端传什么都改不了「扣多少、扣谁的」。
   *
   * 扣款与业务写库在**同一个事务**里（调用方负责）：`DatabaseService.transaction()` 可重入，
   * 抛异常整笔回滚，不会出现「钱扣了帮没建成」。所以这里只写角色行，不自己开事务。
   *
   * 金额为 0 时**不写库**（不推进 revision）：免费建帮不该在存档里留一条空改动。
   *
   * @param amount 要扣的绑定元宝（负数 / 非数字当 0）
   * @param reason 动作名，直接拼进错误文案（「创建帮会」…），玩家看得懂在做什么
   * @throws BizException 20011 绑定元宝不足；20006 并发改写；20007 角色被踢下线
   */
  spendBindGold(accountId: string, amount: number, reason: string): { bindGold: number; revision: number } {
    const cost = Math.max(0, Math.floor(Number(amount) || 0));
    const account = this.mustAccount(accountId);
    const roleId = account.online_role_id;
    // 被踢下线 / 还没选角色：`online_role_id` 是空的，没有「谁的档」可扣
    if (!roleId) throw BizException.conflict(BizCode.ROLE_NOT_FOUND, "当前没有在线角色，无法扣除绑定元宝");
    const existing = this.mustOwnRole(accountId, roleId);

    const data = decodeStoredRoleData(existing.data);
    const bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0));
    if (cost === 0) return { bindGold, revision: existing.revision };
    if (bindGold < cost) {
      throw BizException.conflict(BizCode.MALL_BIND_GOLD_NOT_ENOUGH, `${reason}需要 ${cost} 绑定元宝，当前只有 ${bindGold}`);
    }

    data.bindGold = bindGold - cost;
    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, reason);
    return { bindGold: bindGold - cost, revision: row.revision };
  }

  /**
   * 穿 / 脱时装（#596：穿着态归服务端，「拥有才给穿」在这里校验）
   *
   * 穿时装不改任何数值（时装只换外观，见客户端 `applyFashionChange` 的同一口径），
   * 所以不触发属性重算；穿着态是进度型写入，revision +1。
   *
   * 老档迁移：`fashionsOwned` 上线前的存档没有这个键 —— 第一次穿 / 脱时把**当前穿着**认领进
   * 清单（它只能是历史合法穿着，否则早就被 #377 的校验清掉了），空档给空清单。
   *
   * 失败路径：20017 不在拥有清单 / 时装表里没有这个 id；20006 / 20007 同 save。
   */
  fashionWear(accountId: string, roleId: string, dto: FashionWearDto): FashionWearResultDto {
    const account = this.mustAccount(accountId);
    const existing = this.mustOwnRole(accountId, roleId);
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线，请重新选择角色进入游戏");
    }
    if (dto.revision !== existing.revision) {
      throw BizException.conflict(BizCode.ROLE_REVISION_CONFLICT, "该角色已在别处被修改，请先同步最新数据");
    }

    const data = decodeStoredRoleData(existing.data);
    // 迁移后的清单必须写回：readFashionOwned 对老档只做了「内存认领」，
    // 不落库的话换设备 / 重进又变回无清单（第一次穿 / 脱的迁移就白做了）
    const owned = this.readFashionOwned(data);
    data.fashionsOwned = owned;
    const target = dto.fashionId ? String(dto.fashionId) : null;
    if (target) {
      if (!owned.includes(target)) {
        throw BizException.conflict(BizCode.FASHION_NOT_OWNED, "尚未拥有该时装，先购买或由运营发放");
      }
      if (!this.fashions.findByKey(target)) {
        throw BizException.conflict(BizCode.FASHION_NOT_OWNED, "该时装不存在");
      }
    }
    data.fashionCloth = target;
    // 时装属性计入面板（2026-12-04 Q1）：穿脱当场重算八项属性并夹血蓝上限 ——
    // 脱掉加血时装后 maxHp 要跟着降，否则血条停在超上限的位置（与换装同一口径）
    this.applyAuthoritativeAttributes(existing.level, data, existing.id);
    clampVitals(data);
    const cooldownKey = this.takeItemCooldown(roleId, "fashion");

    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflictGuarded(row, existing.revision, "更换时装", cooldownKey);
    return { fashionCloth: target, owned, revision: row.revision };
  }

  /**
   * 读存档里的时装拥有清单（带老档迁移：没有键时把当前穿着认领进去）
   *
   * 清单元素去重、只留字符串 —— 管理端 PATCH 与购买两条写路都过这里规整一次。
   */
  private readFashionOwned(data: Record<string, unknown>): string[] {
    if (Array.isArray(data.fashionsOwned)) {
      return Array.from(new Set(data.fashionsOwned.filter((id): id is string => typeof id === "string" && id.length > 0)));
    }
    // 老档迁移：清单没建过 → 当前穿着（若有的话）就是历史合法拥有
    const worn = typeof data.fashionCloth === "string" && data.fashionCloth ? [data.fashionCloth] : [];
    return worn;
  }

  /**
   * 击杀计数 +1（#400：排行榜的原料）
   * 与 `applyKillExp` **分开调**，因为两者的判定不同：
   * - 经验会因等级差过大而记 0（`settleKillReward` 里 `exp > 0` 才入账）；
   * - 击杀数不看过不过期 —— 杀了就是杀了，哪怕一分经验没有。
   *
   * 刻意不做「在线校验」：玩家刚好在击杀那一瞬被踢下线，这只怪也是他杀的。
   * 也不推进 `revision`（见仓储 `incrementKills` 的注释）—— 客户端存档里没有这一列，
   * 推进修订号只会制造一次假的乐观锁冲突。
   */
  recordKill(roleId: string): void {
    this.roles.incrementKills(roleId);
  }

  /**
   * 击杀经验入账（#316：经验的结算在服务端）
   *
   * 结算侧算出本次经验后交给这里落账：累加进存档 `data.exp`，按 **等级曲线**（#786 的
   * `exp` 那条，管理端可改、即时生效）判定升级、循环升到 `growth_scalars.roleMaxLevel` 封顶，
   * `roles.level` 索引列与 revision 原子推进。
   *
   * 升级算法本身在 `./level-up`（纯函数）：击杀 / 泡点 / 队友分账 / 发奖四条路共用同一份，
   * 上一版是「击杀一份、发奖再抄一份」，抄着抄着就漂成了「击杀补满血、发奖不补」（B13）。
   *
   * @returns 入账后的角色状态（level / expNow / expNeed / leveledUp / revision）；
   *          角色已被踢下线等无法落账的情况返回 null（调用方跳过奖励，不视为错误）
   */
  applyKillExp(accountId: string, roleId: string, exp: number): KillExpResult | null {
    const account = this.accounts.findById(accountId);
    const existing = account ? this.roles.findById(account.active_zone_id, roleId) : undefined;
    // 与升级 / 购买同一纪律：被踢下线的角色不能再推进度（结算进行到一半被踢是正常情况）
    if (!account || !existing || existing.account_id !== accountId || account.online_role_id !== roleId) return null;

    const data = decodeStoredRoleData(existing.data);
    const outcome = this.settleLevelUp(roleId, existing.level, data.exp, exp, data);

    const row: RoleRow = {
      ...existing,
      level: outcome.level,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    // 经验入账**不抛冲突**（B62 / #820）：这条路径由服务端自己的击杀 / 泡点节拍驱动，
    // 没有客户端基线可让玩家「重试」。修订号被改动说明这一行的存档刚被别人整体换过
    // （管理端改数值 / 玩家存档落库），此刻按旧 `existing` 覆盖会把对方的改动盖掉 ——
    // 丢掉这一笔经验远比丢掉对方的改动便宜，所以记一条 warn 后返回 null（调用方按「没入账」处理）。
    if (!this.roles.replace(row, existing.revision)) {
      this.logger.warn(`角色 ${roleId} 经验入账时修订号已被改动（基线 ${existing.revision}），本次经验放弃`);
      return null;
    }
    return {
      level: outcome.level,
      expNow: outcome.exp,
      expNeed: this.expNeedOf(outcome.level),
      leveledUp: outcome.leveledUp,
      revision: row.revision,
    };
  }

  /**
   * 泡点入账（#722：在线角色按服务端节拍发经验）
   *
   * 与击杀经验共用同一条升级链路（`applyKillExp`：role_levels 判定、循环升到上限、
   * 权威属性重算），不另起一套 —— 泡点涨的级和打死怪涨的级必须是同一种级。
   *
   * **满级短路**：满级后经验不再有任何去处，每拍白写一次库还推进 revision，
   * 会让客户端每拍多收一帧无意义的 roleUpdate —— 直接跳过。
   *
   * @returns 入账结果；不在线 / 满级 / 角色归属不符返回 null（tick 侧跳过，不视为错误）
   */
  applySoakExp(accountId: string, exp: number): KillExpResult | null {
    const account = this.accounts.findById(accountId);
    const roleId = account?.online_role_id;
    if (!account || !roleId) return null;
    const role = this.roles.findById(account.active_zone_id, roleId);
    if (!role || role.account_id !== accountId) return null;
    if (role.level >= this.roleMaxLevel()) return null;
    return this.applyKillExp(accountId, roleId, exp);
  }

  /**
   * 背包里某物品的总数（collect 型任务交付判定与进度展示用）
   *
   * 只读不写：数量够不够由任务侧判断，这里的职责就是把存档网格数清楚。
   * 没有在线角色返回 0（不抛 —— 进度展示不该因「刚被踢下线」炸掉）。
   */
  countGoodInBag(accountId: string, goodId: string): number {
    const account = this.accounts.findById(accountId);
    const roleId = account?.online_role_id;
    const existing = roleId && account ? this.roles.findById(account.active_zone_id, roleId) : undefined;
    if (!account || !roleId || !existing || existing.account_id !== accountId) return 0;
    const data = decodeStoredRoleData(existing.data);
    return this.countGoods(data, goodId);
  }

  /**
   * 交付类发奖（#396 任务 / #401 成就共用）：扣收集材料 + 发奖励 + 升级，**一次落库**
   *
   * 刻意不复用 `applyKillExp` + `pickDrop` 的组合 —— 那会写两次库、revision +2，
   * 客户端在途存档更容易撞乐观锁。整条链（材料不足 20017 / 背包放不下 20012）
   * 都在校验阶段抛出，异常路径不落库，存档保持原样。
   *
   * `consume` 只有任务的 collect 目标会用到（成就没有「要先交东西」的语义，传 null）。
   *
   * @returns 发奖后的角色状态（与 KillExpResult 同形状，外加发奖后的修订号）
   */
  grantQuestRewards(
    accountId: string,
    roleId: string,
    consume: { goodId: string; count: number } | null,
    rewards: { bindGold: number; exp: number; items: Array<{ goodId: string; count: number }> },
    /**
     * 奖励来源（写进行为流水的 `detail.source`）
     *
     * 任务 / 成就 / 邮件三个调用方共用这个方法，而流水里「这批东西是哪来的」正是运营
     * 最常问的一句 —— 默认值只是兜底，真正的调用方都应该传。
     */
    source = "deliver",
    /** 成就奖励称号（真关联 titles.id；与元宝 / 物品同一次写档落进 achievementTitles） */
    rewardTitleId = "",
    /** 物品获取播报模板路径（缺省按 `source` 推；运营补发走邮件领取时显式指定 admin_grant） */
    broadcastPath?: string,
  ): KillExpResult {
    return this.applyRewards(
      this.onlineRoleOrThrow(accountId, roleId),
      consume,
      rewards,
      source,
      rewardTitleId,
      broadcastPath,
    );
  }

  /** 单独授予成就奖励称号（背包满转邮件时走这条：称号不占格子，照常进 achievementTitles） */
  grantAchievementTitle(roleId: string, titleId: string): void {
    const id = String(titleId ?? "").trim();
    if (!id) return;
    const existing = this.roles.findByIdAnyZone(roleId);
    if (!existing) throw BizException.notFound(BizCode.ROLE_NOT_FOUND, "角色不存在");
    const data = decodeStoredRoleData(existing.data);
    this.appendAchievementTitle(data, id);
    const row: RoleRow = {
      ...existing,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "发放成就称号");
  }

  /**
   * 按 `roleId` 直接发奖，**不要求角色在线**（#867 邮件过期自动入包）
   *
   * 与 {@link grantQuestRewards} 共用同一段发奖主体（`applyRewards`），差别只有前置：
   * 那个走 `onlineRoleOrThrow`（要「这个账号此刻在玩的就是这个角色」），这个只按 id 取行。
   *
   * 三个边界：
   * - **乐观锁照旧**（`persistOrConflict`）：自动入包与玩家自己保存撞上了就 409，
   *   调用方按「下一轮再试」处理，不在这里重试；
   * - **`accountId` 从角色行上取**（不是入参）：行为流水的 `accountId` 不能因为调用方
   *   传错而对到别的账号；
   * - **只在离线时用**：在线角色的存档在客户端手里，服务端改了库会被下一次全量覆盖冲掉 ——
   *   「要不要入包」由调用方（`GameMailAutoClaimService`）判，这里不判（KISS：
   *   这个方法就是个发奖原语，不背在线语义）。
   */
  grantByRoleId(
    roleId: string,
    rewards: { bindGold: number; exp: number; items: Array<{ goodId: string; count: number }> },
    source = "mail-auto",
    broadcastPath?: string,
  ): KillExpResult {
    // 入参只有 roleId（邮件 / 任务奖励），区在 P2/P7 由调用方带上（#958）
    const existing = this.roles.findByIdAnyZone(roleId);
    if (!existing) throw BizException.notFound(BizCode.ROLE_NOT_FOUND, "角色不存在");
    return this.applyRewards(existing, null, rewards, source, "", broadcastPath);
  }

  /**
   * 发奖主体（**两个入口共用**：在线交付 / 离线按 id 发）
   *
   * 抽出来是为了不让「在线版」和「离线版」各抄一份循环 —— 上一版击杀经验与任务发奖
   * 各抄一份的教训是「升级补血一边补一边不补」。这里所有校验都在落库之前跑完
   * （材料不足 20017 / 背包放不下 20012），异常路径存档一个字节不动。
   */
  private applyRewards(
    existing: RoleRow,
    consume: { goodId: string; count: number } | null,
    rewards: { bindGold: number; exp: number; items: Array<{ goodId: string; count: number }> },
    source: string,
    rewardTitleId = "",
    broadcastPath?: string,
  ): KillExpResult {
    // `accountId` 从角色行上取（不是入参）：行为流水的 accountId 不能因为调用方传错而对到别的账号
    const { account_id: accountId, id: roleId } = existing;
    const data = decodeStoredRoleData(existing.data);

    // 1) collect 材料：先点数再扣（不够整单拒绝，不做部分扣除）
    if (consume) {
      this.takeGoodsFromBag(data, consume.goodId, Math.max(1, Math.floor(consume.count)));
    }

    // 2) 奖励物品：逐份入包（放不下 20012，此时还没落库）
    for (const item of rewards.items ?? []) {
      const itemType = itemTypeOf(item.goodId);
      if (!itemType) throw BizException.conflict(BizCode.ROLE_DATA_INVALID, `奖励物品不存在：${item.goodId}`);
      this.placeGoodsIntoBag(data, item.goodId, itemType, Math.max(1, Math.floor(item.count)));
    }

    // 3) 绑定元宝（v4 起唯一货币字段是 `bindGold` —— #843、#844；都在 data JSON 里，没有专用列）
    data.bindGold = Math.max(0, Math.floor(Number(data.bindGold) || 0)) + Math.max(0, Math.floor(rewards.bindGold ?? 0));

    // 4) 经验 + 升级：与击杀 / 泡点共用 `settleLevelUp`（等级曲线判定、上限封顶、
    //    `data.level` 同步、升级回满血蓝）
    const outcome = this.settleLevelUp(roleId, existing.level, data.exp, Math.max(0, Math.floor(rewards.exp ?? 0)), data);

    // 5) 成就奖励称号：与元宝 / 物品同一次写档落进 achievementTitles（链外已获得合法域）
    this.appendAchievementTitle(data, rewardTitleId);

    const row: RoleRow = {
      ...existing,
      level: outcome.level,
      data: JSON.stringify(data),
      revision: existing.revision + 1,
      updated_at: Date.now(),
    };
    this.persistOrConflict(row, existing.revision, "发放任务奖励");
    const gainPath = broadcastPath ?? gainBroadcastPathOfSource(source);
    this.broadcastGains(
      existing.name,
      (rewards.items ?? []).map((item) => ({
        goodId: item.goodId,
        count: Math.max(1, Math.floor(item.count)),
        path: gainPath,
      })),
    );
    // 行为流水（#886）：奖励**物品与绑定元宝**各记一条（经验不记 —— 那是成长曲线的事，
    // 击杀 / 泡点早就各自记过了）。source 写 "deliver" 是因为任务与成就共用这个方法
    const gained = [] as Array<{
      type: string;
      accountId: string;
      roleId: string;
      roleName: string;
      mapId: string | null;
      target: string;
      amount: number;
      detail: { source: string };
    }>;
    const mapId = this.mapAtOf(data);
    const bindGold = Math.max(0, Math.floor(rewards.bindGold ?? 0));
    if (bindGold > 0) {
      gained.push({
        type: EVENT_TYPE.GAIN,
        accountId,
        roleId,
        roleName: existing.name,
        mapId,
        target: "bindGold",
        amount: bindGold,
        detail: { source },
      });
    }
    for (const item of rewards.items ?? []) {
      gained.push({
        type: EVENT_TYPE.GAIN,
        accountId,
        roleId,
        roleName: existing.name,
        mapId,
        target: item.goodId,
        amount: Math.max(1, Math.floor(item.count)),
        detail: { source },
      });
    }
    this.eventLogs.recordMany(gained);
    return {
      level: outcome.level,
      expNow: outcome.exp,
      expNeed: this.expNeedOf(outcome.level),
      leveledUp: outcome.leveledUp,
      revision: row.revision,
    };
  }

  /** 把成就奖励称号追加进存档 `achievementTitles`（去重、不覆盖已有清单） */
  private appendAchievementTitle(data: Record<string, unknown>, titleId: string): void {
    const id = String(titleId ?? "").trim();
    if (!id) return;
    const current = Array.isArray(data.achievementTitles)
      ? data.achievementTitles.filter((raw): raw is string => typeof raw === "string" && raw.length > 0)
      : [];
    if (!current.includes(id)) current.push(id);
    data.achievementTitles = current;
  }

  /** 背包网格里某物品的总数 */
  private countGoods(data: Record<string, unknown>, goodId: string): number {
    const bag = data.bag;
    if (!Array.isArray(bag)) return 0;
    let total = 0;
    for (const line of bag) {
      if (!Array.isArray(line)) continue;
      for (const cell of line) {
        if (cell && typeof cell === "object" && (cell as Record<string, unknown>).id === goodId) {
          total += Math.max(0, Math.floor(Number((cell as Record<string, unknown>).count) || 0));
        }
      }
    }
    return total;
  }

  /**
   * 从背包网格扣走一份物品（先点数后扣）
   *
   * 判据与搬运只有这一处实现：任务交付（collect 材料）与出售（#397）都调它，
   * 只是「不够」的业务码与文案不同（默认 20017 材料不足，出售传 20019）。
   *
   * @throws 由 `lack` 指定（默认 QUEST_MATERIAL_SHORT 材料不足）
   */
  private takeGoodsFromBag(
    data: Record<string, unknown>,
    goodId: string,
    count: number,
    lack: { code: number; message: string } = { code: BizCode.QUEST_MATERIAL_SHORT, message: "材料不足，无法交付任务" },
  ): void {
    if (this.countGoods(data, goodId) < count) {
      throw BizException.conflict(lack.code, lack.message);
    }
    let remaining = count;
    const bag = data.bag as unknown[][];
    for (let row = 0; row < bag.length && remaining > 0; row++) {
      const line = bag[row];
      if (!Array.isArray(line)) continue;
      for (let col = 0; col < line.length && remaining > 0; col++) {
        const cell = line[col];
        if (!cell || typeof cell !== "object" || (cell as Record<string, unknown>).id !== goodId) continue;
        const current = Math.max(1, Math.floor(Number((cell as Record<string, unknown>).count) || 1));
        const take = Math.min(current, remaining);
        if (take >= current) line[col] = null;
        // 部分扣减只改 count：`bound` / `from` 是格子级元数据，重建对象等于把它抹掉（#816）
        else line[col] = { ...(cell as Record<string, unknown>), count: current - take };
        remaining -= take;
      }
    }
  }

  /** 当前在线的那份角色行（交付 / 发奖的公共前置：没在线角色或角色不属于该账号一律拒绝） */
  private onlineRoleOrThrow(accountId: string, roleId: string): RoleRow {
    const account = this.mustAccount(accountId);
    if (account.online_role_id !== roleId) {
      throw BizException.conflict(BizCode.ROLE_KICKED, "该角色已被管理员下线");
    }
    const existing = this.roles.findById(account.active_zone_id, roleId);
    if (!existing || existing.account_id !== accountId) {
      throw BizException.conflict(BizCode.ROLE_NOT_FOUND, "当前没有在线角色");
    }
    return existing;
  }

  /**
   * 升级结算的唯一实现（A7 / A8 / B11 / B12 / B13）
   *
   * 四条会改等级的路径全走这里：击杀经验、泡点、队友分账（后两者都经 `applyKillExp`）、
   * 发奖（任务 / 成就 / 邮件领取）。上一版是两条各抄一份循环，抄出来的差别是
   * 「击杀升级满血、发奖升级不满」—— 同一个「升级」，玩家看出规律就没有规律。
   *
   * 三件事一起做，缺一件就会留下一个「两个真相」：
   * 1. `data.level` 与列同步（B11）—— 只写列的话，任何读文档 `level` 的地方都停在旧值；
   * 2. 属性重算（`data` 里的攻防血蓝上限由服务端公式覆盖）；
   * 3. 升级回满血蓝（A7）。
   *
   * 满级后经验封顶（A8）在 `resolveLevelUp` 里做，这里不重复判。
   *
   * @param currentLevel `roles.level` 列（权威）
   * @param currentExp   `data.exp`（可能是脏值/缺失）
   * @param gain         本次入账的经验
   * @param data         就地写的存档文档（`data.level` / `data.exp` / 属性 / 血蓝）
   */
  private settleLevelUp(roleId: string, currentLevel: number, currentExp: unknown, gain: number, data: Record<string, unknown>): LevelUpOutcome {
    const outcome = resolveLevelUp({
      level: currentLevel,
      exp: Number(currentExp) || 0,
      gain,
      maxLevel: this.roleMaxLevel(),
      expNeedOf: (level) => this.expNeedOf(level),
    });
    data.level = outcome.level;
    data.exp = outcome.exp;
    // 技能点（#828）：每升 1 级 +1，与建号那 1 点同一条口径（累计 = 等级）。
    // 放在**属性重算之前**没有区别，但必须在 `data` 落库前 —— 连升多级时按级数一次加满，
    // 循环里逐级加容易和「绕过这一层的其它升级路径」（卷轴 #787 是硬性 +1 级）漏对
    const gained = Math.max(0, outcome.level - currentLevel);
    if (gained > 0) data.skillPoints = skillPointsOf(data.skillPoints) + gained * SKILL_POINTS_PER_LEVEL;
    // 等级变了属性就变：服务端重算并写回存档（权威值，客户端那份只是演）
    this.applyAuthoritativeAttributes(outcome.level, data, roleId);
    if (outcome.leveledUp) {
      // 上限由上面那步算出；算不出来（等级在曲线外）时保持原值，不把血写成 undefined
      if (typeof data.maxHp === "number") data.hp = data.maxHp;
      if (typeof data.maxMp === "number") data.mp = data.maxMp;
    }
    return outcome;
  }

  /** 升到下一级所需经验（`role_levels.exp`；升级路径与实时进程 roleUpdate 帧共用；表里没有那一级回落 0） */
  expNeedAt(level: number): number {
    return this.expNeedOf(level);
  }

  private expNeedOf(level: number): number {
    // #786：经验来自等级曲线（`exp` 那条），不再有 `role_levels` 逐级行。
    // 走内存里的曲线投影（升级循环里每级问一次，不能每级一条 SELECT）。
    return Math.max(0, Math.floor(Number(roleLevelExpOf(level)) || 0));
  }

  /**
   * 等级上限（`growth_scalars` 表，管理端可改）
   *
   * 三级兜底（#832 / B14）：以前读不到就按 **1 级**算 —— 库缺一行（迁移没跑 / 被误删）
   * 的后果是**全服永久 1 级**：谁都不掉经验、谁都升不了级，而日志只有一条 warn，
   * 玩家侧看不到任何报错。所以兜底改成：
   *
   * 1. `growth_scalars.roleMaxLevel`（权威，每次现查库）；
   * 2. 运行时缓存里的同一个键（刚改完还没落库的窗口 / 读库失败）；
   * 3. **曲线配到的最高级**（`role_level_curves` 末段 `to_level`）—— 曲线能算到哪，
   *    人就能升到哪，比凭空写一个常数保守；
   * 4. 连曲线都没有（空库没导入配置、迁移没跑）：才回到 1，并且**记 error**（不是 warn）——
   *    这是「玩法已经坏了」，不是「小事一桩」。
   */
  private roleMaxLevel(): number {
    const fromDb = Number(this.growth.findScalar("roleMaxLevel")?.value);
    if (Number.isFinite(fromDb) && fromDb >= 1) return Math.floor(fromDb);
    const fromCache = growthScalarOf("roleMaxLevel");
    if (Number.isFinite(fromCache) && (fromCache as number) >= 1) return Math.floor(fromCache as number);

    const fromCurve = roleLevelCurveMaxLevel();
    if (fromCurve !== null && fromCurve >= 1) {
      this.warnMissingMaxLevel(`已按曲线末段 ${fromCurve} 级兜底`);
      return fromCurve;
    }
    this.warnMissingMaxLevel("曲线也没装载，暂按 1 级（**此时无法升级**）");
    return 1;
  }

  /** 等级上限缺失的告警只打一次：每级查一次、每拍打一条等于没有日志 */
  private warnMissingMaxLevel(extra: string): void {
    if (this.maxLevelWarned) return;
    this.maxLevelWarned = true;
    this.logger.error(
      `[roles] growth_scalars 缺 roleMaxLevel（曲线与缓存都没读到），${extra}。` +
        `请在管理端「成长参数」页补上这一行（出厂值 1000000）`,
    );
  }

  /**
   * 魔法自然回复速度（#605：从写死的常量改成 `growth_scalars` 表，管理端可改）
   *
   * 与等级上限同一读法：**每次结算现查库**（不在进程里缓存），所以管理端改完下一次写档
   * 就按新速度走，不需要重启。读不到（老库没有这行 / 非数字）按 0 处理 —— 0 本来就是
   * 合法值（关闭自然回蓝），所以「没配」与「关掉」在这个键上同义。
   */
  private mpRecoverPerSecond(): number {
    const fromDb = Number(this.growth.findScalar("mpRecoverPerSecond")?.value);
    if (Number.isFinite(fromDb) && fromDb >= 0) return fromDb;
    return growthScalarOf("mpRecoverPerSecond") ?? 0;
  }

  /**
   * 战斗属性与战斗力的**权威重算**：按等级 + 存档（装备/战魂/称号/军衔）现算，
   * 直接覆盖 `data` 里的八项属性与 combat
   *
   * #541 起客户端不再自己算这些值（它那份只是演），凡是服务端写档的路径都要经过这里，
   * 保证库里落的一定是服务端公式的结果。等级不在成长曲线里（旧存档边角）时跳过 ——
   * 保留原值总比把属性抹成 0 好。
   *
   * **跳过时必须留痕**（#554）：曲线外推后「算不出来」只剩等级 < 1（脏存档）一种，
   * 但脏数据照样会让这里静默 —— 属性从此不再重算，而界面上看不出任何异常。
   * 所以打一条 warn 把「没算」说出口。
   */
  /**
   * 把角色卡片持有量折算成 12 键属性加成，写进存档 `cardAttributes`（#2189）
   *
   * 发卡（采集掉落）、写档重算（升级 / 换装 / 管理端改档）都调这里 ——
   * 只有一处算法，避免「发卡时加了、升级重算又没了」的分裂。
   * 纯计算 + 只改传入的 data，落库由调用方负责。
   */
  refreshCardAttributes(roleId: string, data: Record<string, unknown>): void {
    const held = this.roleCards.listByRole(roleId).map((row) => ({ cardId: row.card_id, count: row.count }));
    const configs = this.monsterCards.listAll().map((row) => ({ id: row.id, attrKey: row.attr_key }));
    const rules = this.monsterCardStars.listAll().map((row) => ({
      cardId: row.card_id, targetStar: row.target_star, attrValue: row.attr_value,
    }));
    const thresholds = this.cardThresholds.listAll().map((row) => ({ star: row.star, requiredCount: row.required_count }));
    data.cardAttributes = computeCardAttributes(held, configs, rules, thresholds);
  }

  /**
   * 发卡后重算角色的卡片属性并落库（#2189）
   *
   * 必须在 cardLevels.grant 之后调（role_cards 已更新），否则读到旧持有量。
   * 与经验入账同纪律：被踢下线的角色不再推进度；revision 冲突时记 warn 放弃
   * （丢一笔属性刷新远比覆盖别人整份存档便宜）。
   */
  applyCardGrant(accountId: string, roleId: string): void {
    const account = this.accounts.findById(accountId);
    const existing = account ? this.roles.findById(account.active_zone_id, roleId) : undefined;
    if (!account || !existing || existing.account_id !== accountId || account.online_role_id !== roleId) return;
    const data = decodeStoredRoleData(existing.data);
    this.applyAuthoritativeAttributes(existing.level, data, roleId);
    const row: RoleRow = { ...existing, data: JSON.stringify(data), revision: existing.revision + 1, updated_at: Date.now() };
    if (!this.roles.replace(row, existing.revision)) {
      this.logger.warn(`角色 ${roleId} 发卡后属性重算时修订号已被改动（基线 ${existing.revision}），本次放弃`);
    }
  }

  private applyAuthoritativeAttributes(level: number, data: Record<string, unknown>, roleId?: string): void {
    if (roleId) this.refreshCardAttributes(roleId, data);
    const summary = summarizeRoleAttributes(roleAttributeSourceOf(level, data));
    if (!summary) {
      this.logger.warn(`[roles] 等级 ${level} 不在成长曲线内（当前上限 ${this.roleMaxLevel()}），战斗属性未重算`);
      return;
    }
    applyAttributeSummary(data, summary);
  }

  /**
   * 账本 / 成长线阶位以库为准（权威边界见 `role-authority.ts`）
   *
   * 客户端上报的派生值（战斗属性等）一律不采信、记日志后**照样落库**（回填成库里的值再落）
   * —— 不拒收，因为拒收会让「客户端少收了一帧」变成玩不了。
   *
   * drift 只收「有自愈路径」的偏差（#1224）：这些字段都在 `roleUpdate` 帧里，库里改了
   * 下一个轮询周期就推回客户端覆盖，warn 是「帧到达前那一拍」的窗口记录。
   * `mapAt`（帧故意不带）与「库里没有键的独占字段」在 `enforceServerAuthority` 里
   * **静默**纠偏 —— 纠偏行为一字不少，只是不值得刷一条永远修不好 / 没有库值可比的日志。
   */
  private enforceAuthority(stored: Record<string, unknown>, incoming: Record<string, unknown>): void {
    const drift = enforceServerAuthority(stored, incoming);
    if (!drift.length) return;
    // 一个字段一条会比实际短：正常情况下 drift 恒为空（客户端从不本地改这些），
    // 真出现时往往一整批一起出现，合并成一条更好读
    this.logger.warn(
      `账号存档里改动了服务端独占字段，已按库中值为准：` +
        drift.map((d) => `${d.field}（库里 ${JSON.stringify(d.stored)}，上报 ${JSON.stringify(d.reported)}）`).join("；"),
    );
  }

  /**
   * 账号当前在线角色的整行快照（实时进程的 roleUpdate 轮询用）
   *
   * 只做归属校验与取行：属性重算与帧组装在通道侧（它知道该什么时候推）。
   * 没有在线角色 / 角色不属于这个账号返回 null。
   */
  onlineRoleRow(accountId: string): RoleRow | null {
    const account = this.accounts.findById(accountId);
    const roleId = account?.online_role_id;
    if (!roleId) return null;
    const row = account ? this.roles.findById(account.active_zone_id, roleId) : undefined;
    return row && row.account_id === accountId ? row : null;
  }

  /**
   * 服务端记下的角色位置（`data.mapAt`）；还没有记录返回空串（#861）
   *
   * 只读。在场表（`PlayerPresenceService`）用它给「首帧」定坐标：自报的图必须与它一致，
   * 否则条目过期（几秒不上报）之后再来一帧伪造的图，又能把人注入到别的图。
   *
   * 与 `setMapAt` 同一份口径：「玩家在哪」只有服务端说了算，客户端上报的只算位置样本。
   * （与上面那个按 `data` 取值的私有 `mapAtOf` 分开命名 —— 那个还没有角色行可查。）
   */
  mapAtOfOnlineRole(accountId: string): string {
    const row = this.onlineRoleRow(accountId);
    if (!row) return "";
    const data = decodeStoredRoleData(row.data);
    return typeof data.mapAt === "string" ? data.mapAt : "";
  }

  /**
   * 记下「服务端承认的角色位置」（#606：进图门槛拿它当「他现在在哪」）
   *
   * 唯一正常写点是实时通道**接受一次 worldJoin** 的那一刻：客户端报什么不算数，
   * 服务端放行了哪张图才算。第二个写点是管理端摆位（PATCH 带 `onMap` 时一并写，
   * 那是运营的显式决定）。客户端存档里的同名字段一律回填丢弃（见 `role-authority.ts`
   * 的 `SERVER_EXCLUSIVE_FIELDS`）。
   *
   * **不推进 revision**：位置不是进度，推进修订号只会让刚好在切图时冲上来的客户端存档
   * 撞乐观锁（它本地那份 onMap 刚改过，撞上就得整份回滚，人会停在旧图）。
   * 走 `updateDataKeepRevision`，与怪物普攻落账同一条路。
   *
   * `onMap` 一并写（#2404）：`mapAt` 只回答问题「服务端承认你在哪」，
   * 而客户端重载场景读的是 `onMap`。副本收场 / 聊天指令进本这类**服务端发起的换位**
   * 若只改 `mapAt`，延迟到达的客户端存档会把旧 `onMap` 写回库（见 `role-authority.ts`
   * 的 `enforceServerAuthority`），从此「门槛认为他在城、场景却还在副本」，回城石报已在该图、
   * 进副本图又被门槛拒回，人彻底卡死。两字段同写 + save 纠偏，把这个窗口封死。
   *
   * @param accountId 账号（位置记在它的在线角色上）
   * @param mapId     这次被接受的图
   */
  setMapAt(accountId: string, mapId: string): void {
    const row = this.onlineRoleRow(accountId);
    if (!row) return;
    const data = decodeStoredRoleData(row.data);
    // 幂等：同一张图重复 join（重连 / 换线）不写库 —— 实时的 join 是高频动作
    if (typeof data.mapAt === "string" && data.mapAt === mapId && data.onMap === mapId) return;
    data.mapAt = mapId;
    data.onMap = mapId;
    this.roles.updateDataKeepRevision(row.id, JSON.stringify(data), Date.now());
  }

  /**
   * 记下「服务端承认的上次落点」（#1812：下次进游戏回到这里）
   *
   * 写点只有实时进程的 `PlayerPresenceService.persistLastPosition`：坐标必须先过
   * `MovementGuardService` 位移仲裁（含速度与穿墙），这里不读客户端任何上报值。
   * 与 `setMapAt` 同一条 `updateDataKeepRevision` 通道 —— **不推进 revision**：
   * 位置不是进度，推进修订号会让正在防抖存档的客户端撞 20006，画面停在旧图。
   *
   * 形状是 `{ mapId, x, y }`：图 id 跟着 `mapAt` 走，坐标是世界坐标（与复活点同口径）。
   * 老档没有这个键时不补默认值：客户端读不到就回落到该图复活点。
   */
  setLastPosition(accountId: string, mapId: string, x: number, y: number): void {
    if (!mapId || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const row = this.onlineRoleRow(accountId);
    if (!row) return;
    const data = decodeStoredRoleData(row.data);
    const prev = data.lastPosition;
    if (prev && typeof prev === "object") {
      const p = prev as Record<string, unknown>;
      if (p.mapId === mapId && p.x === x && p.y === y) return;
    }
    data.lastPosition = { mapId, x, y };
    this.roles.updateDataKeepRevision(row.id, JSON.stringify(data), Date.now());
  }

  /** 选中（在线）角色（#547：标记与心跳一起置上，宽限期从这一刻起算） */
  select(accountId: string, roleId: string): RoleDto {
    this.mustAccount(accountId);
    // 存档版本闸（#818）：**进入游戏**是唯一该判「这份档还能不能玩」的地方。
    // 被拒时不置在线标记 —— 客户端会停在选角界面，飘字由网络层统一给出（20028）
    const row = this.migrateBeforeEnter(this.mustOwnRole(accountId, roleId));
    this.accounts.setOnlineRole(accountId, row.id);
    return RoleDto.from(row, row.id);
  }

  /**
   * 进入游戏前的存档版本闸（#818 / B60）
   *
   * 落后 → 当场迁到当前版本并**落一次库**，返回迁移后的行；已是当前版本 → 原样返回；
   * 迁不动（版本比代码新 / 链缺环）→ 抛 20028，库里一个字节都不动。
   *
   * 为什么在选角落库，而不是像 33 篇 3.1 原稿那样「等下次正常存档一起落」：
   * 服务端的读口有十几处（战斗 / 任务 / 拾取 / 实时快照…），内存里迁完只对**这一条路径**
   * 生效；紧接着一次用药、一次受击就会把库里的老形状原样写回去，版本号永远不前进，
   * 于是每次进入游戏都要重跑一遍链。落一次库的代价是每个角色一次 UPDATE，
   * 而它换来的是「库里那份从此就是当前版本」—— 后续所有读路径不需要知道迁移这回事。
   *
   * 用 `updateDataKeepRevision`（不推进修订号，与 `setMapAt` 同一理由）：迁移不是玩家进度，
   * 推进修订号只会让刚读完档的客户端下一次存档白撞 20006。
   *
   * **坏档也在这道闸里判**（#819）：`data` 解析不出来 → 置 `roles.corrupted=1` 并拒登（20029），
   * 存档原样保留等人工修。绝不把 `{}` 当成「空档」往下走 —— 空档在收权判定里意味着
   * 「库里没有这个字段，客户端那份是唯一来源」，那正好是 B61 那条提权通道。
   */
  private migrateBeforeEnter(row: RoleRow): RoleRow {
    // 严格解析（#819）：坏档必须能被认出来。`decodeStoredRoleData` 把解析失败折成 `{}`，
    // 而空对象在收权判定里是「库里没有这个字段 → 客户端那份是唯一来源」—— 那正是提权通道
    const parsed = decodeStoredRoleDataStrict(row.data);
    if (!parsed.ok) {
      this.roles.markCorrupted(row.id, true);
      this.logger.error(`角色 ${row.id} 的存档无法解析（${parsed.reason}），已标记 corrupted 并拒绝进入游戏`);
      throw BizException.conflict(BizCode.ROLE_DATA_CORRUPTED, "存档已损坏，暂时无法进入游戏，请联系客服");
    }
    // 之前标过坏档、现在能解析了（人工修好 JSON）→ 自动解封，不用运维再点一次
    if (row.corrupted) {
      this.roles.markCorrupted(row.id, false);
      this.logger.log(`角色 ${row.id} 的存档已恢复正常，corrupted 标记清除`);
    }
    const outcome = migrateRoleData(parsed.data, { wornBoundOf: bindOnDropOf });
    if (!outcome.migrated) return row;
    const data = JSON.stringify(outcome.data);
    this.roles.updateDataKeepRevision(row.id, data, Date.now());
    this.logger.log(`角色 ${row.id} 的存档已从 v${outcome.from} 迁到 v${outcome.to}`);
    return { ...row, data, corrupted: 0 };
  }

  /** 删除角色（删掉的正好是在线角色时，顺带清掉账号上的在线标记） */
  remove(accountId: string, roleId: string): null {
    this.mustAccount(accountId);
    this.mustOwnRole(accountId, roleId);
    this.roles.deleteById(roleId);
    this.accounts.clearOnlineRole(accountId, roleId);
    return null;
  }

  /** 账号必须存在（守卫已校验，这里兜底防御 + 供服务层内部取在线角色） */
  private mustAccount(accountId: string): AccountRow {
    const account = this.accounts.findById(accountId);
    if (!account) throw BizException.notFound(BizCode.ACCOUNT_NOT_FOUND, "账号不存在");
    return account;
  }

  /**
   * 角色必须存在且属于该账号
   * @throws BizException 不存在 → 404；存在但不属于该账号 → 403（越权）
   */
  private mustOwnRole(accountId: string, roleId: string): RoleRow {
    const account = this.mustAccount(accountId);
    const row = this.roles.findById(account.active_zone_id, roleId);
    if (!row) throw BizException.notFound(BizCode.ROLE_NOT_FOUND, "角色不存在");
    if (row.account_id !== accountId) {
      throw new BizException(BizCode.FORBIDDEN, "无权操作该角色", HttpStatus.FORBIDDEN);
    }
    return row;
  }

  /**
   * 落库并复核修订号（B62 / #820）
   *
   * 每条写入路径都在开头比对过一次 revision，但那只是「读的那一刻」。
   * 真正的守卫是 `replace` 的 `WHERE id = ? AND revision = ?`：`changes === 0` 意味着
   * 这一行在读完到写完之间被别人改过（管理端改数值、另一条服务器消息并发落账…），
   * 此时**必须**放弃写入 —— 强行覆盖正是 B62 那条「管理端刚改的数值被静默盖掉」。
   *
   * 单进程 + 同步驱动下这个分支跑不到（`roles.service.ts` 全是同步函数）；
   * 留着是为了让「读 → 算 → 写」这件事在代码上成立，而不是靠「碰巧没有 await」。
   *
   * @param action 动作名，直接拼进错误文案（「保存存档」「购买商品」…），玩家看得懂在做什么
   * @throws BizException ROLE_REVISION_CONFLICT（409 / 20006）
   */
  private persistOrConflict(row: RoleRow, expectedRevision: number, action: string): void {
    if (this.roles.replace(row, expectedRevision)) return;
    this.logger.warn(`角色 ${row.id} ${action}时修订号已被改动（基线 ${expectedRevision}），本次写入放弃`);
    throw BizException.conflict(
      BizCode.ROLE_REVISION_CONFLICT,
      `${action}时角色已被其他改动更新，本次操作未生效，请重新同步最新数据`,
    );
  }

  /**
   * 落库失败就把本次占到的冷却退掉（#2055 建，#2062 按类型）
   *
   * 冷却是在写库**之前**占的（否则并发两个请求都能过检查）；这里补上反向动作：
   * 409 / 任何写入失败都意味着「这次没真的用掉」，不该让玩家白等一个冷却。
   * 退的是本次那一类的键（#2062：不再是一个全局键，批量可能占多个）。
   */
  private persistOrConflictGuarded(row: RoleRow, expectedRevision: number, action: string, cooldownKey: string): void {
    try {
      this.persistOrConflict(row, expectedRevision, action);
    } catch (error) {
      this.useCooldowns.release(cooldownKey);
      throw error;
    }
  }
}
