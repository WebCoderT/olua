import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { BizCode } from "../../common/constants/biz-code";
import { isBizCode } from "../../common/errors/biz.exception";
import {
  DungeonCondition,
  DungeonMode,
  DungeonRewards,
  parseDungeonConditions,
  parseDungeonRewards,
} from "../../common/constants/dungeons";
import { resetDayOf } from "../../common/utils/daily-clock";
import { roomKey } from "../../common/utils/room-key.util";
import { GameEventsService, type MonsterKilledEvent } from "../../common/events/game-events.service";
import { DungeonRepository } from "../../database/repositories/dungeon.repository";
import type { DungeonRow, MapInstanceRow } from "../../database/rows";
import { MapInstanceService } from "../world/map-instance.service";
import { WorldService } from "../world/world.service";
import { RolesService } from "../roles/roles.service";
import { PartyService } from "../party/party.service";
import { GameMailService } from "../game-mail/game-mail.service";
import type { AdminDungeonRoomsEntry, DungeonResultReason } from "./realtime.protocol";

/** 进副本定义被拒的理由（与 `dungeonEnterResult.field` 同一套取值，场次判定那几项由通道补判） */
export type DungeonEnterField =
  | "unknown"
  | "disabled"
  | "level"
  | "limit"
  | "member_limit"
  | "party"
  | "players";

/**
 * 进本入参
 *
 * 参数名刻意都**不叫 input**：`audit-zone-scope` 把「input 参数上的 zoneId」一律当
 * 「service 在读客户端传来的区」—— 而这里的 `zoneId` 是通道用 `roles.zoneOf(accountId)`
 * 算出来的，不是请求参数（同 `attachToRoom` 的 `dest`）。
 */
export interface DungeonEnterInput {
  zoneId: number;
  /** 发起进入的角色的在线角色 id（名额 / 名单 / 扣次数都按角色） */
  roleId: string;
  /** 累计等级（`totalLevelOf(level, reborn_offset)`）：与进图门槛同一把尺子 */
  totalLevel: number;
  /** 副本定义 id（`dungeons.id` 的 UUID） */
  dungeonId: string;
  /**
   * 测试模式（聊天指令 `#test_dungeon:<id>` 用）：**只跳过每日次数的检查与扣减**，
   * 其余判定与正常进本完全一致（等级门槛 / 单人组队 / 复用未收场场次 / 通关结算）。
   */
  test?: boolean;
  now: number;
}

export type DungeonEnterOutcome =
  | { ok: true; row: MapInstanceRow; dungeon: DungeonRow }
  | { ok: false; field: DungeonEnterField; need?: number; dungeon?: DungeonRow };

/** 一场副本的通关账（进程内内存态：与它服务的房间同生共死，收场即删） */
interface DungeonRun {
  roomId: string;
  zoneId: number;
  mapId: string;
  slot: string;
  dungeonId: string;
  label: string;
  conditions: DungeonCondition[];
  rewards: DungeonRewards;
  /** 进本那一刻本场的怪物总数（`clear_all` 的判据；进本后补刷不算） */
  totalMonsters: number;
  /** 本场累计击杀（全队合计） */
  killsTotal: number;
  /** 已经判定通关（只发一次奖）；随后由收场流程清理 */
  cleared: boolean;
  /** 背包满转邮件的人（他们那一帧 `dungeonResult.mailed = true`） */
  mailedAccounts: Set<string>;
}

/** 收场摘要（通道拼 `dungeonResult` 帧用） */
export interface DungeonRunSummary {
  dungeonId: string;
  label: string;
  result: DungeonResultReason;
  kills: number;
  /** 只有通关才有（没通关时不是这个字段，而是没有） */
  rewards?: DungeonRewards;
  /** 背包满转邮件的人（没通关时为空数组） */
  mailedAccounts: string[];
}

/**
 * 副本定义入口的**运行时**（进本 / 每日次数 / 通关统计与发奖）
 *
 * ## 它管什么
 *
 * 1. **进本判定与按需开局**：`dungeons` 配置 → 等级门槛 / 每日次数 / 单人 vs 组队 → 复用
 *    未收场的场次，或新写一行 `map_instances`（`dungeon_id` / `party_id` / 名单 / 人数上限）。
 *    真正建房、落地、发 `world` 帧是通道（`RealtimeService`）的事。
 * 2. **通关账**：订阅击杀事件（只认本进程里开了账的副本房），按 `clearConditions` 判定；
 *    满足就发奖（每人一份，背包满整份转邮件，与成就领奖同一降级口径）并回调通道收场。
 *
 * ## 为什么状态在内存
 *
 * 副本世界本来就不跨进程重启（`MapInstanceService` 的 `WORLD_LOST` 规则）——
 * 通关进度只有跟着活着的房间才有意义，落库反而要处理「重启后一场没打完的进度」。
 * 每日次数是**跨重启**要留的，那是 `dungeon_daily` 表（`DungeonRepository`）。
 */
@Injectable()
export class DungeonRuntimeService implements OnModuleInit {
  private readonly logger = new Logger(DungeonRuntimeService.name);

  /** 开着的副本通关账（键 = `${zoneId}:${slot}`，slot 全局递增所以在区内唯一） */
  private readonly runs = new Map<string, DungeonRun>();

  /**
   * 通关回调（由通道设置）：`RealtimeService.settleInstance` —— 发 `dungeonResult`、
   * 把人送回原图、标收场。服务层只判结果，不碰连接。
   */
  onCleared?: (row: MapInstanceRow) => void;

  constructor(
    private readonly events: GameEventsService,
    private readonly dungeons: DungeonRepository,
    private readonly instanceService: MapInstanceService,
    private readonly world: WorldService,
    private readonly roles: RolesService,
    private readonly party: PartyService,
    private readonly mails: GameMailService,
  ) {}

  onModuleInit(): void {
    this.events.on("monster:killed", (event) => this.onMonsterKilled(event));
  }

  //#region 进本（按需开局）

  /**
   * 判定并（必要时）开一场副本
   *
   * 顺序 = 玩家看到的顺序：副本不存在 → 已下架 → 等级不够 → 模式分支。
   * 区状态 / 战斗态 / 场次判定由通道先判或后判（它才知道连接所在区与战斗态）。
   */
  enter(entry: DungeonEnterInput): DungeonEnterOutcome {
    const dungeon = this.dungeons.findById(entry.dungeonId);
    if (!dungeon) return { ok: false, field: "unknown" };
    if (dungeon.enabled !== 1) return { ok: false, field: "disabled", dungeon };
    if (entry.totalLevel < dungeon.min_level) {
      return { ok: false, field: "level", need: dungeon.min_level, dungeon };
    }
    return dungeon.mode === DungeonMode.PARTY ? this.enterParty(entry, dungeon) : this.enterSolo(entry, dungeon);
  }

  /** 单人副本：每人各开一场；已有自己未收场的场次就回去（不重复扣次数） */
  private enterSolo(entry: DungeonEnterInput, dungeon: DungeonRow): DungeonEnterOutcome {
    const mine = this.openInstancesOf(entry.zoneId, dungeon.id, entry.now).find((row) =>
      parseOwnerIds(row.owner_role_ids).includes(entry.roleId),
    );
    if (mine) return { ok: true, row: mine, dungeon };
    // 测试模式只免每日次数（不查上限、不扣次数）；其余流程与正常进本一致
    if (!entry.test) {
      if (this.dailyBlocked(entry.roleId, dungeon, entry.now)) {
        return { ok: false, field: "limit", need: dungeon.daily_limit, dungeon };
      }
      this.dungeons.incrementDaily(entry.roleId, dungeon.id, resetDayOf(entry.now));
    }
    const row = this.instanceService.openDungeonInstance({
      zoneId: entry.zoneId,
      dungeonId: dungeon.id,
      mapId: dungeon.map_id,
      originMapId: dungeon.origin_map_id || dungeon.map_id,
      ownerRoleIds: [entry.roleId],
      maxPlayers: 1,
      ttlMs: dungeon.ttl_ms,
      partyId: "",
      now: entry.now,
    });
    return { ok: true, row, dungeon };
  }

  /**
   * 组队副本：一队共享一场（按 `party_id` 定位）
   *
   * 名单（`owner_role_ids`）记的是**开局那一刻的全队成员**：后来入队的人不在名单里，
   * 会被场次判定拒成 `forbidden`；想让新队员进来，队伍重新点一次入口即可（人数变化
   * 会开新的一场）—— 旧场次没人进，按空房宽限自己收掉。
   */
  private enterParty(entry: DungeonEnterInput, dungeon: DungeonRow): DungeonEnterOutcome {
    const partyId = this.party.partyIdOfRole(entry.roleId);
    if (!partyId) return { ok: false, field: "party", dungeon };
    const members = this.party.memberRoleIdsOfParty(partyId);
    if (members.length < dungeon.min_players || members.length > dungeon.max_players) {
      return {
        ok: false,
        field: "players",
        need: members.length < dungeon.min_players ? dungeon.min_players : dungeon.max_players,
        dungeon,
      };
    }
    // 复用的那一场必须「就是这个队、名单是全队」—— 队员变了就开新的一场
    const mine = this.openInstancesOf(entry.zoneId, dungeon.id, entry.now).find((row) => {
      if (row.party_id !== partyId) return false;
      const owners = parseOwnerIds(row.owner_role_ids);
      return members.every((roleId) => owners.includes(roleId));
    });
    if (mine) return { ok: true, row: mine, dungeon };
    // 每个队员各扣各的次数：任何人用完都开不了（不让人打到一半才发现）；测试模式整段跳过
    if (!entry.test) {
      for (const memberId of members) {
        if (this.dailyBlocked(memberId, dungeon, entry.now)) {
          return {
            ok: false,
            field: memberId === entry.roleId ? "limit" : "member_limit",
            need: dungeon.daily_limit,
            dungeon,
          };
        }
      }
      const day = resetDayOf(entry.now);
      for (const memberId of members) this.dungeons.incrementDaily(memberId, dungeon.id, day);
    }
    const row = this.instanceService.openDungeonInstance({
      zoneId: entry.zoneId,
      dungeonId: dungeon.id,
      mapId: dungeon.map_id,
      originMapId: dungeon.origin_map_id || dungeon.map_id,
      ownerRoleIds: members,
      maxPlayers: dungeon.max_players,
      ttlMs: dungeon.ttl_ms,
      partyId,
      now: entry.now,
    });
    return { ok: true, row, dungeon };
  }

  /** 这个副本定义在这个区里还开着、且没过期的场次 */
  private openInstancesOf(zoneId: number, dungeonId: string, now: number): MapInstanceRow[] {
    return this.instanceService.listOpenDungeonInstances(zoneId, dungeonId).filter((row) => row.expires_at > now);
  }

  /** 这个角色今天还能不能进（`dailyLimit = 0` = 不限） */
  private dailyBlocked(roleId: string, dungeon: DungeonRow, now: number): boolean {
    if (dungeon.daily_limit <= 0) return false;
    return this.dungeons.dailyCountOf(roleId, dungeon.id, resetDayOf(now)) >= dungeon.daily_limit;
  }

  //#endregion

  //#region 通关账

  /**
   * 后台配置的散场回图（#2402）：非空 = 收场必须直接传送回这张图，空 = 没配
   *
   * 注意读的是副本定义 `dungeons.origin_map_id`，不是场次行上的 `map_instances.origin_map_id`
   * —— 后者在没配回图时会被写成副本底图本身（见 `openInstancesOf`），不能拿来当回城目标。
   */
  configuredOriginMapIdOf(dungeonId: string): string {
    return this.dungeons.findById(dungeonId)?.origin_map_id ?? "";
  }

  /**
   * 开账（首次进场落地后由通道调；同一个房间重复调是幂等的）
   *
   * `totalMonsters` 是**进本那一刻**本场的怪物总数（`clear_all` 的判据）：世界层在
   * 第一个 `join` 时按刷怪区播种，之后的补刷（检查点）不该把门槛越抬越高。
   */
  beginRun(row: MapInstanceRow, totalMonsters: number): void {
    if (!row.dungeon_id) return;
    const key = runKeyOf(row.zone_id, row.slot);
    if (this.runs.has(key)) return;
    const dungeon = this.dungeons.findById(row.dungeon_id);
    if (!dungeon) return;
    this.runs.set(key, {
      roomId: roomKey(row.zone_id, row.map_id, row.slot),
      zoneId: row.zone_id,
      mapId: row.map_id,
      slot: row.slot,
      dungeonId: dungeon.id,
      label: dungeon.label,
      conditions: parseDungeonConditions(dungeon.clear_conditions),
      rewards: parseDungeonRewards(dungeon.clear_rewards),
      totalMonsters: Math.max(0, Math.floor(totalMonsters)),
      killsTotal: 0,
      cleared: false,
      mailedAccounts: new Set(),
    });
  }

  /**
   * 收场时取摘要并清账（任何收场理由都调；没开过账的副本行返回最小摘要）
   *
   * 非副本行（`dungeon_id = 0` —— 管理端手动开的测试场）返回 null：那些场次不走
   * 副本定义的结算，通道也就不发 `dungeonResult`。
   */
  finishRun(row: MapInstanceRow, reason: DungeonResultReason): DungeonRunSummary | null {
    if (!row.dungeon_id) return null;
    const key = runKeyOf(row.zone_id, row.slot);
    const run = this.runs.get(key);
    this.runs.delete(key);
    return {
      dungeonId: row.dungeon_id,
      label: run?.label ?? this.dungeons.findById(row.dungeon_id)?.label ?? `副本 #${row.dungeon_id}`,
      result: reason,
      kills: run?.killsTotal ?? 0,
      ...(run?.cleared ? { rewards: run.rewards } : {}),
      mailedAccounts: run?.cleared ? [...run.mailedAccounts] : [],
    };
  }

  /**
   * 击杀 → 累加 → 判通关
   *
   * 只认「本进程里开着账的副本房」（`zoneId + slot` 都来自服务端结算时的怪物记录，
   * 不是客户端上报），所以别的图 / 公共线 / 别人的副本一律不进账。
   */
  private onMonsterKilled(event: MonsterKilledEvent): void {
    const { zoneId, slot } = event;
    if (zoneId === undefined || !slot) return;
    const run = this.runs.get(runKeyOf(zoneId, slot));
    if (!run || run.cleared) return;
    run.killsTotal += 1;
    if (this.clearedOf(run)) this.completeRun(run);
  }

  /**
   * 全部通关要求都满足才算通关（配置为空 = 永不自动通关，只能等时限 / 管理端收场）
   *
   * 当前只有 `clear_all`（清光全场）：击杀数达到进本那一刻的怪物总数。空图（进本 0 只）
   * 不能算清光；旧数据里若还留着别的条件类型，一律按不满足处理（等运营在管理端改成清光）。
   */
  private clearedOf(run: DungeonRun): boolean {
    if (run.conditions.length === 0) return false;
    if (!run.conditions.every((condition) => condition.type === "clear_all")) return false;
    return run.totalMonsters > 0 && run.killsTotal >= run.totalMonsters;
  }

  /** 通关：发奖（每人一份）→ 回调通道收场 */
  private completeRun(run: DungeonRun): void {
    run.cleared = true;
    this.grantClearRewards(run);
    const row = this.instanceService.findRow(run.zoneId, run.mapId, run.slot);
    if (!row) return;
    // 此刻还在击杀结算的同步事件里：收场要发 world / dungeonResult 帧，推到下一拍执行，
    // 免得它们插在本次 `settle` 应答前面（客户端会先换图再收上一张图的结算帧）
    setImmediate(() => this.onCleared?.(row));
  }

  /**
   * 给场内每个人发一份通关奖励
   *
   * 对象是**此刻真在这间房里的人**（`world.viewersOf` 是服务端自己的观察者表，不是客户端上报）。
   * 背包满（20012）整份转邮件 —— 与成就领奖同一条降级：不让玩家猜是哪件东西放不下，
   * 也不因为满包把经验 / 元宝一起吞掉。
   */
  private grantClearRewards(run: DungeonRun): void {
    for (const accountId of this.world.viewersOf(run.roomId)) {
      const role = this.roles.onlineRoleRow(accountId);
      if (!role) continue;
      try {
        this.roles.grantQuestRewards(accountId, role.id, null, run.rewards, "dungeon");
      } catch (error) {
        if (!isBizCode(error, BizCode.MALL_BAG_FULL)) {
          this.logger.warn(
            `副本 ${run.dungeonId} 通关发奖失败（账号 ${accountId} / 角色 ${role.id}）：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          continue;
        }
        try {
          this.mails.send(role.id, {
            channel: "reward",
            kind: "dungeon",
            title: `副本通关奖励：${run.label}`,
            body: `「${run.label}」的通关奖励因背包已满转入邮箱，清理背包后在这里领取即可。`,
            bindGold: run.rewards.bindGold,
            exp: run.rewards.exp,
            items: run.rewards.items,
          });
          run.mailedAccounts.add(accountId);
        } catch (mailError) {
          this.logger.warn(
            `副本 ${run.dungeonId} 通关奖励转邮件失败（账号 ${accountId} / 角色 ${role.id}）：${
              mailError instanceof Error ? mailError.message : String(mailError)
            }`,
          );
        }
      }
    }
  }

  //#endregion

  //#region 实时房间计数（管理端展示）

  /**
   * 本区当前还开着的副本房间数（管理端「副本配置」页的实时房间数用）
   *
   * 数据源是 `map_instances` 里 `closed_at IS NULL` 的行 —— 「副本创建了房间且还没收场」的
   * 权威登记：按需开局写一行、收场（通关 / 超时 / 空房 / 强制）标 `closed_at`，所以它对
   * 玩家进本 / 收场的实时变化天然同步。按副本定义分组（`dungeonId = 0` 是管理端手开的测试场）。
   */
  dungeonRoomCountsOf(zoneId: number): AdminDungeonRoomsEntry[] {
    const counts = new Map<string, number>();
    for (const row of this.instanceService.listOpen()) {
      if (row.zone_id !== zoneId) continue;
      const dungeonId = row.dungeon_id || "";
      counts.set(dungeonId, (counts.get(dungeonId) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([dungeonId, rooms]) => ({
        dungeonId,
        label: dungeonId ? (this.dungeons.findById(dungeonId)?.label ?? `副本 #${dungeonId}`) : "测试场（手动开）",
        rooms,
      }))
      .sort((a, b) => b.rooms - a.rooms || a.dungeonId.localeCompare(b.dungeonId));
  }

  //#endregion
}

/** 通关账的键：区 + slot（slot 是全局递增的发牌号，区内唯一） */
function runKeyOf(zoneId: number, slot: string): string {
  return `${zoneId}:${slot}`;
}

/** 名单列（脏 JSON 按「谁都能进」处理，与 `MapInstanceService` 同一口径） */
function parseOwnerIds(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}
