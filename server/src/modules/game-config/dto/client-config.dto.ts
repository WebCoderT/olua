import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ValidateNested } from "class-validator";
import { DrugDto } from "./drug.dto";
import { MoneyItemDto } from "./money-item.dto";
import { GiftPackDto } from "./gift-pack.dto";
import { LevelScrollDto } from "./level-scroll.dto";
import { SkillBookDto } from "./skill-book.dto";
import { ReturnStoneDto } from "./return-stone.dto";
import { DungeonDto } from "./dungeon.dto";
import { RedPacketDto } from "./red-packet.dto";
import { RuntimeParamsDto } from "./runtime-params.dto";
import { DropTableDto, MonsterDropDto } from "./drop.dto";
import { EquipmentMetaDto, EquipmentSlotDto, EquipmentVariantDto } from "./equipment.dto";
import { FashionDto } from "./fashion.dto";
import { GrowthScalarDto, LevelCurveDto } from "./growth.dto";
import { ItemDto } from "./item.dto";
import { MallCategoryDto, MallGoodEntryDto } from "./mall.dto";
import { MapConfigDto, MapTypeGroupDto } from "../../map/dto/map.dto";
import { WorldMapEdgeDto, WorldMapNodeDto } from "./world-map.dto";
import { UiEffectConfigDto } from "../../ui-effect/dto/ui-effect.dto";
import { MonsterDto, MonsterPresentationDto } from "./monster.dto";
import { MonsterCardDto, MonsterCardStarDto } from "./monster-card.dto";
import { CardLevelThresholdDto } from "./card-level.dto";
import { NobleDto } from "./noble.dto";
import { NpcDto } from "./npc.dto";
import { RankDto } from "./rank.dto";
import { RebirthDto } from "./rebirth.dto";
import { SamsaraPathDto } from "./samsara.dto";
import { SkillDto } from "./skill.dto";
import { StatusDto } from "./status.dto";
import { QuestDto } from "./quest.dto";
import { AchievementDto } from "./achievement.dto";
import { SoulDto } from "./soul.dto";
import { TitleDto } from "./title.dto";
import { GuideStepDto } from "./guide.dto";
import { SpeedSettingsDto } from "./speed-settings.dto";
import { AudioConfigDto } from "../../audio-setting/dto/audio-setting.dto";
import { EquipmentAppearanceDto } from "./equipment-appearance.dto";
import { IconDisplayEntryDto } from "./icon-display.dto";

/**
 * 玩家侧配置快照（#294）
 *
 * 管理端可改的全部运营配置，一次下发（客户端进游戏拉一次存内存）。
 * 各表形状与管理端列表接口的行一致（camelCase），**不做裁剪**——
 * 里面没有任何敏感字段（都是游戏数值与文案），客户端直接重建本地配置数据。
 *
 * 掉落表随快照一起下发是给客户端兜底展示用的；**掉落结算的权威在服务端**
 * （客户端不再本地掷表，见 #254 的结算切换），这份快照只保证「新怪新表」的
 * 展示信息（图标 / 名字）能对上。
 */
export class GameConfigSnapshotDto {
  @ApiProperty({ description: "称号配置（34 阶，含渠道与升级链顺序）", type: [TitleDto] })
  @Type(() => TitleDto)
  titles!: TitleDto[];

  @ApiProperty({
    description:
      "通用图标展示配置（按 kind + refId 定位）：48×48 槽内的动态/静态、偏移、缩放、帧率、特效动作分组。" +
      "GoodSlot 是唯一消费方；称号 / 特效的资源路径仍取各自实体",
    type: [IconDisplayEntryDto],
  })
  @Type(() => IconDisplayEntryDto)
  iconDisplay!: IconDisplayEntryDto[];

  @ApiProperty({ description: "战魂配置（37 阶，含升级链顺序）", type: [SoulDto] })
  @Type(() => SoulDto)
  souls!: SoulDto[];

  @ApiProperty({ description: "军衔配置（100 阶）", type: [RankDto] })
  @Type(() => RankDto)
  ranks!: RankDto[];

  @ApiProperty({
    description:
      "转生配置（一行 = 一转，按 times 升序）。转生弹窗的左列表与「下一转门槛 / 倍率」展示读这段；" +
      "**转生判定与倍率结算在服务端**（角色快照另带 `reborn` / `nextRebirth`），客户端只用它陈列",
    type: [RebirthDto],
  })
  @Type(() => RebirthDto)
  rebirths!: RebirthDto[];

  @ApiProperty({
    description:
      "六道轮回配置（#2148：一行一道，按 sortOrder 升序；加成只生效当前道，costs 是晋升下一道的材料）。" +
      "客户端本批不消费这段 —— 配置先按库 + 管理端 + 快照三件套补齐，玩家晋升接口后续再读同一份配置",
    type: [SamsaraPathDto],
  })
  @Type(() => SamsaraPathDto)
  samsaraPaths!: SamsaraPathDto[];

  @ApiProperty({
    description:
      "贵族档位（一行 = 一档，按 threshold 升序）。客户端按角色的 `rechargeTotal` 用它画档名 / 图标 / 充值进度；" +
      "**特权状态的激活在服务端**（`NobleRepository.highestAtOrBelow`，读时现算），客户端只陈列不参与判定",
    type: [NobleDto],
  })
  @Type(() => NobleDto)
  nobles!: NobleDto[];

  @ApiProperty({
    description:
      "装备变体（每件基础件展开 5 前缀 × 3 后缀 = 15 行）。#655 起每件都是最终值，客户端直接建表、不再乘倍率展开",
    type: [EquipmentVariantDto],
  })
  @Type(() => EquipmentVariantDto)
  equipments!: EquipmentVariantDto[];

  @ApiProperty({ description: "药品配置", type: [DrugDto] })
  @Type(() => DrugDto)
  drugs!: DrugDto[];

  @ApiProperty({
    description:
      "货币物品（#785：绑定元宝各档面值）。使用后直接给角色账本入账 —— " +
      "金额与货币类型读服务端表，客户端只负责陈列与「用哪一格」",
    type: [MoneyItemDto],
  })
  @Type(() => MoneyItemDto)
  moneyItems!: MoneyItemDto[];

  @ApiProperty({
    description:
      "礼包（#2170：id 即背包物品 id，内容是物品 id × 数量）。客户端按这段认背包里的礼包并陈列；" +
      "使用后发什么由服务端使用接口权威判定，客户端只用这段做陈列与「用哪一格」",
    type: [GiftPackDto],
  })
  @Type(() => GiftPackDto)
  giftPacks!: GiftPackDto[];

  @ApiProperty({
    description:
      "升级卷轴（#787：使用后硬性 +1 级，带等级区间 minLevel ~ maxLevel）。区间与 +1 的判定读服务端表，" +
      "客户端只用区间做本地预检与陈列",
    type: [LevelScrollDto],
  })
  @Type(() => LevelScrollDto)
  levelScrolls!: LevelScrollDto[];

  @ApiProperty({
    description:
      "技能书（#2164：背包物品 id → 教会的技能 id）。新号只认基础攻击，其他技能要用对应的书学会；" +
      "学会哪个技能由服务端使用接口权威判定，客户端只用这段做陈列与「用哪一格」",
    type: [SkillBookDto],
  })
  @Type(() => SkillBookDto)
  skillBooks!: SkillBookDto[];

  @ApiProperty({
    description:
      "回城石（#1780：使用后回到某一张安全地图的复活点）。一颗石头 = 一张目标图；" +
      "目标图与使用结算读服务端表，客户端只负责陈列与「用哪一格」",
    type: [ReturnStoneDto],
  })
  @Type(() => ReturnStoneDto)
  returnStones!: ReturnStoneDto[];

  @ApiProperty({
    description:
      "副本配置（后台「副本配置」页维护）：底图 / 模式（单人 / 组队）/ 时限 / 门槛 / 每日次数 / 通关要求与奖励。" +
      "客户端按这段画副本入口列表并按 `enabled` 过滤；进入判定、扣次数、通关结算全在服务端",
    type: [DungeonDto],
  })
  @Type(() => DungeonDto)
  dungeons!: DungeonDto[];

  @ApiProperty({
    description:
      "红包（#1798：使用后按兑换比例换算绑定元宝 + 累计充值额度）。额度在红包行上，" +
      "比例与换算、入账、扣减全在服务端 —— 客户端只负责陈列与「用哪一格」",
    type: [RedPacketDto],
  })
  @Type(() => RedPacketDto)
  redPackets!: RedPacketDto[];

  @ApiProperty({ description: "物品与材料配置（MATERIAL / OTHER 大类）", type: [ItemDto] })
  @Type(() => ItemDto)
  items!: ItemDto[];

  @ApiProperty({ description: "怪物基础数据（名称 / 等级 / 战斗数值）", type: [MonsterDto] })
  @Type(() => MonsterDto)
  monsters!: MonsterDto[];

  /** 怪物卡片配置（卡面路径 / 名称 / 品质 / 最高星）；客户端卡片收集弹窗只陈列 */
  @ApiProperty({ description: "怪物卡片配置", type: [MonsterCardDto] })
  @Type(() => MonsterCardDto)
  monsterCards!: MonsterCardDto[];

  /** 卡片星级合成规则（逐卡存储保留特例能力，运营口径为通用一套） */
  @ApiProperty({ description: "卡片星级合成规则", type: [MonsterCardStarDto] })
  @Type(() => MonsterCardStarDto)
  monsterCardStars!: MonsterCardStarDto[];

  /** 卡片数量升级门槛（全服统一，1~10 星所需张数） */
  @ApiProperty({ description: "卡片升级门槛", type: [CardLevelThresholdDto] })
  @Type(() => CardLevelThresholdDto)
  cardLevels!: CardLevelThresholdDto[];

  @ApiProperty({
    description:
      "怪物资源与表现（#588：icon / out / 几何 / 移动 / AI 参数）。**客户端没有怪物数据文件** —— " +
      "数值在本快照的 monsters 段（monsters 表），资源与表现在这段，客户端运行时两段合体",
    type: [MonsterPresentationDto],
  })
  @Type(() => MonsterPresentationDto)
  monsterPresentations!: MonsterPresentationDto[];

  @ApiProperty({ description: "NPC 基础数据（名称 / 对话文案）", type: [NpcDto] })
  @Type(() => NpcDto)
  npcs!: NpcDto[];

  @ApiProperty({ description: "时装配置", type: [FashionDto] })
  @Type(() => FashionDto)
  fashions!: FashionDto[];

  @ApiProperty({
    description:
      "等级曲线（#786：4 条 × 6 段 = 24 行，定义 1..100 万级）。**等级不再逐级下发** —— " +
      "逐级表在 100 万级要 250MB JSON。客户端按下发顺序自建曲线表，用 `levelConfigOf(level)` " +
      "按需求值（与服务端 `common/constants/role-level-curve.ts` 同一套公式）；" +
      "派生列（蓝 / 回血 / 攻防下限）两端各自按同一比例算",
    type: [LevelCurveDto],
  })
  @Type(() => LevelCurveDto)
  levelCurves!: LevelCurveDto[];

  @ApiProperty({ description: "成长标量参数（键值对；客户端只消费 roleMaxLevel，其余键服务端自用）", type: [GrowthScalarDto] })
  @Type(() => GrowthScalarDto)
  growthScalars!: GrowthScalarDto[];

  @ApiProperty({
    description:
      "战斗力权重（属性名 → 倍率；#603：唯一书写处是服务端数据库）。" +
      "服务端用它算角色战斗力，客户端只用它算「这件装备是不是更好」——" +
      "客户端 configs/battle 不再存倍率，进游戏由这段整表填充。" +
      "2026-12-04 起所有属性全部计入（11 项：生命 / 回血 / 魔法 / 六项攻防 / 暴击率 / 暴击倍率）",
    additionalProperties: { type: "number" },
  })
  combatWeights!: Record<string, number>;

  @ApiProperty({ description: "商城分类（运营自建的陈列分组；出厂数据为空）", type: [MallCategoryDto] })
  @ValidateNested()
  @Type(() => MallCategoryDto)
  mallCategories!: MallCategoryDto[];

  @ApiProperty({ description: "商城上架商品（id 必须在装备目录；售价与购买等级在此，客户端按此陈列与置灰）", type: [MallGoodEntryDto] })
  @ValidateNested()
  @Type(() => MallGoodEntryDto)
  mallGoods!: MallGoodEntryDto[];

  @ApiProperty({ description: "具名掉落表（含 default 兜底）", type: [DropTableDto] })
  @Type(() => DropTableDto)
  dropTables!: DropTableDto[];

  @ApiProperty({ description: "每怪掉落配置（怪物 key → 三选一来源）", type: [MonsterDropDto] })
  @Type(() => MonsterDropDto)
  monsterDrops!: MonsterDropDto[];

  @ApiProperty({ description: "技能配置（角色与怪物同表，owner 区分；含释放限制与挂载状态）", type: [SkillDto] })
  @Type(() => SkillDto)
  skills!: SkillDto[];

  @ApiProperty({ description: "状态配置（角色与怪物同表，owner 区分）", type: [StatusDto] })
  @Type(() => StatusDto)
  statuses!: StatusDto[];

  @ApiProperty({ description: "任务配置（#396：主线链 / 日常 / 单目标 / 奖励）", type: [QuestDto] })
  @Type(() => QuestDto)
  quests!: QuestDto[];

  @ApiProperty({
    description:
      "成就配置（#401：分类 / 条件 / 门槛 / 奖励）。进度与达成状态走 `/achievements/me`，不在配置快照里",
    type: [AchievementDto],
  })
  @Type(() => AchievementDto)
  achievements!: AchievementDto[];

  @ApiProperty({
    description:
      "地图配置（#573：名称 / 类型 / 进入条件；#672：NPC 点位 / 复活点 / 刷怪区中心；#676：碰撞盒）。" +
      "**客户端不再自己存这些**，也不从 TMX 对象组里读任何东西 —— 地图文件只剩瓦片与图层，" +
      "`configs/map.ts` 只剩 TMX 的约定与运行时表，进游戏时按 id 覆写；" +
      "资源路径由客户端按 `resources/map/<id>/<id>` 拼，不在下发范围里",
    type: [MapConfigDto],
  })
  @Type(() => MapConfigDto)
  maps!: MapConfigDto[];

  @ApiProperty({
    description:
      "世界地图节点（#1470：哪张图摆在世界地图画布的哪个位置）。客户端弹窗只画这里出现的图 —— " +
      "没摆的图不进世界地图；画布逻辑坐标 660×380（原点左上、y 轴向上）",
    type: [WorldMapNodeDto],
  })
  @Type(() => WorldMapNodeDto)
  worldMapNodes!: WorldMapNodeDto[];

  @ApiProperty({
    description:
      "世界地图连线（#1470：图与图之间的一条线 = 传送关系，触发逻辑归地图模块后续接）。" +
      "线无向（两端已归一化）；`style` 分 `solid`（实线）/ `dashed`（虚线）两种；`curve` = 弧度"
      + "（控制点相对中点的垂直偏移，0 = 直线，#1495）",
    type: [WorldMapEdgeDto],
  })
  @Type(() => WorldMapEdgeDto)
  worldMapEdges!: WorldMapEdgeDto[];

  @ApiProperty({
    description: "地图类型分组（顺序即传送弹窗的分组顺序；类型文案的唯一来源在服务端）",
    type: [MapTypeGroupDto],
  })
  @Type(() => MapTypeGroupDto)
  mapTypes!: MapTypeGroupDto[];

  @ApiProperty({
    description:
      "特效的表现参数（#594 升级特效 / #634 掉落光效：摆位 / 缩放 / 旋转 / 时长 / 开关）。与武器外观同一套取向 —— " +
      "调一次摆位不用重打客户端包；图集路径不在下发范围里（客户端资源约定：升级 `effect/<key>/<key>.plist`、掉落光效 `effect/light/<key>.plist`）",
    type: [UiEffectConfigDto],
  })
  @Type(() => UiEffectConfigDto)
  uiEffects!: UiEffectConfigDto[];

  @ApiProperty({
    description:
      "装备槽位表（#603 第九域，23 行：角色 13 + 首饰盒 10）：槽位名 / 底图 / 位置分组 / 顺序。" +
      "客户端 `equipmentSlots` 与 `equipmentSlotOrder` 都按它整表重建（缓存里没有本地兜底）",
    type: [EquipmentSlotDto],
  })
  @Type(() => EquipmentSlotDto)
  equipmentSlots!: EquipmentSlotDto[];

  @ApiProperty({
    description:
      "装备规则（#603 第九域，单行）：前后缀属性倍率 / 品质文案 / 回收价曲线。" +
      "客户端靠倍率才知道要把每件基础件展开成几档变体，靠曲线算回收价 —— 缺这一段装备表整个是空的",
    type: EquipmentMetaDto,
  })
  @Type(() => EquipmentMetaDto)
  equipmentMeta!: EquipmentMetaDto;

  @ApiProperty({
    description:
      "客户端运行时参数（#605，单行三组）：掉落手感（`drop`）/ 自动战斗与寻路（`autoBattle`）/ " +
      "帮会规则门槛（`guild`）。前两组服务端只下发不消费，客户端据此覆写 `configs/drop` 与 " +
      "`configs/autoBattle` 里原本写死的数值；`guild` 是服务端校验门槛，客户端读到只为**提前提示**",
    type: RuntimeParamsDto,
  })
  @Type(() => RuntimeParamsDto)
  runtimeParams!: RuntimeParamsDto;

  @ApiProperty({
    description:
      "新手引导步骤（数组顺序 = 体验顺序）。客户端 `configs/guide` 不再存这张表 —— " +
      "运营改文案 / 顺序 / 高亮位 / 推进事件都不用重打客户端包",
    type: () => [GuideStepDto],
  })
  @ValidateNested({ each: true })
  @Type(() => GuideStepDto)
  guideSteps!: GuideStepDto[];

  @ApiProperty({
    description:
      "动作速度与移动速度（#2391，单行）：角色各动作基础倍率 / 怪物默认动作倍率 / 走跑移动速度。\n\n" +
      "**兜底默认**：技能按等级的 `actionSpeeds` 优先于角色动作倍率；逐怪 `speed_rate` 优先于怪物默认倍率；" +
      "走 / 跑速度只在这里配（技能移速加成在客户端于它之上叠加）。客户端不再保留任何本地速度配置表",
    type: SpeedSettingsDto,
  })
  @Type(() => SpeedSettingsDto)
  speedSettings!: SpeedSettingsDto;

  @ApiProperty({
    description:
      "音效配置（#683：用哪个文件 / 多大声 / 循环不循环 / 开不开）。这是**唯一**由服务端覆写的资源路径 —— " +
      "其余资源路径都是两端约定（图集 / 帧动画按 id 拼），而音效文件是运营挑的，换一首曲子只要新文件在资源包里。\n\n" +
      "空 `filePath` = 这一项没配（不播）；`enabled = false` = 连文件都不读。",
    type: [AudioConfigDto],
  })
  @Type(() => AudioConfigDto)
  audio!: AudioConfigDto[];

  @ApiProperty({
    description:
      "装备外观（#695：哪个前后缀组合 / 哪件特殊装备用哪个边框、详情背景）。素材本体与资源清单在客户端，" +
      "这里只下发 key 映射 —— 运营换品质光效 / 给特殊装备配光效不用重打客户端包。\n\n" +
      "`borders` / `backgrounds` 是稀疏表（#1621：没配的组合不下发，客户端查不到就不显示）；" +
      "`customBorders` / `customBackgrounds` " +
      "优先于前后缀表。客户端 `configs/border` / `configs/background` 按它重建映射。",
    type: EquipmentAppearanceDto,
  })
  @Type(() => EquipmentAppearanceDto)
  equipmentAppearance!: EquipmentAppearanceDto;
}
