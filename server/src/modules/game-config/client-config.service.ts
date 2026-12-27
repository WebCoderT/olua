import { Injectable } from "@nestjs/common";
import { MAP_TYPE_GROUPS } from "../../common/constants/map-config";
import { MapService } from "../map/map.service";
import { UiEffectService } from "../ui-effect/ui-effect.service";
import { MonsterPresentationRepository } from "../../database/repositories/monster-presentation.repository";
import { GameConfigService } from "./game-config.service";
import { SamsaraConfigService } from "./samsara.service";
import { GrowthConfigService } from "./growth-config.service";
import { MallPricingService } from "./mall-pricing.service";
import { DropConfigService } from "./drop-config.service";
import { RuntimeParamsService } from "./runtime-params.service";
import { CombatWeightsService } from "./combat-weights.service";
import { GuideSettingsService } from "./guide-settings.service";
import { SpeedSettingsService } from "./speed-settings.service";
import { EquipmentAppearanceService } from "./equipment-appearance.service";
import { AudioSettingService } from "../audio-setting/audio-setting.service";
import { GameConfigSnapshotDto } from "./dto/client-config.dto";
import { MoneyItemDto } from "./dto/money-item.dto";
import { GiftPackDto } from "./dto/gift-pack.dto";
import { ItemDto } from "./dto/item.dto";
import { LevelScrollDto } from "./dto/level-scroll.dto";
import { SkillDto } from "./dto/skill.dto";
import { SkillBookDto } from "./dto/skill-book.dto";
import { ReturnStoneDto } from "./dto/return-stone.dto";
import { DungeonDto } from "./dto/dungeon.dto";
import { RedPacketDto } from "./dto/red-packet.dto";
import { RebirthDto } from "./dto/rebirth.dto";
import { LevelCurveDto } from "./dto/growth.dto";
import { MonsterPresentationDto } from "./dto/monster.dto";
import { ConfigVersionService } from "./config-version.service";
import { CardLevelService } from "./card-level.service";
import { SkillBookConfigService } from "./skill-book.service";

/** 快照全量拉取的分页参数：service 层调用不经过 ValidationPipe，size 不受 HTTP 边界 100 的限制 */
const ALL = { page: 1, size: 1_000_000 };

/**
 * 玩家侧配置快照（#294）
 *
 * 只做**编排**：逐表调各配置服务的列表方法（camelCase DTO 形状与管理端一致），
 * 不引入第二套 row → DTO 映射 —— 管理端看到什么形状，客户端快照就是什么形状。
 * 数据全部来自数据库（出厂行由管理端导入的配置快照带进来），
 * 所以「快照里有几条」就等于「库里有几条」——没有第二份代码常量可能对不上。
 */
@Injectable()
export class ClientConfigService {

  constructor(
    private readonly gameConfig: GameConfigService,
    private readonly samsara: SamsaraConfigService,
    private readonly growth: GrowthConfigService,
    private readonly mall: MallPricingService,
    private readonly drop: DropConfigService,
    private readonly runtimeParams: RuntimeParamsService,
    private readonly combatWeights: CombatWeightsService,
    private readonly guide: GuideSettingsService,
    private readonly speedSettings: SpeedSettingsService,
    private readonly equipmentAppearance: EquipmentAppearanceService,
    private readonly audio: AudioSettingService,
    private readonly map: MapService,
    private readonly uiEffect: UiEffectService,
    private readonly monsterPresentations: MonsterPresentationRepository,
    private readonly versions: ConfigVersionService,
    private readonly cardLevels: CardLevelService,
    private readonly skillBooks: SkillBookConfigService,
  ) {}

  /** 当前配置版本（快照 ETag 与 `GET /game-config/version` 都用它） */
  version(): number {
    return this.versions.current();
  }

  /**
   * 快照（**每次现拼**，#1461）
   *
   * #881 时代按 `config_version` 缓存过（版本没变返回同一份物化结果）。#1461 起去掉：
   * 版本号只在**管理端写接口**成功时由拦截器 +1，直接改库的数据导入（换地图、批量刷表）
   * 不 bump 版本 —— 缓存会把改库前的旧快照一直喂出去，表现为「数据明明换了、客户端永远旧的」。
   * 「永远读最新」比省这一次拼接重要：拼一次是十几个列表查询（本地 SQLite，毫秒级），
   * 而旧快照是「玩家看不见但一直在」的错误数据。
   *
   * 不再缓存即不再有「同一对象引用」的语义：调用方只做序列化，照旧不许改它。
   */
  snapshot(): GameConfigSnapshotDto {
    return this.build();
  }

  private build(): GameConfigSnapshotDto {
    return {
      titles: this.gameConfig.listTitles({ ...ALL }).list,
      // 通用图标展示配置：GoodSlot 按 kind + refId 查这一段，决定静态单图 / 帧动画与 48×48 对齐
      iconDisplay: this.gameConfig.iconDisplayEntries(),
      souls: this.gameConfig.listSouls({ ...ALL }).list,
      ranks: this.gameConfig.listRanks({ ...ALL }).list,
      // #1781 / #1787：转生（一行 = 一转，按 times 升序）。客户端只用它画转生弹窗的
      // 阶段列表与「这一转要几级 / 乘多少」；能不能转、转完掉到几级仍由服务端算
      rebirths: this.gameConfig.listRebirthRows().map((row) => RebirthDto.from(row)),
      // #2148：六道轮回（配置三件套的快照段）。客户端本批不消费，形状与管理端列表逐字段一致。
      samsaraPaths: this.samsara.listForSnapshot(),
      // #1803：贵族档位（按 threshold 升序）。客户端拿它画「当前档 / 下一档 / 充值进度」；
      // 特权激活仍由服务端读时现算（NobleRepository.highestAtOrBelow），快照只用于陈列
      nobles: this.gameConfig.listNobles({ ...ALL }).list,
      equipments: this.gameConfig.listEquipmentVariants(),
      drugs: this.gameConfig.listDrugs({ ...ALL }).list,
      // #785：货币物品（绑定元宝，唯一货币）。客户端背包与图鉴按这段陈列，
      // 使用结算读库（服务端）—— 运营改面值不用重打客户端包
      moneyItems: this.gameConfig.listMoneyItemRows().map((row) => MoneyItemDto.from(row)),
      // #2170：礼包（id 即背包物品 id，内容是物品 id × 数量）。客户端按这段认背包里的礼包并陈列；
      // 打开后发什么由服务端使用接口权威判定（读库，改完不用重打客户端包）
      // 边框效果不来自礼包自身：按 borderKey 取边框清单里该 key 自己配的 effect（见 giftPackDtos）
      giftPacks: this.giftPackDtos(),
      // #787：升级卷轴（硬性 +1 级，带等级区间）。客户端用区间做本地预检，
      // 真正的 +1 与区间判定在服务端（读库，改完不用重打客户端包）
      levelScrolls: this.gameConfig.listLevelScrollRows().map((row) => LevelScrollDto.from(row)),
      // #2164：技能书。客户端按这段认背包里的书并陈列；学什么由服务端使用接口权威判
      skillBooks: this.skillBooks.listRows().map((row) => SkillBookDto.from(row)),
      // #1780：回城石（回某一张安全地图的复活点）。客户端按这段陈列与判「用了会去哪」，
      // 目标图 / 扣减 / mapAt 全在服务端（读库，改完不用重打客户端包）
      returnStones: this.gameConfig.listReturnStoneRows().map((row) => ReturnStoneDto.from(row)),
      // 副本配置（后台「副本配置」页）：入口列表读这段；进入判定 / 次数 / 奖励结算都在服务端
      dungeons: this.gameConfig.listDungeonRows().map((row) => DungeonDto.from(row)),
      // #1798：红包（额度按「元」配置）。客户端按这段陈列；比例 / 换算 / 双账入账
      // 全在服务端（使用路径现读库，改完不用重打客户端包）
      redPackets: this.gameConfig.listRedPacketRows().map((row) => RedPacketDto.from(row)),
      // #2358：物品动态边框与礼包同口径 —— 只存 borderKey，效果按边框清单 key 注入（见 itemDtos）
      items: this.itemDtos(),
      monsters: this.gameConfig.listMonsters({ ...ALL }).list,
      // #2147：怪物卡片与星级规则随快照下发，客户端卡片收集只陈列，不持有第二份数据
      monsterCards: this.gameConfig.listMonsterCards({ ...ALL }).list,
      monsterCardStars: this.gameConfig.listMonsterCardStars({ ...ALL }).list,
      cardLevels: this.cardLevels.listThresholds(),
      // #588 / #655：怪物资源与表现读 `monster_presentation` 表（生成器直接写库），
      // 客户端不再持有怪物数据文件
      monsterPresentations: this.monsterPresentations.listAll().map((row) => MonsterPresentationDto.from(row)),
      npcs: this.gameConfig.listNpcs({ ...ALL }).list,
      fashions: this.gameConfig.listFashions({ ...ALL }).list,
      // #786：等级改回**曲线**下发（4 条 × 6 段 = 24 行）。逐级表已删 ——
      // 100 万级不可能整表下发（250MB JSON / 客户端几百 MB 内存），
      // 客户端拿到段参数后自己按需求值（`levelConfigOf`），与服务端同一套公式。
      levelCurves: this.growth.listLevelCurveRows().map(LevelCurveDto.from),
      growthScalars: this.growth.listScalars({ ...ALL }).list,
      // #603 战斗力权重 / #605 可配化：出厂值在配置快照，当前值在
      // `combat_weights` 表（管理端「战斗力权重」页可改）。客户端本地只留空 Map ——
      // 「这件装备是不是更好」的提示与服务端算战力用同一组数字
      combatWeights: this.combatWeights.weights(),
      mallCategories: this.mall.listCategories(),
      mallGoods: this.mall.snapshotGoods(),
      dropTables: this.drop.listTables().list,
      monsterDrops: this.drop.listMonsterDrops({ ...ALL }).list,
      // #367：技能与状态的整份配置（角色 + 怪物），客户端按 owner 分流消费
      skills: this.skillDtos(),
      statuses: this.gameConfig.listStatuses({ ...ALL }).list,
      // #396：任务配置（主线链 / 日常 / 单目标 / 奖励）
      // #2199：任务类型从任务链派生，链上的每一环都继承链的 kind
      quests: this.gameConfig.listQuestSnapshot(),
      // #401：成就配置（条件 / 门槛 / 奖励）；进度与达成状态走 /achievements/me，不在配置快照里
      achievements: this.gameConfig.listAchievements({ ...ALL }).list,
      // #573：地图玩法配置（名称 / 类型 / 进入条件）+ 类型分组顺序。
      // 客户端 `configs/map.ts` 不再存这些 —— 改一个进入等级不用重打客户端包。
      maps: this.map.configs(),
      mapTypes: MAP_TYPE_GROUPS.map((group) => ({ type: group.type, label: group.label })),
      // #1470：世界地图（节点摆位 + 连线）。客户端弹窗按这两段画节点与线 ——
      // 运营在管理端「世界地图」编辑器里摆完连线即生效，不用重打客户端包
      worldMapNodes: this.gameConfig.listWorldMapNodes(),
      worldMapEdges: this.gameConfig.listWorldMapEdges(),
      // #594 升级特效 / #634 掉落光效：表现参数（摆位 / 缩放 / 旋转 / 时长 / 开关）—— 特效按服务端参数演
      uiEffects: this.uiEffect.configs(),
      // #603 第九域：槽位表与装备规则（前后缀倍率 / 文案 / 回收价曲线）。
      // 客户端 `configs/equipments` 与 `configs/growth` 不再存这两样 ——
      // 没有它们客户端连变体都展开不出来（倍率决定展开档数）
      equipmentSlots: this.gameConfig.listEquipmentSlots(),
      equipmentMeta: this.gameConfig.getEquipmentMeta(),
      // #605：运行时参数（掉落手感 / 自动战斗 / 帮会规则）—— 原本写死在客户端的两份参数，
      // 现在由运营在管理端改；客户端进游戏覆写本地（guild 那组同时也是服务端校验门槛）
      runtimeParams: this.runtimeParams.get(),
      // #605：新手引导步骤（出厂值在配置快照，运营在管理端「新手引导」页改）。
      // 客户端本地不再存这张表 —— 改一句新手文案不用重打客户端包
      guideSteps: this.guide.steps(),
      // #2391：动作速度与走 / 跑移动速度（全服兜底默认；技能等级速度与逐怪速度在其上覆盖）
      speedSettings: this.speedSettings.get(),
      // #683：音效配置（文件路径 / 音量 / 循环 / 开关）。客户端没有本地兜底表 ——
      // 空 `filePath` 就是「这一项不播」；登录场景另走公开接口 `GET /game-config/audio`
      audio: this.audio.configs(),
      // #695：装备外观（哪个前后缀组合 / 哪件特殊装备用哪个边框、详情背景）。
      // 素材与资源清单在客户端，这里只下发 key 映射 —— 运营换组合不重打客户端包
      equipmentAppearance: this.equipmentAppearance.appearance(),
    };
  }

  /**
   * 技能快照段（2026-12-26）：自动释放边框效果与礼包 / 物品同口径 ——
   * 技能只存 `auto_border_key`，`autoBorderEffect` 按 key 从「装备边框」清单取，运营在边框页调一次
   * 所有引用它的技能一起生效；客户端不另存 x/y/scale。
   */
  private skillDtos(): SkillDto[] {
    const effects = this.borderEffectsByKey();
    return this.gameConfig.listSkills({ ...ALL }).list.map((dto) => {
      dto.autoBorderEffect = dto.autoBorderKey ? (effects.get(dto.autoBorderKey) ?? null) : null;
      return dto;
    });
  }

  /**
   * 礼包快照段（#2170）：边框效果**唯一来源是边框清单自己**
   *
   * 礼包只存 `borderKey`（对边框清单的引用），不再单独配 x/y/scale —— 管理端礼包表单里
   * 没有效果编辑入口，礼包表里历史遗留的 `border_effect` 也不下发（避免和边框页的配置
   * 打架）。按 key 去 `equipmentAppearance` 的边框清单 items 查该条自己的 effect 填进
   * 下发的 `borderEffect`：运营在「装备边框」页调一次效果，所有用到这个 key 的礼包一起生效。
   *
   * 客户端 `GoodSlotView.fillBorder()` 对礼包仍读 `good.borderEffect`（形状不变），所以
   * 这里把清单 effect 填进同一字段即可，客户端一行都不用改；查不到（key 不在清单里 /
   * 清单没配 effect）时填 null，客户端回落默认 {0,0,1}。
   */
  private giftPackDtos(): GiftPackDto[] {
    const effects = this.borderEffectsByKey();
    return this.gameConfig.listGiftPackRows().map((row) => {
      const dto = GiftPackDto.from(row);
      // 覆盖 GiftPackDto.from 从礼包表读出的历史 border_effect，统一听边框清单
      dto.borderEffect = dto.borderKey ? (effects.get(dto.borderKey) ?? null) : null;
      return dto;
    });
  }

  /**
   * 物品快照段（#2358）：与礼包完全一致 —— 边框效果唯一来源是「装备边框」清单自己，
   * 运营在物品配置里只选 key，调一次清单效果所有引用它的物品 / 礼包一起生效。
   */
  private itemDtos(): ItemDto[] {
    const effects = this.borderEffectsByKey();
    return this.gameConfig.listItems({ ...ALL }).list.map((dto) => {
      dto.borderEffect = dto.borderKey ? (effects.get(dto.borderKey) ?? null) : null;
      return dto;
    });
  }

  /** 边框清单 key → 显示效果（礼包 / 物品共用，保证两处口径一致） */
  private borderEffectsByKey(): Map<string, { x: number; y: number; scale: number }> {
    const effects = new Map<string, { x: number; y: number; scale: number }>();
    for (const item of this.equipmentAppearance.getBorder().items) {
      if (item.effect) effects.set(item.key, { ...item.effect });
    }
    return effects;
  }
}
