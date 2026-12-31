import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { GuildRepository } from "../../database/repositories/guild.repository";
import { RolePositionRepository } from "../../database/repositories/role-position.repository";
import { roleAttributeSourceOf, summarizeOnlineAttributes } from "../combat/role-attributes";
import { MapService } from "../map/map.service";
import { RoleStatusService } from "../roles/role-status.service";
import { RolesService } from "../roles/roles.service";
import { MovementGuardService, MovementRejectReason } from "./movement-guard.service";
import { AoiService } from "./aoi.service";
import { PUBLIC_SLOT, roomKey, splitRoomKey } from "../../common/utils/room-key.util";
import { nonNegativeInt } from "../../common/utils/rebirth.util";
import type { RoomRef } from "../../common/utils/room-key.util";
import type { RealtimePlayerAction, RealtimePlayerAppearance, RealtimePlayerEntry } from "./realtime.protocol";

/**
 * 客户端 8 向枚举的合法值（#1978）：与客户端 `DIRECTION`（types/animation）逐一同形。
 * `pos` 帧的 `dir` 不在名单里的一律按空串收 —— 坏值不该变成广播出去的「假朝向」。
 */
const PLAYER_DIRECTIONS: readonly string[] = [
  "up",
  "right_up",
  "right",
  "right_down",
  "down",
  "left_down",
  "left",
  "left_up",
];

/**
 * 一名在线玩家的在场信息（#324：玩家互见的数据源）
 *
 * **内存态、不落盘、不权威**：位置是客户端自报的最近一次上报（4Hz 节流），
 * 服务端只做「转发给同图的其他人」这一件事 —— 移动预测仍在各自客户端，
 * 广播的坐标本质上是「他客户端眼里的位置」的延迟样本。
 */
interface PresenceEntry {
  zoneId: number;
  mapId: string;
  /** 线（#809：'0' 公共线；第④刀起会有 '1'.. 与 'i<seq>'）—— 与区 + 图一起决定房间 */
  slot: string;
  x: number;
  y: number;
  hp: number;
  /** 血条分母（首见时算一次；之后随外观懒刷新一起对齐 —— 换装 / 升级 / 晋升都会改它） */
  maxHp: number;
  /**
   * 等级三件套（#2131：点人选中后的信息面板要显示等级）
   *
   * 与 `maxHp` 同一份来源（`roles.online`）、同一个刷新时机（首见 + 外观懒刷新）——
   * 升级 / 转生都不常发生，不值得每个 `pos` 帧查一次库。当前等级转生后会掉回 1、
   * 累计等级不会，所以三个都存（客户端显示串要「N转M级[累计T级]」）。
   */
  reborn: number;
  level: number;
  totalLevel: number;
  /** 上报时刻是否在移动（客户端自报） */
  moving: boolean;
  /**
   * 对外广播的移动标记（#1981 走站去抖）：**连续 2 拍与当前值不同才翻转**
   *
   * `moving` 是客户端自报布尔，边界帧会抖（速度阈值附近来回跳）—— 抖一下就一次
   * crossFade，走 / 站动画反复打断。对外值只在原始值稳定两拍后才翻转，边界抖动播不出来。
   */
  movingOut: boolean;
  /** 与对外值不同的原始值已连续多少拍（去抖计数） */
  movingStreak: number;
  /**
   * 上报时刻的朝向（#1978：客户端 `pos` 帧自报的 8 向枚举串；空串 = 旧客户端没带）
   *
   * 朝向是上报者声明的意图，随广播条目 `d` 原样转发 —— 观看者不再各自从位移差量猜。
   */
  dir: string;
  updatedAt: number;
  /** 角色 id（#389：社交关系按角色记，首见时定下，角色换了连接也换了） */
  roleId: string;
  /** 所属帮会 id / 名字（#389：空串 = 无帮会；入帮退帮随外观懒刷新一起对齐） */
  guildId: string;
  guildName: string;
  /**
   * 所属队伍 id（#399；空串 = 没队伍）
   *
   * 与帮会不同，它**每个广播节拍现算**（`partyOfRole` 是一次内存 Map 查询）：
   * 组队 / 退队 / 被踢要立刻反映到别人的屏幕上（队友是金色的），等 5 秒的外观懒刷新
   * 会让「刚组队却还是白名」变成常态。
   */
  partyId: string;
  /** 外观（#383：首见读一次，之后按 appearanceRefreshMs 懒刷新 —— 换装最多这么多秒被别人看到） */
  appearance: RealtimePlayerAppearance;
  /** 上次读外观的时刻（懒刷新判据） */
  appearanceAt: number;
  /** 上次广播出去的外观（增量广播的判据；空串保证首帧一定带上） */
  sentAppearance: string;
  /** 上次广播出去的帮会（#389 的增量判据：入帮 / 退帮 / 帮会改名都要重发） */
  sentGuild: string;
  /** 上次广播出去的队伍（#399 的增量判据：组队 / 退队 / 换队都要重发） */
  sentParty: string;
  /** 上次广播出去的位置 / 移动标记 / 血量 / 血条分母（增量广播的判据） */
  sentX: number;
  sentY: number;
  sentMoving: boolean;
  /** 上次广播出去的朝向（#1978：转向也是增量判据，站着转身也要发） */
  sentDir: string;
  sentHp: number;
  sentMaxHp: number;
  /** 上次广播出去的等级指纹（#2131：`转生:当前:累计`，升级 / 转生要随增量重发） */
  sentLevel: string;
  /**
   * 位置可信度基线（#596 最小仲裁 / #811 三道校验）：上次**被接受**的上报坐标与时刻。
   * 只影响 x/y 是否进在场表，hp / moving 不参与 —— 血量有权威落账链路，不在这一层管。
   */
  trustedX: number;
  trustedY: number;
  trustedAt: number;
  /**
   * 本帧的**免检额度**（像素，#811）
   *
   * 服务端自己造成的位移必须自己认账（突进类技能报上来的落点），否则 `enforce` 档会把
   * 每一次「十步一杀」的瞬移都判成作弊再拉回原地。裁决一次即清零 —— 额度不累积，
   * 不然攒够几帧之后等于没有闸。
   */
  posCredit: number;
  /** 上次发 `posCorrect` 的时刻（节流判据，见 `movement.correctIntervalMs`） */
  correctedAt: number;
  /**
   * 上一份写进 `role_positions` 的坐标指纹（`mapId:x:y`；空串 = 还没写过）
   *
   * 用「指纹 + 时刻」两个字段而不是存一份坐标副本：落盘的判据只有一条
   * 「和上次写进去的不一样」，改了哪个分量都算不一样（含换图）。
   */
  persisted: string;
  persistedAt: number;
  /**
   * 已写进 `roles.data.lastPosition` 的坐标指纹（#1812；空串 = 本次会话还没写过）
   *
   * 与 `persisted` 分开：`role_positions` 是断线即删的投影，换图要立刻写一次；
   * 持久落点只在**位移仲裁通过**之后写，换图瞬间还不能写（那时坐标还是上一张图的）。
   */
  durableKey: string;
  durableAt: number;
  /** 这张图上已经有过被仲裁接受的坐标（换图重置；没有就不写持久落点） */
  durableReady: boolean;
}

/**
 * 一个账号此刻的在场信息（`entries` 的值）
 *
 * `zoneId` / `mapId` / `slot` 三者一起决定**他在哪间房**（#809）。老代码只有前两个，
 * 于是「同图不同线」在分线之后会互相看见 —— 键一次带到 slot，第④刀做分线时这里不用再动。
 */
function entryRoomKey(entry: { zoneId: number; mapId: string; slot: string }): string {
  return roomKey(entry.zoneId, entry.mapId, entry.slot);
}

/**
 * 玩家互见（#324：同图玩家的位置 / 血量 / 移动标记互见）
 *
 * ===========================================================================
 * 服务端做什么
 * ===========================================================================
 * 维护一张「谁在哪」的在场表（数据来自客户端的 `pos` 帧），**它是位置的唯一副本**：
 * 怪物 AI 的索敌 / 追击直接读这张表（#855 —— AI 曾经自己存过一份原始坐标，一份 `pos`
 * 骗两边的洞就出在那儿）。这里负责仲裁与转发，AI 只读，谁也不许再存第二份：
 * - **增量广播**：按 `PLAYER_SYNC_BROADCAST_MS` 节流，只发「位置 / 移动标记 / 血量变了」
 *   的玩家，按观看者集合发给同图的人 —— 与 monster-ai 帧同一套分发模式；
 * - **快照兜底**：worldJoin 应答之后立刻发给刚进图的连接一份全量（`full = true`），
 *   增量帮不上「刚进来的人对全图一无所知」；
 * - **离开广播**：断线 / 被踢立即广播 left；超时没上报（网络抖动）按广播节拍进 left，
 *   重新上报后会作为「新变化」再次出现 —— 消失与重现都是显式事件，客户端不做猜测。
 *
 * ===========================================================================
 * 刻意不做的
 * ===========================================================================
 * - **不算关系**（#389）：好友 / 敌人 / 同帮这些判定放客户端。服务端要为每个观看者
 *   各算一遍「他对我是什么关系」是 O(n²)，而原料（我的社交快照 + 他的 roleId / guildId）
 *   本来就在两端各有一份 —— 服务端只负责把原料发全，怎么上色是表现层的事；
 * - **不落盘（在场态不落盘）**：位置是几秒钟的表现层状态，内存这份只做仲裁与转发。
 *   #862/#863 起额外把**一份带时刻的快照**节流写进 `role_positions`，但那是给存档进程
 *   做「有没有隔着半张图点 NPC」的判定用的投影：内存这份才是权威，快照随时可以过期
 *   （见 `flushPositions`）。#1812 起另把**仲裁通过的最终坐标**节流写进
 *   `roles.data.lastPosition`，供下次登录落点恢复 —— 那是存档里的跨会话事实，
 *   与上面随时可删的投影不是一回事；
 * - **不做视野裁剪**：单图人数上限远小于「同图观看者」规模，按 mapId 分组已足够
 *   （真实裁剪是四叉树 / AOI 的事，等有需求再说）；
 * - **不做插值补偿**：服务端拿到什么就发什么，平滑是各客户端自己的表现层职责。
 */
@Injectable()
export class PlayerPresenceService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PlayerPresenceService.name);

  /** 账号 → 在场信息（连接断开即删） */
  private readonly entries = new Map<string, PresenceEntry>();
  /**
   * 账号 → 最后一次 `join` 的房间（#1000）
   *
   * 在场条目会**过期删除**（位置超时），而条目里带着 `slot`；条目没了之后第一条 `pos`
   * 上报会重建条目 —— 没有这份记录就只能拿公共线（`PUBLIC_SLOT`）当默认值，
   * 于是「站在 2 线发呆超过超时窗」的人会掉进公共线的在场表里（跨线可见 + 容量算错）。
   * 断线（`dropAccount`）才清。
   */
  private readonly lastRooms = new Map<string, RoomRef>();
  /** 账号名缓存（互见帧里顺手带上，省得客户端再查） */
  private readonly usernames = new Map<string, string>();
  /** `zone:mapId` → 攒下的离开账号（断线 / 换图时写入，广播时发出并清空） */
  private readonly pendingLeaves = new Map<string, string[]>();
  /** `zone:mapId` → 攒下的玩家动作事件（#693：结算路径写入，广播时发出并清空） */
  private readonly pendingActions = new Map<string, Array<RealtimePlayerAction>>();
  /**
   * 控制状态的短缓存（#826 第三批）：账号 → `{ at, locked }`
   *
   * pos 帧是 4Hz、在线几十人，每帧查一次 `role_status` 是几百次/秒的 SQL。控制状态是
   * 「秒钟级」的事实（状态最短也持续 1 秒），200ms 的缓存不会漏判，而把它压到 5Hz。
   */
  private readonly controlCache = new Map<string, { at: number; locked: boolean }>();
  private broadcastTimer: NodeJS.Timeout | null = null;

  /**
   * 广播出口（发给谁、怎么发是通道的事）。RealtimeService 启动时接线；
   * 未接线时照常维护在场表，只是没人收到帧。
   */
  onBroadcast: ((roomId: string, data: { mapId: string; t: number; full: boolean; players: RealtimePlayerEntry[]; left: string[]; actions: RealtimePlayerAction[] }) => void) | null = null;

  /**
   * 定向发送出口（快照兜底只发给刚进图的连接自己）。
   * 与 onBroadcast 分开：广播的收件人是「观看者集合」，这里是指定账号。
   */
  onSendTo: ((accountId: string, data: { mapId: string; t: number; full: boolean; players: RealtimePlayerEntry[]; left: string[]; actions: RealtimePlayerAction[] }) => void) | null = null;

  /**
   * 队伍查询出口（#399，RealtimeService 启动时接线到 `PartyService.partyIdOfRole`）
   *
   * 用函数而不是注入 PartyService：`RealtimeModule` 依赖 `PartyModule`，
   * 反过来注入就成环。这里要的只是「一次内存查询」，函数足够。
   */
  partyOfRole: ((roleId: string) => string) | null = null;

  /**
   * 位置修正出口（#811：`posCorrect` 定向发给本人；RealtimeService 启动时接线）
   *
   * 与 `onBroadcast` 分开：这是**只给一个人**的帧，而且它不是「世界状态」的一部分 ——
   * 别人的屏幕上看不到这次修正（他们本来就只看到权威位置）。
   */
  onCorrect: ((accountId: string, data: { x: number; y: number; reason: MovementRejectReason; mapId: string }) => void) | null = null;

  /**
   * 每个广播拍都会跑一次（#810：AOI 的驱动源）
   *
   * 为什么挂在互见的节拍上，而不是自己再起一个定时器：实体进出视野只由**两种变化**引起
   * —— 玩家自己移动（这一拍就在这里）与怪物移动（AI 广播那一拍）。同频（都是 10Hz）
   * 且对齐，裁出来的结果才与发出去的帧一致；两个独立定时器会各错半拍，「这一帧里
   * 有一只已经该离开视野的怪」这类缝隙永远修不干净。
   *
   * 刻意**不受「有没有任何变化」限制**：没人动的时候也得跑（怪物可能在走进来），
   * 所以它在下面 `broadcast()` 的提前返回之前调用。
   */
  onTick: (() => void) | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly roles: RolesService,
    private readonly roleStatuses: RoleStatusService,
    private readonly guilds: GuildRepository,
    private readonly positions: RolePositionRepository,
    private readonly guard: MovementGuardService,
    private readonly aoi: AoiService,
    /** 落地地图（#1449）：首帧位置也要对齐服务端配置，别拿写死的 0 号图当唯一答案 */
    private readonly maps: MapService,
  ) {}

  onApplicationBootstrap(): void {
    this.broadcastTimer = setInterval(() => this.broadcast(), this.broadcastMs()).unref();
    // 状态集合变了 → 把该角色的外观快照打成过期（#2133）：挂 buff / 死亡清空都在
    // `RoleStatusService` 的写入口发事件，下一拍广播重读一次 `st` 就能随增量发出去 ——
    // 不接这条的话，别人要等 `playerAppearanceRefreshMs`（默认 5 秒）才看得见身上特效，
    // 短 buff 更是在两次懒刷新之间整个被跳过
    this.roleStatuses.onChanged = (roleId) => this.invalidateAppearanceOfRole(roleId);
    this.logger.log(`玩家互见已启动（广播 ${this.broadcastMs()}ms / 位置超时 ${this.posStaleMs()}ms）`);
  }

  onApplicationShutdown(): void {
    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    this.broadcastTimer = null;
  }

  //#region 输入（通道侧调用）

  /**
   * 记一条玩家动作事件（#693：结算路径在新结算成功后调用）
   *
   * 只攒不判：出手者在不在观看者的场上、有没有拉黑，都是**广播侧**的事
   * （visiblePlayers 统一过滤）—— 这里只负责按分域攒起来，随下一个互见广播节拍发出。
   * 幂等重发在结算入口就早退了，不会走到这里，天然不会重复广播。
   */
  recordAction(roomId: string, action: RealtimePlayerAction): void {
    const key = roomId;
    // 服务端钟盖时间戳（#1981）：客户端按「服务端时刻 − 渲染延迟」回放位置，
    // 动画要对齐就得知道施法发生在服务端时间轴的哪一点 —— 结算路径不传，统一在这里盖
    const stamped: RealtimePlayerAction = { ...action, ts: action.ts ?? Date.now() };
    const list = this.pendingActions.get(key);
    if (list) list.push(stamped);
    else this.pendingActions.set(key, [stamped]);
  }

  /**
   * 记录一次玩家位置上报
   *
   * 图的校验（#861）：**条目里的图只由 `join()` 写**（worldJoin 时），所以这帧自报的
   * `mapId` 与登记的不一致，说明他并没有经 worldJoin 进过那张图 —— 整帧丢弃。
   * 以前这里会「换图就整份接受」，于是改个包就能把自己搬到任意图：注入幽灵玩家、
   * 被那张图的怪选中、跨图发世界聊天。
   *
   * 首帧（还没有条目）也要对齐「服务端记的位置」（`data.mapAt`，见下面 `mapAtOfOnlineRole`）：
   * 上报先到、worldJoin 后到是正常时序，所以不能要求「一定进过图」，但也不能按上报的图
   * 建条目 —— 条目过期（几秒不上报）之后再发一帧伪造的图，照样能把人注入到别的图。
   * 位置还没记下来时只认新手村，与 `worldJoin` 的放行口径一致；代价是「上报先到」那一帧
   * 会被丢，下个节拍（4Hz）就补回来了。
   *
   * maxHp / 账号名 / 外观只在首次见到该玩家时查一次库（都不常变，不值得每帧查）；
   * 外观另有按 `appearanceRefreshMs` 的懒刷新（#383，换装后要能被别人看到）。
   *
   * x/y 先过位移校验（#811 三道里的前两道，见 `MovementGuardService`）：非有限数直接丢；
   * 单帧位移超过「速度上限 × 容差 × 实际 Δt + 抖动 + 免检额度」判超速；没超速再判有没有
   * 穿过碰撞盒（swept-AABB）。判失败就丢这一帧，`enforce` 档还会定向回一帧 `posCorrect`
   * 把客户端拉回权威位置。合法的大位移各有出口：换图（`join` 重置基线）、复活（血从 ≤0
   * 变 >0）、突进技能（施法帧带落点 → `noteDisplacement` 给额度）。hp 只夹有限与非负（上限不夹：maxHp 懒刷新有滞后，
   * 夹上限会把刚升级玩家的合理血量抹成旧分母）。
   */
  updatePosition(accountId: string, username: string, zoneId: number, mapId: string, x: number, y: number, hp: number, moving: boolean, dir = ""): void {
    const existed = this.entries.get(accountId);
    if (!existed) {
      // 首帧也要对齐「服务端记的位置」（#861）：条目过期（几秒不报）之后再来一帧伪造的图，
      // 否则又能把人注入到别的图 —— 丢弃只挡得住「条目还在」的那些帧。
      // 位置还没记下来（刚建号）时只认落地图（#1449，运营在地图列表顶部选的那张；
      // 没选过就是 0 号青溪村），与 worldJoin 的放行口径一致。
      // 代价是「上报先到、worldJoin 后到」那一帧会被丢：下个节拍（4Hz）就补回来了，
      // 换图瞬间最多闪一下 —— 拿它换「幽灵玩家」这条通道很值。
      const registered = this.roles.mapAtOfOnlineRole(accountId);
      if (registered ? registered !== mapId : mapId !== this.maps.startMapId()) return;
      const role = this.roles.online(accountId);
      // 互见血条分母要吃状态倍率（2026-12-15）：A 挂 +20% 血，本人 HUD / 出伤都按 120，
      // 别人看 A 也必须是 120 —— 否则 hp=120 / maxHp=100 让血条溢出。与本人同口径。
      const summary = role
        ? summarizeOnlineAttributes(roleAttributeSourceOf(role.level, role.data), this.roles.statusModifiersOf(accountId).ratios)
        : null;
      const maxHp = summary && summary.maxHp > 0 ? summary.maxHp : Math.max(1, hp);
      // 等级三件套（#2131）：与 maxHp 同一份来源、同一个刷新时机
      const levels = this.levelOfRole(role);
      // 显示名：角色名优先（互见看到的是「那个角色」，不是登录账号），缺省回落账号名
      const roleName = typeof role?.data?.name === "string" ? role.data.name : "";
      this.usernames.set(accountId, roleName || username);
      const roleId = role?.id ?? "";
      const guild = this.readGuild(roleId);
      const now = Date.now();
      this.entries.set(accountId, {
        zoneId,
        mapId,
        // 线按「最后一次 join 的房间」还原（#1000）：首帧上报先于 worldJoin 时只可能是公共线
        // （分线进图必须先过 worldJoin 才能改图，见 #861），但**条目过期重建**时他还在原来那条线
        slot: this.slotOfLastRoom(accountId, zoneId, mapId),
        x,
        y,
        hp,
        maxHp,
        moving,
        movingOut: moving,
        movingStreak: 0,
        dir: this.sanitizeDir(dir),
        updatedAt: now,
        roleId,
        guildId: guild.guildId,
        guildName: guild.guildName,
        partyId: this.partyOfRole?.(roleId) ?? "",
        reborn: levels.reborn,
        level: levels.level,
        totalLevel: levels.totalLevel,
        appearance: this.readAppearance(role, roleId),
        appearanceAt: now,
        sentAppearance: "",
        sentGuild: "",
        sentParty: "",
        sentX: NaN,
        sentY: NaN,
        sentMoving: !moving,
        sentDir: "",
        sentHp: -1,
        sentMaxHp: -1,
        sentLevel: "",
        trustedX: x,
        trustedY: y,
        trustedAt: now,
        posCredit: 0,
        correctedAt: 0,
        persisted: "",
        persistedAt: 0,
        durableKey: "",
        durableAt: 0,
        durableReady: false,
      });
      return;
    }
    // 换图必须经 worldJoin（#861）：自报的图与登记的不一致 → 整帧丢弃。
    // 连 `updatedAt` 都不刷 —— 否则伪造帧能让一个「其实不在那张图」的人永远不掉线
    if (existed.zoneId !== zoneId || existed.mapId !== mapId) return;
    existed.updatedAt = Date.now();
    // —— 控制期间不接受位移（#826 第三批）——
    // 眩晕 / 麻痹 / 定身时坐标一律不采纳，**连仲裁基线也不动**：基线一动，解除控制后的
    // 第一帧就会被判成瞬移（人还在原地，基线却被拽到了「被控期间客户端自己预测的位置」）。
    // `updatedAt` 上面已经刷过 —— 心跳照旧，不然「站着不能动的人」会被当成掉线。
    // 客户端本地也停输入（表现层双保险），所以正常玩法下这条只是兜住改包的。
    if (this.movementLocked(accountId)) {
      existed.hp = Number.isFinite(hp) ? Math.max(0, hp) : 0;
      existed.moving = false;
      return;
    }
    // —— 位移校验（#811）：坐标可信才动 x/y，其余字段照旧 ——
    if (this.acceptPosition(accountId, existed, x, y, hp)) {
      existed.x = x;
      existed.y = y;
      // 只有仲裁通过的坐标才有资格写跨会话落点（#1812）；首帧无基线时不算
      existed.durableReady = true;
    }
    existed.hp = Number.isFinite(hp) ? Math.max(0, hp) : 0;
    existed.moving = moving;
    existed.dir = this.sanitizeDir(dir);
    // 外观 + 血条分母懒刷新（#383）：换装是低频事件，不值得每个 pos 帧查一次库（roles.online 是 DB 读）。
    // 分母顺带对齐的理由：换装 / 升级 / 晋升都会改 maxHp，而它只在首见时算过一次 ——
    // 不同步的话「换了新衣服，别人看到你的血条分母还是旧的」（最多迟一个刷新间隔）
    // 帮会（#389）搭同一趟车：入帮 / 退帮 / 被踢都走 HTTP 存档，实时进程不会被告知，
    // 而「同帮的人名字是蓝的」判定要靠他这一份 guildId —— 不刷新就永远停在他首见时的帮会。
    if (existed.updatedAt - existed.appearanceAt > this.appearanceRefreshMs()) {
      this.refreshAppearance(accountId, existed);
    }
  }

  /**
   * 重读一个在场条目的外显快照（外观 + 血条分母 + 等级 + 帮会）
   *
   * 两处调用：`updatePosition` 的 5 秒懒刷新，以及 `broadcast` 里「状态变化打过失效标记」
   * 的那一拍（#2133）—— 后者让挂 buff / 死亡清空在 100ms 量级就同步出去。
   */
  private refreshAppearance(accountId: string, entry: PresenceEntry): void {
    const role = this.roles.online(accountId);
    entry.appearance = this.readAppearance(role, role?.id ?? entry.roleId);
    // 与首见同一口径（状态倍率）：换装 / 升级 / 挂掉状态后重算分母，别人看到的血条不溢出（2026-12-15）
    const summary = role
      ? summarizeOnlineAttributes(roleAttributeSourceOf(role.level, role.data), this.roles.statusModifiersOf(accountId).ratios)
      : null;
    entry.maxHp = summary && summary.maxHp > 0 ? summary.maxHp : Math.max(1, entry.hp);
    // 等级（#2131）搭同一趟车：升级 / 转生都会改它，而它只在首见时算过一次 ——
    // 不同步的话「别人看你还是 20 级」（点人面板显示的就是旧等级）
    const levels = this.levelOfRole(role);
    entry.reborn = levels.reborn;
    entry.level = levels.level;
    entry.totalLevel = levels.totalLevel;
    const guild = this.readGuild(role?.id ?? entry.roleId);
    entry.guildId = guild.guildId;
    entry.guildName = guild.guildName;
    entry.appearanceAt = entry.updatedAt;
  }

  /**
   * 这个账号最后一条线（#1000；区 / 图对不上或从没 join 过 = 公共线）
   *
   * 只在「条目不存在、要凭一帧 `pos` 重建」时用：网络抖一下把人从 2 线挪到公共线的
   * 在场表里，代价是跨线可见 + 那条线的容量白算一个人。
   */
  private slotOfLastRoom(accountId: string, zoneId: number, mapId: string): string {
    const last = this.lastRooms.get(accountId);
    if (!last || last.zoneId !== zoneId || last.mapId !== mapId) return PUBLIC_SLOT;
    return last.slot;
  }

  /**
   * 这个账号此刻是否被定住（#826 第三批）：眩晕 / 麻痹 / 定身都算，沉默不算
   *
   * 200ms 缓存见 `controlCache` 的注释。缓存的是「锁定」这一个布尔，不是完整的控制对象：
   * 这里只回答「能不能动」，出手那条路自己问 `controlOf`（它要看 silenced）。
   */
  private movementLocked(accountId: string): boolean {
    const now = Date.now();
    const cached = this.controlCache.get(accountId);
    if (cached && now - cached.at < 200) return cached.locked;
    const control = this.roles.controlOf(accountId);
    const locked = control.rooted || control.stunned;
    this.controlCache.set(accountId, { at: now, locked });
    return locked;
  }

  /**
   * 位移裁决（#811）：返回这帧坐标能不能进在场表
   *
   * 与 #596 的差别是**删掉了「连续 2 帧异常即信任」那条宽容分支**（B44）：那条规则让
   * 「改个包、连发两帧」就等于合法重定位（约 250ms），闸门形同虚设。现在：
   *
   * - **单帧即判**，失败就丢这一帧、基线不动（不再攒计数）；
   * - `enforce` 档下失败还会**立刻**回一帧 `posCorrect`（把客户端拉回权威位置），
   *   因为客户端此刻以为自己住在那里，不拉就会一直往那边走、一直失败、无限不同步；
   * - 合法的大位移各有各的出口，不靠「连发两帧」兜：换图在 `join()` 重置基线、
   *   突进技能用 `posCredit`（施法帧带上落点）、复活用「血从 ≤0 变 >0」这一条判据。
   *
   * 非有限数是协议垃圾（不是「客户端重定位」），永不接受、也不回帧 —— 垃圾坐标广播出去
   * 就是 NaN 血条，而给它回 `posCorrect` 只会喂给刷帧的人一个免费出口。
   */
  private acceptPosition(accountId: string, entry: PresenceEntry, x: number, y: number, hp: number): boolean {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const now = entry.updatedAt;
    // 复活（#596 的合法重定位之一）：血从「死」变成「活」的这一帧一律接受并把基线挪过去。
    // 复活走的是存档进程的 HTTP 接口（`POST /roles/:id/revive`），实时进程不会被告知 ——
    // 客户端本地瞬移到复活点之后上报的坐标必然超出速度上限，不认这一条就会把人拉回尸体上
    if (entry.hp <= 0 && Number.isFinite(hp) && hp > 0) {
      this.resetBaseline(entry, x, y, now);
      return true;
    }
    const verdict = this.guard.judge({
      mapId: entry.mapId,
      from: { x: entry.trustedX, y: entry.trustedY },
      to: { x, y },
      dtMs: now - entry.trustedAt,
      credit: entry.posCredit,
    });
    // 额度是一次性的：不管这帧过没过都清零（攒额度 = 攒一次瞬移）
    entry.posCredit = 0;
    if (verdict.accept) {
      this.resetBaseline(entry, x, y, now);
      return true;
    }
    this.correctPosition(accountId, entry, verdict.reason, now);
    return false;
  }

  /** 把基线挪到「这一帧被接受的坐标」（换图 / 复活 / 正常接受都走这一处） */
  private resetBaseline(entry: PresenceEntry, x: number, y: number, at: number): void {
    entry.trustedX = x;
    entry.trustedY = y;
    entry.trustedAt = at;
  }

  /**
   * 把客户端拉回权威位置（#811）
   *
   * 只在 `enforce` 档发（`log` 档照旧接受，见 `MovementGuardService` 顶部）；
   * 节流到 `movement.correctIntervalMs`（出厂 500ms）：4Hz 上报下每帧都可能是拒绝帧，
   * 不节流等于给刷帧的人一个稳定出口。
   *
   * 回的是 `entry.x / entry.y`（**上一次被接受的**坐标），不是「把这一帧夹到上限」——
   * 夹出来的点可能在墙里，而且会让作弊者「每帧推进一点点」白赚距离。
   */
  private correctPosition(accountId: string, entry: PresenceEntry, reason: MovementRejectReason | null, now: number): void {
    if (reason === null || this.onCorrect === null) return;
    const interval = this.guard.params().correctIntervalMs;
    if (now - entry.correctedAt < interval) return;
    entry.correctedAt = now;
    this.guard.noteCorrected();
    this.onCorrect(accountId, { x: entry.x, y: entry.y, reason, mapId: entry.mapId });
  }

  /**
   * 记一笔「服务端即将让这个账号合法地位移 N 像素」（#811）
   *
   * 目前唯一的调用方是突进类技能的施法帧（`cast` 带落点，如十步一杀）：服务端从施法点
   * 就知道他要跳到哪，提前给额度，客户端随后上报的落点才不会被判成瞬移。
   * 额度是**一次性**的，且由调用方负责夹上限（见 `RealtimeService.grantCastDisplacement`）。
   */
  noteDisplacement(accountId: string, distance: number): void {
    const entry = this.entries.get(accountId);
    if (!entry) return;
    if (!Number.isFinite(distance) || distance <= 0) return;
    entry.posCredit = Math.max(entry.posCredit, distance);
  }

  /**
   * 小地图右键瞬移的服务端裁决落地（落点合法性由 `MovementGuardService.landingVerdict` 定）
   *
   * 客户端发 `minimapTeleport` 请求、拿到 `ok` 才演瞬移；这里通过时才把**权威坐标**
   * 与位移基线一起挪过去，并立刻写 `role_positions` 与 `roles.data.lastPosition` ——
   * 否则客户端已经飞走了、服务端还认旧位置，下一帧 `pos` 必然被判超速，且重登回旧点。
   * 死亡 / 被控制 / 不在请求的那张图一律拒，不给改包开后门。
   */
  teleportTo(
    accountId: string,
    mapId: string,
    x: number,
    y: number,
  ): { ok: boolean; reason?: "blocked" | "outOfBounds" | "unknownMap" | "notInMap" | "dead" | "locked" } {
    const entry = this.entries.get(accountId);
    if (!entry || entry.mapId !== mapId) return { ok: false, reason: "notInMap" };
    const verdict = this.guard.landingVerdict(mapId, x, y);
    if (verdict !== "ok") return { ok: false, reason: verdict };
    if (entry.hp <= 0) return { ok: false, reason: "dead" };
    if (this.movementLocked(accountId)) return { ok: false, reason: "locked" };
    const now = Date.now();
    entry.x = x;
    entry.y = y;
    entry.moving = false;
    entry.updatedAt = now;
    entry.posCredit = 0;
    this.resetBaseline(entry, x, y, now);
    entry.durableReady = true;
    this.persistPosition(entry, now);
    this.persistLastPosition(accountId, entry, now, true);
    return { ok: true };
  }

  /**
   * 进图登记（worldJoin 应答后由通道调用）：给刚进图的连接发一份同图全量快照
   *
   * 换图也走这里 —— 旧图的同伴会在下一个广播节拍里收到 left：该账号的条目已换成新图，
   * 旧图的增量帧不再包含它，但「不再出现」不等于「已离开」（可能只是站桩不动），
   * 必须显式广播离开，客户端才会拆掉旧节点。
   */
  join(accountId: string, roomId: string): void {
    const room = splitRoomKey(roomId);
    const zoneId = room.zoneId;
    const mapId = room.mapId;
    // 记住「他注册在哪条线」（#1000）：条目过期后重建时靠它还原 slot，不靠默认值
    this.lastRooms.set(accountId, room);
    const existed = this.entries.get(accountId);
    if (existed) {
      const movedMap = existed.zoneId !== zoneId || existed.mapId !== mapId || existed.slot !== room.slot;
      if (movedMap) this.queueLeave(entryRoomKey(existed), accountId);
      // 换图或原地重进都刷新新鲜度：刚登记就因上报迟到被当离场清掉，快照与增量就对不上了
      existed.updatedAt = Date.now();
      if (movedMap) {
        existed.zoneId = zoneId;
        existed.mapId = mapId;
        existed.slot = room.slot;
        // 换图顺带重置位移基线（#861 / #811）：基线还是上一张图的坐标，跨图距离必然超限，
        // 不重置的话新图的第一帧上报会被当成瞬移（看起来是「进图后愣半秒」，`enforce` 档下
        // 还会白挨一帧 `posCorrect`）。换图这件事本身是服务端放行的，坐标该整体接受
        existed.trustedX = existed.x;
        existed.trustedY = existed.y;
        existed.trustedAt = Date.now();
        existed.posCredit = 0;
        existed.correctedAt = 0;
        // 换图后坐标还是上一张图的，第一帧仲裁通过前不许写持久落点（#1812）
        existed.durableKey = "";
        existed.durableAt = 0;
        existed.durableReady = false;
      }
    }
    const players: RealtimePlayerEntry[] = [];
    for (const [otherId, entry] of this.entries) {
      if (otherId === accountId) continue;
      // 房号三键都要比（#1000）：只比「区 + 图」时，同图另一条线上的人会出现在这份全量里，
      // 而后续增量按房号分桶 —— 于是「分线的人看见彼此」只在进图那一帧发生，之后就 ghost 掉
      if (entry.zoneId !== zoneId || entry.mapId !== mapId || entry.slot !== room.slot) continue;
      if (Date.now() - entry.updatedAt > this.posStaleMs()) continue;
      players.push(this.toEntry(otherId, entry));
    }
    // t = 这一份快照的时刻（#769）：全量帧同样要带 —— 客户端拿它当插值基准的第一个样本，
    // 没有 t 的话刚进图那几帧只能退回「收帧时刻」，开局就会抖一下
    this.onSendTo?.(accountId, { mapId, t: Date.now(), full: true, players, left: [], actions: [] });
    // 进图立刻落一次位置快照（#862/#863）：不写的话「刚进图那一秒点 NPC」会被判成
    // 「不知道你在哪」，玩家看到的是「走过去了却接不了任务」。
    const current = this.entries.get(accountId);
    if (current) this.persistPosition(current, Date.now());
  }

  /**
   * 连接断开 / 被踢：在场信息作废，并立即向同图观看者广播离开
   *
   * 立即（不等广播节拍）：离开是低频事件，玩家掉线后同伴多等几百毫秒没有收益。
   */
  dropAccount(accountId: string): void {
    const entry = this.entries.get(accountId);
    // 控制缓存跟着会话一起清（#826 第三批）：人走了不该还留着「他被定住」的结论，
    // 下次登录如果恰好 200ms 内又开始报位置，那一条会被旧缓存挡掉一帧
    this.controlCache.delete(accountId);
    // 断线才清「最后一条线」（#1000）：条目过期重建还要用它，连接没了就没意义了
    this.lastRooms.delete(accountId);
    if (!entry) return;
    // 断线前补一次最终落点（#1812）：节流窗口内断开也要记住最后走到的地方
    if (entry.durableReady) this.persistLastPosition(accountId, entry, Date.now(), true);
    this.entries.delete(accountId);
    this.broadcastLeave(entryRoomKey(entry), entry.mapId, accountId);
    // 位置快照跟着下线一起删（#862/#863）：留着只会让「他其实已经走了」的一行
    // 在新鲜窗口内继续放行 NPC 交互
    if (entry.roleId) {
      try {
        this.positions.remove(entry.roleId);
      } catch (error) {
        this.logger.warn(`角色位置快照删除失败（${entry.roleId}）：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /**
   * 一个账号当前的身份快照（#395 聊天用；不修改任何状态）
   *
   * 返回 null = 这条连接还没进过图（worldJoin 之前）：聊天对它不可用 ——
   * 连自己在哪张图都不知道，谈不上「广播给同图的人」。
   * 帮会身份读的是缓存值（最多滞后一个懒刷新周期）：频道准入**不**用这个值
   * （ChatService 自己查库），这里只填展示用的 guildName。
   */
  identityOf(accountId: string): {
    zoneId: number;
    mapId: string;
    /** 房号（`zone:map:slot`）—— 同图频道与经验分成都按它比，别自己拿 zone+map 拼（#958） */
    roomId: string;
    roleId: string;
    guildId: string;
    guildName: string;
    username: string;
  } | null {
    const entry = this.entries.get(accountId);
    if (!entry) return null;
    return {
      zoneId: entry.zoneId,
      mapId: entry.mapId,
      roomId: entryRoomKey(entry),
      roleId: entry.roleId,
      guildId: entry.guildId,
      guildName: entry.guildName,
      username: this.usernameOf(accountId),
    };
  }

  /**
   * 这个账号最近一次**被接受**的坐标（#813 距离闸的输入；不修改任何状态）
   *
   * 与 `identityOf` 分开：聊天只要「在哪张图」，距离闸要的是「离怪多远」，而坐标只有
   * 真的上报过才有（`worldJoin` 本身不带坐标）。返回 null = 还没收到过 pos 帧 ——
   * 调用方**不能**把 null 当原点，那会把刚进图的玩家判成「隔着整张图出手」。
   *
   * 坐标是客户端自报 + 最小仲裁（#596）的结果，**不是权威**：谎报仍可绕过距离闸，
   * 那是 #811（位置源收口）要解决的事，这里的职责只是「明显不合理的拒绝掉」。
   */
  positionOf(accountId: string): {
    roomId: string;
    zoneId: number;
    mapId: string;
    slot: string;
    x: number;
    y: number;
    hp: number;
    at: number;
  } | null {
    const entry = this.entries.get(accountId);
    if (!entry) return null;
    return {
      roomId: entryRoomKey(entry),
      zoneId: entry.zoneId,
      mapId: entry.mapId,
      slot: entry.slot,
      x: entry.x,
      y: entry.y,
      hp: entry.hp,
      at: entry.updatedAt,
    };
  }

  /**
   * 一张图上「此刻还能当目标」的玩家（#855：怪物 AI 的目标候选**唯一来源**）
   *
   * 与 `playersOn`（#665 监控用）的三点差别，都是 AI 的语义而不是监控的：
   * - 位置超时（`monsterAiPosStaleMs`，与 AI 的时效口径同一个配置键）的不算 ——
   *   人可能已经掉线，怪不该对着一具「几秒前的位置」追；
   * - 血量 <= 0 的不算 —— 尸体不该被选成目标（#670 的老问题）；
   * - 不带名字与移动标记（AI 不用，省一次用户名查表）。
   *
   * 只读：不改在场表、不触发广播。
   */
  aiTargetsOn(roomId: string): Array<{ accountId: string; x: number; y: number; hp: number; at: number }> {
    const now = Date.now();
    const staleMs = this.posStaleMs();
    const rows: Array<{ accountId: string; x: number; y: number; hp: number; at: number }> = [];
    for (const [accountId, entry] of this.entries) {
      if (entryRoomKey(entry) !== roomId) continue;
      if (entry.hp <= 0) continue;
      if (now - entry.updatedAt > staleMs) continue;
      rows.push({ accountId, x: entry.x, y: entry.y, hp: entry.hp, at: entry.updatedAt });
    }
    return rows;
  }

  /**
   * 回填一次**权威**血量（怪物打中玩家之后由 AI 调；#670 的目标作废判据）
   *
   * 为什么这一层可以写 hp：血量本来就有自己的权威链路（`RolesService.applyMonsterHit`
   * 落账），在场表只是它的副本 —— 这里不仲裁任何东西，只是让副本立刻跟上权威值。
   * 不写的话，怪物把玩家打到 0 血之后还要等客户端下一帧 `pos` 上报才「发现」人死了，
   * 中间那几拍会继续对着尸体放技能（#670 复发）。
   *
   * 不刷新 `updatedAt`：这不是一次位置上报，不该让一个「位置其实已经超时」的人续命。
   */
  markHp(accountId: string, hp: number): void {
    const entry = this.entries.get(accountId);
    if (!entry) return;
    entry.hp = Number.isFinite(hp) ? Math.max(0, hp) : 0;
  }

  /**
   * **某个区**此刻所有「进过图」的账号 id（#876 世界频道的收件人口径，#958 收成「本区」）
   *
   * 世界频道从「全服」收成「本区」：合区之前每个区是独立服，1 区的人不该看见 2 区的
   * 叫卖与对骂 —— 那是两套经济、两套帮会、两套排行榜。收件人按在场条目的 `zoneId`
   * 现筛，不另维护「区 → 在线」的索引（又一份要在四条路径上同步的东西）。
   *
   * 只读：不改在场表、不触发广播。
   */
  presentAccountIdsOf(zoneId: number): string[] {
    const ids: string[] = [];
    for (const [accountId, entry] of this.entries) {
      if (entry.zoneId === zoneId) ids.push(accountId);
    }
    return ids;
  }

  /**
   * 按角色找在线连接（#399：队伍快照的「在线 / 同图」与队友经验分成的「同房才分」都要它）
   *
   * 线性扫一遍在线表：队伍最多 4 人、每次击杀查一次，这个规模上完全够。
   * 为它维护一张反向索引，就得在「首见 / 换图 / 断线 / 超时」四条路径上同步 ——
   * 多出来的只是漂移的机会。
   *
   * `roomId` 是 `zone:map:slot` 三键（#809）：**区与线都要比**。只比 `mapId` 时，两个区
   * 同在「3 图」的队友会互相分到经验（#958 修的就是这一条），分线之后同理。
   *
   * 返回 null = 这个角色此刻不在线（没进图 / 断线 / 位置超时被清）。
   */
  locateRole(roleId: string): { accountId: string; mapId: string; roomId: string } | null {
    if (!roleId) return null;
    for (const [accountId, entry] of this.entries) {
      if (entry.roleId === roleId) return { accountId, mapId: entry.mapId, roomId: entryRoomKey(entry) };
    }
    return null;
  }

  /**
   * 一张图上此刻有哪些玩家、各在哪（#665 实时地图监控用）
   *
   * 与 `broadcast()` 的收件人口径不同：那个是「发给谁」，这个是「谁在图里」——
   * 监控页要的是后者。数据就是互见帧的原料（位置 / 血量 / 移动标记），**不做任何加工**：
   * 位置仲裁（#596）的结果已经在 `entry.x/y` 里，这里不再二次判定。
   *
   * 只读：不改变在场表、不触发广播。
   */
  playersOn(roomId: string): Array<{
    accountId: string;
    name: string;
    x: number;
    y: number;
    hp: number;
    maxHp: number;
    moving: boolean;
  }> {
    const rows: Array<{ accountId: string; name: string; x: number; y: number; hp: number; maxHp: number; moving: boolean }> = [];
    for (const [accountId, entry] of this.entries) {
      if (entryRoomKey(entry) !== roomId) continue;
      rows.push({
        accountId,
        name: this.usernameOf(accountId),
        x: entry.x,
        y: entry.y,
        hp: entry.hp,
        maxHp: entry.maxHp,
        moving: entry.moving,
      });
    }
    // 名字排序：同图同帧的多个玩家在监控里顺序稳定，不会因为 Map 迭代顺序抖动
    return rows.sort((left, right) => left.name.localeCompare(right.name));
  }

  //#endregion

  //#region 广播

  private broadcast(): void {
    // 位置快照先于「有没有人订阅广播」的判断：即便本进程没接任何广播出口
    // （理论上不会），存档进程的 NPC 交互仍然得能看到位置
    const now = Date.now();
    this.flushPositions(now);
    // AOI（#810）先于「有没有人订阅广播」的判断：它算的是「谁该看见谁」，与有没有增量无关
    this.onTick?.();
    if (this.onBroadcast === null && this.onSendTo === null) return;
    const staleMs = this.posStaleMs();
    // 按图分组的玩家增量（观看者以图为单位，分组后每个图最多发一帧）
    const changed = new Map<string, RealtimePlayerEntry[]>();
    for (const [accountId, entry] of this.entries) {
      // 超时视作离场：进 left、条目删除（重新上报后会作为新变化再次出现）
      if (now - entry.updatedAt > staleMs) {
        this.entries.delete(accountId);
        this.queueLeave(entryRoomKey(entry), accountId);
        continue;
      }
      // 状态变化事件打进来的失效标记（#2133）：这一拍就重读外显 —— 不等下一次 pos 帧的
      // 5 秒懒刷新。挂 buff / 死亡清空要在这个量级（一拍 ≤100ms）被别人看到，
      // 不然 600 秒的盾迟 5 秒还行、5 秒以内的短 buff 直接整个被跳过
      if (entry.appearanceAt === Number.NEGATIVE_INFINITY) this.refreshAppearance(accountId, entry);
      // 走站去抖（#1981）：原始值连续 2 拍与对外值不同才翻转 —— 边界帧的抖动播不出来
      if (entry.moving !== entry.movingOut) {
        entry.movingStreak += 1;
        if (entry.movingStreak >= 2) {
          entry.movingOut = entry.moving;
          entry.movingStreak = 0;
        }
      } else {
        entry.movingStreak = 0;
      }
      const moved = entry.x !== entry.sentX || entry.y !== entry.sentY;
      const turned = entry.movingOut !== entry.sentMoving || entry.dir !== entry.sentDir;
      const hurt = entry.hp !== entry.sentHp;
      // 换装也要广播（#383）：原地站着不动换一身衣服，坐标 / 血量 / 移动标记全没变，
      // 不带这条判据别人就得等他动一下才看得见新外观
      const redressed = this.appearanceKey(entry.appearance) !== entry.sentAppearance;
      // 血条分母变了也要广播（#383 顺带修的）：换装 / 升级改了 maxHp 而血量还没动时，
      // 不带这条判据别人的血条分母会一直冻在他首见你的那一刻
      const maxHpChanged = entry.maxHp !== entry.sentMaxHp;
      // 帮会变了也要广播（#389）：入帮 / 退帮的瞬间名字颜色要变（同帮是蓝的），
      // 而他大概率正站着不动 —— 不带这条判据别人得等他动一下才看见颜色变回来
      const guildChanged = this.guildKey(entry) !== entry.sentGuild;
      // 队伍变了也要广播（#399）：组队 / 退队 / 被踢的瞬间名字颜色与队标要变，
      // 而他大概率正站着不动 —— 不带这条判据就得等他动一下才看得见
      const partyId = this.partyOfRole?.(entry.roleId) ?? "";
      const partyChanged = partyId !== entry.sentParty;
      entry.partyId = partyId;
      // 等级变了也要广播（#2131）：升级 / 转生那一刻他多半正站着不动，
      // 不带这条判据别人的点人面板要等他动一下才看见新等级
      const levelKey = this.levelKeyOf(entry);
      const levelChanged = levelKey !== entry.sentLevel;
      if (!moved && !turned && !hurt && !redressed && !maxHpChanged && !guildChanged && !partyChanged && !levelChanged) continue;
      const key = entryRoomKey(entry);
      const list = changed.get(key) ?? [];
      list.push(this.toEntry(accountId, entry));
      changed.set(key, list);
      entry.sentX = entry.x;
      entry.sentY = entry.y;
      entry.sentMoving = entry.movingOut;
      entry.sentDir = entry.dir;
      entry.sentHp = entry.hp;
      entry.sentMaxHp = entry.maxHp;
      entry.sentLevel = levelKey;
      entry.sentAppearance = this.appearanceKey(entry.appearance);
      entry.sentGuild = this.guildKey(entry);
      entry.sentParty = entry.partyId;
    }
    // 攒下的动作事件（#693）按图取出：key 集要并入下面的发送循环 ——
    // 站着不动的人出手，玩家增量里没有他，只按 changed 发帧动作就永远到不了
    const actionsBy = new Map<string, RealtimePlayerAction[]>();
    for (const [key, list] of this.pendingActions) {
      this.pendingActions.delete(key);
      actionsBy.set(key, list);
    }
    // 三路负载（玩家增量 / 动作事件 / 离开）按图合并成一帧发出
    const keys = new Set<string>([...changed.keys(), ...actionsBy.keys(), ...this.pendingLeaves.keys()]);
    // 这一拍的时刻（#769）：一次节拍里各图各发一帧，但时间基准只该有一个 ——
    // 每间房各取一次 Date.now() 会让同一拍的不同图差出几毫秒，跨图比较时就对不上了
    const tickAt = Date.now();
    for (const key of keys) {
      // key 现在是房号（三段）：帧里只带图 id（客户端只认图），从房号解析出来
      const mapId = splitRoomKey(key).mapId;
      const left = this.pendingLeaves.get(key) ?? [];
      this.pendingLeaves.delete(key);
      this.onBroadcast?.(key, {
        mapId,
        t: tickAt,
        full: false,
        players: changed.get(key) ?? [],
        left,
        actions: actionsBy.get(key) ?? [],
      });
    }
  }

  /**
   * 把「坐标有变化」的在场条目节流落库（#862/#863）
   *
   * 存档进程要做「玩家离 NPC 多远」的判定，而两个进程之间只有 SQLite 一条路 ——
   * 这条通道同时是 #817（拾取校验距离）的底座。
   *
   * 三条判据缺一不可：
   * - **节流**（`rolePositionPersistMs`，默认 1 秒/角色）：4Hz 上报照抄进库就是每人每秒 4 次写，
   *   而 NPC 交互只关心「1 秒前你在哪」；
   * - **坐标真变了才写**：站桩的玩家一分钱写放大都不产生（挂机的人可能占在线的一半）；
   * - **写失败只告警不抛**：位置是辅助信息，不能因为它把互见广播的节拍搞崩。
   */
  private flushPositions(now: number): void {
    const interval = this.positionPersistMs();
    for (const [accountId, entry] of this.entries) {
      if (!entry.roleId) continue;
      const key = this.positionKey(entry);
      if (now - entry.persistedAt >= interval && entry.persisted !== key) {
        this.persistPosition(entry, now);
      }
      // 持久落点比投影更贵（整份角色存档），因此**只在本图有仲裁通过的坐标后**写，
      // 且与投影共用同一节流节拍；失败只告警（位置不能拖垮广播，#862 同一口径）
      if (entry.durableReady && now - entry.durableAt >= interval && entry.durableKey !== key) {
        this.persistLastPosition(accountId, entry, now);
      }
    }
  }

  /** 写一行位置快照（`role_positions`；失败只记日志，不影响广播） */
  private persistPosition(entry: PresenceEntry, now: number): void {
    const key = this.positionKey(entry);
    try {
      this.positions.upsert({ role_id: entry.roleId, map_id: entry.mapId, x: entry.x, y: entry.y, updated_at: now });
      entry.persisted = key;
      entry.persistedAt = now;
    } catch (error) {
      // 连失败时刻一起记：不然每个节拍都会重试同一行、日志刷屏
      entry.persistedAt = now;
      this.logger.warn(`角色位置快照写入失败（${entry.roleId}）：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * 写一份跨会话落点进 `roles.data.lastPosition`（#1812）
   *
   * `force` 只给断线收尾用：最后一次被仲裁接受的坐标可能还没到节流窗口，
   * 不补写就会「退在离实际位置一秒远的地方」。写失败照旧只告警 ——
   * 丢一次落点的后果只是下次回退到上一次落点或复活点，不该把连接收尾打断。
   */
  private persistLastPosition(accountId: string, entry: PresenceEntry, now: number, force = false): void {
    const key = this.positionKey(entry);
    if (!force && entry.durableKey === key) return;
    try {
      this.roles.setLastPosition(accountId, entry.mapId, entry.x, entry.y);
      entry.durableKey = key;
      entry.durableAt = now;
    } catch (error) {
      entry.durableAt = now;
      this.logger.warn(`角色持久落点写入失败（${entry.roleId}）：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private positionKey(entry: PresenceEntry): string {
    return `${entry.mapId}:${entry.x}:${entry.y}`;
  }

  /** 立即广播一次离开（断线 / 被踢走这条；超时离场走广播节拍，见 broadcast） */
  private broadcastLeave(roomId: string, mapId: string, accountId: string): void {
    // 离开帧里没有任何坐标，t 只是形状上的必需字段（取广播时刻，别为它另算时间）
    this.onBroadcast?.(roomId, { mapId, t: Date.now(), full: false, players: [], left: [accountId], actions: [] });
  }

  /** 超时离场先进队列（与增量同节拍发出，避免超时清算一轮就广播 N 帧） */
  private queueLeave(roomId: string, accountId: string): void {
    const key = roomId;
    const list = this.pendingLeaves.get(key) ?? [];
    list.push(accountId);
    this.pendingLeaves.set(key, list);
  }

  /**
   * 在线角色的等级三件套（#2131）
   *
   * `RoleDto` 已经把转生次数 / 累计等级算好（`RoleDto.from`，与选角页 / 排行榜同一份算法），
   * 这里只夹脏值，**不再自己按门槛历史重算累计** —— 两把尺子迟早会分叉。
   * 没有在线角色（未选角 / 存档被删）回落「0 转 1 级、累计 1」：与 `maxHp` 的兜底同口径，
   * 宁可给一个能显示的占位，也不让客户端拼出 `NaN转NaN级`。
   */
  private levelOfRole(role: { reborn: number; level: number; totalLevel: number } | null): {
    reborn: number;
    level: number;
    totalLevel: number;
  } {
    if (!role) return { reborn: 0, level: 1, totalLevel: 1 };
    const reborn = nonNegativeInt(role.reborn);
    const level = Math.max(1, nonNegativeInt(role.level));
    return { reborn, level, totalLevel: Math.max(level, nonNegativeInt(role.totalLevel)) };
  }

  /** 等级指纹（增量广播判据）：转生 / 升级改了任何一个分量都要重发 */
  private levelKeyOf(entry: PresenceEntry): string {
    return `${entry.reborn}:${entry.level}:${entry.totalLevel}`;
  }

  /** 广播条目形状（字段缩写见 RealtimePlayerEntry，#768 帧瘦身） */
  private toEntry(accountId: string, entry: PresenceEntry): RealtimePlayerEntry {
    return {
      a: accountId,
      n: this.usernameOf(accountId),
      r: entry.roleId,
      g: entry.guildId,
      gn: entry.guildName,
      p: entry.partyId,
      // #768 坐标整数化：广播出整数像素（客户端上报已是整数，这里再取整兜住服务端仲裁的浮点）
      x: Math.round(entry.x),
      y: Math.round(entry.y),
      hp: entry.hp,
      m: entry.maxHp,
      // 等级三件套（#2131）：点人选中后的信息面板直接拿去拼「N转M级[累计T级]」
      rb: entry.reborn,
      lv: entry.level,
      tl: entry.totalLevel,
      mv: entry.movingOut,
      // 上报时刻原样带（#1985）：`updatedAt` 就是 pos 帧被采纳那刻的服务端钟，观看端
      // 压位置快照时用它替代帧级 `t`——旧位置别再当新位置回放（转向 / 急停最多 100ms
      // 沿错误时间轴走）。心跳 / 懒刷新不刷 `updatedAt`，所以它只随位置上报前进。
      ts: entry.updatedAt,
      // 朝向原样转发（#1978）：上报者声明「我面对哪」，观看者照着播
      d: entry.dir,
      // 复制一份再发：在场表里的那份会被下一次懒刷新整份替换，别让广播出去的对象跟着变
      ap: { ...entry.appearance, st: [...entry.appearance.st] },
    };
  }

  /**
   * 一个在线玩家此刻的互见条目（#810：`entityEnter` 用它把「刚进视野的人」整份给客户端）
   *
   * 与广播那条路的形状完全一致（同一个 `toEntry`）：客户端收到 enter 之后走的建人逻辑，
   * 与收到 players 增量时走的是同一段，不需要为「首次」再写一套。
   *
   * 不在场（已断线 / 位置超时被清）返回 null —— AOI 那一拍算出来的集合可能比在场表晚
   * 几十毫秒，宁可少发一条，也不发一个已经不在的人。
   */
  entryOf(accountId: string): RealtimePlayerEntry | null {
    const entry = this.entries.get(accountId);
    return entry ? this.toEntry(accountId, entry) : null;
  }

  /**
   * 这个角色的外观快照过期了，下一拍广播重读（#2133）
   *
   * 外观（含 `st`）平时按 `playerAppearanceRefreshMs` 懒刷新 —— 挂状态不改角色行，
   * 5 秒的延迟对「盾亮起来」这种即时反馈太慢。状态层的写入口会调到这里，把
   * `appearanceAt` 打到很久以前，`updatePosition` 里那条懒刷新判据下一拍必然命中。
   *
   * 只打标记、不直接读库：读库 + 广播留在原来的节拍上（同一拍里多次挂状态只读一次）。
   * 条目不在这张表（没报过位置 / 已离场）就是空操作。
   */
  invalidateAppearanceOfRole(roleId: string): void {
    if (!roleId) return;
    for (const entry of this.entries.values()) {
      if (entry.roleId === roleId) entry.appearanceAt = Number.NEGATIVE_INFINITY;
    }
  }

  /**
   * 一间房里所有玩家的坐标（#810：AOI 每拍同步索引用）
   *
   * 比 `playersOn` 轻一档：不查名字、不排序 —— 索引只认「谁在哪」，名字与外观是发帧时
   * 才需要的东西（那一步用 `entryOf`）。每 100ms × 房间数跑一次的东西，不该顺手做
   * `localeCompare` 排序。
   */
  positionsOn(roomId: string): Array<{ accountId: string; x: number; y: number }> {
    const rows: Array<{ accountId: string; x: number; y: number }> = [];
    for (const [accountId, entry] of this.entries) {
      if (entryRoomKey(entry) !== roomId) continue;
      rows.push({ accountId, x: entry.x, y: entry.y });
    }
    return rows;
  }

  /**
   * 读角色所属帮会（#389）
   *
   * 与外观同一档频率调用（首见 + 懒刷新），不每帧查 —— `guildOfRole` 是一次 join 读库，
   * 4Hz × 同图人数 立刻就是每秒几十次。无角色 / 无帮会统一用空串（客户端据此判「没帮会」）。
   */
  private readGuild(roleId: string): { guildId: string; guildName: string } {
    if (!roleId) return { guildId: "", guildName: "" };
    const guild = this.guilds.guildOfRole(roleId);
    return { guildId: guild?.id ?? "", guildName: guild?.name ?? "" };
  }

  /** 帮会比较键（增量广播判据：帮会改名也要重发，所以 id 与名字都进键） */
  private guildKey(entry: PresenceEntry): string {
    return `${entry.guildId}|${entry.guildName}`;
  }

  /**
   * 从在线角色数据里取出外观（#383；#1978 扩展到全部「别人看得见的外显」）
   *
   * `data` 是不透明文档（客户端 entities/Role 的 JSON 快照，历史形状不一定听话），
   * 读的时候逐项验形状 —— 外观不该因为存档形状而变成光着身子。`RoleDto.from` 已经把
   * 贵族三件套（nobleGrantOf，#1957）注入 `data`，所以 `ne` 直接从 `data.nobleEffect` 取。
   *
   * `st` 是角色此刻生效中的状态 id（`RoleStatusService.snapshotOf`，含贵族特权虚拟状态）：
   * 客户端按 id 查自己的状态配置拿身上特效与图标语义，与主角 `applyFromServer` 同一份数据源。
   * 只在首见 / 懒刷新时调用（快照有读库 + 过期清理），不随 4Hz 的 pos 帧跑。
   */
  private readAppearance(
    role: { data?: Record<string, unknown> } | null,
    roleId: string,
  ): RealtimePlayerAppearance {
    const data = (role?.data ?? {}) as Record<string, unknown>;
    const equipments = (data.equipments ?? {}) as Record<string, unknown>;
    // 槽位值（#816 起是 `{ id }` 对象；迁移前的老档是裸 id —— 这里两种都收，
    // 外观不该因为存档形状而变成光着身子）
    const wornId = (slot: string): string => {
      const entry = equipments[slot];
      const id = entry && typeof entry === "object" ? (entry as Record<string, unknown>).id : entry;
      return typeof id === "string" ? id : "";
    };
    // 性别：客户端 SEX 是字符串枚举（"1" 男 / "2" 女），但历史存档里也见过数字 —— 两种都收
    const sex = data.sex;
    // 佩戴称号 / 军衔：缺键或坏值一律回落 0（未佩戴 / 未授衔），外观不该被坏档卡死
    const tierOf = (value: unknown): number =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
    // 佩戴称号：行 id（UUID 字符串）；空串 = 未佩戴
    const titleOf = (value: unknown): string => (typeof value === "string" ? value : "");
    // 贵族常驻特效记录（#1957 nobleGrantOf 注入）：形状对才带 —— 资源空串的记录客户端播不出来
    const noble = (data.nobleEffect ?? null) as Record<string, unknown> | null;
    const nobleRecord =
      noble && typeof noble === "object" && typeof noble.resource === "string" && noble.resource
        ? {
            id: typeof noble.id === "string" ? noble.id : "",
            name: typeof noble.name === "string" ? noble.name : "",
            resource: noble.resource,
            action: typeof noble.action === "string" ? noble.action : "",
            playMode: typeof noble.playMode === "string" ? noble.playMode : "loop",
            duration: Math.max(0, Number(noble.duration) || 0),
            layer: noble.layer === "under" ? "under" : "over",
            offsets: Array.isArray(noble.offsets) ? (noble.offsets as Array<{ x?: number; y?: number }>) : [],
            scale: Math.max(0, Number(noble.scale) || 1),
          }
        : null;
    // #2391：动作速度统一由全局 `speed_settings` 下发（管理端「动作速度」页），
    // 互见帧不再转发存档里的 `speedRate`（旧字段忽略）—— 远端观看者与主角读同一份兜底倍率
    const appearance: RealtimePlayerAppearance = {
      sx: typeof sex === "string" ? sex : typeof sex === "number" ? String(sex) : "1",
      c: wornId("cloth"),
      w: wornId("weapon"),
      // 时装历史形状是 number（从没人写过），只认字符串；数字一律当没穿
      f: typeof data.fashionCloth === "string" ? data.fashionCloth : "",
      ti: titleOf(data.titleWorn),
      rk: tierOf(data.rank),
      ne: nobleRecord,
      st: roleId ? this.roleStatuses.snapshotOf(roleId).map((entry) => entry.id) : [],
    };
    return appearance;
  }

  /** 朝向白名单（#1978）：不在客户端 8 向枚举里的一律按空串（观看者回落差量自算） */
  private sanitizeDir(dir: string): string {
    return PLAYER_DIRECTIONS.includes(dir) ? dir : "";
  }

  /** 外观比较键（增量广播判据：全部外显字段拼一串 —— 换称号 / 授衔 / 挂状态也是「换外观」） */
  private appearanceKey(appearance: RealtimePlayerAppearance): string {
    const noble = appearance.ne ? `${appearance.ne.id}|${appearance.ne.resource}|${appearance.ne.playMode}` : "-";
    return `${appearance.sx}|${appearance.c}|${appearance.w}|${appearance.f}|${appearance.ti}|${appearance.rk}|${noble}|${appearance.st.join(",")}`;
  }

  private usernameOf(accountId: string): string {
    let username = this.usernames.get(accountId);
    if (username === undefined) {
      const role = this.roles.online(accountId);
      username = typeof role?.data?.name === "string" ? role.data.name : "";
      this.usernames.set(accountId, username);
    }
    return username;
  }

  //#endregion

  //#region 配置

  private broadcastMs(): number {
    // #1170：广播节拍优先读 `runtime_params.aoi.broadcastHz`（管理端可改，重启生效）。
    // 没配（存量库 / 缺键）回落 env 缺省，行为与配置化之前完全一致；下限 50ms 两边都夹
    // `broadcastIntervalMs()` 没配返回 0 → 回落 env 缺省；解析逻辑只住 AOI 服务一处
    const interval = this.aoi.broadcastIntervalMs();
    if (interval > 0) return interval;
    return Math.max(50, Number(this.config.get<number>("playerSyncBroadcastMs") ?? 100));
  }

  private posStaleMs(): number {
    return Math.max(500, Number(this.config.get<number>("monsterAiPosStaleMs") ?? 3000));
  }

  /**
   * 位置快照的落库间隔（毫秒/角色，#862/#863）
   *
   * 取 1 秒：NPC 交互只关心「1 秒前在哪」，再密就是白写（4Hz 上报照抄 = 每人每秒 4 次）。
   * 下限 200ms 是防呆 —— 配成 0 会把「每个广播节拍都写一行」打开。
   */
  private positionPersistMs(): number {
    return Math.max(200, Number(this.config.get<number>("rolePositionPersistMs") ?? 1000));
  }

  /**
   * 外观懒刷新间隔（毫秒，#383）
   *
   * 换装 / 换武器 / 换时装都走存档（HTTP 那侧），实时进程的在场表不会自己知道 ——
   * 所以按这个间隔重读一次在线角色。取 5 秒的理由：换装是低频操作，迟 5 秒被别人看到
   * 完全无感；而每帧重读（4Hz × 同图人数）立刻就是每秒几十次 DB 读。
   */
  private appearanceRefreshMs(): number {
    return Math.max(1000, Number(this.config.get<number>("playerAppearanceRefreshMs") ?? 5000));
  }

  //#endregion
}
