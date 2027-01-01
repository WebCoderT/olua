import { Injectable, Logger } from "@nestjs/common";
import fs from "node:fs";
import path from "node:path";
import { BizCode } from "../../common/constants/biz-code";
import { ACQUIRE_CHANNEL_LABELS, AcquireChannel, AcquireChannelValue, SkillOwnerValue } from "../../common/constants/game-config";
import { ROLE_OCCUPATION_CODES, WEAPON_TYPES } from "../../common/constants/game-enums";
import { ICON_DISPLAY_KIND } from "../../common/constants/icon-display";
import { BizException } from "../../common/errors/biz.exception";

import { newId as newUuid } from "../../common/utils/id.util";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { RankRepository, RankListOptions } from "../../database/repositories/rank.repository";
import { DrugRepository, DrugListOptions } from "../../database/repositories/drug.repository";
import { EquipmentRepository, EquipmentListOptions } from "../../database/repositories/equipment.repository";
import {
  EquipmentVariantListOptions,
  EquipmentVariantRepository,
} from "../../database/repositories/equipment-variant.repository";
import { MallRepository } from "../../database/repositories/mall.repository";
import { EquipAlignRepository } from "../../database/repositories/equip-align.repository";
import { EquipInAlignRepository } from "../../database/repositories/equip-in-align.repository";
import { IconDisplayRepository } from "../../database/repositories/icon-display.repository";
import { FashionRepository, FashionListOptions } from "../../database/repositories/fashion.repository";
import { ItemRepository, ItemListOptions } from "../../database/repositories/item.repository";
import { MoneyItemRepository, MoneyItemListOptions } from "../../database/repositories/money-item.repository";
import { GiftPackRepository, GiftPackListOptions } from "../../database/repositories/gift-pack.repository";
import { TeleportRepository, TeleportListOptions } from "../../database/repositories/teleport.repository";
import { WorldMapRepository } from "../../database/repositories/world-map.repository";
import { LevelScrollRepository, LevelScrollListOptions } from "../../database/repositories/level-scroll.repository";
import { RebirthRepository, RebirthListOptions } from "../../database/repositories/rebirth.repository";
import { MonsterCardRepository, MonsterCardListOptions } from "../../database/repositories/monster-card.repository";
import { MonsterCardStarRepository } from "../../database/repositories/monster-card-star.repository";
import { RoleRepository } from "../../database/repositories/role.repository";
import { ReturnStoneRepository, ReturnStoneListOptions } from "../../database/repositories/return-stone.repository";
import { DungeonRepository, DungeonListOptions } from "../../database/repositories/dungeon.repository";
import { MapInstanceRepository } from "../../database/repositories/map-instance.repository";
// 红包 / 贵族 / 兑换比例（#1798）
import { RedPacketRepository, RedPacketListOptions } from "../../database/repositories/red-packet.repository";
import { LotteryRepository, LotteryPoolListOptions } from "../../database/repositories/lottery.repository";
import { ActivityRepository, ActivityEntryListOptions } from "../../database/repositories/activity.repository";
import { NobleRepository, NobleListOptions } from "../../database/repositories/noble.repository";
import { ExchangeRateRepository } from "../../database/repositories/exchange-rate.repository";
import { MapRepository } from "../../database/repositories/map.repository";
import { MonsterRepository, MonsterListOptions } from "../../database/repositories/monster.repository";
import { MonsterDropRepository } from "../../database/repositories/monster-drop.repository";
import { MonsterPresentationRepository } from "../../database/repositories/monster-presentation.repository";
import { MapSpawnAreaRepository } from "../../database/repositories/map-spawn-area.repository";
import { SkillRepository, SkillListOptions } from "../../database/repositories/skill.repository";
import { MonsterSkillRepository } from "../../database/repositories/monster-skill.repository";
import { StatusRepository, StatusListOptions } from "../../database/repositories/status.repository";
import { EffectRepository, EffectListOptions } from "../../database/repositories/effect.repository";
import { NpcRepository, NpcListOptions } from "../../database/repositories/npc.repository";
import { MapNpcRepository } from "../../database/repositories/map-npc.repository";
import { QuestRepository, QuestListOptions } from "../../database/repositories/quest.repository";
import {
  AchievementRepository,
  AchievementListOptions,
} from "../../database/repositories/achievement.repository";
import { RoleAchievementRepository } from "../../database/repositories/role-achievement.repository";
import { QuestChainRepository } from "../../database/repositories/quest-chain.repository";
import { QuestProgressRepository } from "../../database/repositories/quest-progress.repository";
import { SoulRepository, SoulListOptions } from "../../database/repositories/soul.repository";
import { TitleRepository, TitleListOptions } from "../../database/repositories/title.repository";
import { moneyItemSeedOf } from "../../common/constants/money-items";
import { roundEffectPlacement } from "../../common/constants/effect-placement";
import {
  normalizeEffectAction,
  serializeEffectOffsets,
  EFFECT_DEFAULT_LAYER,
  effectActionProblem,
  effectResourceProblem,
} from "../../common/constants/effect";
import { levelScrollDraftOf } from "../../common/constants/level-scrolls";
import { REBIRTH_TIMES_MAX, defaultRebirthLabel } from "../../common/constants/rebirth";
import { parseBindGoldCost, parseRebirthCosts, RebirthCost } from "../../common/constants/rebirth-runtime";
import { RETURN_STONE_STACK_DEFAULT, returnStoneDraftOf } from "../../common/constants/return-stones";
import { RED_PACKET_STACK_DEFAULT, redPacketDraftOf } from "../../common/constants/red-packets";
import { parseNobleDiscount, serializeNobleStatusIds } from "../../common/constants/nobles";
import { MapType } from "../../common/constants/map-config";
import { audioPathProblem } from "../../common/constants/audio";
import { parseCooldownsJson, serializeCooldowns } from "../../common/constants/skill-cooldown";
import { parseMpCostsJson, serializeMpCosts } from "../../common/constants/skill-mp-cost";
import { serializeActionSpeeds } from "../../common/constants/skill-action-speed";
import { serializeUpgradeLevelReqs } from "../../common/constants/skill-upgrade-level-req";
import { itemExists, itemTypeOf } from "../../common/runtime-config-cache";
import { appearanceKeyProblem } from "../../common/constants/equipment-appearance";
import { LOTTERY_ENABLED_POOL_MAX, LOTTERY_ITEMS_PER_POOL_MAX } from "../../common/constants/lottery";
import { ACTIVITY_KEY_PATTERN } from "../../common/constants/activity";
import {
  CARD_STAR_MIN, CARD_STAR_MAX, CARD_MATERIAL_COUNT_MAX, CARD_ATTR_KEYS, CARD_ATTR_VALUE_MIN, CARD_ATTR_VALUE_MAX,
  defaultAttrKeyOfQuality, defaultStarValueOfAttrKey,
} from "../../common/constants/monster-cards";
import { RuntimeConfigService } from "./runtime-config.service";
import {
  DrugRow,
  EquipmentRow,
  EquipmentVariantRow,
  FashionRow,
  ItemRow,
  LevelScrollRow,
  RebirthRow,
  MonsterCardRow,
  MonsterCardStarRow,
  MoneyItemRow,
  GiftPackRow,
  MapRow,
  MonsterRow,
  MonsterBehaviorRow,
  MonsterAppearanceRow,
  MonsterGeometry,
  MonsterPresentationRow,
  MonsterSkillRow,
  NpcRow,
  QuestRow,
  QuestChainRow,
  AchievementRow,
  RankRow,
  ReturnStoneRow,
  DungeonRow,
  RedPacketRow,
  NobleRow,
  LotteryPoolRow,
  SkillRow,
  EffectRow,
  SoulRow,
  StatusRow,
  TeleportRow,
  TitleRow,
  WorldMapEdgeRow,
  WorldMapNodeRow,
} from "../../database/rows";
import {
  CreateEquipmentDto,
  CreateEquipmentResultDto,
  CreateEquipmentSlotDto,
  EQUIPMENT_DIRECTIONS,
  EQUIPMENT_SLOT_KEYS,
  EquipmentDto,
  EquipmentListItemDto,
  EquipmentMetaDto,
  EquipmentQueryDto,
  EquipmentSlotDto,
  EquipmentSlotSummaryDto,
  EquipmentVariantDto,
  EquipmentVariantQueryDto,
  EquipmentVariantRebuildResultDto,
  RemoveEquipmentResultDto,
  UpdateEquipmentDto,
  UpdateEquipmentMetaDto,
  UpdateEquipmentSlotDto,
  UpdateEquipmentVariantDto,
} from "./dto/equipment.dto";

import { DrugDto, DrugQueryDto, RemoveDrugResultDto, UpdateDrugDto } from "./dto/drug.dto";
import { FashionDto, FashionQueryDto, UpdateFashionDto } from "./dto/fashion.dto";
import { CreateItemDto, ItemDto, ItemQueryDto, RemoveItemResultDto, UpdateItemDto } from "./dto/item.dto";
import {
  CreateMoneyItemDto,
  MoneyItemDto,
  MoneyItemQueryDto,
  RemoveMoneyItemResultDto,
  UpdateMoneyItemDto,
} from "./dto/money-item.dto";
import {
  CreateLevelScrollDto,
  LevelScrollDto,
  LevelScrollQueryDto,
  RemoveLevelScrollResultDto,
  UpdateLevelScrollDto,
} from "./dto/level-scroll.dto";
import {
  CreateGiftPackDto,
  GiftPackDto,
  GiftPackItemDto,
  GiftPackQueryDto,
  RemoveGiftPackResultDto,
  UpdateGiftPackDto,
  serializeGiftPackItems,
  parseGiftPackItems,
} from "./dto/gift-pack.dto";
import {
  CreateRebirthDto,
  RebirthCostInputDto,
  RebirthDto,
  RebirthQueryDto,
  RemoveRebirthResultDto,
  UpdateRebirthDto,
} from "./dto/rebirth.dto";
import {
  MonsterCardDto, MonsterCardQueryDto, CreateMonsterCardDto, UpdateMonsterCardDto,
  RemoveMonsterCardResultDto, MonsterCardStarDto, MonsterCardStarQueryDto,
  MonsterCardStarBodyDto,
} from "./dto/monster-card.dto";
import {
  CreateReturnStoneDto,
  RemoveReturnStoneResultDto,
  ReturnStoneDto,
  ReturnStoneQueryDto,
  UpdateReturnStoneDto,
} from "./dto/return-stone.dto";
import {
  CreateDungeonDto,
  DungeonDto,
  DungeonQueryDto,
  RemoveDungeonResultDto,
  UpdateDungeonDto,
  serializeDungeonConditions,
  serializeDungeonRewards,
} from "./dto/dungeon.dto";
import {
  DUNGEON_DEFAULT_TTL_MS,
  DUNGEON_LIMITS,
  DungeonCondition,
  DungeonMode,
  DungeonRewards,
} from "../../common/constants/dungeons";
import {
  CreateRedPacketDto,
  RedPacketDto,
  RedPacketQueryDto,
  RemoveRedPacketResultDto,
  UpdateRedPacketDto,
} from "./dto/red-packet.dto";
import {
  CreateNobleDto,
  NobleDto,
  NobleQueryDto,
  RemoveNobleResultDto,
  UpdateNobleDto,
} from "./dto/noble.dto";
import {
  CreateLotteryPoolDto,
  LotteryPoolDto,
  LotteryPoolDetailDto,
  LotteryPoolPageDto,
  LotteryPoolQueryDto,
  LotteryItemDto,
  RemoveLotteryPoolResultDto,
  SaveLotteryItemsDto,
  UpdateLotteryPoolDto,
} from "./dto/lottery.dto";
import {
  ActivityEntryDto,
  ActivityEntryPageDto,
  ActivityEntryQueryDto,
  CreateActivityEntryDto,
  RemoveActivityEntryResultDto,
  UpdateActivityEntryDto,
} from "./dto/activity.dto";
import { ExchangeRateDto, UpdateExchangeRateDto } from "./dto/exchange-rate.dto";
import {
  CreateTeleportDto,
  RemoveTeleportResultDto,
  TeleportAnimationsDto,
  TeleportDto,
  TeleportQueryDto,
  UpdateTeleportDto,
} from "./dto/teleport.dto";
import {
  CreateWorldMapEdgeDto,
  RemoveWorldMapEdgeResultDto,
  RemoveWorldMapNodeResultDto,
  UpdateWorldMapEdgeDto,
  UpsertWorldMapNodeDto,
  WorldMapDto,
  WorldMapEdgeDto,
  WorldMapNodeDto,
  WORLD_MAP_CANVAS_HEIGHT,
  WORLD_MAP_CANVAS_WIDTH,
} from "./dto/world-map.dto";
import {
  AdminMonsterDto,
  MONSTER_ACTION_KEYS,
  MONSTER_DEFAULT_DETECT_RANGE,
  MONSTER_DEFAULT_MOVE_SPEED,
  MONSTER_RESOURCE_DIR_MAX,
  MONSTER_SPEED_RATE_MAX,
  MONSTER_SPEED_RATE_MIN,
  MonsterAttributesDto,
  MonsterDto,
  MonsterIconItemDto,
  MonsterQueryDto,
  MonsterResourceDirDto,
  MonsterResourcesDto,
  CreateMonsterDto,
  UpdateMonsterDto,
  UpdateMonsterPresentationDto,
  monsterAttributesFromRow,
  serializeMonsterPositions,
  serializeSelectSizes,
  zeroMonsterPositions,
} from "./dto/monster.dto";
import { CreateNpcDto, NpcDto, NpcQueryDto, UpdateNpcDto } from "./dto/npc.dto";
import { CreateQuestDto, parseRewardItems, QuestDto, QuestQueryDto, UpdateQuestDto } from "./dto/quest.dto";
import {
  CreateQuestChainDto,
  QuestChainDto,
  ReorderQuestChainDto,
  SaveQuestChainDto,
} from "./dto/quest-chain.dto";
import {
  AchievementDto,
  AchievementQueryDto,
  CreateAchievementDto,
  UpdateAchievementDto,
} from "./dto/achievement.dto";
import { CreateSkillDto, parseDamageCoefficients, SkillDto, SkillQueryDto, UpdateSkillDto } from "./dto/skill.dto";
import {
  CreateEffectDto,
  EffectDeletedDto,
  EffectDto,
  EffectQueryDto,
  UpdateEffectDto,
} from "./dto/effect.dto";
import { MonsterSkillDto, MonsterSkillListDto, ReplaceMonsterSkillsDto } from "./dto/monster-skill.dto";
import {
  CreateStatusDto,
  serializeControl,
  serializeLevels,
  StatusDto,
  StatusQueryDto,
  UpdateStatusDto,
} from "./dto/status.dto";
import { RankDto, RankQueryDto, UpdateRankDto } from "./dto/rank.dto";
import { CreateSoulDto, SoulDto, SoulQueryDto, UpdateSoulDto } from "./dto/soul.dto";
import {
  attributesFromRow,
  ConfigAttributeRangeDto,
  ConfigAttributesDto,
  CreateTitleDto,
  SoulRowShape,
  TitleDto,
  TitleQueryDto,
  UpdateTitleDto,
  TitleUpgradeOrderDto,
} from "./dto/title.dto";
import { GrowthAnimationsDto } from "./dto/growth-animation.dto";
import { IconDisplayDto, IconDisplayEntryDto, IconDisplayInputDto } from "./dto/icon-display.dto";

/** 列表默认每页条数：34 / 37 行一页装得下，默认就是全量价目表 */
const DEFAULT_PAGE_SIZE = 100;

/** 区间型属性键（与 ConfigAttributesDto 的六个区间字段一致） */
const RANGE_KEYS = ["physicalAttack", "magicAttack", "taoistAttack", "physicalDefense", "magicDefense", "taoistDefense"] as const;

/** 新建时的空属性：八项全 0（运营在弹窗里按需填，缺省不是「继承上一档」——那是猜） */
function zeroAttributes(): ConfigAttributesDto {
  const zeroRange = () => {
    const range = new ConfigAttributeRangeDto();
    range.min = 0;
    range.max = 0;
    return range;
  };
  const out = new ConfigAttributesDto();
  out.maxHp = 0;
  out.hpRecover = 0;
  for (const key of RANGE_KEYS) out[key] = zeroRange();
  return out;
}

/**
 * 养成配置（称号 / 战魂）业务
 *
 * #1643 起两个域都是**完整 CRUD**：`list` / `create` / `update` / `remove`。
 * 等级号不再是「客户端配置定死的序列」—— 运营手填、可增可删；
 * **升级顺序与等级号无关**，仍只由成长列表拖拽改的 `upgrade_order` 决定：
 *
 * - 称号：只有 `acquire_channel = 'upgrade'` 的行进成长链，切到 upgrade 时追加到链尾；
 * - 战魂：每一行都在链上，新建直接追加到链尾。
 *
 * 删除只删配置行，**不碰玩家存档**（与货币物品 / 地图同口径）。已经升到被删档的玩家：
 * 进度停在空档 → 属性侧查不到那一行（等于没有这份加成），升级会因为「不在链上」被拒；
 * 管理端删除确认里写明这条，善后走角色详情页改档。
 */
@Injectable()
export class GameConfigService {
  private readonly logger = new Logger(GameConfigService.name);

  constructor(
    private readonly titles: TitleRepository,
    private readonly souls: SoulRepository,
    private readonly ranks: RankRepository,
    private readonly equipments: EquipmentRepository,
    private readonly equipmentVariants: EquipmentVariantRepository,
    /** 删装备前查「还在商城架上吗」（#773） */
    private readonly mall: MallRepository,
    /** 删装备时连带清掉指向它的工作台几何（#773） */
    private readonly equipAligns: EquipAlignRepository,
    private readonly equipInAligns: EquipInAlignRepository,
    /** 通用图标展示配置（称号 / 特效的 48×48 动态静态与对齐；随快照下发） */
    private readonly iconDisplay: IconDisplayRepository,
    private readonly drugs: DrugRepository,
    private readonly items: ItemRepository,
    private readonly moneyItems: MoneyItemRepository,
    private readonly giftPacks: GiftPackRepository,
    private readonly teleports: TeleportRepository,
    private readonly worldMap: WorldMapRepository,
    private readonly levelScrolls: LevelScrollRepository,
    /** 转生配置（#1781）：删行前要查「有没有玩家转到这个次数」 */
    private readonly rebirthsRepo: RebirthRepository,
    /** 怪物卡片（#2147）：卡片定义 + 星级合成规则，删卡时级联删规则 */
    private readonly monsterCards: MonsterCardRepository,
    private readonly monsterCardStars: MonsterCardStarRepository,
    private readonly rolesRepo: RoleRepository,
    /** 回城石（#1780）：目标图必须是安全地图，保存时要读 maps 判类型 */
    private readonly returnStones: ReturnStoneRepository,
    /** 副本配置（dungeons）：后台增删改 + 客户端快照下发 */
    private readonly dungeons: DungeonRepository,
    /** 删副本定义前查「这个副本还有没有没打完的场次」 */
    private readonly mapInstancesRepo: MapInstanceRepository,
    /** 红包 / 贵族 / 兑换比例（#1798）：独立道具品类、充值驱动的贵族档、全服单行比例 */
    private readonly redPackets: RedPacketRepository,
    private readonly nobles: NobleRepository,
    private readonly exchangeRates: ExchangeRateRepository,
    private readonly lottery: LotteryRepository,
    /** 客户端活动入口（名称 + 固定 key + 启停） */
    private readonly activity: ActivityRepository,
    /** 回城石目标校验只读 maps 一行（不引 MapService：那个模块反向依赖本模块的接口） */
    private readonly mapsRepo: MapRepository,
    private readonly monstersRepo: MonsterRepository,
    private readonly monsterDropsRepo: MonsterDropRepository,
    private readonly monsterPresentations: MonsterPresentationRepository,
    /** 删怪物前查「还有没有刷怪区引用它」（#1522） */
    private readonly mapSpawnAreasRepo: MapSpawnAreaRepository,
    private readonly npcsRepo: NpcRepository,
    /** 删 NPC 前查「还有没有地图点位引用它」（#1379） */
    private readonly mapNpcPointsRepo: MapNpcRepository,
    private readonly fashionsRepo: FashionRepository,
    private readonly skillsRepo: SkillRepository,
    private readonly statusesRepo: StatusRepository,
    /** 技能特效库（#1656）：技能 / 状态引用它，删除前要查引用（#1742 起技能只有一个伴随特效） */
    private readonly effectsRepo: EffectRepository,
    private readonly monsterSkillsRepo: MonsterSkillRepository,
    private readonly questsRepo: QuestRepository,
    private readonly questProgressRepo: QuestProgressRepository,
    private readonly questChains: QuestChainRepository,
    private readonly achievementsRepo: AchievementRepository,
    private readonly roleAchievementsRepo: RoleAchievementRepository,
    private readonly runtime: RuntimeConfigService,
  ) {}

  /**
   * 写完库立刻把运营库的当前值装进结算层（#544）
   *
   * 「管理端保存 → 服务端下一次结算就按新值」靠这一行成立。只在这些表（称号 / 战魂 /
   * 军衔 / 装备 / 药品 / 技能 / 状态）的写操作后调用 —— 它们进了 `shared/runtime-overrides`
   * 的覆盖层；其余表（怪物 / 掉落 / 商城 / 成长）本来就是**直读库**的，不需要刷新。
   *
   * 全量重装而不是增量：数据量是「37 件装备 + 34 级称号 + …」这个级别，几十毫秒，
   * 换来的是「永不漏刷」——漏一处就是「保存了但没生效」这种最费时的 bug。
   */
  private touchRuntime(): void {
    this.runtime.refreshAll();
  }

  /**
   * 客户端 resources 根目录（与地图 TMX / 怪物素材 / 传送点动画同一口径）
   *
   * compose 把 `game/resources` 挂进容器（`EQUIPMENT_APPEARANCE_RES_DIR`）；本地开发缺省
   * 取隔壁 `client/assets/resources`。单独覆盖口只在 e2e 里用（那几套各自指临时 fixture）。
   */
  private resourcesRoot(): string {
    const configured = process.env.EQUIPMENT_APPEARANCE_RES_DIR?.trim();
    return configured || path.resolve(process.cwd(), "..", "client", "assets", "resources");
  }

  /**
   * 扫某个域下的图集对，返回去扩展名的 key 清单（#1643：战魂 / 称号的动画下拉数据源）
   *
   * 判据与传送点动画一致：`<名>.plist` **且**同名 `.png` 都在才算一套 —— 只有一半的图集
   * 客户端 `loadLoopFrames` 拿不到帧，列进下拉等于让人选一个不播的值。
   *
   * **key 保留子目录**（`title/boss/20001`）：递归扫时 `Dirent.name` 只有文件名、目录在
   * `parentPath` 上，直接拿 name 拼会把子目录压平，得到一条指向不存在路径的 key
   * （`effect/light/light-1` 就会被误报成 `effect/light-1`）。
   *
   * 每次现扫现读：素材由部署侧放进 resources，起服之后再放进去的也要立刻可选
   * （与地图 `listTmx` / 怪物 `listMonsterResources` 同一条理由）。
   */
  private listAtlasKeys(dirName: "title" | "soul" | "effect"): GrowthAnimationsDto {
    const root = path.join(this.resourcesRoot(), dirName);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true, recursive: true });
    } catch {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `${dirName} 动画资源目录读不到：${root} —— 用环境变量 EQUIPMENT_APPEARANCE_RES_DIR 把它指到客户端资源根` +
          `（本地开发缺省就是 ../client/assets/resources；线上由 compose 把 game/resources 挂进容器）`,
      );
    }
    const files = new Set(
      entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/")),
    );
    const keys: string[] = [];
    for (const name of files) {
      if (!name.endsWith(".plist")) continue;
      const base = name.slice(0, -".plist".length);
      if (files.has(`${base}.png`)) keys.push(`${dirName}/${base}`);
    }
    keys.sort();
    const out = new GrowthAnimationsDto();
    out.dir = root;
    out.keys = keys;
    return out;
  }

  // —— 通用图标展示配置（称号 / 特效共用；资源路径仍在各自实体上）——

  /**
   * 没有配置行时的口径（只为已经存在的称号 / 特效造缺省，不改库）
   *
   * 称号 / 特效的资源本来就是帧图集，所以缺省是「动态循环」而不是静态单图 ——
   * 这样老数据没经过管理端勾选也照旧能播；运营一保存就把显式配置落进 icon_display。
   */
  private defaultIconDisplay(kind: string, refId: string): IconDisplayDto | null {
    if (kind === ICON_DISPLAY_KIND.TITLE) {
      const row = this.titles.findById(refId);
      if (!row) return null;
      const rate = row.animation_frame_rate > 0 && row.animation_frame_rate <= 60 ? row.animation_frame_rate : 10;
      const config = IconDisplayDto.defaults();
      config.animated = true;
      config.frameRate = rate;
      return config;
    }
    if (kind === ICON_DISPLAY_KIND.EFFECT) {
      const row = this.effectsRepo.findById(refId);
      if (!row) return null;
      const config = IconDisplayDto.defaults();
      config.animated = true;
      config.action = row.action ?? "";
      return config;
    }
    return null;
  }

  /** 管理端编辑弹窗回显用：显式配置优先，没有就给同口径缺省 */
  private iconDisplayOf(kind: string, refId: string): IconDisplayDto | null {
    const row = this.iconDisplay.get(kind, refId);
    return row ? IconDisplayDto.from(row) : this.defaultIconDisplay(kind, refId);
  }

  /** 提交时整份覆盖；不传字段按缺省补（与 IconSlotAlignEditor 的取值范围同源） */
  private saveIconDisplay(kind: string, refId: string, input?: IconDisplayInputDto): void {
    if (!input) return;
    this.iconDisplay.upsert(input.normalize().toRow(kind, refId, Date.now()));
  }

  /**
   * 快照段：所有称号 / 特效各一条（显式配置优先）+ 其他已配实体
   *
   * 不靠「客户端按类型猜」：缺省也在这里物化成完整配置，GoodSlot 只管照着播。
   */
  iconDisplayEntries(): IconDisplayEntryDto[] {
    const entries = new Map<string, IconDisplayEntryDto>();
    const add = (kind: string, refId: string) => {
      const key = `${kind}:${refId}`;
      if (entries.has(key)) return;
      const config = this.iconDisplayOf(kind, refId);
      if (!config) return;
      const entry = new IconDisplayEntryDto();
      Object.assign(entry, config);
      entry.kind = kind;
      entry.refId = refId;
      entries.set(key, entry);
    };
    for (const row of this.titles.list({ page: 1, size: 1_000_000 })) add(ICON_DISPLAY_KIND.TITLE, row.id);
    for (const row of this.effectsRepo.listAll()) add(ICON_DISPLAY_KIND.EFFECT, row.id);
    for (const row of this.iconDisplay.listAll()) add(row.kind, row.ref_id);
    return [...entries.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.refId.localeCompare(b.refId));
  }

  // —— 称号 ——

  listTitles(query: TitleQueryDto): PageResult<TitleDto> {
    const options: TitleListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      acquireChannel: query.acquireChannel,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.titles.list(options);
    const total = this.titles.count(options);
    return {
      list: rows.map((row) => TitleDto.from(row, this.iconDisplayOf(ICON_DISPLAY_KIND.TITLE, row.id))),
      total,
      page: options.page,
      size: options.size,
    };
  }

  /**
   * 新建称号（#1727：行 id 由服务端分配，运营不填号）
   *
   * id 由服务端分配 UUID（入参里的 id 会被忽略）。
   * 渠道缺省 `unavailable`（先建出来、再决定放不放）；选 `upgrade` 时按「切到 upgrade」
   * 同一口径追加到成长列表尾 —— 顺序号与 id 无关。
   * 选 `noble`（贵族等级赠送，#1974）不要求先有贵族档引用 —— 新行必然无引用，
   * 渠道可作预备位先标后挂（贵族页挂 `titleId` 时才校验渠道）。
   */
  createTitle(dto: CreateTitleDto): TitleDto {
    const attributes = dto.attributes ?? zeroAttributes();
    assertAttributeRanges(attributes);
    const channel = dto.acquireChannel ?? AcquireChannel.UNAVAILABLE;
    const costs = this.assertItemCosts(dto.costs, "称号升级");
    const now = Date.now();
    const id = newUuid();
    this.titles.insert({
      id,
      label: dto.label,
      description: dto.description ?? "",
      animation: dto.animation,
      animation_frame_rate: dto.animationFrameRate ?? 10,
      bind_gold: dto.bindGold ?? 0,
      costs: JSON.stringify(costs),
      acquire_channel: channel,
      upgrade_order: channel === AcquireChannel.UPGRADE ? this.titles.maxUpgradeOrder() + 1 : null,
      ...attributeColumns(attributes),
      updated_at: now,
    });
    this.saveIconDisplay(ICON_DISPLAY_KIND.TITLE, id, dto.iconDisplay);
    this.touchRuntime();
    const row = this.requireTitle(id);
    return TitleDto.from(row, this.iconDisplayOf(ICON_DISPLAY_KIND.TITLE, id));
  }

  updateTitle(id: string, dto: UpdateTitleDto): TitleDto {
    const existing = this.requireTitle(id);
    const attributes = dto.attributes ?? attributesFromRow(existing);
    assertAttributeRanges(attributes);
    const nextChannel = dto.acquireChannel ?? existing.acquire_channel;
    const costs = dto.costs === undefined ? parseRebirthCosts(existing.costs) : this.assertItemCosts(dto.costs, "称号升级");

    // 渠道从「贵族等级赠送」改走（#1974）：仍被贵族档引用时拦下 —— 关联还在发称号，
    // 玩家侧获取方式却对不上了。先去贵族页取消关联再改；无引用时自由改走（预备位口径）
    if (
      existing.acquire_channel === AcquireChannel.NOBLE &&
      nextChannel !== AcquireChannel.NOBLE &&
      this.nobles.findByTitleId(id).length > 0
    ) {
      const names = this.nobles
        .findByTitleId(id)
        .map((row) => `贵族档 ${row.id}${row.label ? ` ${row.label}` : ""}`)
        .join("、");
      throw BizException.conflict(
        BizCode.TITLE_IN_USE_BY_NOBLE,
        `称号 #${id} 仍被贵族档引用（${names}），获取方式不能从「贵族等级赠送」改走 —— 先取消关联`,
      );
    }

    const next: TitleRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      animation: dto.animation ?? existing.animation,
      animation_frame_rate: dto.animationFrameRate ?? existing.animation_frame_rate,
      bind_gold: dto.bindGold ?? existing.bind_gold,
      costs: JSON.stringify(costs),
      acquire_channel: nextChannel,
      // 渠道切换时的序号联动（顺序没有直接改的口子 —— 拖动排序只走 reorderUpgradeTitles）：
      // 切到 upgrade → 追加到成长列表尾（max+1）；切走 → 清空序号（价格保留，切回来重新排到尾）
      upgrade_order: this.nextUpgradeOrder(existing, nextChannel),
      ...attributeColumns(attributes),
      updated_at: Date.now(),
    };
    this.titles.update(next);
    this.saveIconDisplay(ICON_DISPLAY_KIND.TITLE, id, dto.iconDisplay);
    this.touchRuntime();
    const row = this.requireTitle(id);
    return TitleDto.from(row, this.iconDisplayOf(ICON_DISPLAY_KIND.TITLE, id));
  }

  /**
   * 删除称号（#1727）
   *
   * 只删配置行，**不碰玩家存档**：已经升到这一档的玩家进度会停在一个不在链上的档号 ——
   * 属性侧查不到那一行（等于没有这份加成），续升会被 `GROWTH_CHANNEL_LOCKED` 拒。
   * 这是运营自己的取舍，管理端删除确认里写明；善后走角色详情页改档。
   *
   * 返回被删的那一行（删完就查不到了，先取再删）。
   */
  removeTitle(id: string): TitleDto {
    const existing = this.requireTitle(id);
    // 贵族档真关联（#1957）：仍被某档自动获得称号引用时拒删并点名（409 与 MAP_IN_USE 同口径）
    const nobleRefs = this.nobles.findByTitleId(id);
    if (nobleRefs.length > 0) {
      const names = nobleRefs
        .map((row) => `贵族档 ${row.id}${row.label ? ` ${row.label}` : ""}（自动获得称号）`)
        .join("、");
      throw BizException.conflict(
        BizCode.TITLE_IN_USE_BY_NOBLE,
        `称号 #${id} 仍被 ${nobleRefs.length} 处贵族档引用（${names}），先取消关联再删`,
      );
    }
    const iconDisplay = this.iconDisplayOf(ICON_DISPLAY_KIND.TITLE, id);
    this.titles.remove(id);
    this.iconDisplay.remove(ICON_DISPLAY_KIND.TITLE, id);
    this.touchRuntime();
    return TitleDto.from(existing, iconDisplay);
  }

  /** 称号动画清单：现扫 `resources/title`（下拉数据源，与 `GET /admin/maps/resources` 同一范式） */
  listTitleAnimations(): GrowthAnimationsDto {
    return this.listAtlasKeys("title");
  }

  /** 称号成长列表：upgrade 渠道按顺序号升序（独立于主列表的「升级链」视图） */
  listUpgradeTitles(): TitleDto[] {
    return this.titles
      .listUpgrade()
      .map((row) => TitleDto.from(row, this.iconDisplayOf(ICON_DISPLAY_KIND.TITLE, row.id)));
  }

  /**
   * 称号成长列表重排（拖动排序的落库口）
   *
   * `ids` 必须恰好等于当前 upgrade 渠道的行 id 集合：缺失说明漏传、多出说明传了
   * 不在列表里的行、重复说明前端状态脏了 —— 三种都整单拒收，不做增量合并。
   */
  reorderUpgradeTitles(dto: TitleUpgradeOrderDto): TitleDto[] {
    const current = this.titles.listUpgrade();
    const currentIds = current.map((row) => row.id).sort();
    const submitted = [...dto.ids].sort();
    if (
      dto.ids.length !== new Set(dto.ids).size ||
      submitted.length !== currentIds.length ||
      submitted.some((value, index) => value !== currentIds[index])
    ) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        "ids 必须与当前升级渠道的称号 id 集合完全一致（不多、不少、不重复）",
      );
    }
    const orderById = new Map(dto.ids.map((value, index) => [value, index + 1]));
    this.titles.reassignUpgradeOrders([...orderById].map(([value, order]) => ({ id: value, order })));
    this.touchRuntime();
    return this.listUpgradeTitles();
  }

  // —— 战魂 ——

  listSouls(query: SoulQueryDto): PageResult<SoulDto> {
    const options: SoulListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.souls.list(options);
    const total = this.souls.count(options);
    return { list: rows.map(SoulDto.from), total, page: options.page, size: options.size };
  }

  /**
   * 新建战魂（#1643）
   *
   * 没有渠道、也没有成长列表：与军衔同口径，升级链就是阶数升序，
   * 建完 / 删完下一阶由 `resolveGrowthTarget` 按阶数顺序现算。
   */
  createSoul(dto: CreateSoulDto): SoulDto {
    if (this.souls.findByLevel(dto.level)) {
      throw BizException.conflict(
        BizCode.SOUL_LEVEL_EXISTS,
        `战魂阶数 ${dto.level} 已被占用 —— 换一个阶数，或直接编辑那一阶`,
      );
    }
    const attributes = dto.attributes ?? zeroAttributes();
    assertAttributeRanges(attributes);
    const costs = this.assertItemCosts(dto.costs, "战魂升级");
    const now = Date.now();
    this.souls.insert({
      level: dto.level,
      label: dto.label,
      description: dto.description ?? "",
      animation: dto.animation,
      animation_frame_rate: dto.animationFrameRate ?? 10,
      bind_gold: dto.bindGold ?? 0,
      costs: JSON.stringify(costs),
      ...attributeColumns(attributes),
      updated_at: now,
    });
    this.touchRuntime();
    return SoulDto.from(this.requireSoul(dto.level));
  }

  updateSoul(level: number, dto: UpdateSoulDto): SoulDto {
    const existing = this.requireSoul(level);
    const attributes = dto.attributes ?? attributesFromRow(existing);
    assertAttributeRanges(attributes);
    const costs = dto.costs === undefined ? parseRebirthCosts(existing.costs) : this.assertItemCosts(dto.costs, "战魂升级");

    const next: SoulRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      animation: dto.animation ?? existing.animation,
      animation_frame_rate: dto.animationFrameRate ?? existing.animation_frame_rate,
      bind_gold: dto.bindGold ?? existing.bind_gold,
      costs: JSON.stringify(costs),
      ...attributeColumns(attributes),
      updated_at: Date.now(),
    };
    this.souls.update(next);
    this.touchRuntime();
    return SoulDto.from(this.requireSoul(level));
  }

  /**
   * 删除战魂（#1643）
   *
   * 与称号同口径：只删配置行，不碰玩家存档。删掉后升级链少一阶 ——
   * 已经升到这一阶的玩家停在空档（续升按阶数顺序找不到当前阶）。
   */
  removeSoul(level: number): SoulDto {
    const existing = this.requireSoul(level);
    this.souls.remove(level);
    this.touchRuntime();
    return SoulDto.from(existing);
  }

  /** 战魂动画清单：现扫 `resources/soul`（下拉数据源） */
  listSoulAnimations(): GrowthAnimationsDto {
    return this.listAtlasKeys("soul");
  }

  // —— 军衔（#250：100 阶全量就是成长链，顺序天然按阶，没有拖动排序）——

  listRanks(query: RankQueryDto): PageResult<RankDto> {
    const options: RankListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      tier: query.tier,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.ranks.list(options);
    const total = this.ranks.count(options);
    return { list: rows.map(RankDto.from), total, page: options.page, size: options.size };
  }

  /**
   * 编辑一阶军衔（部分更新）
   *
   * `costs` 传了就整份替换（删一行 = 不再需要；空数组 = 清空），不传则保留原清单（#2377）。
   */
  updateRank(level: number, dto: UpdateRankDto): RankDto {
    const existing = this.requireRank(level);
    const attributes = dto.attributes ?? attributesFromRow(existing);
    assertAttributeRanges(attributes);
    const costs = dto.costs === undefined ? parseRebirthCosts(existing.costs) : this.assertItemCosts(dto.costs, "晋升");

    const next: RankRow = {
      ...existing,
      label: dto.label ?? existing.label,
      tier: dto.tier ?? existing.tier,
      description: dto.description ?? existing.description,
      bind_gold: dto.bindGold ?? existing.bind_gold,
      costs: JSON.stringify(costs),
      ...attributeColumns(attributes),
      updated_at: Date.now(),
    };
    this.ranks.update(next);
    this.touchRuntime();
    return RankDto.from(this.requireRank(level));
  }

  // —— 装备变体（#655：逐行配置，不再由基础件乘倍率现算）——

  /**
   * 快照用：全部变体的**完整装备清单**（显示字段取基础件、数值取变体行）
   *
   * 客户端 `applyEquipmentData` 直接吃这份清单建表，不再自己展开 —— 「管理端改
   * 某一个变体」从此在客户端可见（以前只改基础件才会被展开逻辑带过去）。
   *
   * 基础件不存在时**跳过**而不是抛错：孤儿变体只可能来自手改库/迁移残留，
   * 为它让整个配置快照 500（客户端直接进不去游戏）是不划算的。
   */
  /** 客户端快照的装备清单：直接下发基础件本身（不掉变体、不带前后缀） */
  listEquipmentVariants(): EquipmentVariantDto[] {
    return this.equipments.list({ page: 1, size: 1_000_000 }).map((row) => EquipmentVariantDto.fromBase(row));
  }

  /** 管理端：分页列变体（可按基础件筛，装备页里点开一件基础件看它的 15 个变体） */
  listVariantPage(query: EquipmentVariantQueryDto): PageResult<EquipmentVariantDto> {
    const options: EquipmentVariantListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      baseId: query.baseId,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.equipmentVariants.list(options);
    // 只补这一页真正引用的基础件（显示字段从基础件复制）；查不到的那几行直接跳过 ——
    // 基础件已被删除的孤儿变体不该在管理端露出来
    const bases = new Map(this.equipments.listByIds(Array.from(new Set(rows.map((row) => row.base_id)))).map((row) => [row.id, row]));
    const list: EquipmentVariantDto[] = [];
    for (const row of rows) {
      const base = bases.get(row.base_id);
      if (base) list.push(EquipmentVariantDto.fromVariant(base, row));
    }
    return { list, total: this.equipmentVariants.count(options), page: options.page, size: options.size };
  }

  /** 管理端：改一个变体（属性整份提交；名称 / 等级 / 回收价部分更新） */
  updateEquipmentVariant(id: string, dto: UpdateEquipmentVariantDto): EquipmentVariantDto {
    const existing = this.equipmentVariants.findById(id);
    if (!existing) throw BizException.notFound(BizCode.EQUIPMENT_NOT_FOUND, `装备变体 ${id} 不存在`);
    if (dto.attributes) assertAttributeRanges(dto.attributes);
    const next: EquipmentVariantRow = {
      ...existing,
      label: dto.label ?? existing.label,
      level: dto.level ?? existing.level,
      sell_price: dto.sellPrice ?? existing.sell_price,
      ...(dto.attributes ? attributeColumns(dto.attributes) : {}),
      updated_at: Date.now(),
    };
    this.equipmentVariants.update(next);
    this.touchRuntime();
    const base = this.equipments.list({ page: 1, size: 1_000_000 }).find((row) => row.id === next.base_id);
    if (!base) throw BizException.notFound(BizCode.EQUIPMENT_NOT_FOUND, `装备变体 ${id} 的基础件不存在`);
    return EquipmentVariantDto.fromVariant(base, this.equipmentVariants.findById(id)!);
  }

  /**
   * 清空装备变体（保留端点契约；当前口径：掉落直接产基础件，连 p0s0 最基础变体也不保留）
   *
   * 变体表结构留作以后强化 / 洗炼启用；当前管理端已无「重新生成变体」按钮，
   * 若有旧调用打到这里，只把残留变体行清干净，绝不重新生成。
   */
  rebuildEquipmentVariants(): EquipmentVariantRebuildResultDto {
    const bases = this.equipments.list({ page: 1, size: 1_000_000 });
    this.equipmentVariants.replaceAll([]);
    this.touchRuntime();
    return {
      bases: bases.length,
      combos: 0,
      variants: 0,
    };
  }

  // —— 装备基础件（#252 可改数值；#773 起可新建 / 删除；变体见上面的 #655 区）——

  listEquipments(query: EquipmentQueryDto): PageResult<EquipmentListItemDto> {
    const options: EquipmentListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      slot: query.slot,
      occupation: query.occupation,
      sex: query.sex,
      weaponType: query.weaponType,
      minLevel: query.minLevel,
      maxLevel: query.maxLevel,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.equipments.list(options);
    const total = this.equipments.count(options);
    // 变体件数只查当前页这几十个基础件（#781：列表要显示「有几个变体」）
    const counts = new Map(this.equipmentVariants.countByBaseIds(rows.map((row) => row.id)).map((row) => [row.baseId, row.count]));
    return { list: rows.map((row) => EquipmentListItemDto.of(row, counts.get(row.id) ?? 0)), total, page: options.page, size: options.size };
  }

  updateEquipment(id: string, dto: UpdateEquipmentDto): EquipmentDto {
    const existing = this.requireEquipment(id);
    const attributes = dto.attributes ?? attributesFromRow(existing as EquipmentRow & SoulRowShape);
    assertAttributeRanges(attributes);

    const next: EquipmentRow = {
      ...existing,
      level: dto.level ?? existing.level,
      sell_price: dto.sellPrice ?? existing.sell_price,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      occupation: dto.occupation ?? existing.occupation,
      sex: dto.sex ?? existing.sex,
      weapon_type: dto.weaponType ?? existing.weapon_type,
      icon: dto.icon ?? existing.icon,
      icon_offset_x: dto.iconOffsetX ?? existing.icon_offset_x,
      icon_offset_y: dto.iconOffsetY ?? existing.icon_offset_y,
      icon_scale: dto.iconScale ?? existing.icon_scale,
      in_atlas: dto.inAtlas ?? existing.in_atlas,
      out_atlas: dto.outAtlas ?? existing.out_atlas,
      tags: dto.tags ? JSON.stringify(dto.tags) : existing.tags,
      out_scale: dto.outScale ?? existing.out_scale,
      in_scale_x: dto.inScaleX ?? existing.in_scale_x,
      in_scale_y: dto.inScaleY ?? existing.in_scale_y,
      in_rotate: dto.inRotate ?? existing.in_rotate,
      in_pos_x: dto.inPosX ?? existing.in_pos_x,
      in_pos_y: dto.inPosY ?? existing.in_pos_y,
      // 8 向位置整份替换：只留 x / y 两个字段，防止把前端多余字段写进 JSON 列
      out_positions: dto.outPositions
        ? JSON.stringify(dto.outPositions.map((point) => ({ x: point.x, y: point.y })))
        : existing.out_positions,
      // 掉落强制绑定（#789）：库里是 0/1，DTO 是 boolean，缺省 = 不改
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      ...attributeColumns(attributes),
      updated_at: Date.now(),
    };
    this.equipments.update(next);
    this.touchRuntime();
    return EquipmentDto.from(this.requireEquipment(id));
  }

  /** 部位盘点（管理端部位页签的计数徽章，#773） */
  equipmentSlotSummary(): EquipmentSlotSummaryDto {
    const counted = this.equipments.countBySlot();
    const counts = new Map(counted.map((row) => [row.slot, row.count]));
    const slots = this.equipments.listSlots().map((row) => ({
      slot: row.key,
      label: row.label,
      count: counts.get(row.key) ?? 0,
    }));
    // 槽位表里没有、但 equipments 里有的部位（历史脏数据 / 手改库）补在末尾：
    // 不补的话那几件永远点不到，运营也看不出「有一批装备挂在野部位上」
    for (const row of counted) {
      if (slots.some((slot) => slot.slot === row.slot)) continue;
      slots.push({ slot: row.slot, label: row.slot, count: row.count });
    }
    // 武器外形种类全清单（管理端武器页签搜索栏右侧总览，含 0 条的类型）
    const countedWeaponTypes = this.equipments.countByWeaponType();
    const weaponTypeCounts = new Map(countedWeaponTypes.map((row) => [row.type, row.count]));
    const weaponTypes = WEAPON_TYPES.map((type) => ({ type, count: weaponTypeCounts.get(type) ?? 0 }));
    for (const row of countedWeaponTypes) {
      if (!row.type || weaponTypes.some((item) => item.type === row.type)) continue;
      weaponTypes.push({ type: row.type, count: row.count });
    }
    const weaponOccupations = this.occupationCountsOf(this.equipments.countWeaponOccupations());
    const clothOccupations = this.occupationCountsOf(this.equipments.countClothOccupations());
    return { total: slots.reduce((sum, slot) => sum + slot.count, 0), slots, weaponTypes, weaponOccupations, clothOccupations };
  }

  /** 职业件数盘点：OCCUPATION_LABELS 全列（含 0 条），库里多出来的职业码补在末尾 */
  private occupationCountsOf(counted: Array<{ occupation: string; count: number }>): Array<{ occupation: string; count: number }> {
    const map = new Map(counted.map((row) => [row.occupation, row.count]));
    const result = ROLE_OCCUPATION_CODES.map((occupation) => ({ occupation, count: map.get(occupation) ?? 0 }));
    for (const row of counted) {
      if (result.some((item) => item.occupation === row.occupation)) continue;
      result.push({ occupation: row.occupation, count: row.count });
    }
    return result;
  }

  /**
   * 新建装备基础件（#773）
   *
   * 三件事按顺序做，每件都先校验再写库（不留半截数据）：
   * 1. **身份**：部位必须在槽位表里；id 缺省按 `部位_序号` 生成，撞已有 id 直接 409 ——
   *    不覆盖（一个 id 两件装备会让背包 / 穿戴 / 掉落表里的引用说不清指谁）。
   * 2. **模板**：给了 `templateId` 就把它的资源 / 几何 / 职业性别 / 描述 / 属性整份抄过来，
   *    再让 DTO 里显式给的值盖在上面（等级 / 售价 / 名称 / 资源路径 …）。
   * 3. **不生成变体**：装备直接以基础件进入快照与掉落，不写 `equipment_variants`
   *    （连 p0s0 最基础变体也不生成）。
   *
   * 写完重装结算层：服务端下一次算属性 / 掉落就能看到它（客户端下次拉快照）。
   */
  createEquipment(dto: CreateEquipmentDto): CreateEquipmentResultDto {
    const slot = this.equipments.findSlot(dto.slot);
    if (!slot) throw new BizException(BizCode.PARAM_INVALID, `部位 ${dto.slot} 不在装备槽位表里`);

    const template = dto.templateId ? this.requireEquipment(dto.templateId) : undefined;
    const id = newUuid();

    const now = Date.now();
    const attributes = template
      ? attributeColumns(attributesFromRow(template as EquipmentRow & SoulRowShape))
      : zeroAttributeColumns();
    const row: EquipmentRow = {
      id,
      slot: dto.slot,
      level: dto.level ?? template?.level ?? 1,
      sell_price: dto.sellPrice ?? template?.sell_price ?? 0,
      label: dto.label.trim(),
      occupation: dto.occupation ?? template?.occupation ?? "4",
      sex: dto.sex ?? template?.sex ?? "3",
      weapon_type: dto.weaponType ?? template?.weapon_type ?? "",
      description: dto.description ?? template?.description ?? "",
      icon: dto.icon ?? template?.icon ?? "",
      icon_offset_x: template?.icon_offset_x ?? 0,
      icon_offset_y: template?.icon_offset_y ?? 0,
      icon_scale: template?.icon_scale ?? 1,
      in_atlas: dto.inAtlas ?? template?.in_atlas ?? "",
      out_atlas: dto.outAtlas ?? template?.out_atlas ?? "",
      tags: dto.tags ? JSON.stringify(dto.tags) : (template?.tags ?? "[]"),
      in_pos_x: template?.in_pos_x ?? 0,
      in_pos_y: template?.in_pos_y ?? 0,
      in_scale_x: template?.in_scale_x ?? 1,
      in_scale_y: template?.in_scale_y ?? 1,
      in_rotate: template?.in_rotate ?? 0,
      out_scale: template?.out_scale ?? 1,
      out_positions: template?.out_positions ?? zeroPositions(),
      // 掉落强制绑定（#789）：跟着模板走，DTO 显式给了就以 DTO 为准
      bind_on_drop: dto.bindOnDrop === undefined ? (template?.bind_on_drop ?? 0) : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? (template?.broadcast_on_gain ?? 0) : dto.broadcastOnGain ? 1 : 0,
      ...attributes,
      updated_at: now,
    };

    this.equipments.insert(row);
    this.touchRuntime();
    return { equipment: EquipmentDto.from(this.requireEquipment(id)), variants: 0 };
  }

  /**
   * 删除装备基础件（#773）
   *
   * 连带清掉：这件基础件的**全部变体** + `equip_aligns` / `equip_in_aligns` 里指向它们的
   * 工作台几何（都是这件装备的派生数据，留着只是孤儿行）。
   *
   * **还在商城上架清单里 → 409**：先下架再来删。`mall_goods.id` 就是变体 id，删了会留下
   * 「名字退回 id、图标空」的幽灵商品，客户端照实陈列 —— 与其留给人以后收拾，不如当场拦。
   *
   * **不碰玩家存档**：背包 / 身上还引用这些 id 的角色，那些格子会变成认不出的路径
   * （服务端 `collectEquipmentBundles` 与客户端取表都只是跳过，不会崩），管理端的删除确认
   * 必须把这条讲清楚 —— 这是「删装备」真正的代价。
   */
  removeEquipment(id: string): RemoveEquipmentResultDto {
    const base = this.requireEquipment(id);
    const variants = this.equipmentVariants.listOfBase(base.id);
    const ids = [base.id, ...variants.map((row) => row.id)];

    const listed = this.mall.countGoodsAmong(ids);
    if (listed > 0) {
      throw BizException.conflict(
        BizCode.EQUIPMENT_LISTED_IN_MALL,
        `装备 ${id} 还有 ${listed} 行挂在商城上架清单里，先在「商城」页下架再删`,
      );
    }

    let aligns = 0;
    for (const variantId of ids) {
      // 两套工作台各自一行；没有行就是 0 行受影响，不用先判存在
      aligns += this.equipAligns.remove(variantId).changes;
      aligns += this.equipInAligns.remove(variantId).changes;
    }
    const removedVariants = this.equipmentVariants.removeOfBase(base.id);
    this.equipments.remove(base.id);
    this.touchRuntime();
    return { id: base.id, variants: removedVariants, aligns };
  }

  // —— 装备槽位与规则（#603 第九域：客户端不再存槽位表 / 倍率 / 回收价曲线）——

  /** 槽位表（顺序即角色弹窗排列与背包整理序；空表 = 还没配） */
  listEquipmentSlots(): EquipmentSlotDto[] {
    return this.equipments.listSlots().map(EquipmentSlotDto.from);
  }

  /**
   * 新建槽位（#1604：空表起步时用）
   *
   * key 必须在 `EQUIPMENT_SLOT_KEYS`（客户端只认这些枚举）且还没建行 ——
   * 「同一个部位建两次」直接 400，不静默覆盖运营填过的名字 / 底图。
   * label / imageSrc 可以留空（留空 = 还没填，管理端会提示去编辑），
   * position 必填（决定角色弹窗里画在哪一列），order 缺省取枚举下标。
   */
  createEquipmentSlot(dto: CreateEquipmentSlotDto): EquipmentSlotDto {
    if (this.equipments.findSlot(dto.key)) {
      throw new BizException(BizCode.PARAM_INVALID, `装备槽位「${dto.key}」已经建过了 —— 直接编辑那一行，不要再新建`);
    }
    this.equipments.insertSlot({
      key: dto.key,
      label: dto.label ?? "",
      image_src: dto.imageSrc ?? "",
      position: dto.position,
      sort_order: dto.order ?? EQUIPMENT_SLOT_KEYS.indexOf(dto.key),
      updated_at: Date.now(),
    });
    const created = this.equipments.findSlot(dto.key);
    if (!created) throw BizException.notFound(BizCode.NOT_FOUND, `装备槽位不存在：${dto.key}`);
    this.touchRuntime();
    return EquipmentSlotDto.from(created);
  }

  updateEquipmentSlot(key: string, dto: UpdateEquipmentSlotDto): EquipmentSlotDto {
    const existing = this.equipments.findSlot(key);
    if (!existing) throw BizException.notFound(BizCode.NOT_FOUND, `装备槽位不存在：${key}`);
    this.equipments.updateSlot({
      ...existing,
      label: dto.label ?? existing.label,
      image_src: dto.imageSrc ?? existing.image_src,
      position: dto.position ?? existing.position,
      // 排序同时是背包「一键整理」的部位序（客户端 equipmentSlotOrder 直接读它）
      sort_order: dto.order ?? existing.sort_order,
      updated_at: Date.now(),
    });
    const updated = this.equipments.findSlot(key);
    if (!updated) throw BizException.notFound(BizCode.NOT_FOUND, `装备槽位不存在：${key}`);
    // 槽位不影响结算（只影响界面），但仍重装一次：槽位名会随快照下发，管理端要能立刻看到自己改的值
    this.touchRuntime();
    return EquipmentSlotDto.from(updated);
  }

  /**
   * 装备规则（前后缀档位 / 文案 / 颜色 / 掉落权重）
   *
   * **空表不是错误**（#1518 / #1604）：配置以库为唯一权威，启动不补任何行，
   * 空表就读作**零档** —— `prefixLabels: []` / `suffixLabels: []`，颜色与权重同样空。
   * 这是「还没配」的如实投影，不是第二份出厂数据（#1604 起代码里没有任何出厂值）。
   *
   * 管理端「前后缀管理」页据此从 0 档起步：点「添加一档」填好文案 / 倍率 / 颜色 / 权重，
   * 保存走 `updateMeta` 的 upsert，第一行就是这一次写入建出来的。
   */
  getEquipmentMeta(): EquipmentMetaDto {
    const row = this.equipments.getMeta();
    if (row) return EquipmentMetaDto.from(row);
    return EquipmentMetaDto.from({
      id: 1,
      prefix_rates: "[]",
      suffix_rates: "[]",
      prefix_labels: "[]",
      suffix_labels: "[]",
      prefix_colors: "[]",
      suffix_colors: "[]",
      prefix_drop_weights: "[]",
      suffix_drop_weights: "[]",
      updated_at: 0,
    });
  }

  /**
   * 改装备规则（部分更新；整份替换语义）
   *
   * 跨字段校验只在这里做：**倍率与文案必须等长**（差一位就是「某一档没有名字」，
   * 客户端名称会拼出 `undefined·人级`）。回收价不在这里（#655：逐条在 `equipment_variants`）。
   * 颜色（#720）口径不同：是渲染装饰、不参与档数派生 ——
   * - **显式传了**才校验：与文案等长（逐档精确控制）或空数组（清空 = 客户端内置色）；
   * - **没传而档数变了**（扩档 / 缩档）：颜色自动对齐新档数（截短 / 用最后一色垫补），
   *   不让「只想改档位」的调用被颜色长度卡死 —— 管理端总是整份带上颜色，这条兜的是直连 API。
   */
  updateEquipmentMeta(dto: UpdateEquipmentMetaDto): EquipmentMetaDto {
    const current = this.getEquipmentMeta();
    const prefixRates = dto.prefixRates ?? current.prefixRates;
    const suffixRates = dto.suffixRates ?? current.suffixRates;
    const prefixLabels = dto.prefixLabels ?? current.prefixLabels;
    const suffixLabels = dto.suffixLabels ?? current.suffixLabels;
    let prefixColors = dto.prefixColors ?? current.prefixColors;
    let suffixColors = dto.suffixColors ?? current.suffixColors;
    let prefixDropWeights = dto.prefixDropWeights ?? current.prefixDropWeights;
    let suffixDropWeights = dto.suffixDropWeights ?? current.suffixDropWeights;
    if (prefixRates.length !== prefixLabels.length) {
      throw new BizException(BizCode.PARAM_INVALID, `前缀倍率（${prefixRates.length} 项）与文案（${prefixLabels.length} 项）长度必须一致`);
    }
    if (suffixRates.length !== suffixLabels.length) {
      throw new BizException(BizCode.PARAM_INVALID, `后缀倍率（${suffixRates.length} 项）与文案（${suffixLabels.length} 项）长度必须一致`);
    }
    if (dto.prefixColors !== undefined && dto.prefixColors.length > 0 && dto.prefixColors.length !== prefixLabels.length) {
      throw new BizException(BizCode.PARAM_INVALID, `前缀颜色（${dto.prefixColors.length} 项）与文案（${prefixLabels.length} 项）长度必须一致（或传空数组 = 全部用内置色）`);
    }
    if (dto.suffixColors !== undefined && dto.suffixColors.length > 0 && dto.suffixColors.length !== suffixLabels.length) {
      throw new BizException(BizCode.PARAM_INVALID, `后缀颜色（${dto.suffixColors.length} 项）与文案（${suffixLabels.length} 项）长度必须一致（或传空数组 = 全部用内置色）`);
    }
    // 权重（#1286 / #1604）：空数组就是「没配」—— 掉落只出光板（p0s0），不回落任何出厂递减值
    if (dto.prefixDropWeights !== undefined && dto.prefixDropWeights.length > 0 && dto.prefixDropWeights.length !== prefixLabels.length) {
      throw new BizException(BizCode.PARAM_INVALID, `前缀掉落权重（${dto.prefixDropWeights.length} 项）与文案（${prefixLabels.length} 项）长度必须一致（或传空数组 = 该轴不掉非 0 档）`);
    }
    if (dto.suffixDropWeights !== undefined && dto.suffixDropWeights.length > 0 && dto.suffixDropWeights.length !== suffixLabels.length) {
      throw new BizException(BizCode.PARAM_INVALID, `后缀掉落权重（${dto.suffixDropWeights.length} 项）与文案（${suffixLabels.length} 项）长度必须一致（或传空数组 = 该轴不掉非 0 档）`);
    }
    // 没传颜色而档数变了 → 自动对齐（#720：改档位不该被颜色长度拦住）
    if (dto.prefixColors === undefined) prefixColors = reconcileTierColors(prefixColors, prefixLabels.length);
    if (dto.suffixColors === undefined) suffixColors = reconcileTierColors(suffixColors, suffixLabels.length);
    prefixDropWeights = reconcileTierWeights(prefixDropWeights, prefixLabels.length);
    suffixDropWeights = reconcileTierWeights(suffixDropWeights, suffixLabels.length);
    this.equipments.updateMeta({
      id: 1,
      prefix_rates: JSON.stringify(prefixRates),
      suffix_rates: JSON.stringify(suffixRates),
      prefix_labels: JSON.stringify(prefixLabels),
      suffix_labels: JSON.stringify(suffixLabels),
      prefix_colors: JSON.stringify(prefixColors),
      suffix_colors: JSON.stringify(suffixColors),
      prefix_drop_weights: JSON.stringify(prefixDropWeights),
      suffix_drop_weights: JSON.stringify(suffixDropWeights),
      updated_at: Date.now(),
    });
    this.touchRuntime();
    return this.getEquipmentMeta();
  }

  // —— 药品（#253：id 清单固定只改数值；effects 按键求和成四列）——

  listDrugs(query: DrugQueryDto): PageResult<DrugDto> {
    const options: DrugListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.drugs.list(options);
    const total = this.drugs.count(options);
    return { list: rows.map(DrugDto.from), total, page: options.page, size: options.size };
  }

  updateDrug(id: string, dto: UpdateDrugDto): DrugDto {
    const existing = this.requireDrug(id);
    const next: DrugRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      level: dto.level ?? existing.level,
      sell_price: dto.sellPrice ?? existing.sell_price,
      max_stack: dto.maxStack ?? existing.max_stack,
      cooldown: dto.cooldown ?? existing.cooldown,
      effect_hp: dto.effectHp ?? existing.effect_hp,
      effect_mp: dto.effectMp ?? existing.effect_mp,
      effect_hp_percent: dto.effectHpPercent ?? existing.effect_hp_percent,
      effect_mp_percent: dto.effectMpPercent ?? existing.effect_mp_percent,
      // 掉落强制绑定（#789）：库里是 0/1，DTO 是 boolean，缺省 = 不改
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.drugs.update(next);
    this.touchRuntime();
    return DrugDto.from(this.requireDrug(id));
  }

  /** 删除药品配置行（#2359）：只删配置、不碰玩家存档；id 不存在 404（50017） */
  removeDrug(id: string): RemoveDrugResultDto {
    this.requireDrug(id);
    const { changes } = this.drugs.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  // —— 物品与材料（#255 / #2352：管理端可增删改行；只收 MATERIAL / OTHER 大类）——

  listItems(query: ItemQueryDto): PageResult<ItemDto> {
    const options: ItemListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      type: query.type,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.items.list(options);
    const total = this.items.count(options);
    return { list: rows.map(ItemDto.from), total, page: options.page, size: options.size };
  }

  /**
   * 新建物品（#2352）：id 由服务端分配 UUID，写入并刷新运行时缓存。
   * 只收 MATERIAL / OTHER 大类，装备与药品各有自己的表。
   */
  createItem(dto: CreateItemDto): ItemDto {
    const id = newUuid();
    const row: ItemRow = {
      id,
      type: dto.type,
      label: dto.label,
      description: dto.description ?? "",
      icon: dto.icon ?? "",
      level: dto.level ?? 0,
      sell_price: dto.sellPrice ?? 0,
      max_stack: dto.maxStack ?? 99,
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain ? 1 : 0,
      border_key: this.normalizeItemBorderKey(dto.borderKey),
      updated_at: Date.now(),
    };
    this.items.insert(row);
    this.touchRuntime();
    return ItemDto.from(this.requireItem(id));
  }

  updateItem(id: string, dto: UpdateItemDto): ItemDto {
    const existing = this.requireItem(id);
    const next: ItemRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      sell_price: dto.sellPrice ?? existing.sell_price,
      max_stack: dto.maxStack ?? existing.max_stack,
      // 掉落强制绑定（#789）：库里是 0/1，DTO 是 boolean，缺省 = 不改
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      // 动态边框（#2358）：缺省 = 不改；传空串 = 清除边框
      border_key: dto.borderKey === undefined ? existing.border_key : this.normalizeItemBorderKey(dto.borderKey),
      updated_at: Date.now(),
    };
    this.items.update(next);
    this.touchRuntime();
    return ItemDto.from(this.requireItem(id));
  }

  /**
   * 物品动态边框引用归一化（#2358，与礼包 normalizeGiftPlacement 同口径）
   *
   * 只存 key，显示效果由快照按 key 取「装备边框」清单里该条自己的 effect；
   * 空串 = 无边框；非空必须形如 `border-<数字>`。
   */
  private normalizeItemBorderKey(borderKey: string | undefined): string {
    const key = String(borderKey ?? "").trim();
    if (!key) return "";
    const problem = appearanceKeyProblem(key, "border");
    if (problem) throw new BizException(BizCode.PARAM_INVALID, problem);
    return key;
  }

  /**
   * 删除物品（#2352）：只删配置行，**不碰玩家存档** ——
   * 背包 / 掉落表里还引用这个 id 的格子会变成认不出的道具，客户端与结算安静跳过
   * （与删除货币物品 / 礼包同一口径）。id 不存在 → 404（50018）。
   */
  removeItem(id: string): RemoveItemResultDto {
    this.requireItem(id);
    const { changes } = this.items.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  // —— 货币物品（#785：使用后直接入账；与药品 / 物品不同，**可以增删改行**）——

  listMoneyItems(query: MoneyItemQueryDto): PageResult<MoneyItemDto> {
    const options: MoneyItemListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      currency: query.currency,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.moneyItems.list(options);
    const total = this.moneyItems.count(options);
    return { list: rows.map(MoneyItemDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部行（货币 → 面值；客户端按这个顺序陈列背包 / 图鉴） */
  listMoneyItemRows(): MoneyItemRow[] {
    return this.moneyItems.listAll();
  }

  /**
   * 新建货币物品
   *
   * 面值相同的「同一种货币」只能有一条：新建时 id 由服务端生成 UUID（不手填），
   * 同币种 + 面值撞车直接 409 —— 否则背包里同一个 id 指到哪一种面值就说不清了。
   */
  createMoneyItem(dto: CreateMoneyItemDto): MoneyItemDto {
    const seed = moneyItemSeedOf(dto.currency, dto.amount);
    const id = newUuid();
    const row: MoneyItemRow = {
      id,
      // 名称 / 描述 / 图标缺省都按「货币 + 面值」派生：运营只想开一档面值时不用填 4 个字段
      label: dto.label !== undefined ? dto.label : seed.label,
      description: dto.description !== undefined ? dto.description : seed.description,
      icon: dto.icon !== undefined ? dto.icon : seed.icon,
      currency: dto.currency,
      amount: dto.amount,
      max_stack: dto.maxStack ?? seed.maxStack,
      sell_price: dto.sellPrice ?? seed.sellPrice,
      // 掉落强制绑定（#789）：新建默认不强制
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.moneyItems.insert(row);
    this.touchRuntime();
    return MoneyItemDto.from(this.requireMoneyItem(id));
  }

  updateMoneyItem(id: string, dto: UpdateMoneyItemDto): MoneyItemDto {
    const existing = this.requireMoneyItem(id);
    const next: MoneyItemRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      currency: dto.currency ?? existing.currency,
      amount: dto.amount ?? existing.amount,
      max_stack: dto.maxStack ?? existing.max_stack,
      sell_price: dto.sellPrice ?? existing.sell_price,
      // 掉落强制绑定（#789）：库里是 0/1，DTO 是 boolean，缺省 = 不改
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.moneyItems.update(next);
    this.touchRuntime();
    return MoneyItemDto.from(this.requireMoneyItem(id));
  }

  /**
   * 删除货币物品
   *
   * **不碰玩家存档**：背包里还引用这个 id 的格子会变成「认不出的道具」——
   * 客户端与结算都只是跳过（与删装备同一条口径），不报错也不会崩。
   * 所以这里只删配置行，返回删掉了几行。
   */
  removeMoneyItem(id: string): RemoveMoneyItemResultDto {
    this.requireMoneyItem(id);
    const { changes } = this.moneyItems.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  // —— 礼包（#2170）——

  listGiftPacks(query: GiftPackQueryDto): PageResult<GiftPackDto> {
    const options: GiftPackListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.giftPacks.list(options);
    const total = this.giftPacks.count(options);
    return { list: rows.map(GiftPackDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照 / 客户端物品索引用：全部礼包行 */
  listGiftPackRows(): GiftPackRow[] {
    return this.giftPacks.listAll();
  }

  /** 读取单个礼包（玩家使用 / 校验用；不存在返回 null） */
  findGiftPack(id: string): GiftPackRow | undefined {
    return this.giftPacks.findByKey(id);
  }

  createGiftPack(dto: CreateGiftPackDto): GiftPackDto {
    const id = newUuid();
    this.assertGiftPackItems(dto.items);
    const placement = this.normalizeGiftPlacement(dto.mode, dto.randomCount, dto.items.length, dto.borderKey);
    const row: GiftPackRow = {
      id,
      label: dto.label,
      description: dto.description ?? "",
      icon: dto.icon ?? "",
      items: serializeGiftPackItems(dto.items),
      mode: placement.mode,
      random_count: placement.randomCount,
      border_key: placement.borderKey,
      // 礼包只引用边框 key，效果由快照按 key 取边框清单的配置下发（见 ClientConfigService.giftPackDtos）
      border_effect: "",
      max_stack: dto.maxStack ?? 99,
      sell_price: dto.sellPrice ?? 0,
      // 全系统物品掉落即绑定（#2170）：礼包没有单独的开关，固定写 1
      bind_on_drop: 1,
      broadcast_on_gain: dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.giftPacks.insert(row);
    this.touchRuntime();
    return GiftPackDto.from(this.requireGiftPack(id));
  }

  updateGiftPack(id: string, dto: UpdateGiftPackDto): GiftPackDto {
    const existing = this.requireGiftPack(id);
    if (dto.items !== undefined) this.assertGiftPackItems(dto.items);
    const nextItems = dto.items !== undefined ? dto.items : parseGiftPackItems(existing.items);
    const placement = this.normalizeGiftPlacement(
      dto.mode ?? existing.mode,
      dto.randomCount ?? existing.random_count,
      nextItems.length,
      dto.borderKey ?? existing.border_key,
    );
    const row: GiftPackRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      items: dto.items !== undefined ? serializeGiftPackItems(dto.items) : existing.items,
      mode: placement.mode,
      random_count: placement.randomCount,
      border_key: placement.borderKey,
      // 礼包只引用边框 key，效果由快照按 key 取边框清单的配置下发（见 ClientConfigService.giftPackDtos）
      border_effect: "",
      max_stack: dto.maxStack ?? existing.max_stack,
      sell_price: dto.sellPrice ?? existing.sell_price,
      // 全系统物品掉落即绑定（#2170）：礼包没有单独的开关，固定写 1
      bind_on_drop: 1,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.giftPacks.update(row);
    this.touchRuntime();
    return GiftPackDto.from(this.requireGiftPack(id));
  }

  removeGiftPack(id: string): RemoveGiftPackResultDto {
    this.requireGiftPack(id);
    const { changes } = this.giftPacks.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  /**
   * 归一化礼包「获取方式 + 动态边框引用」配置
   *
   * - random 模式：randomCount 必须 >= 1 且 <= 清单条数（用户口径：N 超了保存时拒绝）；
   * - borderKey：形状必须是 border-<数字>，复用装备外观那套校验；
   * - 边框只存 key，显示效果由快照按 key 取边框清单的配置下发（不在这里归一化 / 存储）。
   */
  private normalizeGiftPlacement(
    mode: string | undefined,
    randomCount: number | undefined,
    itemCount: number,
    borderKey: string | undefined,
  ): { mode: string; randomCount: number; borderKey: string } {
    const resolvedMode = mode === "random" ? "random" : "all";
    const count = Math.floor(Number(randomCount) || 0);
    if (resolvedMode === "random" && (count < 1 || count > itemCount)) {
      throw new BizException(
        BizCode.GIFT_PACK_CONFIG_INVALID,
        `随机抽取种数要在 1 ~ ${itemCount} 之间（当前 ${count}）`,
      );
    }
    const key = String(borderKey ?? "").trim();
    if (key) {
      const problem = appearanceKeyProblem(key, "border");
      if (problem) throw new BizException(BizCode.GIFT_PACK_CONFIG_INVALID, problem);
    }
    return {
      mode: resolvedMode,
      randomCount: resolvedMode === "random" ? count : 0,
      borderKey: key,
    };
  }

  /** 礼包内容校验：每条 goodId 必须真实存在（任意系统物品），数量已在 DTO 层校验 */
  private assertGiftPackItems(items: GiftPackItemDto[]): void {
    for (const item of items) {
      if (!item.goodId || !itemExists(item.goodId)) {
        throw new BizException(
          BizCode.GIFT_PACK_CONFIG_INVALID,
          `礼包内容里的物品不存在：${item.goodId || "(空)"}`,
        );
      }
    }
  }

  private requireGiftPack(id: string): GiftPackRow {
    const row = this.giftPacks.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.GIFT_PACK_NOT_FOUND, `礼包 ${id} 不存在`);
    return row;
  }

  // —— 传送点模板（#1472：可复用的外观；放在哪张图 / 通向哪里是「地图放置」的事）——

  private requireTeleport(id: string): TeleportRow {
    const row = this.teleports.findByKey(id);
    if (!row) {
      throw BizException.notFound(BizCode.TELEPORT_NOT_FOUND, `传送点 ${id} 不存在`);
    }
    return row;
  }

  listTeleports(query: TeleportQueryDto): PageResult<TeleportDto> {
    const options: TeleportListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.teleports.list(options);
    const total = this.teleports.count(options);
    // 引用数一次 GROUP BY 出来（列表页不逐行查）：删除按钮与「被引用」列都用它
    const usage = new Map(this.teleports.countPlacementsByTemplate().map((row) => [row.teleport_id, row.total]));
    return { list: rows.map((row) => TeleportDto.from(row, usage.get(row.id) ?? 0)), total, page: options.page, size: options.size };
  }

  createTeleport(dto: CreateTeleportDto): TeleportDto {
    const row: TeleportRow = {
      id: newUuid(),
      label: dto.label,
      src: dto.src ?? "",
      effect: dto.effect ?? "",
      scale_x: dto.scaleX ?? 1,
      scale_y: dto.scaleY ?? 1,
      pos_x: dto.posX ?? 0,
      pos_y: dto.posY ?? 0,
      updated_at: Date.now(),
    };
    const id = this.teleports.insert(row);
    return TeleportDto.from(this.teleports.findByKey(id)!);
  }

  updateTeleport(id: string, dto: UpdateTeleportDto): TeleportDto {
    const existing = this.requireTeleport(id);
    const next: TeleportRow = {
      ...existing,
      label: dto.label ?? existing.label,
      src: dto.src ?? existing.src,
      effect: dto.effect ?? existing.effect,
      scale_x: dto.scaleX ?? existing.scale_x,
      scale_y: dto.scaleY ?? existing.scale_y,
      pos_x: dto.posX ?? existing.pos_x,
      pos_y: dto.posY ?? existing.pos_y,
      updated_at: Date.now(),
    };
    this.teleports.update(next);
    return TeleportDto.from(this.requireTeleport(id));
  }

  /**
   * 动画帧文件清单（#1439）：扫 `effect/` 下全部 `<dir>/<name>.plist + 同名 .png` 对
   *
   * 与称号 / 战魂动画清单同一个扫描器（#1643 合并）：资源根取 `EQUIPMENT_APPEARANCE_RES_DIR`
   * （compose 里 server 容器挂的 `game/resources` 与管理端 `/game-resources/` 直出的是同一份；
   * 本地缺省取隔壁 `client/assets/resources`）。目录读不到 → 40000（多半是挂载配错）。
   */
  listTeleportAnimations(): TeleportAnimationsDto {
    return this.listAtlasKeys("effect");
  }

  /**
   * 删除传送点模板（#1472）
   *
   * 还有地图放着它时**不删**（409）：删掉之后那些放置就没东西可画了，
   * 与 MAP_IN_USE / NPC_IN_USE 同一取向 —— 先让运营去地图详情页清掉放置。
   */
  removeTeleport(id: string): RemoveTeleportResultDto {
    this.requireTeleport(id);
    const used = this.teleports.countPlacements(id);
    if (used > 0) {
      throw BizException.conflict(
        BizCode.TELEPORT_IN_USE,
        `传送点 ${id} 还被 ${used} 处地图放置引用 —— 先去对应地图详情页删掉那些放置，再删模板`,
      );
    }
    const { changes } = this.teleports.remove(id);
    return { id, removed: changes };
  }

  // —— 世界地图（#1470：节点摆位 + 连线，快照下发客户端弹窗渲染）——

  /** 全量（编辑器与快照同一形状；总量 ≤ 地图数，不分页） */
  getWorldMap(): WorldMapDto {
    return {
      nodes: this.worldMap.listNodes().map(WorldMapNodeDto.from),
      edges: this.worldMap.listEdges().map(WorldMapEdgeDto.from),
    };
  }

  /** 配置快照用：节点 / 连线两段分开列（ClientConfigService 逐段编排） */
  listWorldMapNodes(): WorldMapNodeDto[] {
    return this.worldMap.listNodes().map(WorldMapNodeDto.from);
  }

  listWorldMapEdges(): WorldMapEdgeDto[] {
    return this.worldMap.listEdges().map(WorldMapEdgeDto.from);
  }

  /**
   * 摆节点 / 挪节点（upsert，主键 = mapId）
   *
   * 图必须是 `maps` 表里存在的行；坐标钳在画布内 —— 世界地图是**纯画布**，
   * 越界没有「围墙本来就画在图外」那种正当性，存进去就是看不见的节点。
   */
  upsertWorldMapNode(mapId: string, dto: UpsertWorldMapNodeDto): WorldMapNodeDto {
    if (!this.worldMap.mapExists(mapId)) {
      throw BizException.notFound(BizCode.MAP_NOT_FOUND, `地图 ${mapId} 不存在，先在地图管理里建图再摆`);
    }
    const row: WorldMapNodeRow = {
      map_id: mapId,
      x: Math.min(Math.max(dto.x, 0), WORLD_MAP_CANVAS_WIDTH),
      y: Math.min(Math.max(dto.y, 0), WORLD_MAP_CANVAS_HEIGHT),
      updated_at: Date.now(),
    };
    this.worldMap.upsertNode(row);
    return WorldMapNodeDto.from(this.worldMap.nodeByKey(mapId)!);
  }

  /** 删节点（级联删它的连线 —— 悬空边比没有边更坑） */
  removeWorldMapNode(mapId: string): RemoveWorldMapNodeResultDto {
    const edgesBefore = this.worldMap.listEdges().filter((e) => e.from_map_id === mapId || e.to_map_id === mapId).length;
    const { changes } = this.worldMap.removeNode(mapId);
    return { mapId, removed: changes, removedEdges: edgesBefore };
  }

  /**
   * 连线（无向）：两端图必须**已摆上画布** —— 线连的是两个节点，悬在空中的线
   * 在客户端画不出来。两端按字典序归一化存储，A→B 与 B→A 是同一条线（重复 → 400）。
   */
  createWorldMapEdge(dto: CreateWorldMapEdgeDto): WorldMapEdgeDto {
    if (dto.fromMapId === dto.toMapId) {
      throw new BizException(BizCode.PARAM_INVALID, "连线的两端不能是同一张图");
    }
    for (const mapId of [dto.fromMapId, dto.toMapId]) {
      if (!this.worldMap.nodeByKey(mapId)) {
        throw new BizException(BizCode.PARAM_INVALID, `图 ${mapId} 还没摆上世界地图，先摆节点再连线`);
      }
    }
    const row: WorldMapEdgeRow = normalizeEdge(
      {
        id: newUuid(),
        from_map_id: dto.fromMapId,
        to_map_id: dto.toMapId,
        style: dto.style ?? "solid",
        updated_at: Date.now(),
        curve: 0,
      },
    );
    const dup = this.worldMap
      .listEdges()
      .find((e) => e.from_map_id === row.from_map_id && e.to_map_id === row.to_map_id);
    if (dup) {
      throw new BizException(BizCode.PARAM_INVALID, `图 ${row.from_map_id} 与 ${row.to_map_id} 之间已经有一条线了`);
    }
    const id = this.worldMap.insertEdge(row);
    return WorldMapEdgeDto.from(this.worldMap.edgeByKey(id)!);
  }

  /** 改连线（#1495：线型与弧度各自独立，至少给一个） */
  updateWorldMapEdge(id: string, dto: UpdateWorldMapEdgeDto): WorldMapEdgeDto {
    const existing = this.worldMap.edgeByKey(id);
    if (!existing) {
      throw BizException.notFound(BizCode.WORLD_MAP_EDGE_NOT_FOUND, `连线 ${id} 不存在`);
    }
    const patch: { style?: string; curve?: number } = {};
    if (dto.style !== undefined) patch.style = dto.style;
    // `curve = 0` 是合法值（拉回直线），不能写成真值判断
    if (typeof dto.curve === "number" && Number.isFinite(dto.curve)) patch.curve = dto.curve;
    if (patch.style === undefined && patch.curve === undefined) {
      throw new BizException(BizCode.PARAM_INVALID, "改连线至少要给一个字段（线型或弧度）");
    }
    this.worldMap.updateEdge(id, patch, Date.now());
    return WorldMapEdgeDto.from(this.worldMap.edgeByKey(id)!);
  }

  removeWorldMapEdge(id: string): RemoveWorldMapEdgeResultDto {
    if (!this.worldMap.edgeByKey(id)) {
      throw BizException.notFound(BizCode.WORLD_MAP_EDGE_NOT_FOUND, `连线 ${id} 不存在`);
    }
    const { changes } = this.worldMap.removeEdge(id);
    return { id, removed: changes };
  }

  // —— 升级卷轴（#787：使用后硬性 +1 级，带等级区间；可增删改行）——

  listLevelScrolls(query: LevelScrollQueryDto): PageResult<LevelScrollDto> {
    const options: LevelScrollListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.levelScrolls.list(options);
    const total = this.levelScrolls.count(options);
    return { list: rows.map(LevelScrollDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部行（等级下限升序 —— 卷轴天生有序，别按 id 字符串排） */
  listLevelScrollRows(): LevelScrollRow[] {
    return this.levelScrolls.listAll();
  }

  /**
   * 新建升级卷轴
   *
   * 只填两列等级区间就能建：id / 名称 / 描述 / 图标缺省按区间派生（见 `levelScrollDraftOf`）。
   * **`minLevel > maxLevel` 直接 400**（40000）—— 一卷不可能「下限比上限高」，
   * 存进去的结果是「任何等级都用不了」，比报错难查得多。
   *
   * 区间重叠**不拦**：两卷都能用是运营的自由（比如活动期发一卷「1~10000 通用」），
   * 不会产生数据问题，只是客户端会按等级挑到区间里任意一卷。
   */
  createLevelScroll(dto: CreateLevelScrollDto): LevelScrollDto {
    if (dto.minLevel > dto.maxLevel) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `等级下限（${dto.minLevel}）不能大于上限（${dto.maxLevel}）`,
      );
    }
    const draft = levelScrollDraftOf(dto.minLevel, dto.maxLevel);
    const id = newUuid();
    const row: LevelScrollRow = {
      id,
      label: dto.label !== undefined ? dto.label : draft.label,
      description: dto.description !== undefined ? dto.description : draft.description,
      icon: dto.icon !== undefined ? dto.icon : draft.icon,
      min_level: dto.minLevel,
      max_level: dto.maxLevel,
      max_stack: dto.maxStack ?? 999,
      sell_price: dto.sellPrice ?? 0,
      // 掉落强制绑定（#789）：新建默认不强制
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.levelScrolls.insert(row);
    this.touchRuntime();
    return LevelScrollDto.from(this.requireLevelScroll(id));
  }

  updateLevelScroll(id: string, dto: UpdateLevelScrollDto): LevelScrollDto {
    const existing = this.requireLevelScroll(id);
    const minLevel = dto.minLevel ?? existing.min_level;
    const maxLevel = dto.maxLevel ?? existing.max_level;
    // 改完的**合成结果**也要校验：只改下限也可能把区间改反（原本 1000~1999，下限填 3000）
    if (minLevel > maxLevel) {
      throw new BizException(BizCode.PARAM_INVALID, `等级下限（${minLevel}）不能大于上限（${maxLevel}）`);
    }
    const next: LevelScrollRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      min_level: minLevel,
      max_level: maxLevel,
      max_stack: dto.maxStack ?? existing.max_stack,
      sell_price: dto.sellPrice ?? existing.sell_price,
      // 掉落强制绑定（#789）：库里是 0/1，DTO 是 boolean，缺省 = 不改
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.levelScrolls.update(next);
    this.touchRuntime();
    return LevelScrollDto.from(this.requireLevelScroll(id));
  }

  /**
   * 删除升级卷轴
   *
   * **不碰玩家存档**：背包里还引用这个 id 的格子会变成「认不出的道具」——
   * 客户端与结算都只是跳过（用不了，也不报错），与删装备 / 删货币道具同一条口径。
   */
  removeLevelScroll(id: string): RemoveLevelScrollResultDto {
    this.requireLevelScroll(id);
    const { changes } = this.levelScrolls.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  // —— 转生配置（#1781：一行 = 一转；次数连续、门槛严格递增、删行看引用）——

  // ── 怪物卡片（#2147）─────────────────────────────────────────────────────────

  listMonsterCards(query: MonsterCardQueryDto): PageResult<MonsterCardDto> {
    const options: MonsterCardListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      quality: query.quality,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.monsterCards.list(options);
    const total = this.monsterCards.count(options);
    return { list: rows.map(MonsterCardDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部卡片定义（id 升序） */
  listMonsterCardRows(): MonsterCardRow[] {
    return this.monsterCards.listAll();
  }

  /** 掉落校验用：卡片 id 是否还存在（卡片删除后旧掉落条目不再生成） */
  monsterCardExists(id: string): boolean {
    return !!this.monsterCards.findById(id);
  }

  /** 掉落展示用：卡片 id → 名称；缺失时回落 id，不让地面出现空名字 */
  monsterCardLabel(id: string): string {
    return this.monsterCards.findById(id)?.label ?? id;
  }

  createMonsterCard(dto: CreateMonsterCardDto): MonsterCardDto {
    const monsterId = dto.monsterId.trim();
    if (!monsterId) throw new BizException(BizCode.PARAM_INVALID, "来源怪物 id 不能为空");
    const id = newUuid();
    const quality = dto.quality ?? 1;
    // #2195：新建卡按品质自动选属性（普通生命/稀有一生命回复/传说暴击/珍藏暴伤/特殊破甲），
    // 运营显式传 attrKey 时仍以传入为准
    const attrKey = dto.attrKey ?? defaultAttrKeyOfQuality(quality);
    this.assertCardAttrKey(attrKey);
    const row: MonsterCardRow = {
      id,
      monster_id: monsterId,
      label: (dto.label ?? "").trim() || `卡片·${monsterId}`,
      icon: (dto.icon ?? "").trim(),
      quality,
      max_star: dto.maxStar ?? CARD_STAR_MAX,
      attr_key: attrKey,
      updated_at: Date.now(),
    };
    this.monsterCards.insert(row);
    this.touchRuntime();
    return MonsterCardDto.from(this.requireMonsterCard(id));
  }

  updateMonsterCard(id: string, dto: UpdateMonsterCardDto): MonsterCardDto {
    const existing = this.requireMonsterCard(id);
    const next: MonsterCardRow = {
      ...existing,
      monster_id: dto.monsterId?.trim() ?? existing.monster_id,
      label: (dto.label ?? existing.label).trim() || existing.label,
      icon: dto.icon?.trim() ?? existing.icon,
      quality: dto.quality ?? existing.quality,
      max_star: dto.maxStar ?? existing.max_star,
      attr_key: dto.attrKey ?? existing.attr_key,
      updated_at: Date.now(),
    };
    if (!next.monster_id) throw new BizException(BizCode.PARAM_INVALID, "来源怪物 id 不能为空");
    this.assertCardAttrKey(next.attr_key);
    this.monsterCards.update(next);
    this.touchRuntime();
    return MonsterCardDto.from(this.requireMonsterCard(id));
  }

  /** 删卡：级联删掉它的全部星级规则；玩家已持有卡片是运行时数据，本期不在这里处理 */
  removeMonsterCard(id: string): RemoveMonsterCardResultDto {
    this.requireMonsterCard(id);
    const starsRemoved = this.monsterCardStars.removeByCard(id).changes;
    this.monsterCards.remove(id);
    this.touchRuntime();
    return { id, starsRemoved };
  }

  private requireMonsterCard(id: string): MonsterCardRow {
    const row = this.monsterCards.findById(id);
    if (!row) throw BizException.notFound(BizCode.MONSTER_CARD_NOT_FOUND, `卡片 ${id} 不存在`);
    return row;
  }

  // ── 卡片星级合成规则（#2147）────────────────────────────────────────────────

  listMonsterCardStars(query: MonsterCardStarQueryDto): PageResult<MonsterCardStarDto> {
    // 规则表是配置快照的小表（一张卡最多 9 条），管理端按卡片展开陈列 —— 不分页，
    // 但保留 query 的 page/size 形状以与其它配置列表接口一致。
    const rows = query.cardId
      ? this.monsterCardStars.listByCard(query.cardId)
      : this.monsterCardStars.listAll();
    return {
      list: rows.map(MonsterCardStarDto.from),
      total: rows.length,
      page: query.page ?? 1,
      size: rows.length,
    };
  }

  /** 配置快照用：全部星级规则 */
  listMonsterCardStarRows(): MonsterCardStarRow[] {
    return this.monsterCardStars.listAll();
  }

  createMonsterCardStar(cardId: string, targetStar: number, dto: MonsterCardStarBodyDto): MonsterCardStarDto {
    const card = this.requireMonsterCard(cardId);
    this.assertStarRange(targetStar, card.max_star);
    if (this.monsterCardStars.find(cardId, targetStar)) {
      throw new BizException(BizCode.PARAM_INVALID, `卡片 ${cardId} 的 ${targetStar} 星规则已存在，请用编辑`);
    }
    const { materials, attrValue } = this.parseStarConfig(dto, card.attr_key);
    const row: MonsterCardStarRow = {
      card_id: cardId,
      target_star: targetStar,
      materials,
      attr_value: attrValue,
      updated_at: Date.now(),
    };
    this.monsterCardStars.insert(row);
    this.touchRuntime();
    return MonsterCardStarDto.from(row);
  }

  updateMonsterCardStar(cardId: string, targetStar: number, dto: MonsterCardStarBodyDto): MonsterCardStarDto {
    const card = this.requireMonsterCard(cardId);
    this.assertStarRange(targetStar, card.max_star);
    const existing = this.monsterCardStars.find(cardId, targetStar);
    if (!existing) {
      throw BizException.notFound(BizCode.MONSTER_CARD_STAR_NOT_FOUND, `卡片 ${cardId} 的 ${targetStar} 星规则不存在`);
    }
    const { materials, attrValue } = this.parseStarConfig(dto, card.attr_key);
    const next: MonsterCardStarRow = {
      ...existing,
      materials,
      attr_value: attrValue,
      updated_at: Date.now(),
    };
    this.monsterCardStars.update(next);
    this.touchRuntime();
    return MonsterCardStarDto.from(next);
  }

  removeMonsterCardStar(cardId: string, targetStar: number): { cardId: string; targetStar: number } {
    this.requireMonsterCard(cardId);
    if (!this.monsterCardStars.find(cardId, targetStar)) {
      throw BizException.notFound(BizCode.MONSTER_CARD_STAR_NOT_FOUND, `卡片 ${cardId} 的 ${targetStar} 星规则不存在`);
    }
    this.monsterCardStars.remove(cardId, targetStar);
    this.touchRuntime();
    return { cardId, targetStar };
  }

  /**
   * 星级必须落在 [1, max_star]（#2199 放开 1 星）。
   *
   * 1 星规则是「持有即享」的基础加成：门槛表里 1 星=持 1 张，玩家一拿到卡就吃这份加成，
   * 不需要合成材料。它和普通星级走同一条规则表，只是 materials 恒为空 —— 运营可在管理端
   * 像其他星级一样配置它的 attrValue，管理端会标注「持有即享·无需合成」。
   */
  private assertStarRange(targetStar: number, maxStar: number): void {
    if (!Number.isInteger(targetStar) || targetStar < 1 || targetStar > maxStar) {
      throw new BizException(
        BizCode.MONSTER_CARD_CONFIG_INVALID,
        `目标星级必须是 1 ~ ${maxStar} 的整数`,
      );
    }
  }

  /**
   * 把 DTO 里的材料 / 属性加成数规整成入库形状（#2151）。
   *
   * DTO 的 class-validator 只认键和基本类型；这一层补「语义形状」校验：
   * 材料非空、star/count 在取值域、attrValue 是有限整数。校验失败 50173（请求形状错，400）。
   */
  private parseStarConfig(dto: MonsterCardStarBodyDto, attrKey: string): { materials: string; attrValue: number } {
    // #2152：升级张数已统一到 card_level_thresholds，materials 只留作旧配置留档；
    // 新提交可以不带，服务端存空数组，不再拿它做升级判定。
    const materials = dto.materials ?? [];
    for (const m of materials) {
      if (!Number.isInteger(m.star) || m.star < CARD_STAR_MIN || m.star > CARD_STAR_MAX) {
        throw new BizException(BizCode.MONSTER_CARD_CONFIG_INVALID, `材料星级必须是 ${CARD_STAR_MIN}~${CARD_STAR_MAX} 的整数`);
      }
      if (!Number.isInteger(m.count) || m.count < 1 || m.count > CARD_MATERIAL_COUNT_MAX) {
        throw new BizException(BizCode.MONSTER_CARD_CONFIG_INVALID, `材料数量必须是 1~${CARD_MATERIAL_COUNT_MAX} 的整数`);
      }
    }
    // #2195：整数键（生命/回复）缺省 100、rate 键（暴击/暴伤/破甲）缺省 1（=0.1%）
    const attrValue = dto.attrValue ?? defaultStarValueOfAttrKey(attrKey);
    if (!Number.isInteger(attrValue) || attrValue < CARD_ATTR_VALUE_MIN || attrValue > CARD_ATTR_VALUE_MAX) {
      throw new BizException(
        BizCode.MONSTER_CARD_CONFIG_INVALID,
        `属性加成数必须是 ${CARD_ATTR_VALUE_MIN}~${CARD_ATTR_VALUE_MAX} 的整数`,
      );
    }
    // 入参的 CardMaterialDto 可能带别的键（whitelist 会剥，这里再显式投影一次，保证入库只有 star/count）
    return {
      materials: JSON.stringify(materials.map((m) => ({ star: m.star, count: m.count }))),
      attrValue,
    };
  }

  /** 卡片属性键白名单兜底（DTO 的 @IsIn 已拦；这里守住 service 直调路径，如配置导入） */
  private assertCardAttrKey(key: string): void {
    if (!CARD_ATTR_KEYS.includes(key)) {
      throw new BizException(
        BizCode.MONSTER_CARD_CONFIG_INVALID,
        `属性键 ${key} 不在白名单（可选：${CARD_ATTR_KEYS.join(" / ")}）`,
      );
    }
  }

  listRebirths(query: RebirthQueryDto): PageResult<RebirthDto> {
    const options: RebirthListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.rebirthsRepo.list(options);
    const total = this.rebirthsRepo.count(options);
    return { list: rows.map(RebirthDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部行（第几转升序 —— 转生天生有序，别按 label 排） */
  listRebirthRows(): RebirthRow[] {
    return this.rebirthsRepo.listAll();
  }

  /**
   * 新建一转
   *
   * 次数**不接受入参**，永远接在最后一转后面（`max(times) + 1`）—— 与成长线「新建一律
   * max+1 进链」同一个理由（#1643）：跳号会让 `nextRebirthOf` 认的 `reborn + 1` 永远落空，
   * 那些号就再也转不了。
   *
   * 门槛（累计等级）必须**严格高于上一转**：持平或更低会让「转生」变成刷次数 ——
   * 上一转 60、这一转也 60，玩家练回 60 级就能再转一次，用一次重练白拿一档累计等级。
   */
  createRebirth(dto: CreateRebirthDto): RebirthDto {
    const rows = this.rebirthsRepo.listAll();
    const last = rows.length ? rows[rows.length - 1] : null;
    const times = (last?.times ?? 0) + 1;
    if (times > REBIRTH_TIMES_MAX) {
      throw new BizException(BizCode.PARAM_INVALID, `最多只能配 ${REBIRTH_TIMES_MAX} 转`);
    }
    if (last && dto.levelNeed <= last.level_need) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `第 ${times} 转的门槛（${dto.levelNeed} 级）必须高于第 ${last.times} 转（${last.level_need} 级）`,
      );
    }
    const costs = this.assertRebirthCosts(dto.costs);
    const row: RebirthRow = {
      times,
      level_need: dto.levelNeed,
      label: (dto.label ?? "").trim() || defaultRebirthLabel(times),
      bind_gold_cost: parseBindGoldCost(dto.bindGoldCost),
      costs: JSON.stringify(costs),
      updated_at: Date.now(),
    };
    this.rebirthsRepo.insert(row);
    this.touchRuntime();
    return RebirthDto.from(this.requireRebirth(times));
  }

  /**
   * 编辑一转（部分更新）
   *
   * 门槛改完要同时满足**前后两侧**的单调：只改中间那一转也可能撞上下一转
   * （1000 / 2000 / 3000 里把第 2 转改成 3000）。`times` 不可改。
   * `costs` 传了就整份替换（删一行 = 不再需要；空数组 = 清空），不传则保留原清单。
   */
  updateRebirth(times: number, dto: UpdateRebirthDto): RebirthDto {
    const existing = this.requireRebirth(times);
    const costs = dto.costs === undefined ? parseRebirthCosts(existing.costs) : this.assertRebirthCosts(dto.costs);
    const next: RebirthRow = {
      ...existing,
      level_need: dto.levelNeed ?? existing.level_need,
      label: (dto.label ?? existing.label).trim() || defaultRebirthLabel(times),
      bind_gold_cost: dto.bindGoldCost === undefined ? existing.bind_gold_cost : parseBindGoldCost(dto.bindGoldCost),
      costs: JSON.stringify(costs),
      updated_at: Date.now(),
    };
    if (next.level_need !== existing.level_need) {
      const rows = this.rebirthsRepo.listAll();
      const prev = rows.find((row) => row.times === times - 1);
      const after = rows.find((row) => row.times === times + 1);
      if (prev && next.level_need <= prev.level_need) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `第 ${times} 转的门槛（${next.level_need} 级）必须高于第 ${prev.times} 转（${prev.level_need} 级）`,
        );
      }
      if (after && next.level_need >= after.level_need) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `第 ${times} 转的门槛（${next.level_need} 级）必须低于第 ${after.times} 转（${after.level_need} 级）`,
        );
      }
    }
    this.rebirthsRepo.update(next);
    this.touchRuntime();
    return RebirthDto.from(this.requireRebirth(times));
  }

  /**
   * 删除一转
   *
   * 两道闸，都是「删了会说不清」：
   * 1. **只能从最后一转开始删** —— 删中间那一行会断号，后面那些角色就永远没有下一转了；
   * 2. **不能有玩家已经转到这个次数** —— 否则存档里的那条历史找不到配置，
   *    倍率回落、累计等级照旧但门槛没了，全靠猜。
   */
  removeRebirth(times: number): RemoveRebirthResultDto {
    this.requireRebirth(times);
    const rows = this.rebirthsRepo.listAll();
    const last = rows.length ? rows[rows.length - 1] : null;
    if (!last || last.times !== times) {
      throw BizException.conflict(
        BizCode.REBIRTH_IN_USE,
        `只能从最后一转开始删：当前最后一转是第 ${last?.times ?? 0} 转`,
      );
    }
    const used = this.rolesRepo.countRebornAtLeast(times);
    if (used > 0) {
      throw BizException.conflict(
        BizCode.REBIRTH_IN_USE,
        `已经有 ${used} 个角色转到第 ${times} 转，删掉之后他们的转生记录会找不到配置`,
      );
    }
    const { changes } = this.rebirthsRepo.remove(times);
    this.touchRuntime();
    return { times, removed: changes };
  }

  // —— 回城石（#1780：使用后回到某一张安全地图的复活点；可增删改行）——

  listReturnStones(query: ReturnStoneQueryDto): PageResult<ReturnStoneDto> {
    const options: ReturnStoneListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      targetMapId: query.targetMapId,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.returnStones.list(options);
    const total = this.returnStones.count(options);
    return { list: rows.map(ReturnStoneDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部行（目标图 id 升序 —— 同一座城的石头挨在一起） */
  listReturnStoneRows(): ReturnStoneRow[] {
    return this.returnStones.listAll();
  }

  /**
   * 新建回城石
   *
   * 只填目标图就能建：id / 名称 / 描述缺省按目标图派生（见 `returnStoneDraftOf`）。
   * 目标图**必须是存在的安全地图**（`maps.type = "0"`）—— 否则使用时会绕过野外图的
   * 等级门槛，「回城石」就成了任意传送。
   *
   * 同一张图建第二颗会撞派生 id（409）：想一图多颗（比如「回城石·主城（绑）」）
   * 自己填 id 就行，不自动加序号。
   */
  createReturnStone(dto: CreateReturnStoneDto): ReturnStoneDto {
    const target = this.requireSafeTargetMap(dto.targetMapId);
    const draft = returnStoneDraftOf(target.map_id, target.label);
    const id = newUuid();
    const row: ReturnStoneRow = {
      id,
      label: dto.label !== undefined ? dto.label : draft.label,
      description: dto.description !== undefined ? dto.description : draft.description,
      icon: dto.icon !== undefined ? dto.icon : "",
      target_map_id: target.map_id,
      max_stack: dto.maxStack ?? RETURN_STONE_STACK_DEFAULT,
      sell_price: dto.sellPrice ?? 0,
      // 掉落强制绑定（#789）：新建默认不强制
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.returnStones.insert(row);
    this.touchRuntime();
    return ReturnStoneDto.from(this.requireReturnStone(id));
  }

  /**
   * 编辑回城石（部分更新）
   *
   * `targetMapId` 可改且立刻生效（使用结算读库，不读快照）——
   * 把一颗石头从「回新手村」改成「回主城」，玩家下一次使用就按新目标走。
   * 改完仍要过「存在的安全地图」这一关：原目标是安全图、新目标不是，直接 409。
   */
  updateReturnStone(id: string, dto: UpdateReturnStoneDto): ReturnStoneDto {
    const existing = this.requireReturnStone(id);
    const nextTargetId = dto.targetMapId !== undefined ? dto.targetMapId : existing.target_map_id;
    const target = this.requireSafeTargetMap(nextTargetId);
    const next: ReturnStoneRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      target_map_id: target.map_id,
      max_stack: dto.maxStack ?? existing.max_stack,
      sell_price: dto.sellPrice ?? existing.sell_price,
      // 库里是 0/1，DTO 是 boolean，缺省 = 不改
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.returnStones.update(next);
    this.touchRuntime();
    return ReturnStoneDto.from(this.requireReturnStone(id));
  }

  /**
   * 删除回城石
   *
   * **不碰玩家存档**：背包里还引用这个 id 的格子会变成「认不出的道具」——
   * 客户端与结算都只是跳过（用不了，也不报错），与删装备 / 删升级卷轴同一条口径。
   */
  removeReturnStone(id: string): RemoveReturnStoneResultDto {
    this.requireReturnStone(id);
    const { changes } = this.returnStones.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  // —— 副本配置（dungeons：后台配置、快照下发；进本按需开局在实时进程）——

  listDungeons(query: DungeonQueryDto): PageResult<DungeonDto> {
    const options: DungeonListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      mode: query.mode,
    };
    const rows = this.dungeons.list(options);
    const total = this.dungeons.count(options);
    return { list: rows.map(DungeonDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部行（排序值升序、同值按 id） */
  listDungeonRows(): DungeonRow[] {
    return this.dungeons.listAll();
  }

  /**
   * 新建副本定义
   *
   * **id 由服务端分配**（`MAX(id)+1`，管理端不填、也改不了）。
   * 校验都收在这里（DTO 只管单字段格式）：
   * - 底图必须是存在的 `maps` 行，且类型必须是「副本地图」（`MapType.DUNGEON`）；
   *   `originMapId` 非空时必须是存在的图，且不能是副本地图（散场要回普通图）；
   * - 单人副本人数强制 1 / 1；组队副本 `minPlayers ≤ maxPlayers`；
   * - 通关要求 1~4 条，当前只接受 `clear_all`（清光全场）；
   * - 通关奖励的物品必须存在（`itemExists`）。
   */
  createDungeon(dto: CreateDungeonDto): DungeonDto {
    const mode = dto.mode ?? DungeonMode.SOLO;
    const row: DungeonRow = {
      id: newUuid(),
      label: dto.label,
      description: dto.description ?? "",
      sort: dto.sort ?? 0,
      enabled: dto.enabled === false ? 0 : 1,
      mode,
      map_id: dto.mapId,
      entry_x: dto.entryX ?? null,
      entry_y: dto.entryY ?? null,
      origin_map_id: dto.originMapId ?? "",
      ttl_ms: dto.ttlMs ?? DUNGEON_DEFAULT_TTL_MS,
      min_level: dto.minLevel ?? 0,
      daily_limit: dto.dailyLimit ?? 0,
      min_players: dto.minPlayers ?? 1,
      max_players: dto.maxPlayers ?? 1,
      clear_conditions: serializeDungeonConditions(dto.clearConditions ?? []),
      clear_rewards: serializeDungeonRewards({
        bindGold: dto.clearRewards?.bindGold ?? 0,
        exp: dto.clearRewards?.exp ?? 0,
        items: dto.clearRewards?.items ?? [],
      }),
      updated_at: Date.now(),
    };
    this.validateDungeonRow(row);
    this.dungeons.insert(row);
    return DungeonDto.from(this.requireDungeon(row.id));
  }

  /** 编辑副本定义（部分更新；传了的字段整份替换；id 不可改） */
  updateDungeon(id: string, dto: UpdateDungeonDto): DungeonDto {
    const existing = this.requireDungeon(id);
    const next: DungeonRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      sort: dto.sort ?? existing.sort,
      enabled: dto.enabled === undefined ? existing.enabled : dto.enabled ? 1 : 0,
      mode: dto.mode ?? existing.mode,
      map_id: dto.mapId ?? existing.map_id,
      entry_x: dto.entryX === undefined ? existing.entry_x : dto.entryX,
      entry_y: dto.entryY === undefined ? existing.entry_y : dto.entryY,
      origin_map_id: dto.originMapId ?? existing.origin_map_id,
      ttl_ms: dto.ttlMs ?? existing.ttl_ms,
      min_level: dto.minLevel ?? existing.min_level,
      daily_limit: dto.dailyLimit ?? existing.daily_limit,
      min_players: dto.minPlayers ?? existing.min_players,
      max_players: dto.maxPlayers ?? existing.max_players,
      clear_conditions:
        dto.clearConditions === undefined ? existing.clear_conditions : serializeDungeonConditions(dto.clearConditions),
      clear_rewards:
        dto.clearRewards === undefined ? existing.clear_rewards : serializeDungeonRewards(dto.clearRewards),
      updated_at: Date.now(),
    };
    this.validateDungeonRow(next);
    this.dungeons.update(next);
    return DungeonDto.from(this.requireDungeon(id));
  }

  /**
   * 删除副本定义
   *
   * 还有没打完的场次时拒删（409）：那些场次的行还指着这个 `dungeon_id`，
   * 删掉后通关结算读不到配置。先收场或下架，再删。
   */
  removeDungeon(id: string): RemoveDungeonResultDto {
    this.requireDungeon(id);
    const open = this.mapInstancesRepo.countOpenByDungeon(id);
    if (open > 0) {
      throw BizException.conflict(
        BizCode.DUNGEON_IN_USE,
        `副本 ${id} 还有 ${open} 场没打完/没结束，请先收场或下架，再删除`,
      );
    }
    const { changes } = this.dungeons.remove(id);
    return { id, removed: changes };
  }

  /** 取一行（不存在 → 404） */
  private requireDungeon(id: string): DungeonRow {
    const row = this.dungeons.findById(id);
    if (!row) throw BizException.notFound(BizCode.DUNGEON_NOT_FOUND, `副本 ${id} 不存在`);
    return row;
  }

  /**
   * 副本定义的整体规范化 + 校验（建 / 改共用一份）
   *
   * 单人副本人数强制 1 / 1（不信任运营填 2~6）；组队副本校验 `min ≤ max`。
   * `clear_conditions` / `clear_rewards` 读的是已序列化的 JSON（建 / 改都先序列化再进来）。
   */
  private validateDungeonRow(row: DungeonRow): void {
    const map = this.mapsRepo.getById(row.map_id);
    if (!map) {
      throw BizException.conflict(BizCode.DUNGEON_CONFIG_INVALID, `底图 ${row.map_id} 不存在`);
    }
    if (map.type !== MapType.DUNGEON) {
      throw BizException.conflict(
        BizCode.DUNGEON_CONFIG_INVALID,
        `底图 ${row.map_id}（${map.label}）不是副本地图 —— 副本底图只能选地图类型为「副本地图」的图`,
      );
    }
    if (row.origin_map_id) {
      const origin = this.mapsRepo.getById(row.origin_map_id);
      if (!origin) {
        throw BizException.conflict(BizCode.DUNGEON_CONFIG_INVALID, `散场回图 ${row.origin_map_id} 不存在`);
      }
      if (origin.type === MapType.DUNGEON) {
        throw BizException.conflict(
          BizCode.DUNGEON_CONFIG_INVALID,
          `散场回图 ${row.origin_map_id}（${origin.label}）是副本地图 —— 散场要回普通地图，不能回副本地图`,
        );
      }
    }
    if (row.mode === DungeonMode.SOLO) {
      row.min_players = 1;
      row.max_players = 1;
    } else if (row.mode === DungeonMode.PARTY) {
      if (row.min_players < 1 || row.max_players > DUNGEON_LIMITS.players.max || row.min_players > row.max_players) {
        throw BizException.conflict(
          BizCode.DUNGEON_CONFIG_INVALID,
          `组队副本人数不合法：最少 ${row.min_players} / 最多 ${row.max_players}（要求 1 ≤ 最少 ≤ 最多 ≤ ${DUNGEON_LIMITS.players.max}）`,
        );
      }
    } else {
      throw BizException.conflict(BizCode.DUNGEON_CONFIG_INVALID, `副本模式只能是 solo / party（拿到 ${row.mode}）`);
    }
    // 底图不强制有刷怪区：空图就是空本（不拦运营的自由）；怪物 / 刷怪区全读这张副本地图自己的配置
    const conditions = this.parseConditionsOrThrow(row.id, row.clear_conditions);
    if (conditions.length < 1 || conditions.length > DUNGEON_LIMITS.conditionsMax) {
      throw BizException.conflict(
        BizCode.DUNGEON_CONFIG_INVALID,
        `通关要求需要 1~${DUNGEON_LIMITS.conditionsMax} 条（当前 ${conditions.length} 条）`,
      );
    }
    for (const condition of conditions) {
      if (!condition || condition.type !== "clear_all") {
        throw BizException.conflict(
          BizCode.DUNGEON_CONFIG_INVALID,
          `通关要求只支持 clear_all（清光全场），拿到 ${condition && condition.type}`,
        );
      }
    }
    const rewards = this.parseRewardsOrThrow(row.clear_rewards);
    for (const item of rewards.items) {
      if (!item.goodId || !itemExists(item.goodId)) {
        throw BizException.conflict(BizCode.DUNGEON_CONFIG_INVALID, `通关奖励里的物品 ${item.goodId} 不存在`);
      }
    }
  }

  private parseConditionsOrThrow(id: string, raw: string): DungeonCondition[] {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("not array");
      return parsed as DungeonCondition[];
    } catch {
      throw BizException.conflict(BizCode.DUNGEON_CONFIG_INVALID, `副本 ${id} 的通关要求不是合法的 JSON 数组`);
    }
  }

  private parseRewardsOrThrow(raw: string): DungeonRewards {
    try {
      const parsed = JSON.parse(raw) as Partial<DungeonRewards> | null;
      return {
        bindGold: Math.max(0, Math.floor(Number(parsed?.bindGold) || 0)),
        exp: Math.max(0, Math.floor(Number(parsed?.exp) || 0)),
        items: Array.isArray(parsed?.items) ? parsed!.items : [],
      };
    } catch {
      throw BizException.conflict(BizCode.DUNGEON_CONFIG_INVALID, "通关奖励不是合法的 JSON 对象");
    }
  }

  /** 取一行（不存在 → 404 / 50156） */
  private requireReturnStone(id: string): ReturnStoneRow {
    const row = this.returnStones.findByKey(id);
    if (!row) {
      throw BizException.notFound(BizCode.RETURN_STONE_NOT_FOUND, `回城石 ${id} 不存在`);
    }
    return row;
  }

  /**
   * 目标图必须是**存在的安全地图**
   *
   * 只读 `maps` 一行，不引 `MapService`（那个模块 import 本模块的 DTO / 服务，
   * 反向引会成环）。「图不存在」与「不是安全地图」分开说 —— 前者是填错 id，
   * 后者是选错图，运营要改的地方不一样。
   */
  private requireSafeTargetMap(mapId: string): MapRow {
    const id = String(mapId ?? "").trim();
    const row = id ? this.mapsRepo.getById(id) : null;
    if (!row) {
      throw BizException.conflict(BizCode.RETURN_STONE_TARGET_INVALID, `目标地图 ${id || "(空)"} 不存在`);
    }
    if (row.type !== MapType.NORMAL) {
      throw BizException.conflict(
        BizCode.RETURN_STONE_TARGET_INVALID,
        `目标地图 ${id}（${row.label}）不是安全地图 —— 回城石只能回城，不能当任意传送用`,
      );
    }
    return row;
  }

  // —— 怪物基础数据（#258：key 清单固定只改数值与名称；世界播种 / 伤害结算直读本表）——

  listMonsters(query: MonsterQueryDto): PageResult<MonsterDto> {
    const options: MonsterListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      tier: query.tier,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.monstersRepo.list(options);
    const total = this.monstersRepo.count(options);
    return { list: rows.map(MonsterDto.from), total, page: options.page, size: options.size };
  }

  /**
   * 管理端怪物列表（= 基础数据 + 掉落摘要 + 表现参数）
   *
   * 后两段只补这一页的行：各自的 `listByKeys` 一次 IN 查完再按 key 对齐，
   * 不要逐只 `findByKey`（一页 20 次单查 × 两张表）。玩家侧快照走 `listMonsters`，不带这两段。
   */
  listAdminMonsters(query: MonsterQueryDto): PageResult<AdminMonsterDto> {
    const page = this.listMonsters(query);
    const keys = page.list.map((item) => item.id);
    const drops = new Map(this.monsterDropsRepo.listByKeys(keys).map((row) => [row.monster_key, row]));
    const presentations = new Map(this.monsterPresentations.listByKeys(keys).map((row) => [row.id, row]));
    return {
      ...page,
      list: page.list.map((item) => AdminMonsterDto.withDrop(item, drops.get(item.id), presentations.get(item.id))),
    };
  }

  // —— 怪物素材清单（#1542：外观目录 / 图标从扫盘清单里选，key 不再代表文件夹名）——

  /**
   * monster 资源根（`MONSTER_RESOURCES_DIR` > `EQUIPMENT_APPEARANCE_RES_DIR` > 本地缺省）
   *
   * 与地图 TMX（`TmxSourceService`）、传送动画、装备外观同一口径：compose 把
   * `game/resources` 挂进容器，本地缺省取隔壁 `client/assets/resources`。
   * `MONSTER_RESOURCES_DIR` 是给 e2e / 特殊部署的单独覆盖口（指向只含 monster/ 的临时目录）。
   */
  private monsterResourceRoot(): string {
    const configured =
      process.env.MONSTER_RESOURCES_DIR?.trim() || process.env.EQUIPMENT_APPEARANCE_RES_DIR?.trim();
    const base = configured || path.resolve(process.cwd(), "..", "client", "assets", "resources");
    return path.join(base, "monster");
  }

  /**
   * 怪物素材清单（#1542）：`monster/out/` 下的目录 + `monster/icon/` 下的 png
   *
   * 每次**现扫现读** —— 目录由部署侧放置，起服后再放进去的素材也要立刻可选
   * （与地图 `listTmx` 同一条理由）。清单里带 `usedBy`：换皮怪共用同一素材目录是允许的，
   * 但要让运营看得见「这个目录已经被 3 号怪用着」，否则改一处会同时改两只怪的观感。
   *
   * `out/` 读不到 → 400（多半是挂载配错，与地图扫盘同口径）；`icon/` 读不到只是返回空数组
   * ——图标是后台识别图，缺了不影响建怪（列表会显示占位图）。
   */
  listMonsterResources(): MonsterResourcesDto {
    const root = this.monsterResourceRoot();
    const outRoot = path.join(root, "out");

    let outEntries: fs.Dirent[];
    try {
      outEntries = fs.readdirSync(outRoot, { withFileTypes: true });
    } catch {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `怪物外观资源目录读不到：${outRoot} —— 用环境变量 MONSTER_RESOURCES_DIR（或 EQUIPMENT_APPEARANCE_RES_DIR）` +
          `把它指到带 monster/ 子目录的资源根（本地开发缺省就是 ../client/assets/resources；线上由 compose 把 game/resources 挂进容器）`,
      );
    }

    // 谁在用：从表现表反查（`monster/out/1` 与 `monster/out/1/` 都按最后一段对齐）
    const dirUsers = new Map<string, string[]>();
    const iconUsers = new Map<string, string[]>();
    for (const row of this.monsterPresentations.listAll()) {
      const dir = resourceTail(row.out);
      if (dir) pushToUsers(dirUsers, dir, row.id);
      const icon = resourceTail(row.icon);
      if (icon) pushToUsers(iconUsers, icon, row.id);
    }

    const outDirs: MonsterResourceDirDto[] = [];
    for (const entry of outEntries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = entry.name;
      const actions: string[] = [];
      let standReady = false;
      try {
        for (const child of fs.readdirSync(path.join(outRoot, dir), { withFileTypes: true })) {
          if (!child.isDirectory()) continue;
          actions.push(child.name);
          if (child.name === "stand" && fs.existsSync(path.join(outRoot, dir, "stand", "stand.plist"))) {
            standReady = true;
          }
        }
      } catch {
        // 单个目录读不到（权限 / 扫描期被移走）不该让整份清单报废 —— 照实列出来，动作清单为空
      }
      actions.sort();
      const item = new MonsterResourceDirDto();
      item.dir = dir;
      item.actions = actions;
      item.standReady = standReady;
      // 顺手量一次几何（#1556）：下拉里选之前就能看见身体多大，量不出来也能当场看出原因。
      // 这里量到的值与真正保存时算的是同一个函数 —— 不会出现「清单说 42×63，存进去是别的」
      const measured = measureMonsterGeometry(outRoot, dir);
      item.geometry = measured.note ? null : measured.geometry;
      item.geometryNote = measured.note;
      item.usedBy = (dirUsers.get(dir) ?? []).slice().sort(compareMonsterKeys);
      outDirs.push(item);
    }
    outDirs.sort((a, b) => a.dir.localeCompare(b.dir, "en", { numeric: true }));

    const icons: MonsterIconItemDto[] = [];
    try {
      for (const entry of fs.readdirSync(path.join(root, "icon"), { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".png")) continue;
        const name = entry.name.slice(0, -".png".length);
        const item = new MonsterIconItemDto();
        item.name = name;
        item.usedBy = (iconUsers.get(name) ?? []).slice().sort(compareMonsterKeys);
        icons.push(item);
      }
    } catch {
      this.logger.warn(`怪物图标目录读不到：${path.join(root, "icon")} —— 清单只返回外观目录`);
    }
    icons.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));

    return { root, outDirs, icons };
  }

  /**
   * 解析这次要写进表现行的资源路径（#1542）
   *
   * - `resourceDir` 给了 → 必须**逐字命中**扫盘清单（清单是一级目录名，`../` 与绝对路径天然过不去）；
   *   `icon` 没给就跟随新目录同名。**同时重算几何**（#1556）。
   * - 只给 `icon` → 只换图标，目录沿用现值；**几何不动**（图标与图集几何无关）。
   * - 两个都没给 → null，调用方跳过资源写入。
   *
   * 几何语义（#1556 取代 #1542 的「换目录清零」）：**提交了目录就重算**，与目录是否变化无关。
   * 换目录是「量新素材」，目录没变而再次提交是「素材返工后点重算几何」—— 同一个动作，
   * 不需要两种语义。量不出来（缺 stand.plist / 缺基准帧）写 0 而不是保留旧值：旧值属于
   * 另一套素材，留着就是错的碰撞盒。只换图标时才真的不碰几何。
   */
  private resolveMonsterResource(
    input: { resourceDir?: string; icon?: string },
    current: MonsterPresentationRow | null,
  ): { icon: string; out: string; geometry: MonsterGeometry | null } | null {
    const dirRaw = (input.resourceDir ?? "").trim();
    const iconRaw = (input.icon ?? "").trim();
    if (!dirRaw && !iconRaw) return null;

    const currentDir = resourceTail(current?.out ?? "");
    const currentIcon = resourceTail(current?.icon ?? "");

    // 清单按需现扫（只改图标时也要扫：图标必须真实存在）
    let resources: MonsterResourcesDto | null = null;
    const loadResources = () => (resources ??= this.listMonsterResources());

    let dir = currentDir;
    /** 只有「提交了目录」才有值；null = 本次不动几何（只换图标） */
    let geometry: MonsterGeometry | null = null;
    if (dirRaw) {
      if (dirRaw.length > MONSTER_RESOURCE_DIR_MAX) {
        throw new BizException(BizCode.PARAM_INVALID, `素材目录名不能超过 ${MONSTER_RESOURCE_DIR_MAX} 个字符`);
      }
      const list = loadResources().outDirs;
      const hit = list.find((item) => item.dir === dirRaw);
      if (!hit) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `monster/out/ 下没有素材目录「${dirRaw}」—— 只能选资源清单（GET /admin/monsters/resources）里列出的目录：` +
            (list.length ? list.map((item) => item.dir).join(" / ") : "（一个都没有，先把素材放进资源根的 monster/out/）"),
        );
      }
      dir = hit.dir;
      // 清单里已经量过了（同一个函数），直接用 —— 不重复读一遍 plist
      geometry = hit.geometry ?? { width: 0, height: 0, offsetX: 0, offsetY: 0 };
    }
    if (!dir) {
      throw new BizException(BizCode.PARAM_INVALID, "这只怪还没有外观素材目录 —— 先选一个目录，再单独改图标");
    }

    let icon: string;
    if (iconRaw) {
      if (iconRaw.length > MONSTER_RESOURCE_DIR_MAX) {
        throw new BizException(BizCode.PARAM_INVALID, `图标名不能超过 ${MONSTER_RESOURCE_DIR_MAX} 个字符`);
      }
      const iconsList = loadResources().icons;
      const hit = iconsList.find((item) => item.name === iconRaw);
      if (!hit) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `monster/icon/ 下没有图标「${iconRaw}.png」—— 只能选清单里列出的图标：` +
            (iconsList.length ? iconsList.map((item) => item.name).join(" / ") : "（一个都没有，先把 png 放进资源根的 monster/icon/）"),
        );
      }
      icon = hit.name;
    } else {
      // 换了目录 → 图标跟随同名（美术习惯是目录与图标同名）；只改图标模式不会走到这里
      icon = dirRaw ? dir : currentIcon || dir;
    }

    return {
      icon: `monster/icon/${icon}`,
      out: `monster/out/${dir}`,
      geometry,
    };
  }

  /**
   * 改怪物 → 回管理端视图（PATCH 的响应要与管理端列表同形，
   * 否则「刚改完那行」和「刷新后那行」长得不一样）
   */
  updateMonsterAdmin(id: string, dto: UpdateMonsterDto): AdminMonsterDto {
    const saved = this.updateMonster(id, dto);
    return AdminMonsterDto.withDrop(saved, this.monsterDropsRepo.findByKey(id), this.monsterPresentations.getById(id) ?? undefined);
  }

  /**
   * 编辑怪物（基础数值 + 定位 + 行为参数，#751）
   *
   * 两段分别落在 `monsters` 与 `monster_presentation`：服务端权威 AI 与伤害结算直读库，
   * 所以数值改完**即时生效**；行为参数走 AI 的 1 秒 TTL，最迟 1 秒生效；
   * 客户端表现要重进地图重拉快照。
   *
   * **校验全部放在写之前**：`presentation` 缺行、`speedRate` 键非法都在这里就抛，
   * 不会出现「基础数值写进去了、行为参数报错」这种半截提交。
   */
  updateMonster(id: string, dto: UpdateMonsterDto): MonsterDto {
    const existing = this.requireMonster(id);
    const attributes = dto.attributes ?? monsterAttributesFromRow(existing);
    assertMonsterAttributeRanges(attributes);

    // 行为参数：先取现值（缺行直接 404）+ 校验，再动手写
    const currentPresentation = dto.presentation ? this.requireMonsterPresentation(id) : null;
    if (dto.presentation?.speedRate) assertMonsterSpeedRate(dto.presentation.speedRate);
    // 资源段（#1542）：换素材目录 / 图标。与行为参数一样先校验后写 ——
    // 目录不在清单里就直接 400，不会出现「数值改好了、目录报错」的半截提交
    const resource =
      dto.presentation && currentPresentation ? this.resolveMonsterResource(dto.presentation, currentPresentation) : null;

    const next: MonsterRow = {
      ...existing,
      label: dto.label ?? existing.label,
      tier: dto.tier ?? existing.tier,
      level: dto.level ?? existing.level,
      max_hp: dto.maxHp ?? existing.max_hp,
      ...monsterAttributeColumns(attributes),
      training_dummy: dto.trainingDummy === undefined ? existing.training_dummy : dto.trainingDummy ? 1 : 0,
      updated_at: Date.now(),
    };
    this.monstersRepo.update(next);

    if (dto.presentation && currentPresentation) {
      const now = Date.now();
      const outChanged = resource !== null && resource.out !== currentPresentation.out;
      // 换目录前先查目标目录已有的对齐（换完 out 再查就会命中自己了）
      const targetAppearance = outChanged && resource ? this.monsterPresentations.findByOut(resource.out) : null;
      this.monsterPresentations.updateBehavior(
        mergeMonsterBehavior(currentPresentation, dto.presentation),
      );
      if (resource) {
        this.monsterPresentations.updateResource(
          { id, icon: resource.icon, out: resource.out, updated_at: now },
          resource.geometry,
        );
      }
      // 换目录：继承目标目录的对齐；目标目录还没有别的怪时保留本怪现值作为新目录起点
      if (outChanged && targetAppearance) {
        this.monsterPresentations.updateAppearance({
          id,
          select_width: targetAppearance.select_width,
          select_height: targetAppearance.select_height,
          select_sizes: targetAppearance.select_sizes,
          scale_x: targetAppearance.scale_x,
          scale_y: targetAppearance.scale_y,
          positions: targetAppearance.positions,
          updated_at: now,
        });
      }
      // #2400：对齐属于模型目录，不属于怪物 id —— 改一次同步写同 out 的所有怪
      const hasAppearancePatch =
        dto.presentation.selectSize !== undefined ||
        dto.presentation.selectSizes !== undefined ||
        dto.presentation.scaleX !== undefined ||
        dto.presentation.scaleY !== undefined ||
        dto.presentation.positions !== undefined;
      if (hasAppearancePatch) {
        const base = outChanged ? (targetAppearance ?? currentPresentation) : currentPresentation;
        this.monsterPresentations.updateAppearanceByOut(
          resource?.out ?? currentPresentation.out,
          mergeMonsterAppearance(base, dto.presentation),
          now,
        );
      }
    }
    return MonsterDto.from(this.requireMonster(id));
  }

  // —— 怪物的新建 / 删除（#1522）——

  /**
   * 运营新建怪物：key 自动续号，同时补一条表现行
   *
   * 为什么表现行必须一起建：`gen-monster-config.cjs` 是**按 `monster_presentation` 的行
   * 遍历量图集**的 —— 只建数值行的话，这只怪永远量不到几何（地图上身体尺寸 0、点不中）。
   * 资源路径取运营选中的素材目录（#1542，`monster/out/<目录>` / `monster/icon/<名>`，
   * **目录名不必等于 key**），几何四列留 0 等生成器实测，行为列给出厂默认。
   *
   * 算号与两条插入在同一个事务里（可重入透传在仓储）—— SQLite 单写者，包住就不会撞主键。
   * 素材目录校验（扫盘 + 命中清单）刻意放在事务**外**：磁盘 IO 不该占着写锁。
   */
  createMonsterAdmin(dto: CreateMonsterDto): AdminMonsterDto {
    const label = dto.label.trim();
    if (!label) {
      throw new BizException(BizCode.PARAM_INVALID, "怪物名称不能为空");
    }
    // 兜底：DTO 已用 @IsDefined 拦「没传」，这里防内部调用绕过校验时拿 undefined 解属性
    if (!dto.attributes) {
      throw new BizException(BizCode.PARAM_INVALID, "六项攻防区间必填");
    }
    assertMonsterAttributeRanges(dto.attributes);
    const tier = dto.tier ?? "normal";

    // 素材目录必填（#1542）：校验全部在事务外做完 —— 扫盘是磁盘 IO，不该占着写锁
    const resourceDir = (dto.resourceDir ?? "").trim();
    if (!resourceDir) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        "素材目录必填 —— 从 GET /admin/monsters/resources 的 outDirs 里选一个（目录名不必等于 key）",
      );
    }
    const resource = this.resolveMonsterResource({ resourceDir, icon: dto.icon }, null);
    if (!resource) {
      // 上面已确认 resourceDir 非空，走到这里只可能是内部调用把字段清空了
      throw new BizException(BizCode.PARAM_INVALID, "素材目录必填");
    }

    const id = this.monstersRepo.transaction(() => {
      const nextId = newUuid();
      const now = Date.now();
      this.monstersRepo.insert({
        id: nextId,
        label,
        tier,
        level: dto.level ?? 1,
        max_hp: dto.maxHp,
        ...monsterAttributeColumns(dto.attributes),
        training_dummy: dto.trainingDummy ? 1 : 0,
        updated_at: now,
      });
      // 几何是选目录时顺手量到的（#1556）—— 建完就是能用的怪，不再需要事后跑生成器。
      // 量不出来时这里拿到的是全 0（素材缺 stand.plist，允许先建后补素材）
      const geometry = resource.geometry ?? { width: 0, height: 0, offsetX: 0, offsetY: 0 };
      // #2400：对齐跟随模型目录，同目录已有怪就直接继承它调好的对齐，别回退到默认
      const alignSource = this.monsterPresentations.findByOut(resource.out);
      this.monsterPresentations.insert({
        id: nextId,
        // 资源路径 = 运营选中的素材目录（#1542），**不按 key 推导**：素材目录名是美术给的，
        // key 是这里续号分配的，两者没有必然关系
        icon: resource.icon,
        out: resource.out,
        out_offset_x: geometry.offsetX,
        out_offset_y: geometry.offsetY,
        content_width: geometry.width,
        content_height: geometry.height,
        select_width: alignSource?.select_width ?? geometry.width,
        select_height: alignSource?.select_height ?? geometry.height,
        select_sizes: alignSource?.select_sizes ?? "[]",
        scale_x: alignSource?.scale_x ?? 1,
        scale_y: alignSource?.scale_y ?? 1,
        positions: alignSource?.positions ?? zeroMonsterPositions(),
        move_speed: MONSTER_DEFAULT_MOVE_SPEED,
        aggressive: tier === "boss" ? 1 : 0,
        detect_range: MONSTER_DEFAULT_DETECT_RANGE,
        speed_rate: "{}",
        updated_at: now,
      });
      return nextId;
    });

    return AdminMonsterDto.withDrop(
      MonsterDto.from(this.requireMonster(id)),
      // 掉落行不自动建：没有行 = 走兜底掉落，与出厂语义一致
      undefined,
      this.monsterPresentations.getById(id) ?? undefined,
    );
  }

  /**
   * 运营删除怪物：外部引用在就 409，附属数据连带清
   *
   * 引用与附属的分界：
   * - **外部引用**（刷怪区 / 击杀任务）→ 拒绝。这些地方存着这只怪的 key，
   *   删了配置它们就指向不存在的怪：世界播种捞不到数值、任务永远打不满。
   * - **附属数据**（掉落行 / 技能挂载 / 表现行）→ 连带删。它们与怪物一一对应，
   *   留下就是孤儿行（生成器的双向对账会直接报「有资源没数值」）。
   *
   * **为什么不查世界实例**（`world_monsters`）：它是分区运行时投影，配置域跨区读它违反
   * `audit-zone-scope`（读世界表必须带 zone_id）；而结算侧对「实例在、配置没了」是安全失败
   * （`unknown_target`），不会崩。运营的正确顺序是先清刷怪区（上一条会拦），删完刷怪区不再
   * 播种，场上残留实例随重载 / 重启消失 —— 比在这里跨区扫一遍更符合域边界。
   *
   * 不碰玩家存档（击杀记录 / 掉落历史里存的是当时的快照，与配置行无关）。
   */
  removeMonsterAdmin(id: string): AdminMonsterDto {
    const existing = this.requireMonster(id);
    const areas = this.mapSpawnAreasRepo.countByMonster(id);
    const quests = this.questsRepo.countByKillTarget(id);
    if (areas > 0 || quests > 0) {
      const refs = [areas > 0 ? `${areas} 个刷怪区` : "", quests > 0 ? `${quests} 个击杀任务` : ""]
        .filter(Boolean)
        .join("、");
      throw BizException.conflict(
        BizCode.MONSTER_IN_USE,
        `怪物「${id} · ${existing.label}」还被 ${refs}引用，先清引用再删`,
      );
    }

    const dropRow = this.monsterDropsRepo.findByKey(id);
    const presentationRow = this.monsterPresentations.getById(id) ?? undefined;
    this.monstersRepo.transaction(() => {
      this.monsterSkillsRepo.replaceForMonster(id, []);
      this.monsterDropsRepo.remove(id);
      this.monsterPresentations.remove(id);
      this.monstersRepo.remove(id);
    });
    return AdminMonsterDto.withDrop(MonsterDto.from(existing), dropRow, presentationRow);
  }

  // —— NPC 基础数据（#258：id 清单固定只改名称与对话；外观资源是表现层不进服务端）——

  listNpcs(query: NpcQueryDto): PageResult<NpcDto> {
    const options: NpcListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.npcsRepo.list(options);
    const total = this.npcsRepo.count(options);
    return { list: rows.map(NpcDto.from), total, page: options.page, size: options.size };
  }

  /**
   * 运营新建 NPC（#1379）：id 由服务端生成 UUID（全站统一口径，不用手填）。
   *
   * 点击功能（#1454）可在建号时就配，缺省空串 = 默认对话；不互斥，不查别的 NPC。
   * 不 touchRuntime：NPC 是快照下发的数据表，不在结算层覆盖层里。
   */
  createNpc(dto: CreateNpcDto): NpcDto {
    const id = newUuid();
    const feature = dto.feature ?? "";
    const dungeonId = feature === "openDungeon" ? (dto.dungeonId ?? "") : "";
    this.assertNpcDungeonBinding(feature, dungeonId);
    const row: NpcRow = {
      id,
      label: dto.label.trim(),
      dialog: dto.dialog ?? "",
      src: dto.src ?? "",
      scale_x: dto.scaleX ?? 1,
      scale_y: dto.scaleY ?? 1,
      pos_x: dto.posX ?? 0,
      pos_y: dto.posY ?? 0,
      feature,
      dungeon_id: dungeonId,
      updated_at: Date.now(),
    };
    this.npcsRepo.insert(row);
    return NpcDto.from(this.npcsRepo.findByKey(id)!);
  }

  /** openDungeon 必须配一个库里存在的副本定义；其余功能的 dungeon_id 一律清空，不留脏绑定 */
  private assertNpcDungeonBinding(feature: string, dungeonId: string): void {
    if (feature !== "openDungeon") return;
    if (!dungeonId.trim()) {
      throw new BizException(BizCode.PARAM_INVALID, "点击功能为「打开副本」时必须同时选择一个副本");
    }
    if (!this.dungeons.findById(dungeonId)) {
      throw BizException.notFound(BizCode.DUNGEON_NOT_FOUND, `副本 ${dungeonId} 不存在`);
    }
  }

  /**
   * 运营删除 NPC（#1379）：只删行，**不连带清引用** ——
   * 地图点位（map_npcs）或任务（quests.npc_id）还指着它就直接 409，让运营先去对应页删干净，
   * 避免客户端出现「点位在、名字退回 id」或「任务无处可交」的幽灵状态。
   * 不碰玩家存档（任务进度里的 questId 与目标 NPC 是两回事）。
   */
  removeNpc(id: string): NpcDto {
    const existing = this.requireNpc(id);
    const points = this.mapNpcPointsRepo.countByNpc(id);
    const quests = this.questsRepo.countByNpc(id);
    if (points > 0 || quests > 0) {
      throw BizException.conflict(
        BizCode.NPC_IN_USE,
        `NPC「${id}」还被 ${points} 个地图点位、${quests} 个任务引用，先删引用再删`,
      );
    }
    this.npcsRepo.remove(id);
    return NpcDto.from(existing);
  }

  updateNpc(id: string, dto: UpdateNpcDto): NpcDto {
    const existing = this.requireNpc(id);
    const feature = dto.feature ?? existing.feature;
    const dungeonId = feature === "openDungeon" ? (dto.dungeonId ?? existing.dungeon_id ?? "") : "";
    this.assertNpcDungeonBinding(feature, dungeonId);
    const next: NpcRow = {
      ...existing,
      label: dto.label ?? existing.label,
      dialog: dto.dialog ?? existing.dialog,
      // #603 第七域：外观也归管理端（客户端不再存一份），改完下次进游戏由快照重建
      src: dto.src ?? existing.src,
      scale_x: dto.scaleX ?? existing.scale_x,
      scale_y: dto.scaleY ?? existing.scale_y,
      pos_x: dto.posX ?? existing.pos_x,
      pos_y: dto.posY ?? existing.pos_y,
      // 点击功能（#1454）：不传则不改；空串 = 默认对话
      feature,
      dungeon_id: dungeonId,
      updated_at: Date.now(),
    };
    this.npcsRepo.update(next);
    return NpcDto.from(this.requireNpc(id));
  }

  // —— 时装配置（#257：id 清单固定只改文案 / 价格 / 渠道 / 属性；资源路径是表现层不改）——

  listFashions(query: FashionQueryDto): PageResult<FashionDto> {
    const options: FashionListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      channel: query.acquireChannel,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.fashionsRepo.list(options);
    const total = this.fashionsRepo.count(options);
    return { list: rows.map(FashionDto.from), total, page: options.page, size: options.size };
  }

  updateFashion(id: string, dto: UpdateFashionDto): FashionDto {
    const existing = this.requireFashion(id);
    const attributes = dto.attributes ?? attributesFromRow(existing);
    assertAttributeRanges(attributes);
    const next: FashionRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      sell_price: dto.sellPrice ?? existing.sell_price,
      acquire_channel: dto.acquireChannel ?? existing.acquire_channel,
      // #641：资源路径也开放（管理端图片选择器选出来的就是这三个值）
      icon: dto.icon ?? existing.icon,
      in_res: dto.inRes ?? existing.in_res,
      out_res: dto.outRes ?? existing.out_res,
      sort: dto.sort ?? existing.sort,
      ...attributeColumns(attributes),
      updated_at: Date.now(),
    };
    this.fashionsRepo.update(next);
    return FashionDto.from(this.requireFashion(id));
  }

  // —— 技能（#367：角色与怪物同表，owner 区分；只有 list / update）——

  listSkills(query: SkillQueryDto): PageResult<SkillDto> {
    const options: SkillListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      owner: query.owner,
      keyword: query.keyword,
      category: query.category,
      occupation: query.occupation,
      behavior: query.behavior,
      targetType: query.targetType,
      canAuto: query.canAuto === undefined ? undefined : query.canAuto === "1",
      basicAttack: query.basic === undefined ? undefined : query.basic === "1",
      hasStatus: query.hasStatus === undefined ? undefined : query.hasStatus === "1",
      hasEffect: query.hasEffect === undefined ? undefined : query.hasEffect === "1",
      minLevelReq: query.minLevelReq,
      maxLevelReq: query.maxLevelReq,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.skillsRepo.list(options);
    const total = this.skillsRepo.count(options);
    // 槽位展开（#1656）：一次读全表建 Map，避免每条技能五次点查。
    // 客户端拿到的是**完整记录**（含 8 方向偏移），所以配置快照里技能自带特效定义
    const effectsById = this.effectsMap();
    return { list: rows.map((row) => SkillDto.from(row, effectsById)), total, page: options.page, size: options.size };
  }

  updateSkill(id: string, dto: UpdateSkillDto): SkillDto {
    const existing = this.requireSkill(id);
    const next: SkillRow = { ...existing };
    if (dto.label !== undefined) next.label = dto.label;
    if (dto.icon !== undefined) next.icon = dto.icon;
    // 基础攻击技能（#1743）：勾上 / 取消。勾上之后的字段锁定在下面统一归一 ——
    // 这里只落标记本身，归一放在所有字段赋值之后，免得「后来加的字段」绕过它
    if (dto.isBasicAttack !== undefined) next.is_basic_attack = dto.isBasicAttack ? 1 : 0;
    if (dto.category !== undefined) next.category = dto.category;
    if (dto.targetType !== undefined) next.target_type = dto.targetType;
    if (dto.behavior !== undefined) next.behavior = dto.behavior;
    if (dto.action !== undefined) next.action = dto.action;
    // 动作伴随特效（#1742）：0 = 取消配置（只播动作）；非 0 时记录必须存在。
    // 状态特效不在这里（#1670 / #1685）：身上那一层是 statuses.effect_id 指向的记录 id
    if (dto.effectId !== undefined) next.effect_id = this.effectValue(dto.effectId);
    // 目标伴随特效（#1752）：与上一行同一套存在性校验，0 = 取消配置。
    // 「自身技能不能配」那道约束在 assertSkillTargetEffect（跨字段，跟 targetType 一起判）
    if (dto.targetEffectId !== undefined) next.target_effect_id = this.effectValue(dto.targetEffectId);
    // 释放音效（#1767）：空串 = 不播；路径合法性走 audioPathProblem（与音效配置同一条判据）
    if (dto.castAudio !== undefined) next.cast_audio = this.skillCastAudioValue(dto.castAudio);
    // 按等级冷却与蓝耗（#1674 / #1684）：整份替换；传空数组 = 0（不限制 / 不消耗），不是「不改」
    if (dto.cooldowns !== undefined) next.cooldowns = serializeCooldowns(dto.cooldowns);
    if (dto.mpCosts !== undefined) next.mp_costs = serializeMpCosts(dto.mpCosts);
    // 按等级动作速度（#2389）：整份替换；空数组 = 全部继承角色基础倍率（不是「不改」）
    if (dto.actionSpeeds !== undefined) next.action_speeds = serializeActionSpeeds(dto.actionSpeeds);
    // 按等级升级等级条件（2026-12-26）：整份替换；空数组 = 全部不限
    if (dto.upgradeLevelReqs !== undefined) next.upgrade_level_reqs = serializeUpgradeLevelReqs(dto.upgradeLevelReqs);
    if (dto.distance !== undefined) next.distance = dto.distance;
    // #2216：伤害半径 / 命中上限与施法距离分开存；0 = 沿用旧口径（结算侧判回退）
    if (dto.aoeRadius !== undefined) next.aoe_radius = dto.aoeRadius;
    if (dto.maxTargets !== undefined) next.max_targets = dto.maxTargets;
    if (dto.levelReq !== undefined) next.level_req = dto.levelReq;
    if (dto.description !== undefined) next.description = dto.description;
    if (dto.damageCoefficients !== undefined) {
      next.damage_coefficients = JSON.stringify(
        dto.damageCoefficients.map((entry) => ({ baseType: entry.baseType, baseTypeRate: entry.baseTypeRate })),
      );
    }
    if (dto.statusId !== undefined) next.status_id = dto.statusId;
    if (dto.requireTarget !== undefined) next.require_target = dto.requireTarget ? 1 : 0;
    if (dto.canAuto !== undefined) next.can_auto = dto.canAuto ? 1 : 0;
    if (dto.autoBorderKey !== undefined) next.auto_border_key = dto.autoBorderKey.trim();
    // #603 第十一域：职业归属与击退距离也可改（前者决定技能栏归谁，后者只对单体技能生效）
    if (dto.occupation !== undefined) next.occupation = dto.occupation;
    if (dto.pushDistance !== undefined) next.push_distance = dto.pushDistance;
    if (dto.pushChance !== undefined) next.push_chance = dto.pushChance;
    // #826：暴击与破防。三个都只影响「这一发怎么算伤害」，不参与跨字段校验
    if (dto.critRate !== undefined) next.crit_rate = dto.critRate;
    if (dto.critDamage !== undefined) next.crit_damage = dto.critDamage;
    if (dto.defIgnore !== undefined) next.def_ignore = dto.defIgnore;
    // #826 第三批：两段连击与拉人。同样只影响「这一发怎么结算」，不参与跨字段校验
    if (dto.secondHitRatio !== undefined) next.second_hit_ratio = dto.secondHitRatio;
    if (dto.pullDistance !== undefined) next.pull_distance = dto.pullDistance;
    // 跨字段约束放在写库之前：状态必须真实存在、主动技能得能打出伤害、状态型技能得挂到状态、
    // 行为与分类 / 目标类型三者一致（#1166）。
    // 分两条链跑：只改 behavior 时只跑行为联动（assertSkillBehavior）—— 1008 是「分类主动但
    // 倍率空」的历史行，倍率那道历史校验不该挡「只改行为」；动了分类 / 倍率 / 状态 / 目标类型
    // 则整条跑（联动校验在 assertSkillConsistency 里也会走）。
    const touchesBehavior = dto.behavior !== undefined;
    const touchesConsistency =
      dto.category !== undefined ||
      dto.damageCoefficients !== undefined ||
      dto.statusId !== undefined ||
      dto.targetType !== undefined;
    // 基础攻击（#1743）：先归一固定值、再查「同职业只一条」—— 归一在跨字段校验之前，
    // 否则运营勾上标记、表单里还留着旧分类（比如状态 2）时，会先撞 assertSkillBehavior
    // 报「分类必须是状态」这种跟自己刚做的改动无关的红字
    if (next.is_basic_attack === 1) {
      this.normalizeBasicAttack(next);
      this.assertSingleBasicAttack(next);
    }
    // 区域技能（target_type = 0）永远跟随鼠标位置释放：不允许自动释放、不要求选中目标，
    // 归一要放在跨字段校验之前（基础攻击归一后 target_type = 1，这里自然 no-op）
    this.normalizePlaceSkill(next);
    if (touchesBehavior) this.assertSkillBehavior(next);
    if (touchesConsistency) this.assertSkillConsistency(next);
    // 只改目标伴随特效（#1752）时只跑它自己那条：整条一致性会连历史行的「倍率空」
    // 一起拦（1008 那类），不该挡住「只换一个特效」
    else if (dto.targetEffectId !== undefined) this.assertSkillTargetEffect(next);
    next.updated_at = Date.now();
    this.skillsRepo.update(next);
    this.touchRuntime();
    return SkillDto.from(this.requireSkill(id), this.effectsMap());
  }

  /**
   * 新增技能（#372 怪物技能；#1696 起角色技能也开）
   *
   * 角色技能以前不许从后台造，理由是「id 被技能栏 / 快捷键 / 存档引用，清单固定在生成物里」。
   * 这条理由**已经过期**：客户端 `oeccupationSkills` 按配置快照的 `occupation` 重建，
   * 新造一个 `owner=role` 的技能会直接出现在对应职业的技能列表里并可以升级。
   *
   * 行 id 由服务端分配 UUID（入参里的 id 被忽略）；归属只看 `owner`（缺省 role）。
   *
   * 校验比 update 更严：新行没有历史包袱，直接按合并后的整行全量校验（不像 update 只看
   * 请求有没有动「分类 / 倍率 / 挂载状态」）。
   */
  createSkill(dto: CreateSkillDto): SkillDto {
    const id = newUuid();
    const owner = (dto.owner as SkillOwnerValue | undefined) ?? "role";
    const coefficients = dto.damageCoefficients ?? [];
    const row: SkillRow = {
      id,
      owner,
      label: dto.label ?? `技能 ${id.slice(0, 8)}`,
      icon: dto.icon ?? "",
      category: dto.category ?? "0",
      target_type: dto.targetType ?? "1",
      action: dto.action ?? "",
      // 动作伴随特效（#1742）：新建时可直接带；空串 = 不播特效（只播动作）
      effect_id: this.effectValue(dto.effectId ?? ""),
      // 目标伴随特效（#1752）：新建时可直接带；空串 = 不播。自身 / 状态技能会被下面
      // 的 assertSkillTargetEffect 按 target_type 拒掉
      target_effect_id: this.effectValue(dto.targetEffectId ?? ""),
      // 释放音效（#1767）：新建时可直接带；空串 = 不播（路径同样过 audioPathProblem）
      cast_audio: this.skillCastAudioValue(dto.castAudio ?? ""),
      // 按等级冷却与蓝耗（#1674 / #1684）：新建时可直接带；空 = 0（不限制 / 不消耗）
      cooldowns: serializeCooldowns(dto.cooldowns),
      mp_costs: serializeMpCosts(dto.mpCosts),
      // 按等级动作速度（#2389）：不传 = '[]'（全部继承角色基础倍率）
      action_speeds: serializeActionSpeeds(dto.actionSpeeds),
      // 按等级升级等级条件（2026-12-26）：不传 = '[]'（全部等级不限）
      upgrade_level_reqs: serializeUpgradeLevelReqs(dto.upgradeLevelReqs),
      distance: dto.distance ?? 0,
      // #2216：默认 0 = 沿用旧口径（半径=施法距离、上限=8），配了才用独立值
      aoe_radius: dto.aoeRadius ?? 0,
      max_targets: dto.maxTargets ?? 0,
      level_req: dto.levelReq ?? 1,
      description: dto.description ?? "",
      damage_coefficients: JSON.stringify(
        coefficients.map((entry) => ({ baseType: entry.baseType, baseTypeRate: entry.baseTypeRate })),
      ),
      status_id: dto.statusId ?? "",
      require_target: dto.requireTarget === false ? 0 : 1,
      can_auto: dto.canAuto === true ? 1 : 0,
      auto_border_key: (dto.autoBorderKey ?? "").trim(),
      // 怪物技能没有「归哪个职业」的语义（服务端 AI 释放），一律全职业；
      // 角色技能（#1696）靠这一列决定出现在哪一栏的技能列表里，缺省同样「全职业」
      occupation: dto.occupation ?? "4",
      push_distance: dto.pushDistance ?? 0,
      // 撞飞概率默认 1（必撞）：push_distance 配了却没有概率列的旧行为就是必撞
      push_chance: dto.pushChance ?? 1,
      // 暴击 / 破防默认 0：新建的技能在运营配之前行为与改动前一致
      crit_rate: dto.critRate ?? 0,
      crit_damage: dto.critDamage ?? 0,
      def_ignore: dto.defIgnore ?? 0,
      // 两段连击 / 拉人默认 0：新建的技能在运营配之前与改动前一致
      second_hit_ratio: dto.secondHitRatio ?? 0,
      pull_distance: dto.pullDistance ?? 0,
      // 基础攻击技能（#1743）：新建时就能直接勾 —— 勾上后其余字段在下面归一，
      // 「同职业只一条」也在这里查（空表第一条永远放行）
      is_basic_attack: dto.isBasicAttack === true ? 1 : 0,
      // 释放行为（#1166）默认 attack：新建的怪物技能绝大多数是「放一次伤害」
      behavior: dto.behavior ?? "attack",
      updated_at: Date.now(),
    };
    if (row.is_basic_attack === 1) {
      this.normalizeBasicAttack(row);
      this.assertSingleBasicAttack(row);
    }
    this.normalizePlaceSkill(row);
    this.assertSkillConsistency(row);
    this.skillsRepo.insert(row);
    this.touchRuntime();
    return SkillDto.from(this.requireSkill(id), this.effectsMap());
  }

  /**
   * 删除技能（#372；#1696 起角色技能也能删）
   *
   * 唯一的拒绝是**被怪物挂载引用中**：与掉落表「被引用中拒删」同一纪律 —— 先解绑再删，
   * 否则 AI 会拿着一个查不到的技能 id 空跑（还看不出来为什么）。
   *
   * 角色技能原先也不许删，理由是「技能栏 / 快捷键 / 存档按 id 引用，删了就是坏档」。
   * 实际后果比那句话轻：`data.skills` 里残留的等级只是一个查不到配置的键，
   * 客户端只按配置列表渲染，不会显示、也不参与战斗；`skill-upgrade` 打过去是 404（50029）。
   * 存档不坏，所以这里不再拦 —— 运营想删掉一个废弃技能时不必先去清所有人的存档。
   */
  deleteSkill(id: string): { deleted: boolean } {
    this.requireSkill(id);
    const refs = this.monsterSkillsRepo.countBySkill(id);
    if (refs > 0) {
      throw new BizException(BizCode.PARAM_INVALID, `技能 ${id} 仍被 ${refs} 只怪挂载，先解绑再删`);
    }
    this.skillsRepo.remove(id);
    this.touchRuntime();
    return { deleted: true };
  }

  // —— 技能特效库（#1656：独立记录，技能按四个槽位引用）——

  listEffects(query: EffectQueryDto): PageResult<EffectDto> {
    const options: EffectListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.effectsRepo.list(options);
    const total = this.effectsRepo.count(options);
    return {
      // 引用数是列表上的「被几个技能用着」：删除前运营先能看到它是不是公共特效
      list: rows.map((row) =>
        EffectDto.from(
          row,
          this.effectsRepo.countReferences(row.id),
          this.iconDisplayOf(ICON_DISPLAY_KIND.EFFECT, row.id),
        ),
      ),
      total,
      page: options.page,
      size: options.size,
    };
  }

  createEffect(dto: CreateEffectDto): EffectDto {
    const problem = effectResourceProblem(dto.resource);
    if (problem) throw new BizException(BizCode.PARAM_INVALID, problem);
    const action = normalizeEffectAction(dto.action);
    const actionProblem = effectActionProblem(action);
    if (actionProblem) throw new BizException(BizCode.PARAM_INVALID, actionProblem);
    const id = newUuid();
    this.effectsRepo.insert({
      id,
      name: dto.name.trim() || "未命名特效",
      resource: dto.resource.trim(),
      action,
      play_mode: dto.playMode ?? "once",
      duration: roundEffectPlacement(dto.duration ?? 0),
      // 默认人物上方（#1736 之前「区域」类默认 under；现在层级一律手选）
      layer: dto.layer ?? EFFECT_DEFAULT_LAYER,
      offsets: serializeEffectOffsets(dto.offsets),
      scale: roundEffectPlacement(dto.scale ?? 1),
      note: dto.note ?? "",
      updated_at: Date.now(),
    });
    this.saveIconDisplay(ICON_DISPLAY_KIND.EFFECT, id, dto.iconDisplay);
    return EffectDto.from(
      this.requireEffect(id),
      0,
      this.iconDisplayOf(ICON_DISPLAY_KIND.EFFECT, id),
    );
  }

  updateEffect(id: string, dto: UpdateEffectDto): EffectDto {
    const existing = this.requireEffect(id);
    const next: EffectRow = { ...existing };
    if (dto.resource !== undefined) {
      const problem = effectResourceProblem(dto.resource);
      if (problem) throw new BizException(BizCode.PARAM_INVALID, problem);
      next.resource = dto.resource.trim();
    }
    if (dto.name !== undefined) next.name = dto.name.trim() || existing.name;
    if (dto.action !== undefined) {
      // 空串是合法值（= 整包播），所以不能像 resource 那样「空就保留旧值」
      const action = normalizeEffectAction(dto.action);
      const actionProblem = effectActionProblem(action);
      if (actionProblem) throw new BizException(BizCode.PARAM_INVALID, actionProblem);
      next.action = action;
    }
    if (dto.playMode !== undefined) next.play_mode = dto.playMode;
    if (dto.duration !== undefined) next.duration = roundEffectPlacement(dto.duration);
    if (dto.layer !== undefined) next.layer = dto.layer;
    if (dto.offsets !== undefined) next.offsets = serializeEffectOffsets(dto.offsets);
    if (dto.scale !== undefined) next.scale = roundEffectPlacement(dto.scale);
    if (dto.note !== undefined) next.note = dto.note;
    next.updated_at = Date.now();
    this.effectsRepo.update(next);
    this.saveIconDisplay(ICON_DISPLAY_KIND.EFFECT, id, dto.iconDisplay);
    return EffectDto.from(
      this.requireEffect(id),
      this.effectsRepo.countReferences(id),
      this.iconDisplayOf(ICON_DISPLAY_KIND.EFFECT, id),
    );
  }

  /**
   * 删除一条特效记录
   *
   * **仍被技能引用时拒删**，并把引用的技能列出来：直接删会让技能的槽位指向一个不存在的
   * id，客户端表现为「这个技能的特效突然没了」，且没有任何报错 —— 与 NPC / 地图的
   * 「被引用中拒删」同一纪律。
   */
  deleteEffect(id: string): EffectDeletedDto {
    this.requireEffect(id);
    const refs = this.effectsRepo.referencingSkills(id);
    const statusRefs = this.effectsRepo.referencingStatuses(id);
    // 贵族档真关联（#1957）：仍被某档自动获得特效引用时同样拒删
    const nobleRefs = this.nobles.findByEffectId(id);
    if (refs.length > 0 || statusRefs.length > 0 || nobleRefs.length > 0) {
      const names = [
        // 技能侧要标出是哪一栏（#1752 起同一技能有两处引用），否则运营只看到
        // 「技能 1000 在引用」，把动作伴随那栏取消掉后仍然删不掉
        ...refs.map(
          (row) =>
            `技能 ${row.id}${row.label ? ` ${row.label}` : ""}（${row.slot === "target" ? "目标伴随" : "动作伴随"}）`,
        ),
        ...statusRefs.map((row) => `状态 ${row.id}${row.label ? ` ${row.label}` : ""}`),
        ...nobleRefs.map((row) => `贵族档 ${row.id}${row.label ? ` ${row.label}` : ""}（自动获得特效）`),
      ].join("、");
      // 409（不是 400）：与 MONSTER_IN_USE / MAP_IN_USE 同一口径 —— 请求本身没错，
      // 是「这东西还在被用」。前端据此能把它和「填错了」区分开
      throw BizException.conflict(
        BizCode.SKILL_EFFECT_IN_USE,
        `特效 #${id} 仍被 ${refs.length + statusRefs.length + nobleRefs.length} 处引用（${names}），先取消引用再删`,
      );
    }
    this.effectsRepo.remove(id);
    this.iconDisplay.remove(ICON_DISPLAY_KIND.EFFECT, id);
    return { id, deleted: true };
  }

  /**
   * 动作伴随特效引用的校验（#1742）：0 = 取消配置（只播动作）；非 0 时记录必须存在
   *
   * 记录本身没有类别（#1736），所以这里只查存在性 —— 任意特效都能挂到任意技能上，
   * 「往哪摆、怎么演」全由记录自己的配置决定。
   */
  private effectValue(id: string): string {
    if (!id) return "";
    const row = this.effectsRepo.findById(id);
    if (!row) throw new BizException(BizCode.PARAM_INVALID, `技能特效 #${id} 不存在`);
    return id;
  }

  /** 技能槽位展开用：一次读全表（列表 / 快照都走它，避免 N+1） */
  private effectsMap(): Map<string, EffectDto> {
    return new Map(
      this.effectsRepo
        .listAll()
        .map((row) => [row.id, EffectDto.from(row, undefined, this.iconDisplayOf(ICON_DISPLAY_KIND.EFFECT, row.id))]),
    );
  }

  /**
   * 释放音效路径（#1767）
   *
   * 与「音效配置」共用同一条 `audioPathProblem`：只能 `audio/` 下、英文文件名、扩展名白名单。
   * 空串合法（= 不播）。**不查文件是否存在** —— 资源包不在服务端，查了只会掩盖
   * 「本地有、线上没有」，存在性由管理端的试听按钮当场暴露（与音效配置同一口径）。
   */
  private skillCastAudioValue(rawPath: string): string {
    const path = (rawPath ?? "").trim().replace(/\\/g, "/");
    const problem = audioPathProblem(path);
    if (problem) throw new BizException(BizCode.PARAM_INVALID, problem);
    return path;
  }

  /** 技能特效记录（不存在 → 404；可增删的表，两个人同时编辑会撞到） */
  private requireEffect(id: string): EffectRow {
    const row = this.effectsRepo.findById(id);
    if (!row) throw BizException.notFound(BizCode.SKILL_EFFECT_NOT_FOUND, `技能特效 #${id} 不存在`);
    return row;
  }

  // —— 怪物技能挂载（#372：整份替换，与每怪掉落表同形态）——

  listMonsterSkills(monsterKey: string): MonsterSkillListDto {
    this.requireMonster(monsterKey);
    const list = this.monsterSkillsRepo
      .listByMonster(monsterKey)
      .map((row) => MonsterSkillDto.from(row, this.skillsRepo.findByKey(row.skill_id)?.label ?? ""));
    return { list, total: list.length };
  }

  /**
   * 整份替换一只怪的挂载清单（空数组 = 不再放技能，AI 回退到普攻）
   *
   * 逐条校验：技能必须存在、必须 owner=monster、同一只怪不能重复挂同一个技能。
   * 这些都是运营在界面上点得出来的组合，进库前挡掉比让 AI 空跑便宜得多。
   */
  replaceMonsterSkills(monsterKey: string, dto: ReplaceMonsterSkillsDto): MonsterSkillListDto {
    this.requireMonster(monsterKey);
    const seen = new Set<string>();
    const now = Date.now();
    const rows: MonsterSkillRow[] = dto.skills.map((item) => {
      if (seen.has(item.skillId)) throw new BizException(BizCode.PARAM_INVALID, `技能 ${item.skillId} 重复挂载`);
      seen.add(item.skillId);
      const skill = this.requireSkill(item.skillId);
      if (skill.owner !== "monster") {
        throw new BizException(BizCode.PARAM_INVALID, `技能 ${item.skillId} 属于角色，不能挂给怪物`);
      }
      return {
        monster_key: monsterKey,
        skill_id: item.skillId,
        priority: item.priority ?? 0,
        cooldown: item.cooldown === undefined ? null : item.cooldown,
        updated_at: now,
      };
    });
    this.monsterSkillsRepo.replaceForMonster(monsterKey, rows);
    return this.listMonsterSkills(monsterKey);
  }

  // —— 状态（#367）——

  listStatuses(query: StatusQueryDto): PageResult<StatusDto> {
    const options: StatusListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      owner: query.owner,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.statusesRepo.list(options);
    const total = this.statusesRepo.count(options);
    // 身上特效（#1685）：一次读全表再把 id 展开成记录，避免逐行回查
    const effectsById = this.effectsMap();
    return {
      list: rows.map((row) => StatusDto.from(row, effectsById)),
      total,
      page: options.page,
      size: options.size,
    };
  }

  updateStatus(id: string, dto: UpdateStatusDto): StatusDto {
    const existing = this.requireStatus(id);
    const next: StatusRow = { ...existing };
    if (dto.label !== undefined) next.label = dto.label;
    if (dto.icon !== undefined) next.icon = dto.icon;
    if (dto.duration !== undefined) next.duration = dto.duration;
    if (dto.source !== undefined) next.source = dto.source;
    if (dto.description !== undefined) next.description = dto.description;
    // 身上特效（#1685）：只认记录 id，资源 / 8 方向偏移 / 缩放 / 播放形态都读记录
    if (dto.effectId !== undefined) next.effect_id = this.statusEffectIdValue(dto.effectId);
    // 按等级的属性调整倍率（#1674 / #1713）：整份替换。空数组 = 没有等级曲线（= 旧行为）
    if (dto.levels !== undefined) next.levels = serializeLevels(dto.levels);
    // 控制标记是「整份替换」，不传不改
    if (dto.controlFlags !== undefined) next.control_flags = serializeControl(dto.controlFlags);
    next.updated_at = Date.now();
    this.statusesRepo.update(next);
    // 状态的倍率 / 控制标记从 #822 起进了结算层（`runtime-config-cache` 的 statusOf）——
    // 不重装就是「管理端改了倍率、服务端还按老值算面板」，而且没有任何报错
    this.touchRuntime();
    return StatusDto.from(this.requireStatus(id), this.effectsMap());
  }

  /**
   * 新增状态（#1696）
   *
   * 行 id 由服务端分配 UUID（入参里的 id 被忽略），归属只看 `owner`（缺省 role）。建行默认值是「一个不参与战斗的纯表现状态」：
   * 持续 10 秒、来源 skill、无控制、无倍率调整 ——
   * 运营建完进编辑再逐项配（想省事的可以直接在创建时一并带上）。
   */
  createStatus(dto: CreateStatusDto): StatusDto {
    const id = newUuid();
    const owner = (dto.owner as SkillOwnerValue | undefined) ?? "role";
    const row: StatusRow = {
      id,
      owner,
      label: dto.label?.trim() || `状态 ${id.slice(0, 8)}`,
      icon: dto.icon ?? "",
      duration: dto.duration ?? 10,
      source: dto.source ?? "skill",
      description: dto.description ?? "",
      effect_id: this.statusEffectIdValue(dto.effectId ?? ""),
      levels: serializeLevels(dto.levels),
      control_flags: serializeControl(dto.controlFlags),
      updated_at: Date.now(),
    };
    this.statusesRepo.insert(row);
    this.touchRuntime();
    return StatusDto.from(this.requireStatus(id), this.effectsMap());
  }

  /**
   * 删除状态（#1696）
   *
   * 被技能 `status_id` 引用时**拒删并点名** —— 与「特效被技能 / 状态引用」同一纪律：
   * 删掉一行等于让引用它的技能挂上一个查不到的状态（客户端不播、服务端不结算，全程无报错）。
   *
   * 运行中的 `role_status` 行**不拦**：它们是带过期时间的运行时数据，配置没了只是不再显示
   * （`activeEntriesOf` 本来就跳过查不到配置的行），到期自然清掉 —— 拦它会让运营
   * 「等某个玩家身上的状态过期」才能删配置。
   */
  deleteStatus(id: string): { deleted: boolean } {
    this.requireStatus(id);
    const refs = this.skillsRepo.listByStatusId(id);
    if (refs.length > 0) {
      const names = refs
        .slice(0, 3)
        .map((row) => `${row.id} ${row.label}`)
        .join("、");
      const more = refs.length > 3 ? ` 等 ${refs.length} 个` : "";
      throw new BizException(
        BizCode.PARAM_INVALID,
        `状态 ${id} 仍被 ${refs.length} 个技能引用（${names}${more}），先把技能的「挂载状态」改掉再删`,
      );
    }
    // 贵族等级引用（#1798）：贵族状态是读时现算的永久虚拟状态，删掉配置行不会报错，
    // 只会让那一档玩家静默少一条特权 —— 与「删特效前查引用」同一条纪律，409 并点名档位。
    const nobleRefs = this.nobles.findByStatusId(id);
    if (nobleRefs.length > 0) {
      const nobleNames = nobleRefs
        .slice(0, 3)
        .map((row) => `${row.id} ${row.label}`)
        .join("、");
      const nobleMore = nobleRefs.length > 3 ? ` 等 ${nobleRefs.length} 档` : "";
      throw BizException.conflict(
        BizCode.STATUS_IN_USE_BY_NOBLE,
        `状态 ${id} 仍被 ${nobleRefs.length} 个贵族等级引用（${nobleNames}${nobleMore}），先把贵族等级的状态清单改掉再删`,
      );
    }
    this.statusesRepo.remove(id);
    this.touchRuntime();
    return { deleted: true };
  }

  /**
   * 状态身上特效的引用校验（#1685）
   *
   * 0 = 取消配置；非 0 时记录必须存在。**不校验类别** —— 用户口径是「关联的就是技能特效
   * 中的数据」，任意类别的记录都能挂到状态上（类别决定的是技能侧「贴谁 + 用哪个参考物对齐」，
   * 而状态特效永远贴在自己身上，用哪条是运营的美术选择）。
   */
  private statusEffectIdValue(id: string): string {
    if (!id) return "";
    if (!this.effectsRepo.findById(id)) {
      throw new BizException(BizCode.PARAM_INVALID, `技能特效 #${id} 不存在`);
    }
    return id;
  }

  // —— 任务配置（#396：允许动态增删；被进度 / 链前置引用中的行拒删）——

  listQuests(query: QuestQueryDto): PageResult<QuestDto> {
    const options: QuestListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      kind: query.kind,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.questsRepo.list(options);
    const total = this.questsRepo.count(options);
    return { list: rows.map((row) => this.questDtoWithChainKind(row)), total, page: options.page, size: options.size };
  }

  /**
   * 玩家快照里的任务表（#2199）
   *
   * 任务类型只从任务链取，不再让每条 `quests` 自己配置 kind：
   * 运营在链上选 main / daily / weekly，链上的每一环都继承；链外遗留任务才回落行上的旧值。
   * 管理端列表仍走 `listQuests`（保留历史列便于排查），玩家侧只认这一份派生结果。
   */
  listQuestSnapshot(): QuestDto[] {
    return this.questsRepo.listAll().map((row) => this.questDtoWithChainKind(row));
  }

  /** 任务 DTO 的类型唯一来自所在启用链；链外老任务才回落行上的历史值 */
  private questDtoWithChainKind(row: QuestRow): QuestDto {
    const dto = QuestDto.from(row);
    const kind = this.questChains.chainOfQuest(row.id)?.kind;
    if (kind === "main" || kind === "daily" || kind === "weekly") dto.kind = kind;
    return dto;
  }

  updateQuest(id: string, dto: UpdateQuestDto): QuestDto {
    const existing = this.requireQuest(id);
    // objective / rewards 逐字段合并（items 传了就整份替换）——比「传了就整份替换」宽松一档：
    // 管理端只改绑定元宝时不至于把物品清单静默清空
    const objective = dto.objective ?? {};
    const rewards = dto.rewards ?? {};
    const next: QuestRow = {
      ...existing,
      kind: dto.kind ?? existing.kind,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      prev_quest_id: dto.prevQuestId ?? existing.prev_quest_id,
      min_level: dto.minLevel ?? existing.min_level,
      npc_id: dto.npcId ?? existing.npc_id,
      objective_type: objective.type ?? existing.objective_type,
      objective_target: objective.target ?? existing.objective_target,
      objective_count: objective.count ?? existing.objective_count,
      reward_bind_gold: rewards.bindGold ?? existing.reward_bind_gold,
      reward_exp: rewards.exp ?? existing.reward_exp,
      reward_items: JSON.stringify(
        (rewards.items ?? parseRewardItems(existing.reward_items)).map((item) => ({ goodId: item.goodId, count: item.count })),
      ),
      updated_at: Date.now(),
    };
    this.assertQuestConsistency(next);
    this.questsRepo.update(next);
    return QuestDto.from(this.requireQuest(id));
  }

  /** 新建任务（id 由服务端生成 UUID；跨字段校验与 update 同一套） */
  createQuest(dto: CreateQuestDto): QuestDto {
    const id = newUuid();
    const row: QuestRow = {
      id,
      kind: dto.kind ?? "main",
      label: dto.label ?? `任务 ${id}`,
      description: dto.description ?? "",
      prev_quest_id: dto.prevQuestId ?? "",
      min_level: dto.minLevel ?? 1,
      npc_id: dto.npcId ?? "",
      objective_type: dto.objective?.type ?? "kill",
      objective_target: dto.objective?.target ?? "",
      objective_count: dto.objective?.count ?? 1,
      reward_bind_gold: dto.rewards?.bindGold ?? 0,
      reward_exp: dto.rewards?.exp ?? 0,
      reward_items: JSON.stringify(
        (dto.rewards?.items ?? []).map((item) => ({ goodId: item.goodId, count: item.count })),
      ),
      updated_at: Date.now(),
    };
    this.assertQuestConsistency(row);
    this.questsRepo.insert(row);
    return QuestDto.from(this.requireQuest(id));
  }

  /**
   * 删除任务 —— 两条拒绝，与掉落表「被引用中拒删」同一纪律：
   * - 有玩家进度（哪怕只是 accepted）→ 先清进度再删，否则那些角色永远卡在一个不存在的任务上；
   * - 被别的任务当主线链前置 → 先解开那条链再删，否则后继任务永远接不了。
   *
   * daily / weekly 的 claimed 行不算「卡住」（#815 起周期任务也保留 claimed 行）：那是
   * 「这一轮领过」的记账，拿它拦下架会让日常永远删不掉 —— 每天都有玩家领过。
   */
  deleteQuest(id: string): { deleted: boolean } {
    const quest = this.requireQuest(id);
    const periodic = quest.kind === "daily" || quest.kind === "weekly";
    const progress = this.questProgressRepo.countByQuest(id, periodic ? "claimed" : undefined);
    if (progress > 0) {
      throw new BizException(BizCode.PARAM_INVALID, `任务 ${id} 仍被 ${progress} 个角色的进度引用，先清理进度再删`);
    }
    const followers = this.questsRepo.listAll().filter((row) => row.prev_quest_id === id);
    if (followers.length > 0) {
      throw new BizException(BizCode.PARAM_INVALID, `任务 ${id} 是 ${followers.map((row) => row.id).join("、")} 的主线链前置，先解除引用再删`);
    }
    if (this.questChains.isQuestInAnyChain(id)) {
      throw new BizException(BizCode.PARAM_INVALID, `任务 ${id} 挂在任务链上，先从链里移除再删`);
    }
    this.questsRepo.remove(id);
    return { deleted: true };
  }

  // —— 任务链（#2183：运营编排「一个连一个」；节点顺序 + prev 回写同一事务）——

  listQuestChains(): QuestChainDto[] {
    return this.questChains.listChains().map((row) => QuestChainDto.from(row, this.questChains.nodesOf(row.id)));
  }

  createQuestChain(dto: CreateQuestChainDto): QuestChainDto {
    const id = newUuid();
    const row: QuestChainRow = {
      id,
      label: dto.label ?? `任务链 ${id}`,
      kind: dto.kind ?? "main",
      enabled: dto.enabled ?? 1,
      sort_order: dto.sortOrder ?? this.questChains.listChains().length,
      updated_at: Date.now(),
    };
    this.questChains.insertChain(row);
    return QuestChainDto.from(this.questChains.findChain(row.id)!, []);
  }

  updateQuestChain(id: string, dto: SaveQuestChainDto): QuestChainDto {
    const existing = this.requireQuestChain(id);
    const row: QuestChainRow = {
      ...existing,
      label: dto.label ?? existing.label,
      kind: dto.kind ?? existing.kind,
      enabled: dto.enabled ?? existing.enabled,
      sort_order: dto.sortOrder ?? existing.sort_order,
      updated_at: Date.now(),
    };
    this.questChains.updateChain(row);
    return QuestChainDto.from(this.requireQuestChain(id), this.questChains.nodesOf(id));
  }

  /**
   * 整链重排：数组 = 完整顺序。校验任务存在、无重复、无跨链占用，再落库 + 回写 prev。
   *
   * 一条任务不能同时挂两条链 —— 否则两条链都会试图接它，「当前环」判据会互相打架。
   */
  reorderQuestChain(id: string, dto: ReorderQuestChainDto): QuestChainDto {
    this.requireQuestChain(id);
    const ids = dto.questIds;
    if (new Set(ids).size !== ids.length) {
      throw new BizException(BizCode.PARAM_INVALID, "链内任务 id 不能重复");
    }
    for (const questId of ids) {
      if (!this.questsRepo.findByKey(questId)) {
        throw new BizException(BizCode.PARAM_INVALID, `任务 ${questId} 不存在`);
      }
      const owner = this.dbChainOwning(questId);
      if (owner && owner !== id) {
        throw new BizException(BizCode.PARAM_INVALID, `任务 ${questId} 已挂在链 ${owner} 上，先从那条链移除`);
      }
    }
    // 被本链移出的节点要清 prev，否则它还挂着旧前置，永远接不了
    const before = new Set(this.questChains.nodesOf(id).map((node) => node.quest_id));
    const after = new Set(ids);
    for (const removed of before) {
      if (!after.has(removed)) this.questChains.clearPrevOf(removed);
    }
    this.questChains.reorderNodes(id, ids);
    return QuestChainDto.from(this.requireQuestChain(id), this.questChains.nodesOf(id));
  }

  /** 删除链（有玩家进度引用时拒删，避免玩家卡在链上） */
  deleteQuestChain(id: string): { deleted: boolean } {
    this.requireQuestChain(id);
    if (this.questChains.chainHasProgress(id)) {
      throw new BizException(BizCode.PARAM_INVALID, `任务链 ${id} 上仍有玩家进度，先让玩家清进度或停用链`);
    }
    const nodes = this.questChains.nodesOf(id);
    this.questChains.removeChain(id);
    for (const node of nodes) this.questChains.clearPrevOf(node.quest_id);
    return { deleted: true };
  }

  private requireQuestChain(id: string): QuestChainRow {
    const row = this.questChains.findChain(id);
    if (!row) throw new BizException(BizCode.PARAM_INVALID, `任务链 ${id} 不存在`);
    return row;
  }

  /** 任务当前挂在哪条链（任意链，含停用） */
  private dbChainOwning(questId: string): string | undefined {
    return this.questChains.listChains().find((chain) => this.questChains.nodesOf(chain.id).some((node) => node.quest_id === questId))?.id;
  }

  // —— 成就配置（#401：允许动态增删；被玩家成就记录引用中的行拒删）——

  listAchievements(query: AchievementQueryDto): PageResult<AchievementDto> {
    const options: AchievementListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      category: query.category,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.achievementsRepo.list(options);
    const total = this.achievementsRepo.count(options);
    return { list: rows.map((row) => AchievementDto.from(row)), total, page: options.page, size: options.size };
  }

  updateAchievement(id: string, dto: UpdateAchievementDto): AchievementDto {
    const existing = this.requireAchievement(id);
    const condition = dto.condition ?? {};
    const rewards = dto.rewards ?? {};
    const next: AchievementRow = {
      ...existing,
      category: dto.category ?? existing.category,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      condition_type: condition.type ?? existing.condition_type,
      condition_target: condition.target ?? existing.condition_target,
      condition_count: condition.count ?? existing.condition_count,
      reward_bind_gold: rewards.bindGold ?? existing.reward_bind_gold,
      reward_exp: rewards.exp ?? existing.reward_exp,
      reward_items: JSON.stringify(
        (rewards.items ?? parseRewardItems(existing.reward_items)).map((item) => ({
          goodId: item.goodId,
          count: item.count,
        })),
      ),
      reward_title_id: (rewards.titleId ?? existing.reward_title_id ?? "").trim(),
      sort_order: dto.sortOrder ?? existing.sort_order,
      hidden: dto.hidden === undefined ? existing.hidden : dto.hidden ? 1 : 0,
      updated_at: Date.now(),
    };
    this.assertAchievementConsistency(next);
    this.achievementsRepo.update(next);
    return AchievementDto.from(this.requireAchievement(id));
  }

  /** 新建成就（id 由服务端生成 UUID；跨字段校验与编辑同一套） */
  createAchievement(dto: CreateAchievementDto): AchievementDto {
    const id = newUuid();
    const row: AchievementRow = {
      id,
      category: dto.category ?? "level",
      label: dto.label ?? `成就 ${id}`,
      description: dto.description ?? "",
      condition_type: dto.condition?.type ?? "kill",
      condition_target: dto.condition?.target ?? "",
      condition_count: dto.condition?.count ?? 1,
      reward_bind_gold: dto.rewards?.bindGold ?? 0,
      reward_exp: dto.rewards?.exp ?? 0,
      reward_items: JSON.stringify(
        (dto.rewards?.items ?? []).map((item) => ({ goodId: item.goodId, count: item.count })),
      ),
      reward_title_id: (dto.rewards?.titleId ?? "").trim(),
      sort_order: dto.sortOrder ?? 0,
      hidden: dto.hidden ? 1 : 0,
      updated_at: Date.now(),
    };
    this.assertAchievementConsistency(row);
    this.achievementsRepo.insert(row);
    return AchievementDto.from(this.requireAchievement(id));
  }

  /**
   * 删除成就 —— 一条拒绝，与任务配置「被引用中拒删」同一纪律：
   * 有玩家记录（哪怕只是累计进度、没达成）就不能删 —— 那些角色的成就墙上会留一条
   * 指向不存在成就的空记录，而客户端拿不到配置就只能显示一个 id。
   */
  deleteAchievement(id: string): { deleted: boolean } {
    this.requireAchievement(id);
    const records = this.roleAchievementsRepo.countByAchievement(id);
    if (records > 0) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `成就 ${id} 仍被 ${records} 个角色的成就记录引用，先清理记录再删`,
      );
    }
    this.achievementsRepo.remove(id);
    return { deleted: true };
  }

  // —— 内部 ——

  /**
   * 基础攻击技能的固定值（#1743 / #1748 / #2392 / 2026-12-26 放开升级）
   *
   * 每个职业的「普通攻击」= 客户端左键点怪放的那一发。它仍不该有状态、特殊效果，
   * 也不该击退 / 暴击 / 破防 —— 这些「都是这个技能做了什么」的开关一旦打开，普通攻击就
   * 不再是普通攻击。所以标记一勾，**服务端直接把这些字段写死**，不依赖管理端有没有禁用控件：
   * 后台绕过表单直接 PATCH 也归一。
   *
   * 只归一「不该变的」；`action` / `distance` / `occupation` / `label` / `icon` /
   * `description` / `cooldowns` / `mp_costs` / `action_speeds` / `upgrade_level_reqs` /
   * `auto_border_key` / `damage_coefficients` 全可配 ——
   * 冷却、蓝耗、动作速度、升级等级条件与倍率按等级成表，**普通攻击现在也可以升级**（与其余技能同一套档数口径）。
   *
   * `can_auto` 也归一到 1（#1748）：普攻本来就是战斗里自动出手的那一发 —— 自动战斗要
   * 「已学习且 canAuto 的技能」才肯开（`AutoBattle`），`findAutoSkill()` 也按这一列挑默认
   * 出手技能。允许它关掉，等于允许配出一个「能点、但永远挂不了机」的普攻。
   *
   * 伤害系数仍不能为空：空表则普通攻击恒 0 伤害，同样 400。
   */
  private normalizeBasicAttack(row: SkillRow): void {
    const coefficients = parseDamageCoefficients(row.damage_coefficients);
    if (coefficients.length === 0) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `基础攻击技能必须配 1 级伤害系数（技能 ${row.id}）—— 没有倍率就没有伤害`,
      );
    }
    // 分类主动 / 目标单体 / 行为单体攻击 / 等级 1
    row.category = "0";
    row.target_type = "1";
    row.behavior = "attack";
    row.level_req = 1;
    row.require_target = 1;
    // 自动释放恒开（#1748）：普攻就是自动战斗的默认出手技能
    row.can_auto = 1;
    // 冷却 / 蓝耗放开可配且可升多级：未配时沿用出厂默认 1 秒 / 0 点，
    // 多档合法（与 skills.cooldowns / mp_costs 同一套上限与校验）
    const cooldowns = parseCooldownsJson(row.cooldowns);
    const mpCosts = parseMpCostsJson(row.mp_costs);
    row.cooldowns = serializeCooldowns(cooldowns.length ? cooldowns : [1]);
    row.mp_costs = serializeMpCosts(mpCosts.length ? mpCosts : [0]);
    // 不挂状态。两条特效**都不清**：动作伴随（#1755 起可配，0 仍合法 = 只播动作）、
    // 目标伴随（#1752 同一取向）—— 普攻同样是主动技，配不配特效是运营的表现选择，
    // 不是安全边界。这里只归一「会让伤害 / 判定变样」的字段
    row.status_id = "";
    // 特殊效果全 0：击退 / 撞飞 / 暴击 / 破防 / 两段连击 / 拉人
    row.push_distance = 0;
    row.push_chance = 0;
    row.crit_rate = 0;
    row.crit_damage = 0;
    row.def_ignore = 0;
    row.second_hit_ratio = 0;
    row.pull_distance = 0;
  }

  /**
   * 区域技能（target_type = 0）固定「跟随鼠标位置释放」（2026-12-27 用户口径）
   *
   * 区域技的落点只能来自玩家鼠标悬停的世界坐标，既没有「选中目标」也没有「自动选怪」的语义：
   * - `can_auto` 归一成 0：不允许挂机 / 快捷栏右键自动释放，自动释放边框也一并清空；
   * - `require_target` 归一成 0：客户端不为它找选中目标，也不因「无目标」拦住释放，
   *   落点恒取 `areaPointOf` 的鼠标位置；服务端 `areaSpotOf` 仍按 `cast.x/y` 复验射程与伤害圈。
   *
   * 与 `normalizeBasicAttack` 同一取向：服务端落库前归一，后台绕过表单直接 PATCH / POST 也生效。
   * 注意调用顺序：必须在基础攻击归一之后 —— 基础攻击会把 `target_type` 压成单体(1)。
   */
  private normalizePlaceSkill(row: SkillRow): void {
    if (row.target_type !== "0") return;
    row.can_auto = 0;
    row.require_target = 0;
    row.auto_border_key = "";
  }

  /**
   * 同一职业只能有一条基础攻击技能（#1743）
   *
   * 普通攻击的解析是「角色职业 → 该职业的基础攻击」，两条就不知道该用哪条 ——
   * 客户端会按 id 取第一条，运营却在另一条上改数值，表现是「改了没生效」。
   * 比较的是**完全相同的 occupation**：`全职业(4)` 与具体职业不算冲突，
   * 具体职业的那条优先（见客户端 `basicAttackSkillOf`）。
   */
  private assertSingleBasicAttack(row: SkillRow): void {
    const others = this.skillsRepo
      .listAll()
      .filter((item) => item.id !== row.id && item.is_basic_attack === 1 && item.occupation === row.occupation);
    if (!others.length) return;
    const first = others[0];
    throw new BizException(
      BizCode.PARAM_INVALID,
      `职业 ${row.occupation} 已经有基础攻击技能「${first.label}」（${first.id}），每个职业只能有一条` +
        `（要换的话先把「${first.label}」的标记取消）`,
    );
  }

  /**
   * 技能跨字段约束（单字段上下限在 DTO，这里管「字段之间」）
   *
   * 三条都是**真实会出事**的组合，不是形式主义：
   * - 状态型技能没有 statusId → 释放后什么都不发生，玩家会以为技能坏了；
   * - 主动技能一条倍率都没有 → 结算取 `damageCoefficients[level-1]` 拿到 undefined，伤害恒 0；
   * - statusId 指向不存在的状态 → 客户端 apply 时打一条 error 日志，玩家看不到任何反馈。
   *
   * 调用点只在请求动了「分类 / 倍率 / 挂载状态」时进来（见 `updateSkill`）：库里存在
   * 「分类是主动但倍率为空」的历史行，按合并后的行无条件校验会让它们连改名都改不了。
   */
  private assertSkillConsistency(row: SkillRow): void {
    const coefficients = parseDamageCoefficients(row.damage_coefficients);
    if (row.status_id) this.requireStatus(row.status_id);
    // category "2" = 客户端 SkillType.STATUS
    if (row.category === "2" && !row.status_id) {
      throw new BizException(BizCode.PARAM_INVALID, "状态型技能必须配置 statusId（否则释放后什么都不发生）");
    }
    // category "0" = 客户端 SkillType.PROACTIVE（要打出伤害的那种）
    if (row.category === "0" && coefficients.length === 0) {
      throw new BizException(BizCode.PARAM_INVALID, "主动技能至少要有一条伤害系数（否则伤害恒为 0）");
    }
    // 释放行为与分类 / 目标类型的联动（#1166）也归这条链：改分类 / 目标类型同样要保证三者一致
    this.assertSkillBehavior(row);
    // 目标伴随特效的适用范围（#1752）：自身 / 状态技能没有目标，怪物技能拿不到目标位置
    this.assertSkillTargetEffect(row);
  }

  /**
   * 目标伴随特效能配在哪（#1752）
   *
   * 这一列只贴**目标**，所以两条限制都是「有没有目标、客户端知不知道目标在哪」：
   *
   * 1. 自身技能（target_type = 3，状态技能在配置约束下必然是 3）没有目标可贴；
   * 2. 怪物技能没有目标位置可算 —— 怪物施法的广播帧（`RealtimeMonsterCast`）只有
   *    `i` / `s` / `st`，不带被打的玩家、也不带落点，客户端拿到技能 id 也无从知道贴谁。
   *
   * 两条都直接 400。允许配却不播是**最坏的一种**：运营看到下拉里明明选上了，
   * 游戏里什么都没有，还查不出原因。
   */
  private assertSkillTargetEffect(row: SkillRow): void {
    if (!row.target_effect_id) return;
    if (row.owner !== "role") {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `技能 ${row.id} 是怪物技能：怪物施法只广播「怪 + 技能 id」，没有目标与落点的位置可算，` +
          "目标伴随特效播不出来 —— 怪物技能请用「动作伴随特效」",
      );
    }
    if (row.target_type === "3" || row.category === "2") {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `技能 ${row.id} 是自身技能（目标类型 3），没有「目标」可贴 —— 目标伴随特效请改用「动作伴随特效」`,
      );
    }
  }

  /**
   * 释放行为的联动校验（#1166）：只看 behavior ↔ category ↔ targetType 三者一致
   *
   * 单独拆出来是因为 **behavior 是新字段、历史行有包袱**：1008 十步一杀是「分类主动但
   * 倍率空」的历史行，`assertSkillConsistency` 的倍率校验会拦它 —— 只改行为（PATCH
   * `behavior`）不该被那道历史校验挡住，所以只改 behavior 时只跑这条联动。
   */
  private assertSkillBehavior(row: SkillRow): void {
    // behavior 是客户端「释放后做什么」的唯一分发依据，三处不一致 =
    // 客户端和服务端各按自己那一份走，同一个技能两边演的是两出戏。
    // - status ⇔ category "2"：客户端按 behavior 分流到「只上报不结算」，服务端按 category
    //   分流到挂状态；少一边另一边就把它当伤害技能打。
    // - dash ⇒ targetType "0"（区域）：服务端「不查目标、不掷伤害」的分流判据是 target_type，
    //   突进技能送的目标本来就是空的，配成单体会被 unknown_target 拦掉。
    if (row.behavior === "status" && row.category !== "2") {
      throw new BizException(BizCode.PARAM_INVALID, `行为是「自身状态」的技能分类必须是状态(2)（技能 ${row.id}）`);
    }
    if (row.behavior !== "status" && row.category === "2") {
      throw new BizException(BizCode.PARAM_INVALID, `状态型技能（分类 2）的行为必须是「自身状态」(status)（技能 ${row.id}）`);
    }
    if (row.behavior === "dash" && row.target_type !== "0") {
      throw new BizException(BizCode.PARAM_INVALID, `行为是「自身突进」的技能目标类型必须是区域(0)（技能 ${row.id}）`);
    }
  }

  private requireSkill(id: string): SkillRow {
    const row = this.skillsRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.SKILL_NOT_FOUND, `技能 ${id} 不存在`);
    return row;
  }

  private requireStatus(id: string): StatusRow {
    const row = this.statusesRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.STATUS_NOT_FOUND, `状态 ${id} 不存在`);
    return row;
  }

  private requireTitle(id: string): TitleRow {
    const row = this.titles.findById(id);
    if (!row) throw BizException.notFound(BizCode.TITLE_NOT_FOUND, `称号 ${id} 不存在`);
    return row;
  }

  /** 渠道切换时的成长列表序号走向：渠道不变原样保留；切到 upgrade 追加到尾；切走清空 */
  private nextUpgradeOrder(existing: TitleRow, nextChannel: string): number | null {
    if (nextChannel === existing.acquire_channel) return existing.upgrade_order;
    if (nextChannel === AcquireChannel.UPGRADE) return this.titles.maxUpgradeOrder() + 1;
    return null;
  }

  private requireSoul(level: number): SoulRow {
    const row = this.souls.findByLevel(level);
    if (!row) throw BizException.notFound(BizCode.SOUL_NOT_FOUND, `战魂阶数 ${level} 不存在`);
    return row;
  }

  private requireRank(level: number): RankRow {
    const row = this.ranks.findByLevel(level);
    if (!row) throw BizException.notFound(BizCode.RANK_NOT_FOUND, `军衔阶数 ${level} 不存在`);
    return row;
  }

  private requireEquipment(id: string): EquipmentRow {
    const row = this.equipments.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.EQUIPMENT_NOT_FOUND, `装备基础件 ${id} 不存在`);
    return row;
  }

  private requireDrug(id: string): DrugRow {
    const row = this.drugs.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.DRUG_NOT_FOUND, `药品 ${id} 不存在`);
    return row;
  }

  private requireItem(id: string): ItemRow {
    const row = this.items.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.ITEM_NOT_FOUND, `物品 ${id} 不存在`);
    return row;
  }

  private requireMoneyItem(id: string): MoneyItemRow {
    const row = this.moneyItems.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.MONEY_ITEM_NOT_FOUND, `货币物品 ${id} 不存在`);
    return row;
  }

  private requireRebirth(times: number): RebirthRow {
    const row = this.rebirthsRepo.findByTimes(times);
    if (!row) throw BizException.notFound(BizCode.REBIRTH_NOT_FOUND, `第 ${times} 转的配置不存在`);
    return row;
  }

  /**
   * 校验并归一化「所需物品道具清单」（转生 / 军衔 / 称号 / 战魂共用同一份规则，#2367 / #2377 / #2379）
   *
   * 只认后台「物品配置」(items 表) 里真实存在的物品；绑定元宝走各自的独立费用字段，
   * 货币道具与客户端全量字典里的其他 id 都不收。界面是可视化选择器，服务端再验一次
   * 存在性与重复 —— 存进一个不存在的 id 会让玩家永远交不齐。
   */
  private assertItemCosts(
    costs: ReadonlyArray<{ id?: string; count: number }> | undefined,
    scene: string,
  ): RebirthCost[] {
    const out: RebirthCost[] = [];
    const seen = new Set<string>();
    for (const cost of costs ?? []) {
      const id = String(cost.id ?? "").trim();
      if (!id) {
        throw new BizException(BizCode.PARAM_INVALID, `${scene}所需道具必须选一个物品`);
      }
      if (seen.has(id)) {
        throw new BizException(BizCode.PARAM_INVALID, `物品 ${id} 不能重复配置，改数量即可`);
      }
      seen.add(id);
      if (!this.items.findByKey(id)) {
        throw new BizException(BizCode.PARAM_INVALID, `物品道具 ${id} 不存在（后台「物品配置」里没有）`);
      }
      out.push({ kind: "item", id, count: cost.count });
    }
    return out;
  }

  /** 转生消耗清单校验（管理端写入的唯一闸；规则见 `assertItemCosts`） */
  private assertRebirthCosts(costs: ReadonlyArray<RebirthCostInputDto> | undefined): RebirthCost[] {
    return this.assertItemCosts(costs, "转生");
  }

  private requireLevelScroll(id: string): LevelScrollRow {
    const row = this.levelScrolls.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.LEVEL_SCROLL_NOT_FOUND, `升级卷轴 ${id} 不存在`);
    return row;
  }

  private requireMonster(id: string): MonsterRow {
    const row = this.monstersRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.MONSTER_NOT_FOUND, `怪物 ${id} 不存在`);
    return row;
  }

  /**
   * 取怪物的表现行（改行为参数的前提）
   *
   * 行与 `monsters` 一一对应，由新建怪物的同一个事务建好（#1522）。缺行只可能是
   * #1522 之前的历史数据或库被手工改过 —— 后台不该凭空造一行（icon / out 是素材事实，
   * 得由运营选目录），直接 404 让调用方先把行补上。
   */
  private requireMonsterPresentation(id: string): MonsterPresentationRow {
    const row = this.monsterPresentations.getById(id);
    if (!row) {
      throw BizException.notFound(
        BizCode.MONSTER_PRESENTATION_NOT_FOUND,
        `怪物 ${id} 没有资源表现行（与数值行一一对应，新建怪物时会自动建）—— 先补齐这一行再改行为参数`,
      );
    }
    return row;
  }

  private requireNpc(id: string): NpcRow {
    const row = this.npcsRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.NPC_NOT_FOUND, `NPC ${id} 不存在`);
    return row;
  }

  private requireAchievement(id: string): AchievementRow {
    const row = this.achievementsRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.ACHIEVEMENT_NOT_FOUND, `成就 ${id} 不存在`);
    return row;
  }

  /**
   * 成就跨字段约束（单字段上下限在 DTO，这里管「字段之间」）——
   * 两类错都会让玩家「怎么打都不解锁」：
   * - `kill` 的 target 既不是 `"*"` 也不是已配置怪物 → 永远不命中；
   * - `collect` 的 target 不是真实物品 → 背包里永远数不出来；
   * - 奖励物品不存在 → 领取时才炸，而那时玩家已经以为领到了。
   *
   * `level` / `combat` / `quest` / `rebirth` 不看 target（门槛只在 count），传什么都忽略。
   * `reward_title_id` 必须是真实且获取途径为「通过成就领取」的称号 —— 领奖时才发现称号被删
   * 或渠道没放开，会让奖励与称号页「怎么获得」自相矛盾。
   */
  private assertAchievementConsistency(row: AchievementRow): void {
    const target = String(row.condition_target ?? "");
    if (row.condition_type === "kill" && target !== "*") {
      if (!this.monstersRepo.findByKey(target)) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `成就 ${row.id} 的击杀目标 ${target || "(空)"} 不是已配置的怪物（任意怪请写 *）`,
        );
      }
    }
    if (row.condition_type === "collect" && !itemExists(target)) {
      throw new BizException(BizCode.PARAM_INVALID, `成就 ${row.id} 的持有目标 ${target || "(空)"} 不是已配置的物品`);
    }
    for (const item of parseRewardItems(row.reward_items)) {
      if (!itemExists(item.goodId)) {
        throw new BizException(BizCode.PARAM_INVALID, `成就 ${row.id} 的奖励物品 ${item.goodId} 不存在`);
      }
    }
    const titleId = String(row.reward_title_id ?? "").trim();
    if (titleId) this.assertAchievementRewardTitle(titleId);
  }

  /**
   * 成就奖励称号的前置校验（**只读，不替运营改称号渠道**）
   *
   * 运营先在称号配置页把获取途径手动改为「通过成就领取」（`achievement`），
   * 成就页的候选清单只列这类称号；服务端守住同一条边界，绕过表单直调接口也改不了别的渠道。
   */
  private assertAchievementRewardTitle(titleId: string): TitleRow {
    const title = this.titles.findById(titleId);
    if (!title) {
      throw new BizException(BizCode.PARAM_INVALID, `成就的奖励称号 ${titleId} 不存在`);
    }
    if (title.acquire_channel !== AcquireChannel.ACHIEVEMENT) {
      const label = ACQUIRE_CHANNEL_LABELS[title.acquire_channel as AcquireChannelValue] ?? title.acquire_channel;
      throw new BizException(
        BizCode.PARAM_INVALID,
        `称号「${title.label}」的获取途径是「${label}」，不能设为成就奖励 —— 请先在称号配置页改为「通过成就领取」`,
      );
    }
    return title;
  }

  private requireQuest(id: string): QuestRow {
    const row = this.questsRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.QUEST_NOT_FOUND, `任务 ${id} 不存在`);
    return row;
  }

  /**
   * 任务跨字段约束（单字段上下限在 DTO，这里管「字段之间」）——
   * 四条都是真实会出事的组合：
   * - 目标键指向不存在的怪物 / NPC / 物品 → 任务永远做不完；
   * - 发布 NPC 不存在 → 客户端头顶标记没有落点；
   * - prevQuestId 指向不存在的任务或成环 → 后继任务永远接不了；
   * - 奖励物品不存在 → 交付时才炸，玩家看着「可交付」按钮点不出结果。
   */
  private assertQuestConsistency(row: QuestRow): void {
    // #2183：talk 目标已删除，只认 kill / collect；存量 talk 行由一次性脚本清掉。
    if (row.objective_type === "kill") {
      if (!this.monstersRepo.findByKey(String(row.objective_target))) {
        throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的击杀目标 ${row.objective_target} 不是已配置的怪物`);
      }
    } else if (!itemExists(row.objective_target)) {
      throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的收集目标 ${row.objective_target} 不是已配置的物品`);
    }
    if (row.npc_id && !this.npcsRepo.findByKey(String(row.npc_id))) {
      throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的发布 NPC ${row.npc_id} 不是已配置的 NPC`);
    }
    if (row.prev_quest_id) {
      if (row.prev_quest_id === row.id) {
        throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的前置不能是自己`);
      }
      const chain = new Map(this.questsRepo.listAll().map((item) => [item.id, item.prev_quest_id]));
      if (!chain.has(row.prev_quest_id)) {
        throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的前置 ${row.prev_quest_id} 不存在`);
      }
      // 沿前置链向上走：走回自己 = 成环（链上任何一环成环都会让后继永远接不了）
      chain.set(row.id, row.prev_quest_id);
      const seen = new Set<string>([row.id]);
      let cursor = row.prev_quest_id;
      while (cursor) {
        if (seen.has(cursor)) {
          throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的前置链成环（经过 ${cursor}）`);
        }
        seen.add(cursor);
        cursor = chain.get(cursor) ?? "";
      }
    }
    for (const item of parseRewardItems(row.reward_items)) {
      if (!itemExists(item.goodId)) {
        throw new BizException(BizCode.PARAM_INVALID, `任务 ${row.id} 的奖励物品 ${item.goodId} 不存在`);
      }
    }
  }

  private requireFashion(id: string): FashionRow {
    const row = this.fashionsRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.FASHION_NOT_FOUND, `时装 ${id} 不存在`);
    return row;
  }

  //#region 红包 / 贵族 / 兑换比例（#1798）

  // —— 兑换比例（全服单行；空表合法，红包使用时会明确报错）——

  getExchangeRate(): ExchangeRateDto {
    return ExchangeRateDto.from(this.exchangeRates.get());
  }

  /**
   * 设置比例：单行 upsert
   *
   * **不进运行时缓存**：兑换是「点一下就到账」的资金路径，`RolesService.useRedPacket`
   * 每次现读库。运营改完比例，下一发红包立刻按新值算；已入账的账本与已累计的
   * 充值额度都不回溯重算（额度记的是元，比例只是「元 → 绑定元宝」的换算尺）。
   */
  updateExchangeRate(dto: UpdateExchangeRateDto): ExchangeRateDto {
    this.exchangeRates.upsert(dto.bindGoldPerYuan, Date.now());
    this.touchRuntime();
    return ExchangeRateDto.from(this.exchangeRates.get());
  }

  // —— 红包（独立道具品类，可增删改行）——

  listRedPackets(query: RedPacketQueryDto): PageResult<RedPacketDto> {
    const options: RedPacketListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.redPackets.list(options);
    const total = this.redPackets.count(options);
    return { list: rows.map(RedPacketDto.from), total, page: options.page, size: options.size };
  }

  /** 配置快照用：全部行（额度 → id；客户端背包按这个顺序陈列） */
  listRedPacketRows(): RedPacketRow[] {
    return this.redPackets.listAll();
  }

  createRedPacket(dto: CreateRedPacketDto): RedPacketDto {
    const draft = redPacketDraftOf(dto.amountYuan);
    const id = newUuid();
    const row: RedPacketRow = {
      id,
      label: dto.label !== undefined ? dto.label : draft.label,
      description: dto.description !== undefined ? dto.description : draft.description,
      icon: dto.icon !== undefined ? dto.icon : "",
      amount_yuan: dto.amountYuan,
      max_stack: dto.maxStack ?? RED_PACKET_STACK_DEFAULT,
      sell_price: dto.sellPrice ?? 0,
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.redPackets.insert(row);
    // 红包要进运行时缓存（五出口：类型 / 名称 / 绑定 / 售价 / 堆叠）
    this.touchRuntime();
    return RedPacketDto.from(this.requireRedPacket(id));
  }

  updateRedPacket(id: string, dto: UpdateRedPacketDto): RedPacketDto {
    const existing = this.requireRedPacket(id);
    const next: RedPacketRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      amount_yuan: dto.amountYuan ?? existing.amount_yuan,
      max_stack: dto.maxStack ?? existing.max_stack,
      sell_price: dto.sellPrice ?? existing.sell_price,
      bind_on_drop: dto.bindOnDrop === undefined ? existing.bind_on_drop : dto.bindOnDrop ? 1 : 0,
      broadcast_on_gain: dto.broadcastOnGain === undefined ? existing.broadcast_on_gain : dto.broadcastOnGain ? 1 : 0,
      updated_at: Date.now(),
    };
    this.redPackets.update(next);
    this.touchRuntime();
    return RedPacketDto.from(this.requireRedPacket(id));
  }

  /** 只删配置行，不碰玩家存档（背包里旧 id 的格子安静跳过） */
  removeRedPacket(id: string): RemoveRedPacketResultDto {
    this.requireRedPacket(id);
    const { changes } = this.redPackets.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  private requireRedPacket(id: string): RedPacketRow {
    const row = this.redPackets.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.RED_PACKET_NOT_FOUND, `红包 ${id} 不存在`);
    return row;
  }

  // —— 贵族等级（读时现算最高档，可增删改行）——

  listNobles(query: NobleQueryDto): PageResult<NobleDto> {
    const options: NobleListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.nobles.list(options);
    const total = this.nobles.count(options);
    return {
      list: rows.map((row) => NobleDto.from(row, this.nobleTitleMap(), this.effectsMap())),
      total,
      page: options.page,
      size: options.size,
    };
  }

  createNoble(dto: CreateNobleDto): NobleDto {
    this.assertNobleStatusIds(dto.statusIds);
    if (dto.titleId) this.assertNobleTitleId(dto.titleId);
    if (dto.effectId) this.assertNobleEffectId(dto.effectId);
    const row: NobleRow = {
      id: newUuid(),
      label: dto.label,
      description: dto.description ?? "",
      icon: dto.icon ?? "",
      threshold: dto.threshold,
      status_ids: serializeNobleStatusIds(dto.statusIds),
      discount: parseNobleDiscount(dto.discount ?? 0),
      title_id: dto.titleId ?? "",
      effect_id: dto.effectId ?? "",
      updated_at: Date.now(),
    };
    this.nobles.insert(row);
    // 贵族判定直读库、不进缓存；仍走一次全量重装，让状态定义与版本链保持一致
    this.touchRuntime();
    return NobleDto.from(this.requireNoble(row.id), this.nobleTitleMap(), this.effectsMap());
  }

  updateNoble(id: string, dto: UpdateNobleDto): NobleDto {
    const existing = this.requireNoble(id);
    if (dto.statusIds !== undefined) this.assertNobleStatusIds(dto.statusIds);
    if (dto.titleId !== undefined && dto.titleId) this.assertNobleTitleId(dto.titleId);
    if (dto.effectId !== undefined && dto.effectId) this.assertNobleEffectId(dto.effectId);
    const next: NobleRow = {
      ...existing,
      label: dto.label ?? existing.label,
      description: dto.description ?? existing.description,
      icon: dto.icon ?? existing.icon,
      threshold: dto.threshold ?? existing.threshold,
      // 传了就是整份替换（去重 + 截断由序列化函数统一做）
      status_ids: dto.statusIds !== undefined ? serializeNobleStatusIds(dto.statusIds) : existing.status_ids,
      discount: dto.discount !== undefined ? parseNobleDiscount(dto.discount) : existing.discount,
      title_id: dto.titleId !== undefined ? dto.titleId : existing.title_id,
      effect_id: dto.effectId !== undefined ? dto.effectId : existing.effect_id,
      updated_at: Date.now(),
    };
    this.nobles.update(next);
    this.touchRuntime();
    return NobleDto.from(this.requireNoble(id), this.nobleTitleMap(), this.effectsMap());
  }

  removeNoble(id: string): RemoveNobleResultDto {
    this.requireNoble(id);
    const { changes } = this.nobles.remove(id);
    this.touchRuntime();
    return { id, removed: changes };
  }

  private requireNoble(id: string): NobleRow {
    const row = this.nobles.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.NOBLE_NOT_FOUND, `贵族等级 ${id} 不存在`);
    return row;
  }

  /**
   * 状态 id 清单校验（#1798）：每个都必须是**已存在的角色状态**
   *
   * 挂一个查不到的 id 等于「配了但没生效」，而状态层是安静跳过 —— 运营在页面上看不出
   * 任何异常，玩家却少一条特权。怪物状态同理：`owner = monster` 的状态没有玩家侧的
   * 图标 / 倍率语义，挂上来只会让两边判定分裂。
   */
  private assertNobleStatusIds(ids: readonly string[]): void {
    for (const statusId of ids) {
      const row = this.statusesRepo.findByKey(statusId);
      if (!row || row.owner !== "role") {
        throw BizException.conflict(
          BizCode.NOBLE_STATUS_INVALID,
          `状态 ${statusId || "(空)"} 不存在或不是角色状态 —— 贵族等级只能挂角色状态`,
        );
      }
    }
  }

  /**
   * 贵族真关联的称号必须存在且获取方式是「贵族等级赠送」（#1957 / #1974）
   *
   * 渠道标签与真关联必须说的是同一句话：挂一个 `upgrade` / `grant` 的称号，玩家侧
   * 看到的获取方式就对不上实际发放路径。点名当前渠道让运营先去称号页改，不静默改行。
   */
  private assertNobleTitleId(titleId: string): void {
    const row = this.titles.findById(titleId);
    if (!row) {
      throw BizException.conflict(BizCode.NOBLE_STATUS_INVALID, `称号 #${titleId} 不存在 —— 贵族等级只能关联已有称号`);
    }
    if (row.acquire_channel !== AcquireChannel.NOBLE) {
      const label = ACQUIRE_CHANNEL_LABELS[row.acquire_channel as keyof typeof ACQUIRE_CHANNEL_LABELS] ?? row.acquire_channel;
      throw BizException.conflict(
        BizCode.NOBLE_TITLE_CHANNEL_INVALID,
        `称号 #${titleId} 的获取方式是「${label}」—— 贵族等级只能关联「贵族等级赠送」的称号，先去称号页改获取方式再关联`,
      );
    }
  }

  /** 贵族真关联的特效必须存在（#1957）：与技能伴随特效同一套存在性校验 */
  private assertNobleEffectId(effectId: string): void {
    this.effectValue(effectId);
  }

  /** 贵族 DTO 展开关联称号用：一次读全量建 Map（称号是百行级小表，代价可忽略） */
  private nobleTitleMap(): Map<string, TitleDto> {
    return new Map(
      this.titles.list({ page: 1, size: 1_000_000 }).map((row) => [row.id, TitleDto.from(row)]),
    );
  }

  //#endregion

  //#region 抽奖奖池（#1818）

  listLotteryPools(query: LotteryPoolQueryDto): LotteryPoolPageDto {
    const options: LotteryPoolListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.lottery.list(options);
    const total = this.lottery.count(options);
    const counts = this.lottery.countItemsByPool(rows.map((row) => row.id));
    return {
      list: rows.map((row) => LotteryPoolDto.from(row, counts.get(row.id) ?? 0)),
      total,
      page: options.page,
      size: options.size,
      // 全库启用数（不受本页关键字筛选影响）——管理端据此显示「已启用 X / 5」（#2161）
      enabledCount: this.lottery.countEnabled(),
    };
  }

  getLotteryPool(id: string): LotteryPoolDetailDto {
    const row = this.requireLotteryPool(id);
    return this.lotteryPoolDetailOf(row);
  }

  createLotteryPool(dto: CreateLotteryPoolDto): LotteryPoolDetailDto {
    const items = dto.items ?? [];
    this.assertLotteryItems(items);
    const enabled = dto.enabled === undefined ? 1 : dto.enabled ? 1 : 0;
    // 名额校验与落库同事务：并发建池时不会一起挤过上限（#2161）
    const id = this.lottery.transaction(() => {
      this.assertLotteryEnabledCapacity(enabled);
      const row: LotteryPoolRow = {
        id: newUuid(),
        name: dto.name,
        activity_key: this.assertActivityKey(dto.activityKey),
        cost_bind_gold: dto.costBindGold,
        daily_limit: dto.dailyLimit ?? 0,
        enabled,
        // 缺省排最后：取现有最大序号 + 1（空表从 0 起），运营不用手填
        sort_order: dto.sortOrder ?? this.maxLotterySortOrder(),
        updated_at: Date.now(),
      };
      this.lottery.insert(row);
      this.lottery.replaceItems(row.id, items);
      return row.id;
    });
    return this.getLotteryPool(id);
  }

  updateLotteryPool(id: string, dto: UpdateLotteryPoolDto): LotteryPoolDetailDto {
    this.lottery.transaction(() => {
      const existing = this.requireLotteryPool(id);
      const enabled = dto.enabled === undefined ? existing.enabled : dto.enabled ? 1 : 0;
      // 只有「从停用改成启用」才占新名额；本就启用 / 改成停用都不该被拦（#2161）
      if (enabled === 1 && existing.enabled !== 1) this.assertLotteryEnabledCapacity(enabled);
      const row: LotteryPoolRow = {
        ...existing,
        name: dto.name ?? existing.name,
        activity_key: dto.activityKey === undefined ? existing.activity_key : this.assertActivityKey(dto.activityKey),
        cost_bind_gold: dto.costBindGold ?? existing.cost_bind_gold,
        daily_limit: dto.dailyLimit ?? existing.daily_limit,
        enabled,
        sort_order: dto.sortOrder ?? existing.sort_order,
        updated_at: Date.now(),
      };
      this.lottery.update(row);
    });
    return this.getLotteryPool(id);
  }

  /** 连删物品行；限抽计数是运行时数据，没人读、随天号自然作废，不清 */
  removeLotteryPool(id: string): RemoveLotteryPoolResultDto {
    this.requireLotteryPool(id);
    const removedItems = this.lottery.countItems(id);
    const { changes } = this.lottery.remove(id);
    this.lottery.replaceItems(id, []);
    return { id, removed: changes, removedItems };
  }

  saveLotteryPoolItems(id: string, dto: SaveLotteryItemsDto): LotteryPoolDetailDto {
    this.requireLotteryPool(id);
    this.assertLotteryItems(dto.items);
    this.lottery.replaceItems(id, dto.items);
    return this.getLotteryPool(id);
  }

  private requireLotteryPool(id: string): LotteryPoolRow {
    const row = this.lottery.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.LOTTERY_POOL_NOT_FOUND, `奖池 ${id} 不存在`);
    return row;
  }

  /**
   * 启用池名额校验（#2161）：同时最多 `LOTTERY_ENABLED_POOL_MAX` 个启用池。
   *
   * 调用方只在「本次写入会新增一个启用池」时调它（新建勾启用 / 停用改启用）。
   * 校验必须在 `lottery.transaction` 里、与落库同事务，否则并发能一起挤过上限。
   * 超限抛 409 + `LOTTERY_ENABLED_POOL_LIMIT`；失败请求不写任何行。
   */
  private assertLotteryEnabledCapacity(enabled: number): void {
    if (enabled !== 1) return;
    const used = this.lottery.countEnabled();
    if (used >= LOTTERY_ENABLED_POOL_MAX) {
      throw BizException.conflict(
        BizCode.LOTTERY_ENABLED_POOL_LIMIT,
        `最多同时启用 ${LOTTERY_ENABLED_POOL_MAX} 个奖池（当前已启用 ${used} 个）；请先停用其它奖池`,
      );
    }
  }

  private lotteryPoolDetailOf(row: LotteryPoolRow): LotteryPoolDetailDto {
    const items = this.lottery.listItems(row.id);
    const totalWeight = items.reduce((sum, item) => sum + Math.max(1, item.weight), 0);
    const chancePctOf = (weight: number): number =>
      totalWeight > 0 ? Math.round((weight / totalWeight) * 10000) / 100 : 0;
    return LotteryPoolDetailDto.fromRow(
      row,
      items.length,
      items.map((item) => LotteryItemDto.from({ ...item, weight: Math.max(1, item.weight) }, chancePctOf(item.weight))),
    );
  }

  /** 现有池子的最大展示序号 + 1（新建缺省排最后） */
  private maxLotterySortOrder(): number {
    const rows = this.lottery.listAll();
    return rows.reduce((max, row) => Math.max(max, row.sort_order + 1), 0);
  }

  /**
   * 物品清单校验（#1818）：**全对才落库**
   *
   * 三道闸共用一个码（50166）：物品 id 必须在物品总表里（`itemTypeOf` 认得出 ——
   * 装备变体 / 药品 / 材料 / 货币道具 / 升级卷轴 / 回城石 / 红包全算）、同池不得重复、
   * 行数不得超上限（DTO 已拦，这里再兜一道防直调）。
   * 配一个查不到的 id 等于「配了但抽不出来」，抽奖结算会把它静默跳过 —— 运营看不出任何异常。
   *
   * `isGrand` 现在可勾任意多条（客户端展示框数量 = 勾了大奖的条目数；未勾的小奖不展示，
   * 但仍按权重参与 roll），不再做「每池最多一条」的限制。
   */
  private assertLotteryItems(items: ReadonlyArray<{ goodId: string; isGrand?: boolean }>): void {
    if (items.length > LOTTERY_ITEMS_PER_POOL_MAX) {
      throw BizException.conflict(BizCode.LOTTERY_ITEM_INVALID, `物品清单最多 ${LOTTERY_ITEMS_PER_POOL_MAX} 条`);
    }
    const seen = new Set<string>();
    for (const item of items) {
      const goodId = (item.goodId ?? "").trim();
      if (!itemTypeOf(goodId)) {
        throw BizException.conflict(BizCode.LOTTERY_ITEM_INVALID, `物品 ${goodId || "(空)"} 不存在 —— 奖池只能配已有物品`);
      }
      if (seen.has(goodId)) {
        throw BizException.conflict(BizCode.LOTTERY_ITEM_INVALID, `物品 ${goodId} 在清单里重复出现`);
      }
      seen.add(goodId);
    }
  }

  /** 奖池关联的客户端活动 key 校验：空 = 不挂活动；非空必须是活动管理里已配的固定 key */
  private assertActivityKey(key?: string): string {
    const value = (key ?? "").trim();
    if (!value) return "";
    if (!ACTIVITY_KEY_PATTERN.test(value)) {
      throw new BizException(BizCode.ACTIVITY_KEY_INVALID, "活动 key 只能由小写字母开头，后接小写字母 / 数字 / 下划线");
    }
    if (!this.activity.findByKey(value)) {
      throw BizException.notFound(BizCode.ACTIVITY_NOT_FOUND, `活动「${value}」不存在 —— 请先在活动管理里新增该固定 key`);
    }
    return value;
  }

  //#endregion

  //#region 客户端活动入口

  listActivityEntries(query: ActivityEntryQueryDto): ActivityEntryPageDto {
    const options: ActivityEntryListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.activity.list(options);
    const total = this.activity.count(options);
    const poolCounts = new Map<string, number>();
    for (const pool of this.lottery.listAll()) {
      if (pool.activity_key) poolCounts.set(pool.activity_key, (poolCounts.get(pool.activity_key) ?? 0) + 1);
    }
    return {
      list: rows.map((row) => ActivityEntryDto.from(row, poolCounts.get(row.key) ?? 0)),
      total,
      page: options.page,
      size: options.size,
    };
  }

  getActivityEntry(id: string): ActivityEntryDto {
    const row = this.requireActivityEntry(id);
    const poolCount = this.lottery.listAll().filter((pool) => pool.activity_key === row.key).length;
    return ActivityEntryDto.from(row, poolCount);
  }

  createActivityEntry(dto: CreateActivityEntryDto): ActivityEntryDto {
    if (this.activity.findByKey(dto.key)) {
      throw BizException.conflict(BizCode.ACTIVITY_KEY_DUPLICATE, `活动固定 key「${dto.key}」已存在`);
    }
    const row = {
      id: newUuid(),
      name: dto.name,
      key: dto.key,
      enabled: dto.enabled === undefined ? 1 : dto.enabled ? 1 : 0,
      sort_order: dto.sortOrder ?? this.maxActivitySortOrder(),
      updated_at: Date.now(),
    };
    this.activity.insert(row);
    return this.getActivityEntry(row.id);
  }

  updateActivityEntry(id: string, dto: UpdateActivityEntryDto): ActivityEntryDto {
    this.activity.transaction(() => {
      const existing = this.requireActivityEntry(id);
      const nextKey = dto.key ?? existing.key;
      if (nextKey !== existing.key && this.activity.findByKey(nextKey)) {
        throw BizException.conflict(BizCode.ACTIVITY_KEY_DUPLICATE, `活动固定 key「${nextKey}」已存在`);
      }
      const row = {
        ...existing,
        name: dto.name ?? existing.name,
        key: nextKey,
        enabled: dto.enabled === undefined ? existing.enabled : dto.enabled ? 1 : 0,
        sort_order: dto.sortOrder ?? existing.sort_order,
        updated_at: Date.now(),
      };
      this.activity.update(row);
      // 固定 key 改了，已挂到该活动的奖池同步迁移，避免引用悬空
      if (nextKey !== existing.key) {
        for (const pool of this.lottery.listAll()) {
          if (pool.activity_key !== existing.key) continue;
          this.lottery.update({ ...pool, activity_key: nextKey, updated_at: Date.now() });
        }
      }
    });
    return this.getActivityEntry(id);
  }

  removeActivityEntry(id: string): RemoveActivityEntryResultDto {
    const row = this.requireActivityEntry(id);
    const used = this.activity.countPoolsByKey(row.key);
    if (used > 0) {
      throw BizException.conflict(BizCode.ACTIVITY_IN_USE, `还有 ${used} 个奖池挂在活动「${row.key}」上，请先改掉奖池的活动选择`);
    }
    const { changes } = this.activity.remove(id);
    return { id, removed: changes };
  }

  private requireActivityEntry(id: string) {
    const row = this.activity.findById(id);
    if (!row) throw BizException.notFound(BizCode.ACTIVITY_NOT_FOUND, `活动 ${id} 不存在`);
    return row;
  }

  private maxActivitySortOrder(): number {
    return this.activity.listAll().reduce((max, row) => Math.max(max, row.sort_order + 1), 0);
  }

  //#endregion
}


/** 行属性列名（flatAttributes / attributeColumns 共用的键集合） */
type AttrColumnNames =
  | "max_hp"
  | "hp_recover"
  | "physical_attack_min"
  | "physical_attack_max"
  | "magic_attack_min"
  | "magic_attack_max"
  | "taoist_attack_min"
  | "taoist_attack_max"
  | "physical_defense_min"
  | "physical_defense_max"
  | "magic_defense_min"
  | "magic_defense_max"
  | "taoist_defense_min"
  | "taoist_defense_max";

/** 嵌套属性对象 → 拍平行属性列（update 合并后写库用） */
function attributeColumns(attributes: ConfigAttributesDto): Pick<TitleRow, AttrColumnNames> {
  const pair = (key: (typeof RANGE_KEYS)[number]): [number, number] => {
    const value = attributes[key];
    return [value.min, value.max];
  };
  return {
    max_hp: attributes.maxHp,
    hp_recover: attributes.hpRecover,
    physical_attack_min: pair("physicalAttack")[0],
    physical_attack_max: pair("physicalAttack")[1],
    magic_attack_min: pair("magicAttack")[0],
    magic_attack_max: pair("magicAttack")[1],
    taoist_attack_min: pair("taoistAttack")[0],
    taoist_attack_max: pair("taoistAttack")[1],
    physical_defense_min: pair("physicalDefense")[0],
    physical_defense_max: pair("physicalDefense")[1],
    magic_defense_min: pair("magicDefense")[0],
    magic_defense_max: pair("magicDefense")[1],
    taoist_defense_min: pair("taoistDefense")[0],
    taoist_defense_max: pair("taoistDefense")[1],
  };
}

/**
 * 属性列全零（新建装备不给模板时的底：一件「能吃能穿但没有任何加成」的白装）
 *
 * 直接写出 14 个 0 而不是 `attributesFromRow(空对象)` —— 后者要靠 `undefined` → NaN 兜底，
 * 这里少一层推理：新建的行每一列都是显式的。
 */
function zeroAttributeColumns(): Pick<TitleRow, AttrColumnNames> {
  return {
    max_hp: 0,
    hp_recover: 0,
    physical_attack_min: 0,
    physical_attack_max: 0,
    magic_attack_min: 0,
    magic_attack_max: 0,
    taoist_attack_min: 0,
    taoist_attack_max: 0,
    physical_defense_min: 0,
    physical_defense_max: 0,
    magic_defense_min: 0,
    magic_defense_max: 0,
    taoist_defense_min: 0,
    taoist_defense_max: 0,
  };
}

/** 8 向位置的零值（新建且不给模板时：客户端按 `(0,0)` 画在脚底锚点上，不会画到屏幕外） */
function zeroPositions(): string {
  return JSON.stringify(Array.from({ length: EQUIPMENT_DIRECTIONS }, () => ({ x: 0, y: 0 })));
}


/**
 * 区间属性的组合校验（0 ≤ min ≤ max）
 *
 * 单字段的「非负 / 整数」交给 DTO；「min ≤ max」是跨字段约束，只有 service
 * 拿到合并后的完整对象才能判（只传 attributes 一半是判不了的——它本来就是整份替换）。
 */
function assertAttributeRanges(attributes: ConfigAttributesDto): void {
  for (const key of RANGE_KEYS) {
    const { min, max } = attributes[key];
    if (min > max) {
      throw new BizException(BizCode.PARAM_INVALID, "属性下限不能大于上限");
    }
  }
}

/** 怪物行属性列名（flatMonsterAttributes / monsterAttributeColumns 共用的键集合） */
type MonsterAttrColumnNames =
  | "physical_attack_min"
  | "physical_attack_max"
  | "magic_attack_min"
  | "magic_attack_max"
  | "taoist_attack_min"
  | "taoist_attack_max"
  | "physical_defense_min"
  | "physical_defense_max"
  | "magic_defense_min"
  | "magic_defense_max"
  | "taoist_defense_min"
  | "taoist_defense_max";

/** 怪物六项区间：DTO 形状（{min,max}）→ 拍平行属性列 */
function monsterAttributeColumns(attributes: MonsterAttributesDto): Pick<MonsterRow, MonsterAttrColumnNames> {
  return {
    physical_attack_min: attributes.physicalAttack.min,
    physical_attack_max: attributes.physicalAttack.max,
    magic_attack_min: attributes.magicAttack.min,
    magic_attack_max: attributes.magicAttack.max,
    taoist_attack_min: attributes.taoistAttack.min,
    taoist_attack_max: attributes.taoistAttack.max,
    physical_defense_min: attributes.physicalDefense.min,
    physical_defense_max: attributes.physicalDefense.max,
    magic_defense_min: attributes.magicDefense.min,
    magic_defense_max: attributes.magicDefense.max,
    taoist_defense_min: attributes.taoistDefense.min,
    taoist_defense_max: attributes.taoistDefense.max,
  };
}


/**
 * 怪物区间属性的组合校验（0 ≤ min ≤ max）
 *
 * 与 assertAttributeRanges 同一口径，但作用于 MonsterAttributesDto（六项、无 maxHp/hpRecover）。
 * 区间值非负交给 DTO（@Min）；「min ≤ max」是跨字段约束，只有 service 判得了。
 */
function assertMonsterAttributeRanges(attributes: MonsterAttributesDto): void {
  const ranges = [
    attributes.physicalAttack,
    attributes.magicAttack,
    attributes.taoistAttack,
    attributes.physicalDefense,
    attributes.magicDefense,
    attributes.taoistDefense,
  ];
  for (const { min, max } of ranges) {
    if (min > max) {
      throw new BizException(BizCode.PARAM_INVALID, "属性下限不能大于上限");
    }
  }
}

/**
 * 动作速度覆盖的键 / 值校验（#751）
 *
 * 两种错都只在「跑起来才看得见」，所以宁可写不进去：
 * - **键不在白名单**：怪物素材只有 stand / walk / attack / injured / die 五个动作有帧，
 *   给 `attackNear` 配了速度也不会播（客户端回退待机）—— 存进去等于假装生效；
 * - **值越界**：0 会让帧不动、负数会让 `AnimationState` 行为未定义。
 *
 * 空对象合法（= 清空回全局默认 `speed_settings.monsterSpeedRate`），所以这里不看「有没有键」。
 */
function assertMonsterSpeedRate(speedRate: Record<string, number>): void {
  const unknown = Object.keys(speedRate).filter((key) => !(MONSTER_ACTION_KEYS as readonly string[]).includes(key));
  if (unknown.length > 0) {
    throw new BizException(
      BizCode.PARAM_INVALID,
      `动作「${unknown.join("、")}」在怪物素材里没有帧，只能覆盖 ${MONSTER_ACTION_KEYS.join(" / ")}`,
    );
  }
  for (const [key, value] of Object.entries(speedRate)) {
    const rate = Number(value);
    if (!Number.isFinite(rate) || rate < MONSTER_SPEED_RATE_MIN || rate > MONSTER_SPEED_RATE_MAX) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `动作「${key}」的速度倍率需在 ${MONSTER_SPEED_RATE_MIN}~${MONSTER_SPEED_RATE_MAX} 之间`,
      );
    }
  }
}

/**
 * 行为参数的部分更新 → 整行（#751）
 *
 * 缺省字段补成库里现值：`aggressive` / `detectRange` / `moveSpeed` 不传就不改；
 * `speedRate` **不传 = 不改、传 `{}` = 清空回默认**（客户端是
 * `{...speed_settings.monsterSpeedRate, ...行里的覆盖}`，清空 = 让覆盖为空）。
 * 几何列一个都不在这里出现 —— 那是生成器的地盘。
 */
function mergeMonsterBehavior(current: MonsterPresentationRow, patch: UpdateMonsterPresentationDto): MonsterBehaviorRow {
  return {
    id: current.id,
    aggressive: patch.aggressive === undefined ? current.aggressive : patch.aggressive ? 1 : 0,
    detect_range: patch.detectRange ?? current.detect_range,
    move_speed: patch.moveSpeed ?? current.move_speed,
    speed_rate: patch.speedRate === undefined ? current.speed_rate : JSON.stringify(patch.speedRate),
    updated_at: Date.now(),
  };
}

/** 运营表现参数（#2339）：不传的字段沿用库里现值，几何列不在这里出现 */
function mergeMonsterAppearance(current: MonsterPresentationRow, patch: UpdateMonsterPresentationDto): MonsterAppearanceRow {
  return {
    id: current.id,
    select_width: patch.selectSize?.width ?? current.select_width,
    select_height: patch.selectSize?.height ?? current.select_height,
    select_sizes: patch.selectSizes ? serializeSelectSizes(patch.selectSizes) : current.select_sizes,
    scale_x: patch.scaleX ?? current.scale_x,
    scale_y: patch.scaleY ?? current.scale_y,
    positions: patch.positions ? serializeMonsterPositions(patch.positions) : current.positions,
    updated_at: Date.now(),
  };
}

/**
 * 几何基准帧（#1556）：图集 stand 是 8 向 × 4 帧，帧名 `d<方向>_<序号>`；方向 4 = 正面（DOWN）第 0 帧
 *
 * 与 `client/tools/gen-monster-config.cjs` 的 `STAND_BASE_FRAME` **同一口径** —— 改成别的帧
 * 两边必须一起改，否则「服务端自动量的」和「生成器批量重算的」会给出不同结果。
 */
const MONSTER_STAND_BASE_FRAME = "d4_00.png";

/** 量一只怪的表现几何（表里四列的来源，见 `measureMonsterGeometry`） */

/**
 * 量素材目录 `stand` 图集的基准帧（#1556）
 *
 * 表里四列都是这里的纯换算，**没有一处人工判断**：
 * - `content_width` / `content_height` ← `spriteSourceSize`（原始画布尺寸，含透明留白，不裁剪空白）
 * - `out_offset_x` / `out_offset_y` ← `-spriteOffset`（裁剪区中心相对画布中心的反向偏移）
 *
 * 量不出来**不抛错**：素材可以先配数值后补，缺一帧不该让人存不了目录。返回原因交给
 * 管理端显示（`geometryNote`），几何按 0 落库（与「从没量过」同一状态，消费侧本来就有
 * 「尺寸未知」的兜底）。
 */
function measureMonsterGeometry(outRoot: string, dir: string): { geometry: MonsterGeometry; note: string } {
  const ZERO: MonsterGeometry = { width: 0, height: 0, offsetX: 0, offsetY: 0 };
  const plistPath = path.join(outRoot, dir, "stand", "stand.plist");
  let plist: string;
  try {
    plist = fs.readFileSync(plistPath, "utf8");
  } catch {
    return { geometry: ZERO, note: `缺 stand/stand.plist，量不出几何` };
  }

  const start = plist.indexOf(`<key>${MONSTER_STAND_BASE_FRAME}</key>`);
  if (start < 0) return { geometry: ZERO, note: `图集里没有基准帧 ${MONSTER_STAND_BASE_FRAME}` };
  // 截到这一帧的 `</dict>` 为止：不按固定字符数切窗口，帧块长短变了也不会读到隔壁帧的字段
  const end = plist.indexOf("</dict>", start);
  const seg = end > start ? plist.slice(start, end) : plist.slice(start);

  const tuple = (name: string): number[] | null => {
    const m = new RegExp(`<key>${name}</key>\\s*<string>\\{([^}]+)\\}`).exec(seg);
    if (!m) return null;
    const parts = m[1].split(",").map((v) => Number(v.trim()));
    return parts.length === 2 && parts.every((v) => Number.isFinite(v)) ? parts : null;
  };
  // 不裁剪空白：几何取原始画布（spriteSourceSize），不用 trim 后的 spriteSize（#2347）。
  const size = tuple("spriteSourceSize");
  if (!size) return { geometry: ZERO, note: `基准帧缺 spriteSourceSize` };
  const offset = tuple("spriteOffset") ?? [0, 0];
  return {
    geometry: { width: size[0], height: size[1], offsetX: -offset[0], offsetY: -offset[1] },
    note: "",
  };
}

/**
 * 资源路径的最后一段（`monster/out/1` → `1`；顺手去掉可能带的 `.png` 与尾斜杠）
 *
 * 表现表里的 `icon` / `out` 是完整相对路径（`monster/icon/<名>` / `monster/out/<目录>`，
 * #1542 之前由 key 推导，之后由运营选目录），而清单与扫盘只关心最后一段 ——
 * 带不带扩展名、带不带尾斜杠两种历史写法在这里统一。
 */
function resourceTail(value: string): string {
  const tail = value.split("/").filter(Boolean).pop() ?? "";
  return tail.replace(/\.png$/i, "");
}

/** `Map<string, string[]>` 追加（清单里的 `usedBy` 反查用；表现表按 id 唯一，不会重复） */
function pushToUsers(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** 怪物 key 排序：纯数字按数值（10 排在 2 后面），其余按字典 —— 与管理端列表的 key 口径一致 */
function compareMonsterKeys(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (a !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.localeCompare(b, "en", { numeric: true });
}

/**
 * 档数变化时把颜色数组对齐到新长度（#720）
 *
 * 只在「这次调用没传颜色」时兜：截短（缩档丢掉多余色）/ 用最后一色垫补（扩档新档先沿用
 * 邻档色，运营随后在管理端挑）。空数组（= 客户端内置色）原样返回，不存在「对齐」问题。
 */
function reconcileTierColors(colors: string[], tierCount: number): string[] {
  if (colors.length === 0 || colors.length === tierCount) return colors;
  if (colors.length > tierCount) return colors.slice(0, tierCount);
  return [...colors, ...Array.from({ length: tierCount - colors.length }, () => colors[colors.length - 1])];
}

/**
 * 掉落权重对齐到当前档数（#1286 / #1604）
 *
 * **空数组原样返回**：库里没配权重就是没配 —— 掉落抽档只看非空权重，
 * 空权重 = 只出光板（p0s0）。#1604 起不再回落出厂递减值（代码里没有那份数字）。
 * 非空但档数变了 → 截短或用最后一档权重垫补（扩档的新档先沿用最低权重，运营再去调）。
 */
function reconcileTierWeights(weights: number[], tierCount: number): number[] {
  if (weights.length === 0) return [];
  if (weights.length === tierCount) return [...weights];
  if (weights.length > tierCount) return weights.slice(0, tierCount);
  return [...weights, ...Array.from({ length: tierCount - weights.length }, () => weights[weights.length - 1])];
}

/**
 * 连线两端归一化（#1470）：线是无向的，统一按字典序把较小的一端存进 from_map_id ——
 * A→B 与 B→A 共用同一把唯一索引 key，重复连线与查重都在归一化后的形状上进行。
 *
 * **弧度要跟着翻**（#1495）：`curve` 的正负是相对「from→to 的左手法线」定义的，
 * 交换两端等于把方向反过来 —— 符号不翻，同一条线换个方向连就跑到另一侧去了。
 */
function normalizeEdge(row: WorldMapEdgeRow): WorldMapEdgeRow {
  if (row.from_map_id <= row.to_map_id) return row;
  return { ...row, from_map_id: row.to_map_id, to_map_id: row.from_map_id, curve: -(row.curve ?? 0) };
}
