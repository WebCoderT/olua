import { Global, Module } from "@nestjs/common";
import { DatabaseService } from "./database.service";
import { AccountRepository } from "./repositories/account.repository";
import { AdminRepository } from "./repositories/admin.repository";
import { AnnouncementRepository } from "./repositories/announcement.repository";
import { AnnouncementPlaybackRepository } from "./repositories/announcement-playback.repository";
import { AnnouncementTemplateRepository } from "./repositories/announcement-template.repository";
import { AuditRepository } from "./repositories/audit.repository";
import { MailRepository } from "./repositories/mail.repository";
import { RoleRepository } from "./repositories/role.repository";
import { SoulRepository } from "./repositories/soul.repository";
import { SystemRepository } from "./repositories/system.repository";
import { GrowthRepository } from "./repositories/growth.repository";
import { RuntimeParamsRepository } from "./repositories/runtime-params.repository";
import { CombatWeightsRepository } from "./repositories/combat-weights.repository";
import { GuideSettingsRepository } from "./repositories/guide-settings.repository";
import { SpeedSettingsRepository } from "./repositories/speed-settings.repository";
import { RankRepository } from "./repositories/rank.repository";
import { EquipmentRepository } from "./repositories/equipment.repository";
import { EquipmentVariantRepository } from "./repositories/equipment-variant.repository";
import { RoleLevelCurveRepository } from "./repositories/role-level-curve.repository";
import { DrugRepository } from "./repositories/drug.repository";
import { ItemRepository } from "./repositories/item.repository";
import { MoneyItemRepository } from "./repositories/money-item.repository";
import { GiftPackRepository } from "./repositories/gift-pack.repository";
import { RoleCreateMailRepository } from "./repositories/role-create-mail.repository";
import { LevelScrollRepository } from "./repositories/level-scroll.repository";
import { SkillBookRepository } from "./repositories/skill-book.repository";
import { RebirthRepository } from "./repositories/rebirth.repository";
import { MonsterCardRepository } from "./repositories/monster-card.repository";
import { CardLevelThresholdRepository } from "./repositories/card-level-threshold.repository";
import { RoleCardRepository } from "./repositories/role-card.repository";
import { MonsterCardStarRepository } from "./repositories/monster-card-star.repository";
import { ReturnStoneRepository } from "./repositories/return-stone.repository";
// 红包 / 贵族 / 兑换比例（#1798）
import { RedPacketRepository } from "./repositories/red-packet.repository";
import { NobleRepository } from "./repositories/noble.repository";
import { ExchangeRateRepository } from "./repositories/exchange-rate.repository";
// 抽奖（#1818）
import { LotteryRepository } from "./repositories/lottery.repository";
// 客户端活动入口
import { ActivityRepository } from "./repositories/activity.repository";
// 六道轮回（#2148）
import { SamsaraRepository } from "./repositories/samsara.repository";
import { TeleportRepository } from "./repositories/teleport.repository";
import { MapTeleportRepository } from "./repositories/map-teleport.repository";
import { WorldMapRepository } from "./repositories/world-map.repository";
import { MallRepository } from "./repositories/mall.repository";
import { MonsterRepository } from "./repositories/monster.repository";
import { MonsterPresentationRepository } from "./repositories/monster-presentation.repository";
import { NpcRepository } from "./repositories/npc.repository";
import { FashionRepository } from "./repositories/fashion.repository";
import { DropTableRepository } from "./repositories/drop-table.repository";
import { MonsterDropRepository } from "./repositories/monster-drop.repository";
import { TitleRepository } from "./repositories/title.repository";
import { WorldMonsterRepository } from "./repositories/world-monster.repository";
import { MapMonitorRepository } from "./repositories/map-monitor.repository";
import { MapSpawnAreaRepository } from "./repositories/map-spawn-area.repository";
import { MapNpcRepository } from "./repositories/map-npc.repository";
import { MapCollisionRepository } from "./repositories/map-collision.repository";
import { MapRepository } from "./repositories/map.repository";
// 地图玩法规则（#809）：`map_rules` 一行 = 一张图的规则覆盖（一行不存在 = 全默认）
import { MapRuleRepository } from "./repositories/map-rule.repository";
// 单图热重载请求（#809）：管理端写 pending、实时进程轮询执行 —— 跨进程的一张待办表
import { WorldDropRepository } from "./repositories/world-drop.repository";
// 掉落终态流水（#803）：实时进程 append、管理端按区读 —— append-only 的历史表
import { DropRecordRepository } from "./repositories/drop-record.repository";
// 清空某图地面的跨进程待办（#805）：管理端插一行、实时进程轮询执行并回写
import { DropClearRequestRepository } from "./repositories/drop-clear-request.repository";
import { MapInstanceRepository } from "./repositories/map-instance.repository";
import { DungeonRepository } from "./repositories/dungeon.repository";
import { WorldReloadRequestRepository } from "./repositories/world-reload-request.repository";
import { ZoneRepository } from "./repositories/zone.repository";
// 配置版本链（#881 / #882）：`config_version` / `config_revisions` + 全部配置表的整表 dump / 替换
import { ConfigRevisionRepository } from "./repositories/config-revision.repository";
// 玩家行为流水（#886）：`event_logs` 一张表，只给 event-log 模块用
import { EventLogRepository } from "./repositories/event-log.repository";
import { SkillRepository } from "./repositories/skill.repository";
import { StatusRepository } from "./repositories/status.repository";
// 技能特效库（#1656）：一条记录 = 一套特效 + 8 方向偏移，技能行按四个槽位引用
import { EffectRepository } from "./repositories/effect.repository";
import { MonsterSkillRepository } from "./repositories/monster-skill.repository";
import { GuildRepository } from "./repositories/guild.repository";
import { SocialRepository } from "./repositories/social.repository";
import { QuestRepository } from "./repositories/quest.repository";
import { QuestChainRepository } from "./repositories/quest-chain.repository";
import { QuestProgressRepository } from "./repositories/quest-progress.repository";
import { ReportRepository } from "./repositories/report.repository";
import { PartyRepository } from "./repositories/party.repository";
import { AchievementRepository } from "./repositories/achievement.repository";
import { RoleAchievementRepository } from "./repositories/role-achievement.repository";
import { RoleMailRepository } from "./repositories/role-mail.repository";
import { MailBroadcastRepository } from "./repositories/mail-broadcast.repository";
import { EquipAlignRepository } from "./repositories/equip-align.repository";
import { EquipInAlignRepository } from "./repositories/equip-in-align.repository";
import { IconDisplayRepository } from "./repositories/icon-display.repository";
import { UiEffectRepository } from "./repositories/ui-effect.repository";
import { AudioSettingRepository } from "./repositories/audio-setting.repository";
import { EquipmentAppearanceRepository } from "./repositories/equipment-appearance.repository";
import { RoleStatusRepository } from "./repositories/role-status.repository";
// 角色位置快照（#862/#863）：实时进程节流写、任务域读，双方都只是「一个小 upsert / 一次点查」
import { RolePositionRepository } from "./repositories/role-position.repository";

/**
 * 数据层（全局模块）
 *
 * 全部仓储都在这里 provide + export：业务模块直接注入 Repository，不必逐层 import
 * 本模块，也**不许在各模块里再本地注册仓储类**（与全局单例同名会造出第二个实例 —— 审计脚本
 * `tools/audit-server-boundaries.cjs` 盯着这条装配口径）。SQL 全部收在 repositories/ 下，
 * 换库时只需改这一层。
 */
@Global()
@Module({
  providers: [
    DatabaseService,
    ConfigRevisionRepository,
    EventLogRepository,
    AccountRepository,
    RoleRepository,
    AdminRepository,
    AuditRepository,
    AnnouncementRepository,
    AnnouncementPlaybackRepository,
    AnnouncementTemplateRepository,
    MailRepository,
    SystemRepository,
    WorldMonsterRepository,
    MapMonitorRepository,
    MapSpawnAreaRepository,
    MapNpcRepository,
    MapCollisionRepository,
    MapRepository,
    MapRuleRepository,
    WorldReloadRequestRepository,
    MapInstanceRepository,
    DungeonRepository,
    WorldDropRepository,
    DropRecordRepository,
    DropClearRequestRepository,
    ZoneRepository,
    TitleRepository,
    RankRepository,
    EquipmentRepository,
    EquipmentVariantRepository,
    RoleLevelCurveRepository,
    DrugRepository,
    ItemRepository,
    MoneyItemRepository,
    GiftPackRepository,
    RoleCreateMailRepository,
    LevelScrollRepository,
    SkillBookRepository,
    RebirthRepository,
    MonsterCardRepository,
    MonsterCardStarRepository,
    CardLevelThresholdRepository,
    RoleCardRepository,
    ReturnStoneRepository,
    RedPacketRepository,
    NobleRepository,
    ExchangeRateRepository,
    LotteryRepository,
    ActivityRepository,
    SamsaraRepository,
    TeleportRepository,
    MapTeleportRepository,
    WorldMapRepository,
    MonsterRepository,
    MonsterPresentationRepository,
    MallRepository,
    NpcRepository,
    FashionRepository,
    DropTableRepository,
    MonsterDropRepository,
    GrowthRepository,
    RuntimeParamsRepository,
    CombatWeightsRepository,
    GuideSettingsRepository,
    SpeedSettingsRepository,
    SoulRepository,
    SkillRepository,
    StatusRepository,
    EffectRepository,
    MonsterSkillRepository,
    GuildRepository,
    SocialRepository,
    QuestRepository,
    QuestChainRepository,
    QuestProgressRepository,
    ReportRepository,
    PartyRepository,
    AchievementRepository,
    RoleAchievementRepository,
    RoleMailRepository,
    MailBroadcastRepository,
    EquipAlignRepository,
    EquipInAlignRepository,
    IconDisplayRepository,
    UiEffectRepository,
    AudioSettingRepository,
    EquipmentAppearanceRepository,
    RoleStatusRepository,
    RolePositionRepository,
  ],
  exports: [
    DatabaseService,
    ConfigRevisionRepository,
    EventLogRepository,
    AccountRepository,
    RoleRepository,
    AdminRepository,
    AuditRepository,
    AnnouncementRepository,
    AnnouncementPlaybackRepository,
    AnnouncementTemplateRepository,
    MailRepository,
    SystemRepository,
    WorldMonsterRepository,
    MapMonitorRepository,
    MapSpawnAreaRepository,
    MapNpcRepository,
    MapCollisionRepository,
    MapRepository,
    MapRuleRepository,
    WorldReloadRequestRepository,
    MapInstanceRepository,
    DungeonRepository,
    WorldDropRepository,
    DropRecordRepository,
    DropClearRequestRepository,
    ZoneRepository,
    TitleRepository,
    RankRepository,
    EquipmentRepository,
    EquipmentVariantRepository,
    RoleLevelCurveRepository,
    DrugRepository,
    ItemRepository,
    MoneyItemRepository,
    GiftPackRepository,
    RoleCreateMailRepository,
    LevelScrollRepository,
    SkillBookRepository,
    RebirthRepository,
    MonsterCardRepository,
    MonsterCardStarRepository,
    CardLevelThresholdRepository,
    RoleCardRepository,
    ReturnStoneRepository,
    RedPacketRepository,
    NobleRepository,
    ExchangeRateRepository,
    LotteryRepository,
    ActivityRepository,
    SamsaraRepository,
    TeleportRepository,
    MapTeleportRepository,
    WorldMapRepository,
    MonsterRepository,
    MonsterPresentationRepository,
    MallRepository,
    NpcRepository,
    FashionRepository,
    DropTableRepository,
    MonsterDropRepository,
    GrowthRepository,
    RuntimeParamsRepository,
    CombatWeightsRepository,
    GuideSettingsRepository,
    SpeedSettingsRepository,
    SoulRepository,
    SkillRepository,
    StatusRepository,
    EffectRepository,
    MonsterSkillRepository,
    GuildRepository,
    SocialRepository,
    QuestRepository,
    QuestChainRepository,
    QuestProgressRepository,
    ReportRepository,
    PartyRepository,
    AchievementRepository,
    RoleAchievementRepository,
    RoleMailRepository,
    MailBroadcastRepository,
    EquipAlignRepository,
    EquipInAlignRepository,
    IconDisplayRepository,
    UiEffectRepository,
    AudioSettingRepository,
    EquipmentAppearanceRepository,
    RoleStatusRepository,
    RolePositionRepository,
  ],
})
export class DatabaseModule {}
