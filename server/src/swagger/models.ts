import { AccountDto } from "../modules/auth/dto/account.dto";
import { AuthTokenDto } from "../modules/auth/dto/auth-token.dto";
import { AdminLoginDto, AdminRegisterDto } from "../modules/admin/dto/admin-auth.dto";
import { AdminDto, AdminTokenDto, AdminUpdateDto } from "../modules/admin/dto/admin.dto";
import { AdminPatchRoleDto, RoleBagCellDto } from "../modules/admin/dto/patch-role.dto";
import { BatchDeleteResultDto, BatchDeleteRolesDto } from "../modules/admin/dto/batch-role.dto";
import { BatchStatusResultDto, BatchUpdateAccountStatusDto } from "../modules/admin/dto/batch-account.dto";
import { ChangeAdminPasswordDto, ResetAccountPasswordDto, ResetAdminPasswordDto, ResetPasswordResultDto } from "../modules/admin/dto/password.dto";
import { AccountQueryDto, AdminQueryDto, RoleQueryDto, StatsRecentQueryDto, StatsTrendQueryDto, UpdateAccountStatusDto } from "../modules/admin/dto/query.dto";
import {
  AdminAccountDetailDto,
  AdminStatsDto,
  StatsBreakdownDto,
  StatsBreakdownItemDto,
  StatsRecentItemDto,
  StatsTrendDto,
  StatsTrendPointDto,
} from "../modules/admin/dto/stats.dto";
import { AccountPageDto, AdminPageDto, AdminRolePageDto } from "../modules/admin/dto/page-result.dto";
import { AuditActionListDto, AuditExportDto, AuditLogDto, AuditLogPageDto, AuditQueryDto } from "../modules/audit/dto/audit.dto";
import {
  EventLogDto,
  EventLogPageDto,
  EventLogQueryDto,
  EventTypeDto,
  EventTypeListDto,
} from "../modules/event-log/dto/event-log.dto";
import { ApiEnvelopeDto, PageMetaDto, PageQueryDto } from "../common/dto/api-envelope.dto";
import { HealthDto } from "../modules/health/dto/health.dto";
import { CreateRoleDto, SaveRoleDto } from "../modules/roles/dto/create-role.dto";
import { LeaderboardAppearanceDto, LeaderboardEntryDto, LeaderboardPageDto, LeaderboardQueryDto, LeaderboardSelfDto } from "../modules/leaderboard/dto/leaderboard.dto";
import { AdminRoleDetailDto, AdminRoleDto, GrowthUpgradeResultDto, RoleDerivedAttributesDto, RoleDerivedDto, RoleDto, RoleSummaryDto } from "../modules/roles/dto/role.dto";
import { GrowthUpgradeDto } from "../modules/roles/dto/growth-upgrade.dto";
import { MallPurchaseDto, MallPurchaseResultDto } from "../modules/roles/dto/mall-purchase.dto";
import { SellEntryDto, SellGoodsDto, SellGoodsResultDto, SellLineDto } from "../modules/roles/dto/sell-goods.dto";
import { DrugUseDto, DrugUseResultDto } from "../modules/roles/dto/drug-use.dto";
import { MoneyUseDto, MoneyUseResultDto } from "../modules/roles/dto/money-use.dto";
import { CreateMoneyItemDto, MoneyItemDto, MoneyItemPageDto, MoneyItemQueryDto, RemoveMoneyItemResultDto, UpdateMoneyItemDto } from "../modules/game-config/dto/money-item.dto";
import { CreateGiftPackDto, GiftPackDto, GiftPackItemDto, GiftPackPageDto, GiftPackQueryDto, RemoveGiftPackResultDto, UpdateGiftPackDto } from "../modules/game-config/dto/gift-pack.dto";
import { CreateLevelScrollDto, LevelScrollDto, LevelScrollPageDto, LevelScrollQueryDto, RemoveLevelScrollResultDto, UpdateLevelScrollDto } from "../modules/game-config/dto/level-scroll.dto";
import { CreateSkillBookDto, SkillBookDto, SkillBookPageDto, SkillBookQueryDto, UpdateSkillBookDto } from "../modules/game-config/dto/skill-book.dto";
import { CreateRebirthDto, RebirthCostDto, RebirthCostInputDto, RebirthDto, RebirthPageDto, RebirthQueryDto, RemoveRebirthResultDto, UpdateRebirthDto } from "../modules/game-config/dto/rebirth.dto";
import {
  MonsterCardDto, MonsterCardPageDto, MonsterCardQueryDto, CreateMonsterCardDto, UpdateMonsterCardDto,
  RemoveMonsterCardResultDto, CardMaterialDto, MonsterCardStarDto, MonsterCardStarPageDto,
  MonsterCardStarQueryDto, MonsterCardStarBodyDto, RemoveMonsterCardStarResultDto,
} from "../modules/game-config/dto/monster-card.dto";
import { RebirthRequestDto, RebirthResultDto } from "../modules/roles/dto/rebirth.dto";
import { CreateReturnStoneDto, RemoveReturnStoneResultDto, ReturnStoneDto, ReturnStonePageDto, ReturnStoneQueryDto, UpdateReturnStoneDto } from "../modules/game-config/dto/return-stone.dto";
import { CreateDungeonDto, DungeonConditionDto, DungeonConditionEditDto, DungeonDto, DungeonPageDto, DungeonQueryDto, DungeonRewardItemDto, DungeonRewardItemEditDto, DungeonRewardsDto, DungeonRewardsEditDto, RemoveDungeonResultDto, UpdateDungeonDto } from "../modules/game-config/dto/dungeon.dto";
import { ChatCommandDto, ChatCommandListDto, ChatCommandParamDto } from "../modules/game-config/dto/chat-command.dto";
// 红包 / 贵族 / 兑换比例（#1798）
import { CreateRedPacketDto, RedPacketDto, RedPacketPageDto, RedPacketQueryDto, RemoveRedPacketResultDto, UpdateRedPacketDto } from "../modules/game-config/dto/red-packet.dto";
import { CreateLotteryPoolDto, LotteryPoolDetailDto, LotteryPoolDto, LotteryPoolPageDto, LotteryPoolQueryDto, LotteryItemDto, LotteryItemInputDto, RemoveLotteryPoolResultDto, SaveLotteryItemsDto, UpdateLotteryPoolDto } from "../modules/game-config/dto/lottery.dto";
import { ActivityEntryDto, ActivityEntryPageDto, ActivityEntryQueryDto, CreateActivityEntryDto, RemoveActivityEntryResultDto, UpdateActivityEntryDto } from "../modules/game-config/dto/activity.dto";
import { CreateSamsaraPathDto, RemoveSamsaraPathResultDto, ReorderSamsaraDto, SamsaraBonusesDto, SamsaraCostDto, SamsaraCostInputDto, SamsaraPathDto, SamsaraPathPageDto, SamsaraPathQueryDto, UpdateSamsaraPathDto } from "../modules/game-config/dto/samsara.dto";
import { ActivityEntryViewDto, ActivityListDto, LotteryDrawDto, LotteryDrawResponseDto, LotteryDrawResultDto, LotteryInfoDto, LotteryPoolViewDto, LotteryItemViewDto } from "../modules/roles/dto/lottery.dto";
import { CreateNobleDto, NobleDto, NoblePageDto, NobleQueryDto, RemoveNobleResultDto, UpdateNobleDto } from "../modules/game-config/dto/noble.dto";
import { ExchangeRateDto, UpdateExchangeRateDto } from "../modules/game-config/dto/exchange-rate.dto";
import { RedPacketUseDto, RedPacketUseResultDto } from "../modules/roles/dto/red-packet-use.dto";
import { CreateTeleportDto, RemoveTeleportResultDto, TeleportAnimationsDto, TeleportDto, TeleportPageDto, TeleportQueryDto, UpdateTeleportDto } from "../modules/game-config/dto/teleport.dto";
import { CreateWorldMapEdgeDto, RemoveWorldMapEdgeResultDto, RemoveWorldMapNodeResultDto, UpdateWorldMapEdgeDto, UpsertWorldMapNodeDto, WorldMapDto, WorldMapEdgeDto, WorldMapNodeDto } from "../modules/game-config/dto/world-map.dto";
import { LevelScrollUseDto, LevelScrollUseResultDto } from "../modules/roles/dto/level-scroll-use.dto";
import { GiftUseDto, GiftUseGainDto, GiftUseResultDto } from "../modules/roles/dto/gift-use.dto";
import { ReturnStoneUseDto, ReturnStoneUseResultDto } from "../modules/roles/dto/return-stone-use.dto";
import { SkillUpgradeDto, SkillUpgradeResultDto } from "../modules/roles/dto/skill-upgrade.dto";
import { SkillBookUseDto, SkillBookUseResultDto } from "../modules/roles/dto/skill-book-use.dto";
import { ReviveResultDto } from "../modules/roles/dto/revive.dto";
import { FashionBuyResultDto, FashionWearResultDto } from "../modules/roles/dto/fashion.dto";
import { BagOpCellDto, BagOpDto, BagOpResultDto } from "../modules/roles/dto/bag-op.dto";
import { SetShortcutKeyDto, ShortcutKeySlotDto } from "../modules/roles/dto/shortcut-key.dto";
import {
  ConfigSnapshotExportDto,
  ConfigSnapshotImportResultDto,
  SystemConfigItemDto,
  SystemDatabaseDto,
  SystemInfoDto,
  SystemRuntimeDto,
  SystemTableCountDto,
} from "../modules/system/dto/system.dto";
import {
  ActiveAnnouncementDto,
  AnnouncementDto,
  AnnouncementPageDto,
  AnnouncementPlayResultDto,
  AnnouncementQueryDto,
  CreateAnnouncementDto,
  PlayAnnouncementDto,
  UpdateAnnouncementDto,
} from "../modules/announcement/dto/announcement.dto";
import {
  AnnouncementTemplateDto,
  UpdateAnnouncementTemplateDto,
} from "../modules/announcement/dto/announcement-template.dto";
import {
  ConfigAttributeRangeDto,
  ConfigAttributesDto,
  CreateTitleDto,
  TitleDto,
  TitlePageDto,
  TitleQueryDto,
  TitleUpgradeOrderDto,
  UpdateTitleDto,
  UpgradeOrderDto,
} from "../modules/game-config/dto/title.dto";
import { CreateSoulDto, SoulDto, SoulPageDto, SoulQueryDto, UpdateSoulDto } from "../modules/game-config/dto/soul.dto";
import { GrowthAnimationsDto } from "../modules/game-config/dto/growth-animation.dto";
import { RankDto, RankPageDto, RankQueryDto, UpdateRankDto } from "../modules/game-config/dto/rank.dto";
import { CreateEquipmentDto, CreateEquipmentResultDto, EquipmentDto, EquipmentPageDto, EquipmentQueryDto, EquipmentSlotSummaryDto, EquipmentVariantDto, EquipmentVariantPageDto, EquipmentVariantQueryDto, EquipmentVariantRebuildResultDto, RemoveEquipmentResultDto, UpdateEquipmentDto, UpdateEquipmentVariantDto } from "../modules/game-config/dto/equipment.dto";
import { AppearanceAssignmentDto, AppearanceEffectDto, AppearanceItemDto, AppearanceResourceScanDto, CustomAppearanceDto, EquipmentBackgroundDto, EquipmentBorderDto, UpdateEquipmentBackgroundDto, UpdateEquipmentBorderDto } from "../modules/game-config/dto/equipment-appearance.dto";
import { DrugDto, DrugPageDto, DrugQueryDto, UpdateDrugDto } from "../modules/game-config/dto/drug.dto";
import { ItemDto, ItemPageDto, ItemQueryDto, UpdateItemDto } from "../modules/game-config/dto/item.dto";
import {
  MonsterDto,
  MonsterPageDto,
  MonsterPointDto,
  MonsterPresentationDto,
  MonsterQueryDto,
  UpdateMonsterDto,
  UpdateMonsterPresentationDto,
} from "../modules/game-config/dto/monster.dto";
import { NpcDto, NpcPageDto, NpcQueryDto, UpdateNpcDto } from "../modules/game-config/dto/npc.dto";
import { CreateSkillDto, DamageCoefficientDto, SkillDto, SkillPageDto, SkillQueryDto, UpdateSkillDto } from "../modules/game-config/dto/skill.dto";
import { MonsterSkillDto, MonsterSkillItemDto, MonsterSkillListDto, ReplaceMonsterSkillsDto } from "../modules/game-config/dto/monster-skill.dto";
import { StatusDto, StatusPageDto, StatusQueryDto, UpdateStatusDto } from "../modules/game-config/dto/status.dto";
import {
  CreateEffectDto,
  EffectDeletedDto,
  EffectDto,
  EffectOffsetDto,
  EffectPageDto,
  EffectQueryDto,
  UpdateEffectDto,
} from "../modules/game-config/dto/effect.dto";
import { CreateQuestDto, QuestDto, QuestObjectiveDto, QuestPageDto, QuestQueryDto, QuestRewardItemDto, QuestRewardsDto, UpdateQuestDto } from "../modules/game-config/dto/quest.dto";
import { CreateQuestChainDto, QuestChainDto, QuestChainNodeDto, ReorderQuestChainDto, SaveQuestChainDto } from "../modules/game-config/dto/quest-chain.dto";
import { MyQuestsDto, NpcTalkDto, NpcTalkResultDto, QuestIdDto, QuestRewardResultDto, QuestStateDto, QuestSubmitResultDto } from "../modules/quest/dto/quest-state.dto";
import { AchievementConditionDto, AchievementDto, AchievementPageDto, AchievementQueryDto, AchievementRewardItemDto, AchievementRewardsDto, CreateAchievementDto, UpdateAchievementDto } from "../modules/game-config/dto/achievement.dto";
import { AchievementClaimAllResultDto, AchievementClaimResultDto, AchievementIdDto, AchievementSummaryDto, AchievementViewDto, MyAchievementsDto } from "../modules/achievement/dto/achievement.dto";
import { AdminSendMailDto, MailAttachmentDto, MailBoxDto, MailChannelSummaryDto, MailClaimAllResultDto, MailClaimFailureDto, MailClaimResultDto, MailViewDto } from "../modules/game-mail/dto/game-mail.dto";
import { RoleCreateMailDto, SaveRoleCreateMailDto } from "../modules/game-mail/dto/role-create-mail.dto";
import {
  MallCatalogItemDto,
  MallCatalogPageDto,
  MallCatalogQueryDto,
  MallCategoryDto,
  MallCategoryRemoveDto,
  MallGoodEntryDto,
  MallGoodItemDto,
  MallGoodPageDto,
  MallGoodQueryDto,
  MallGoodRemoveDto,
  MallLimitDto,
  MallLimitsDto,
  MallStockResetDto,
} from "../modules/game-config/dto/mall.dto";
import { FashionDto, FashionPageDto, FashionQueryDto, UpdateFashionDto } from "../modules/game-config/dto/fashion.dto";
import { AdminDropTableDto, CreateDropTableDto, DropEntryDto, DropTableDto, DropTableListDto, DropTablePageDto, DropTableQueryDto, MonsterDropDto, MonsterDropPageDto, MonsterDropQueryDto, UpdateDropTableDto, UpdateMonsterDropDto } from "../modules/game-config/dto/drop.dto";
import { GameConfigSnapshotDto } from "../modules/game-config/dto/client-config.dto";
import {
  GrowthScalarDto,
  GrowthScalarPageDto,
  GrowthScalarQueryDto,
  LevelAttributesDto,
  LevelCurveDto,
  LevelCurveListDto,
  UpdateGrowthScalarDto,
  UpdateLevelCurveDto,
} from "../modules/game-config/dto/growth.dto";
import {
  AoiParamsDto,
  AutoBattleParamsDto,
  DropRuntimeParamsDto,
  GuildRuleParamsDto,
  ItemUseParamsDto,
  MonsterAiParamsDto,
  MovementGuardParamsDto,
  RuntimeParamsDto,
  UpdateAoiParamsDto,
  UpdateAutoBattleParamsDto,
  UpdateDropRuntimeParamsDto,
  UpdateGuildRuleParamsDto,
  UpdateItemUseParamsDto,
  UpdateMonsterAiParamsDto,
  UpdateMovementGuardParamsDto,
  UpdateRuntimeParamsDto,
} from "../modules/game-config/dto/runtime-params.dto";
import {
  CombatWeightsDto,
  CombatWeightsResponseDto,
  UpdateCombatWeightsDto,
} from "../modules/game-config/dto/combat-weights.dto";
import { GuideStepDto, GuideStepsDto, UpdateGuideStepsDto } from "../modules/game-config/dto/guide.dto";
import { RegisterDto } from "../modules/auth/dto/register.dto";
import { LoginDto } from "../modules/auth/dto/login.dto";
import { RealtimeTicketDto } from "../modules/realtime/dto/realtime.dto";
import { ZoneDto, AdminZoneDto, CreateZoneDto, MergeZoneDto } from "../modules/zone/dto/zone.dto";
import {
  AdminGuildDetailDto,
  AdminGuildDto,
  AdminUpdateGuildDto,
  ApplyGuildDto,
  CreateGuildDto,
  GuildApplicationDto,
  GuildMemberDto,
  GuildSummaryDto,
  MyGuildDto,
  ReviewGuildApplicationDto,
  TransferGuildDto,
  UpdateGuildNoticeDto,
} from "../modules/social/dto/guild.dto";
import { CreateReportDto, MySocialDto, SocialEntryDto, SocialTargetDto } from "../modules/social/dto/social.dto";
import { ReportDto, ReportPageDto, ReportQueryDto } from "../modules/social/dto/report.dto";
import {
  MailJobDto,
  MailJobPageDto,
  MailQueryDto,
  MailTemplateDto,
  SendMailDto,
  SendMailResultDto,
} from "../modules/mail/dto/mail.dto";
import { EquipAlignDto, EquipAlignListDto, EquipAlignPointDto, SaveEquipAlignDto } from "../modules/game-config/dto/equip-align.dto";
import { EquipInAlignDto, EquipInAlignListDto, EquipInAlignPointDto, SaveEquipInAlignDto } from "../modules/game-config/dto/equip-in-align.dto";
import {
  MapCollisionPolygonDto,
  MapCollisionDeletedDto,
  MapCollisionDto,
  MapConfigDto,
  MapDetailDto,
  MapLayerDto,
  MapListDto,
  MapNpcDeletedDto,
  MapNpcDto,
  MapNpcPointDto,
  MapPositionDto,
  MapRevivePointClearedDto,
  MapRevivePointDto,
  MapSourceDto,
  MapSpawnAreaDto,
  MapSpawnAreaDeletedDto,
  MapSpawnAreaPointDto,
  MapSummaryDto,
  MapTypeGroupDto,
  MapWorldMonsterDto,
  SaveMapCollisionDto,
  SaveMapConfigDto,
  SaveMapNpcDto,
  SaveRevivePointDto,
  SaveSpawnAreaDto,
  // 单图热重载与地图规则（#809）：响应侧模型必须登记，否则 @ApiDataResponse 的 $ref 悬空
  MapReloadBatchDto,
  MapReloadResultDto,
  MapRulesDto,
  ReloadWorldDto,
  SaveMapRulesDto,
} from "../modules/map/dto/map.dto";
import {
  MapMonitorDto,
  MapMonitorDropDto,
  MapMonitorEventDto,
  MapMonitorMonsterDto,
  MapMonitorPlayerDto,
  MapMonitorQueryDto,
} from "../modules/map/dto/map-monitor.dto";
import { SaveUiEffectDto, UiEffectConfigDto, UiEffectDto, UiEffectListDto } from "../modules/ui-effect/dto/ui-effect.dto";
import {
  AudioConfigDto,
  AudioConfigListDto,
  AudioSettingDto,
  AudioSettingListDto,
  SaveAudioSettingDto,
} from "../modules/audio-setting/dto/audio-setting.dto";
import {
  ConfigRestoreResultDto,
  ConfigRevisionDiffDto,
  ConfigRevisionDto,
  ConfigRevisionListDto,
  ConfigRevisionQueryDto,
  ConfigRevisionTableDiffDto,
  ConfigVersionDto,
} from "../modules/game-config/dto/config-revision.dto";
import {
  DropClearDto,
  DropClearRequestViewDto,
  DropClearResultDto,
  DropGroundDto,
  DropGroundPageDto,
  DropGroundQueryDto,
  DropGroundSummaryDto,
  DropGroundSummaryItemDto,
  MonsterDropIndexItemDto,
  MonsterDropIndexPageDto,
  MonsterDropIndexQueryDto,
} from "../modules/drops/dto/drop-ground.dto";
import {
  DropRecordDto,
  DropRecordPageDto,
  DropRecordQueryDto,
  DropRecordSummaryDto,
  DropRecordSummaryItemDto,
} from "../modules/drops/dto/drop-record.dto";

/**
 * Swagger 文档要注册的模型清单
 *
 * `@ApiDataResponse(XxxDto)` 生成的 schema 是 `$ref`，被引用的模型必须在文档里存在，
 * 所以统一在这里登记进 `extraModels`（新增响应 DTO 时**补到这里**，否则 Swagger 上会缺 schema）。
 */
export const SWAGGER_MODELS = [
  ApiEnvelopeDto,
  PageMetaDto,
  PageQueryDto,
  // 客户端
  RegisterDto,
  LoginDto,
  AccountDto,
  AuthTokenDto,
  CreateRoleDto,
  SaveRoleDto,
  GrowthUpgradeDto,
  MallPurchaseDto,
  DrugUseDto,
  MoneyUseDto,
  RoleSummaryDto,
  RoleDto,
  GrowthUpgradeResultDto,
  MallPurchaseResultDto,
  SellGoodsDto,
  SellEntryDto,
  SellLineDto,
  SellGoodsResultDto,
  DrugUseResultDto,
  MoneyUseResultDto,
  ReviveResultDto,
  FashionBuyResultDto,
  FashionWearResultDto,
  BagOpDto,
  BagOpCellDto,
  BagOpResultDto,
  // 快捷键设键（#2019）：服务端权威写入的入参模型
  ShortcutKeySlotDto,
  SetShortcutKeyDto,
  RealtimeTicketDto,
  // 货币道具（#785；可增删改，与药品 / 物品的 id 固定相反）
  MoneyItemDto,
  MoneyItemPageDto,
  MoneyItemQueryDto,
  CreateMoneyItemDto,
  UpdateMoneyItemDto,
  RemoveMoneyItemResultDto,
  // 礼包（#2170；可增删改，内容是物品 id × 数量）
  GiftPackItemDto,
  GiftPackDto,
  GiftPackPageDto,
  GiftPackQueryDto,
  CreateGiftPackDto,
  UpdateGiftPackDto,
  RemoveGiftPackResultDto,
  // 升级卷轴（#787；可增删改，带等级区间）
  LevelScrollDto,
  LevelScrollPageDto,
  LevelScrollQueryDto,
  CreateLevelScrollDto,
  UpdateLevelScrollDto,
  RemoveLevelScrollResultDto,
  // 技能书（#2164）：运营自建，使用后学会对应技能
  SkillBookDto,
  SkillBookPageDto,
  SkillBookQueryDto,
  CreateSkillBookDto,
  UpdateSkillBookDto,
  // 怪物卡片（#2147）：卡片定义 + 每星合成规则（材料清单 / 属性包）
  MonsterCardDto,
  MonsterCardPageDto,
  MonsterCardQueryDto,
  CreateMonsterCardDto,
  UpdateMonsterCardDto,
  RemoveMonsterCardResultDto,
  CardMaterialDto,
  MonsterCardStarDto,
  MonsterCardStarPageDto,
  MonsterCardStarQueryDto,
  MonsterCardStarBodyDto,
  RemoveMonsterCardStarResultDto,
  // 转生（#1781）：一行 = 一转（累计等级门槛 + 消耗道具清单）
  RebirthCostDto,
  RebirthCostInputDto,
  RebirthDto,
  RebirthPageDto,
  RebirthQueryDto,
  CreateRebirthDto,
  UpdateRebirthDto,
  RemoveRebirthResultDto,
  // 转生动作（玩家侧）：请求只带修订号，回执带「转前 / 扣掉 / 转后」三级等级
  RebirthRequestDto,
  RebirthResultDto,
  // 回城石（#1780；可增删改，一颗石头一张安全图）
  ReturnStoneDto,
  ReturnStonePageDto,
  ReturnStoneQueryDto,
  CreateReturnStoneDto,
  UpdateReturnStoneDto,
  RemoveReturnStoneResultDto,
  ReturnStoneUseDto,
  ReturnStoneUseResultDto,
  // 副本配置（dungeons：可增删改；单人 / 组队、次数、时限、通关条件与奖励）
  DungeonDto,
  DungeonPageDto,
  DungeonQueryDto,
  DungeonConditionDto,
  DungeonConditionEditDto,
  DungeonRewardItemDto,
  DungeonRewardItemEditDto,
  DungeonRewardsDto,
  DungeonRewardsEditDto,
  CreateDungeonDto,
  // 聊天指令配置（只读浏览：指令清单 / 用法 / 参数 / 说明）
  ChatCommandDto,
  ChatCommandParamDto,
  ChatCommandListDto,
  UpdateDungeonDto,
  RemoveDungeonResultDto,
  // 红包 / 贵族 / 兑换比例（#1798）
  RedPacketDto,
  RedPacketPageDto,
  RedPacketQueryDto,
  CreateRedPacketDto,
  UpdateRedPacketDto,
  RemoveRedPacketResultDto,
  RedPacketUseDto,
  RedPacketUseResultDto,
  NobleDto,
  NoblePageDto,
  NobleQueryDto,
  CreateNobleDto,
  UpdateNobleDto,
  RemoveNobleResultDto,
  ExchangeRateDto,
  UpdateExchangeRateDto,
  // 抽奖（#1818；管理端配置 + 玩家侧抽奖）
  LotteryPoolDto,
  LotteryPoolPageDto,
  LotteryPoolDetailDto,
  LotteryPoolQueryDto,
  LotteryItemDto,
  LotteryItemInputDto,
  CreateLotteryPoolDto,
  UpdateLotteryPoolDto,
  RemoveLotteryPoolResultDto,
  SaveLotteryItemsDto,
  ActivityEntryDto,
  ActivityEntryPageDto,
  ActivityEntryQueryDto,
  CreateActivityEntryDto,
  UpdateActivityEntryDto,
  RemoveActivityEntryResultDto,
  ActivityEntryViewDto,
  ActivityListDto,
  LotteryInfoDto,
  LotteryPoolViewDto,
  LotteryItemViewDto,
  LotteryDrawDto,
  LotteryDrawResultDto,
  LotteryDrawResponseDto,
  // 六道轮回（#2148；管理端配置 + 玩家侧快照段）
  SamsaraBonusesDto,
  SamsaraCostDto,
  SamsaraCostInputDto,
  SamsaraPathDto,
  SamsaraPathPageDto,
  SamsaraPathQueryDto,
  CreateSamsaraPathDto,
  UpdateSamsaraPathDto,
  ReorderSamsaraDto,
  RemoveSamsaraPathResultDto,
  // 传送点（#1434；表演配置，可增删改）
  TeleportDto,
  TeleportPageDto,
  TeleportQueryDto,
  CreateTeleportDto,
  UpdateTeleportDto,
  RemoveTeleportResultDto,
  TeleportAnimationsDto,
  // 世界地图（#1470；画布节点 + 连线，可摆可删）
  WorldMapDto,
  WorldMapNodeDto,
  WorldMapEdgeDto,
  UpsertWorldMapNodeDto,
  CreateWorldMapEdgeDto,
  UpdateWorldMapEdgeDto,
  RemoveWorldMapNodeResultDto,
  RemoveWorldMapEdgeResultDto,
  LevelScrollUseDto,
  LevelScrollUseResultDto,
  // 礼包使用（#2170）
  GiftUseDto,
  GiftUseGainDto,
  GiftUseResultDto,
  // 技能升级（#828；技能点 = 每级 +1，花费 = 当前等级）
  SkillUpgradeDto,
  SkillUpgradeResultDto,
  // 技能书使用（#2164；学会后洞察技能才可升级）
  SkillBookUseDto,
  SkillBookUseResultDto,
  // 区服（#295 阶段二）
  ZoneDto,
  AdminZoneDto,
  CreateZoneDto,
  MergeZoneDto,
  // 管理端
  AdminRegisterDto,
  AdminLoginDto,
  AdminDto,
  AdminTokenDto,
  AdminAccountDetailDto,
  AdminStatsDto,
  // 运营看板
  StatsTrendDto,
  StatsTrendPointDto,
  StatsBreakdownDto,
  StatsBreakdownItemDto,
  StatsRecentItemDto,
  StatsTrendQueryDto,
  StatsRecentQueryDto,
  AccountPageDto,
  AdminPageDto,
  AdminRolePageDto,
  AdminRoleDto,
  AdminRoleDetailDto,
  RoleDerivedDto,
  RoleDerivedAttributesDto,
  AdminPatchRoleDto,
  RoleBagCellDto,
  BatchDeleteRolesDto,
  BatchDeleteResultDto,
  BatchUpdateAccountStatusDto,
  BatchStatusResultDto,
  AdminUpdateDto,
  // 口令管理
  ResetAccountPasswordDto,
  ResetAdminPasswordDto,
  ChangeAdminPasswordDto,
  ResetPasswordResultDto,
  // 操作日志
  AuditLogDto,
  AuditLogPageDto,
  AuditActionListDto,
  AuditExportDto,
  AuditQueryDto,
  EventLogDto,
  EventLogPageDto,
  EventLogQueryDto,
  EventTypeDto,
  EventTypeListDto,
  AccountQueryDto,
  RoleQueryDto,
  AdminQueryDto,
  UpdateAccountStatusDto,
  // 系统
  HealthDto,
  SystemInfoDto,
  SystemRuntimeDto,
  SystemDatabaseDto,
  SystemTableCountDto,
  SystemConfigItemDto,
  ConfigSnapshotExportDto,
  ConfigSnapshotImportResultDto,
  // 公告
  ActiveAnnouncementDto,
  AnnouncementDto,
  AnnouncementPageDto,
  AnnouncementPlayResultDto,
  AnnouncementQueryDto,
  CreateAnnouncementDto,
  PlayAnnouncementDto,
  UpdateAnnouncementDto,
  AnnouncementTemplateDto,
  UpdateAnnouncementTemplateDto,
  // 邮件
  MailJobDto,
  MailJobPageDto,
  MailQueryDto,
  MailTemplateDto,
  SendMailDto,
  SendMailResultDto,
  // 养成配置（称号 / 战魂）
  TitleDto,
  TitlePageDto,
  TitleQueryDto,
  CreateTitleDto,
  UpdateTitleDto,
  TitleUpgradeOrderDto,
  UpgradeOrderDto,
  SoulDto,
  SoulPageDto,
  SoulQueryDto,
  CreateSoulDto,
  UpdateSoulDto,
  GrowthAnimationsDto,
  ConfigAttributesDto,
  ConfigAttributeRangeDto,
  // 养成配置（成长曲线 #256）
  // 养成配置（角色等级逐级配置 #655：取代曲线采样）
  LevelCurveDto,
  LevelCurveListDto,
  LevelAttributesDto,
  UpdateLevelCurveDto,
  GrowthScalarDto,
  GrowthScalarPageDto,
  GrowthScalarQueryDto,
  UpdateGrowthScalarDto,
  // 运行时参数（#605：掉落手感 / 自动战斗 / 帮会规则，单行三组）
  RuntimeParamsDto,
  DropRuntimeParamsDto,
  AutoBattleParamsDto,
  GuildRuleParamsDto,
  ItemUseParamsDto,
  UpdateRuntimeParamsDto,
  UpdateDropRuntimeParamsDto,
  UpdateAutoBattleParamsDto,
  UpdateGuildRuleParamsDto,
  UpdateItemUseParamsDto,
  // 怪物 AI 参数（#853 / #854：单独一组、单独两条接口，不下发客户端）
  MonsterAiParamsDto,
  UpdateMonsterAiParamsDto,
  // AOI 推送口径（#1170：同上，且重启才生效）
  AoiParamsDto,
  UpdateAoiParamsDto,
  // 位移校验参数（#811：同上，服务端独占）
  MovementGuardParamsDto,
  UpdateMovementGuardParamsDto,
  // 战斗力权重（#605）
  CombatWeightsDto,
  CombatWeightsResponseDto,
  UpdateCombatWeightsDto,
  // 新手引导步骤（#605）
  GuideStepDto,
  GuideStepsDto,
  UpdateGuideStepsDto,
  // 养成配置（军衔 #250）
  RankDto,
  RankPageDto,
  RankQueryDto,
  UpdateRankDto,
  // 养成配置（装备基础件 #252；#773 起可新建 / 删除）
  EquipmentDto,
  EquipmentPageDto,
  EquipmentQueryDto,
  EquipmentSlotSummaryDto,
  CreateEquipmentDto,
  CreateEquipmentResultDto,
  RemoveEquipmentResultDto,
  UpdateEquipmentDto,
  // 养成配置（装备变体 #655：基础件 × 前后缀，取代运行时倍率展开）
  EquipmentVariantDto,
  EquipmentVariantPageDto,
  EquipmentVariantQueryDto,
  EquipmentVariantRebuildResultDto,
  UpdateEquipmentVariantDto,
  // 养成配置（装备外观 · 边框/背景拆边 #699 + 显示效果 #700）
  EquipmentBorderDto,
  EquipmentBackgroundDto,
  AppearanceItemDto,
  AppearanceAssignmentDto,
  CustomAppearanceDto,
  AppearanceEffectDto,
  UpdateEquipmentBorderDto,
  UpdateEquipmentBackgroundDto,
  AppearanceResourceScanDto,
  // 养成配置（药品 #253）
  DrugDto,
  DrugPageDto,
  DrugQueryDto,
  UpdateDrugDto,
  // 养成配置（物品与材料 #255）
  ItemDto,
  ItemPageDto,
  ItemQueryDto,
  UpdateItemDto,
  // 养成配置（怪物 #258 / 行为参数可写 #751）
  MonsterDto,
  MonsterPageDto,
  MonsterPointDto,
  MonsterPresentationDto,
  MonsterQueryDto,
  UpdateMonsterDto,
  UpdateMonsterPresentationDto,
  // 养成配置（NPC #258）
  NpcDto,
  NpcPageDto,
  NpcQueryDto,
  UpdateNpcDto,
  // 养成配置（技能与状态 #367）
  SkillDto,
  DamageCoefficientDto,
  SkillPageDto,
  SkillQueryDto,
  UpdateSkillDto,
  CreateSkillDto,
  MonsterSkillDto,
  MonsterSkillItemDto,
  MonsterSkillListDto,
  ReplaceMonsterSkillsDto,
  StatusDto,
  StatusPageDto,
  StatusQueryDto,
  UpdateStatusDto,
  // 技能特效库（#1656）
  EffectDto,
  EffectOffsetDto,
  EffectPageDto,
  EffectQueryDto,
  CreateEffectDto,
  UpdateEffectDto,
  EffectDeletedDto,
  // 任务配置（#396）
  QuestDto,
  QuestObjectiveDto,
  QuestRewardsDto,
  QuestRewardItemDto,
  QuestPageDto,
  QuestQueryDto,
  UpdateQuestDto,
  CreateQuestDto,
  // 任务链（#2183 管理端编排）
  QuestChainDto,
  QuestChainNodeDto,
  CreateQuestChainDto,
  SaveQuestChainDto,
  ReorderQuestChainDto,
  // 任务（#396 玩家侧）
  MyQuestsDto,
  QuestStateDto,
  QuestSubmitResultDto,
  QuestRewardResultDto,
  NpcTalkResultDto,
  QuestIdDto,
  NpcTalkDto,
  // 商城分类与上架商品（#251 / #758 / #763）
  MallCategoryDto,
  MallCategoryRemoveDto,
  MallCatalogItemDto,
  MallCatalogPageDto,
  MallCatalogQueryDto,
  MallGoodItemDto,
  MallGoodPageDto,
  MallGoodQueryDto,
  MallGoodRemoveDto,
  MallGoodEntryDto,
  MallLimitDto,
  MallLimitsDto,
  MallStockResetDto,
  FashionDto,
  FashionPageDto,
  FashionQueryDto,
  UpdateFashionDto,
  CreateDropTableDto,
  DropEntryDto,
  DropTableDto,
  DropTableListDto,
  MonsterDropDto,
  MonsterDropPageDto,
  MonsterDropQueryDto,
  // 掉落表分页检索（#2181）
  DropTableQueryDto,
  AdminDropTableDto,
  DropTablePageDto,
  GameConfigSnapshotDto,
  UpdateDropTableDto,
  UpdateMonsterDropDto,
  // 帮会（#388）
  GuildSummaryDto,
  GuildMemberDto,
  GuildApplicationDto,
  MyGuildDto,
  AdminGuildDto,
  AdminGuildDetailDto,
  CreateGuildDto,
  ApplyGuildDto,
  ReviewGuildApplicationDto,
  UpdateGuildNoticeDto,
  TransferGuildDto,
  AdminUpdateGuildDto,
  // 社交（#389：好友与敌人；#398：屏蔽与举报）
  SocialEntryDto,
  MySocialDto,
  SocialTargetDto,
  CreateReportDto,
  ReportDto,
  ReportPageDto,
  ReportQueryDto,
  // 排行榜（#400）
  LeaderboardAppearanceDto,
  LeaderboardEntryDto,
  LeaderboardPageDto,
  LeaderboardSelfDto,
  LeaderboardQueryDto,
  // 成就（#401）
  AchievementViewDto,
  AchievementSummaryDto,
  MyAchievementsDto,
  AchievementClaimResultDto,
  AchievementClaimAllResultDto,
  AchievementIdDto,
  AchievementDto,
  AchievementConditionDto,
  AchievementRewardsDto,
  AchievementRewardItemDto,
  AchievementPageDto,
  AchievementQueryDto,
  UpdateAchievementDto,
  CreateAchievementDto,
  // 游戏内邮件（#429）
  MailAttachmentDto,
  MailViewDto,
  MailBoxDto,
  MailChannelSummaryDto,
  MailClaimResultDto,
  MailClaimAllResultDto,
  // 一键领取的「哪几封没领到」（#870）
  MailClaimFailureDto,
  // 管理端游戏消息补发（#437）
  AdminSendMailDto,
  // 建号欢迎邮件（单行配置）
  RoleCreateMailDto,
  SaveRoleCreateMailDto,
  // 装备对齐几何（#513）
  EquipAlignPointDto,
  EquipAlignDto,
  EquipAlignListDto,
  SaveEquipAlignDto,
  // 装备内观几何（#523）
  EquipInAlignPointDto,
  EquipInAlignDto,
  EquipInAlignListDto,
  SaveEquipInAlignDto,
  // 地图管理（#571 观测台 / #573 玩法配置可改）
  MapLayerDto,
  MapSpawnAreaDto,
  MapWorldMonsterDto,
  MapSourceDto,
  MapSummaryDto,
  MapConfigDto,
  MapTypeGroupDto,
  SaveMapConfigDto,
  MapListDto,
  MapDetailDto,
  // 刷怪区绘制（#667）
  SaveSpawnAreaDto,
  MapSpawnAreaDeletedDto,
  // 点位（#672：NPC 与复活点）
  MapNpcDto,
  MapNpcPointDto,
  MapNpcDeletedDto,
  MapPositionDto,
  MapRevivePointDto,
  MapRevivePointClearedDto,
  MapSpawnAreaPointDto,
  SaveMapNpcDto,
  SaveRevivePointDto,
  // 碰撞多边形（#676；#1190 起是多边形）
  MapCollisionDto,
  MapCollisionPolygonDto,
  MapCollisionDeletedDto,
  SaveMapCollisionDto,
  // 实时地图监控（#665）
  MapMonitorDto,
  MapMonitorMonsterDto,
  MapMonitorPlayerDto,
  MapMonitorEventDto,
  MapMonitorDropDto,
  MapMonitorQueryDto,
  // 单图热重载（#809，收 #669）：一次请求发给每个存活区，回执按区一行
  ReloadWorldDto,
  MapReloadResultDto,
  MapReloadBatchDto,
  // 地图玩法规则（#809）：一行不存在 = 全默认，inherited=false 表示「这张图单独配过」
  MapRulesDto,
  SaveMapRulesDto,
  // 特效（#594 升级特效 / #634 掉落光效）
  UiEffectDto,
  UiEffectConfigDto,
  UiEffectListDto,
  SaveUiEffectDto,
  // 音效（#680 管理端配置 / #683 客户端下发）
  AudioSettingDto,
  AudioSettingListDto,
  SaveAudioSettingDto,
  AudioConfigDto,
  AudioConfigListDto,
  // 配置版本链（#881 / #882）
  ConfigVersionDto,
  ConfigRevisionDto,
  ConfigRevisionListDto,
  ConfigRevisionTableDiffDto,
  ConfigRevisionDiffDto,
  ConfigRestoreResultDto,
  ConfigRevisionQueryDto,
  // 掉落监控 / 反查 / 清空（#805）：当前地面（投影）、物品→怪物反查、跨进程清空指令
  DropGroundDto,
  DropGroundPageDto,
  DropGroundQueryDto,
  DropGroundSummaryDto,
  DropGroundSummaryItemDto,
  DropClearDto,
  DropClearRequestViewDto,
  DropClearResultDto,
  MonsterDropIndexItemDto,
  MonsterDropIndexPageDto,
  MonsterDropIndexQueryDto,
  // 掉落终态流水（#803）：一件掉落的一生一行，管理端按区读
  DropRecordDto,
  DropRecordPageDto,
  DropRecordQueryDto,
  DropRecordSummaryDto,
  DropRecordSummaryItemDto,
];
