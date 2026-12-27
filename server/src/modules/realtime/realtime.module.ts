import { Module } from "@nestjs/common";
import { GameConfigModule } from "../game-config/game-config.module";
import { GameMailModule } from "../game-mail/game-mail.module";
import { RolesModule } from "../roles/roles.module";
import { QuestModule } from "../quest/quest.module";
import { PartyModule } from "../party/party.module";
import { WorldModule } from "../world/world.module";
import { MapModule } from "../map/map.module";
import { EventLogModule } from "../event-log/event-log.module";
import { BlockService } from "./block.service";
import { AoiService } from "./aoi.service";
import { CastGuardService } from "./cast-guard.service";
import { ChatService } from "./chat.service";
import { CombatSettlementService } from "./combat-settlement.service";
import { MapMonitorService } from "./map-monitor.service";
import { MapGeometryService } from "./map-geometry.service";
import { MonsterAiService } from "./monster-ai.service";
import { MovementGuardService } from "./movement-guard.service";
import { PathService } from "./path.service";
import { PlayerPresenceService } from "./player-presence.service";
import { RealtimeController } from "./realtime.controller";
import { RealtimeService } from "./realtime.service";
import { DungeonRuntimeService } from "./dungeon-runtime.service";
import { PushTransportService } from "./push-transport.service";
import { SoakPointService } from "./soak-point.service";
import { StatusTickService } from "./status-tick.service";
import { TransferGuardService } from "./transfer-guard.service";
import { DropService } from "./drop.service";

/**
 * 实时模块（服务端侧的 WebSocket 通道）
 *
 * 战斗结算（#34）要读在线角色的存档（技能等级 → 伤害系数），所以引入 `RolesModule`
 * —— 归属校验与「不透明文档」的解析都在那一条路上，不在这里另开一条。
 * 世界权威（#35）是另一个模块：结算往世界实例上扣血、进图走 worldJoin，
 * 通道只是世界状态的「喇叭」（广播出口由本模块接线到世界层）。
 * 怪物 AI（#323）同样住在本模块：结算把「打伤了谁」递给它（记恨），它把受击结果
 * 与怪物位置通过广播出口发出去 —— AI 的输入（位置上报）与输出（广播帧）都走通道。
 * 玩家互见（#324）是同一模式的第三个消费者：pos 帧喂出在场表，players 帧发出去。
 * 聊天（#395）是第四个：chat 帧进来，ChatService 按频道选好收件人列表，
 * 广播出口照旧由本模块接线（世界频道复用互见的观看者集合）。
 * 队伍（#399）反过来：队伍态住 `PartyModule`（存档进程也要读），实时进程只是它的
 * **收发口**（帧、连接位置、屏蔽判定三根线在本模块接上去）—— 经验分成也在结算侧调用它。
 * 地图（#573 配置 / #606 判定）：进图条件**在这一层判**，判据一个：`MapService.enterRejectOf`。
 * 客户端先发 `mapEnter` 问一句（回 `mapEnterResult`，被拒就不切场景），落地时 `worldJoin`
 * 再判一次 —— 绕过意图直发 join 的改包走的就是后面那条。登录不算换图：目标图与服务端
 * 记下的位置（`data.mapAt`）一致时无条件放行，运营事后调高门槛也不会把人锁在图外。
 * 三条边界见 `MapService` 顶部。
 * 屏蔽（#398）不是消费者而是**过滤器**：聊天投递与互见帧都要先问它「这个收件人拉黑了对方吗」，
 * 缓存（`BlockService`）住在本模块 —— 只有实时进程需要它，放社交模块会让 HTTP 进程也养一份。
 */
@Module({
  // GameConfigModule（#732）：RealtimeService 注入 RuntimeConfigService 做定期重装 ——
  // RolesModule 虽然也 import 了它，但 Nest 的 provider 不随间接 import 透传，这里要自己挂
  imports: [GameConfigModule, RolesModule, QuestModule, WorldModule, PartyModule, MapModule, EventLogModule, GameMailModule],
  controllers: [RealtimeController],
  providers: [
    PushTransportService,
    RealtimeService,
    // 副本定义入口的运行时（按需开局 / 每日次数 / 通关账与发奖）：通关账是**进程内内存态**，
    // 与它服务的房间同生共死 —— 拆进程形态里只有实时进程装它，天然只跑一份
    DungeonRuntimeService,
    CombatSettlementService,
    // 出手判定链（#813）：存活 / 跨图 / 距离 / 冷却 / 耗蓝 / 频率。
    // 状态（冷却表）是进程内内存态 —— 只有实时进程会判出手，所以只该有一份
    CastGuardService,
    // 传送代价的节奏器（#1001）：按角色记上次传送时刻、判「算不算战斗中」。
    // 与 CastGuardService 同一性质（进程内、重启清零），所以也住本模块
    TransferGuardService,
    MonsterAiService,
    PlayerPresenceService,
    // 视野裁剪（#810）：格子索引 + 每拍的进出差量。状态是**进程内内存态**（索引随房间
    // 生命周期），所以与广播出口同住本模块 —— 拆进程形态里只有实时进程需要它
    AoiService,
    // 移动三道校验（#811）：几何/网格（两个消费者共用一份副本）、闸门、服务端 A*。
    // 三者都住本模块 —— 拆进程形态里只有实时进程会判位移与寻路
    MapGeometryService,
    MovementGuardService,
    PathService,
    MapMonitorService,
    ChatService,
    BlockService,
    // 泡点活动（#722）：在线 tick 发经验。住本模块的理由见服务头注释 ——
    // 拆进程形态里只有实时进程装载本模块，tick 天然只跑一份
    SoakPointService,
    // 周期状态结算（#826 第三批）：灼烧这类 DoT / HoT 每秒按拍扣血。
    // 住本模块的理由与泡点完全一致 —— 拆进程形态里只有实时进程装载本模块
    StatusTickService,
    // 地面掉落物的世界权威（#802）：内存实体 + 100ms 批量落库 + 过期扫描。
    // 住本模块的理由与泡点一致 —— 拆进程形态里只有实时进程装载它，重启清场天然只跑一份
    DropService,
  ],
})
export class RealtimeModule {}
