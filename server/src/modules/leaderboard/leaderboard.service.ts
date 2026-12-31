import { Injectable, Logger, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  LEADERBOARD_BOARDS,
  LEADERBOARD_BOARD,
  LEADERBOARD_BOARD_LABELS,
  LEADERBOARD_NO_RANK,
  LEADERBOARD_REFRESH_MS_DEFAULT,
  LEADERBOARD_TOP_N_DEFAULT,
  type LeaderboardBoard,
} from "../../common/constants/leaderboard";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import { AccountRepository } from "../../database/repositories/account.repository";
import { RoleRepository } from "../../database/repositories/role.repository";
import { RoleLeaderboardRow } from "../../database/rows";
import { roleAttributeSourceOf, summarizeRoleAttributes } from "../combat/role-attributes";
import { totalLevelOf } from "../../common/utils/rebirth.util";
import { RolesService } from "../roles/roles.service";
import { LeaderboardAppearanceDto, LeaderboardEntryDto, LeaderboardPageDto, LeaderboardQueryDto, LeaderboardSelfDto } from "./dto/leaderboard.dto";

/** 一个角色的三个榜共用的「算好的原料」（一次扫描只算一遍战力，三个榜共享） */
interface ScoredRole {
  roleId: string;
  name: string;
  occupation: string;
  /** 累计等级（= 当前 + 历次转生门槛和；等级榜排序口径） */
  level: number;
  /** 当前等级（转生后会掉回去；只用于展示「N转M级」） */
  currentLevel: number;
  /** 转生次数（展示「N转M级」） */
  reborn: number;
  kills: number;
  zoneId: number;
  /** 战斗力（等级不在成长曲线里 / 存档解析失败时为 0 —— 见 `combatOf`） */
  combat: number;
  /** 公开内观外观（排行榜前三名按角色弹窗同口径显示） */
  appearance: LeaderboardAppearanceDto;
}

/** 一个榜的一份快照（物化产物；不可变，重算时整份替换） */
interface BoardSnapshot {
  /**
   * 榜本身（**截断到 topN**，按名次升序）
   *
   * 分页从这里切片；`total` 也就等于它的长度 —— 「榜有多长」由配置定，
   * 不因为角色多就无限长（谁想看第 5000 名？他要看的是自己那一条，走 `me`）。
   */
  entries: LeaderboardEntryDto[];
  /**
   * 全量索引（roleId → 条目）
   *
   * 比 `entries` 大（每个角色都有），但 `me` 要靠它：名次是在**全量排序**里算出来的，
   * 一个排在 3000 名的玩家也要能看到「你是第 3000 名」。条目对象只分配一次，
   * `entries` 是同一批对象的切片，所以内存开销约等于「一份全量 + 一条指针数组」。
   */
  byRole: Map<string, LeaderboardEntryDto>;
  /** 这份快照算出来的时刻（毫秒） */
  computedAt: number;
}

/** 一个区的三个榜（一次重算整体替换，读者不会看到「等级榜新、战力榜旧」） */
type ZoneBoards = Record<LeaderboardBoard, BoardSnapshot>;

/**
 * 排行榜（#400）
 *
 * ===========================================================================
 * 口径（写进 #400 认领留言，改这里先改那边）
 * ===========================================================================
 * 三个榜：等级 / 战力 / 击杀。**并列同分同名次**（竞赛排名 1、2、2、4），
 * 同分再按 `roleId` 升序 —— 这条二次键的意义不是「公平」，是**稳定**：
 * 没有它，两次重算之间同分的人会互换位置，玩家看到自己的名次上下抖，
 * 而实际什么都没变。
 *
 * 离线也上榜：读的是 `roles` 存档表，不要求在线（离线玩家也是榜的一部分）。
 *
 * ===========================================================================
 * 分区（#959 / docs/39 §3.6）
 * ===========================================================================
 * 榜是**分区榜**：每个区各一份快照，名次在区内算，`topN` 也按区各截一次。
 * 全服混排下线了 —— 条目上的 `zoneId` 保留只为展示（客户端不再按它混排）。
 *
 * 玩家接口**不收 `?zoneId=`**：看哪个区由服务端从账号推导（`RolesService.zoneOf`：
 * 进图后是在线角色的区，还没选角色时是账号的当前浏览区）。管理端另开
 * `GET /admin/leaderboards/:board`，区取自请求头 `X-Zone-Id`。
 *
 * 缓存是**按需分桶**的：`Map<zoneId, ZoneBoards>`，某个区第一次被请求时才算它那一份，
 * 之后只刷新已经算过的区。没人看的区不占 CPU 也不占内存 —— 「全服一次扫完、
 * 把所有区的榜都物化出来」只有在「每个区人数都很多且都有人看榜」时才划算，
 * 而新开的区恰恰相反（头几天榜上只有三个人）。
 *
 * 设计稿 §3.6 写的是「一次扫描按 zoneId 分桶」，落地改成**每区一条 SQL**
 * （`WHERE zone_id = ?`，走 `idx_roles_zone`）：分桶要先知道「有哪些区」，
 * 而区清单是运营数据（随时开区 / 合区），为它多一条依赖不值得 ——
 * 「谁被请求才算谁」这件事本身就决定了该算哪些区。
 *
 * ===========================================================================
 * 为什么是「进程内物化」而不是每次现算，也不是落一张快照表
 * ===========================================================================
 * - **不每次现算**：一次现算 = 整区读 + 逐行解析存档 + 三个排序。榜会被频繁打开
 *   （点一下就刷），而榜单的价值恰恰是「所有人看到同一份」——现算等于每人一份，
 *   还顺带把「谁先打开谁看到旧名次」变成随机现象。
 * - **不落快照表**：榜是 `roles` 的**纯派生数据**。落库就多出第二个真相：
 *   角色升了级而快照表没跟上，两者谁对？派生数据不落库，就没有这个问题。
 *   进程重启的代价是「第一分钟算不出来」——而首次请求是惰性算的，实际是零等待。
 * - **重算不撕裂**：整份快照（一个区的三个榜）一次性算完，最后**一次赋值**换掉引用。
 *   读侧永远拿到「某个完整时刻的三个榜」，不会读到算了一半的数组。
 *
 * ===========================================================================
 * 定时器为什么在「第一次有人看榜」时才起
 * ===========================================================================
 * 这个模块在两个进程里都会被装载（`AppModule` 无条件 import），但只有 API 进程
 * 会收到 HTTP 请求。若在 `onApplicationBootstrap` 起定时器，**实时进程**会白白
 * 每分钟扫一次全表、算三遍战力，算完还没有任何读者。
 * 所以：首次请求 → 算一次 → 顺手起定时器（`unref`，不阻止进程退出）。
 * 实时进程从不请求，就永远不扫。`LEADERBOARD_REFRESH_MS=0` 表示「不起定时器」，
 * 只有首次那一份快照 —— e2e 用它把「快照语义」测出来（升级之后榜不变，重算之后才变）。
 */
@Injectable()
export class LeaderboardService implements OnApplicationShutdown {
  private readonly logger = new Logger(LeaderboardService.name);
  /** 分区物化快照（区 → 三个榜）；某个区不在表里 = 还没人看过它 */
  private readonly cache = new Map<number, ZoneBoards>();
  /** 重算定时器（只有被请求过才会存在） */
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly roleRepo: RoleRepository,
    private readonly accounts: AccountRepository,
    private readonly roles: RolesService,
  ) {}

  /** 进程退出前收掉定时器（e2e 起停多台服务，留着会拖住事件循环） */
  onApplicationShutdown(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * 分页读一个榜（玩家侧：区由服务端推导）
   *
   * `size` 超过 `LEADERBOARD_TOP_N` 时**夹到上限**而不是报错：客户端把 size 写大了
   * 是他自己的事，榜本来就只有这么长，给满是更友好的回应。
   */
  page(board: LeaderboardBoard, accountId: string, query: LeaderboardQueryDto): LeaderboardPageDto {
    return this.pageOfZone(board, this.roles.zoneOf(accountId), query);
  }

  /**
   * 分页读一个榜（管理端：区来自 `X-Zone-Id`，由调用方校验后传进来）
   *
   * 与玩家侧共用同一份快照 —— 客服在后台看到的榜必须和玩家看到的一模一样，
   * 「后台另算一遍」是两套口径的开始。
   */
  adminPage(board: LeaderboardBoard, zoneId: number, query: LeaderboardQueryDto): LeaderboardPageDto {
    return this.pageOfZone(board, zoneId, query);
  }

  /**
   * 我在这个榜上的位置
   *
   * 取**当前在线角色**：玩家在游戏里看榜，关心的是「我这个角色第几」。
   * 没有在线角色（没进游戏 / 被踢）→ `rank = 0`，不是 404：
   * 界面上「你还没有名次」是正常状态，客户端不必为它写一条错误分支。
   *
   * 名次在**在线角色所在区**的快照里算（`zoneOf` 就是「在线角色的区，没有则当前浏览区」），
   * 所以跨区看着别区的榜也不会拿到错的名次。
   */
  me(board: LeaderboardBoard, accountId: string): LeaderboardSelfDto {
    const zoneId = this.roles.zoneOf(accountId);
    const snapshot = this.snapshotOf(zoneId, board);
    const roleId = this.accounts.findById(accountId)?.online_role_id ?? "";
    const entry = roleId ? (snapshot.byRole.get(roleId) ?? null) : null;
    return {
      rank: entry ? entry.rank : LEADERBOARD_NO_RANK,
      entry,
      computedAt: snapshot.computedAt,
    };
  }

  /** 路由参数校验（非法值是 40000 + 说清有哪几个榜，而不是让它静默返回空榜） */
  assertBoard(value: string): LeaderboardBoard {
    if (!(LEADERBOARD_BOARDS as string[]).includes(value)) {
      const names = LEADERBOARD_BOARDS.map((board) => `${board}（${LEADERBOARD_BOARD_LABELS[board]}）`).join(" / ");
      throw new BizException(BizCode.PARAM_INVALID, `未知的榜单：${value}（可选：${names}）`);
    }
    return value as LeaderboardBoard;
  }

  //#region 物化

  /** 取一份快照（这个区没有就现场算；算完顺手起定时器） */
  private snapshotOf(zoneId: number, board: LeaderboardBoard): BoardSnapshot {
    let boards = this.cache.get(zoneId);
    if (!boards) {
      boards = this.recompute(zoneId);
      this.cache.set(zoneId, boards);
      this.startTimer();
    }
    return boards[board];
  }

  /** 分页切片（玩家侧与管理端共用，唯一区别只是区从哪来） */
  private pageOfZone(board: LeaderboardBoard, zoneId: number, query: LeaderboardQueryDto): LeaderboardPageDto {
    const snapshot = this.snapshotOf(zoneId, board);
    const size = Math.min(Math.max(1, Math.floor(query.size ?? 20)), this.topN());
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const start = (page - 1) * size;
    return {
      list: snapshot.entries.slice(start, start + size),
      total: snapshot.entries.length,
      page,
      size,
      computedAt: snapshot.computedAt,
    };
  }

  /**
   * 起重算定时器（只在第一次被请求后调）
   *
   * `unref()`：定时器存在不代表「进程还有活干」，否则 e2e 的 `child.kill()` 之后
   * 进程要等这个 interval 到点才退。
   */
  private startTimer(): void {
    if (this.timer) return;
    const interval = this.refreshMs();
    if (interval <= 0) return;
    this.timer = setInterval(() => this.refresh(), interval);
    this.timer.unref?.();
  }

  /**
   * 定时重算：**只刷已经算过的区**（没人看的区没有快照，也就没必要算）
   *
   * 单个区失败只记日志，那个区继续用旧快照 —— 一个区的坏数据不该把别的区的榜也拖住。
   */
  private refresh(): void {
    for (const zoneId of [...this.cache.keys()]) {
      try {
        this.cache.set(zoneId, this.recompute(zoneId));
      } catch (error) {
        this.logger.warn(`区 ${zoneId} 的榜单重算失败，继续用上一份快照：${(error as Error).message}`);
      }
    }
  }

  /**
   * 重算一个区的三个榜（一次扫描，三个排序）
   *
   * 顺序是「先读 → 再算 → 最后一次性换引用」：中途抛异常时调用方手里那份仍是旧的，
   * 读者不会看到空榜。
   */
  private recompute(zoneId: number): ZoneBoards {
    const startedAt = Date.now();
    const rows = this.roleRepo.listForLeaderboard(zoneId);
    const scored: ScoredRole[] = rows.map((row) => this.scoreOf(row));
    const computedAt = startedAt;
    const next = {} as ZoneBoards;
    for (const board of LEADERBOARD_BOARDS) {
      next[board] = this.buildBoard(board, scored, computedAt);
    }
    const top = Math.max(...LEADERBOARD_BOARDS.map((board) => next[board].entries.length));
    this.logger.debug(`区 ${zoneId} 榜单重算完成：${scored.length} 个角色，耗时 ${Date.now() - startedAt}ms，最长榜 ${top} 条`);
    return next;
  }

  /**
   * 把一个榜排出来（排序 + 竞赛排名 + 截断）
   *
   * 名次按**下标 + 1** 起算，遇到「分数与上一条不同」才换名次 —— 这就是 1、2、2、4
   * （竞赛排名）：并列的人占掉同名次，后面那位跳过被占的名次。
   *
   * 区里一个人都没有时得到空榜（`entries = []`、`total = 0`）—— 这是正常状态，
   * 不是错误：新开的区在第一批玩家升级之前就该显示「还没有人上榜」。
   */
  private buildBoard(board: LeaderboardBoard, scored: ScoredRole[], computedAt: number): BoardSnapshot {
    const sorted = [...scored].sort((left, right) => this.compare(board, left, right));
    const all: LeaderboardEntryDto[] = [];
    const byRole = new Map<string, LeaderboardEntryDto>();
    let rank = 0;
    let previous: number | null = null;
    sorted.forEach((item, index) => {
      const score = this.scoreOfBoard(board, item);
      if (previous === null || score !== previous) rank = index + 1;
      previous = score;
      const entry: LeaderboardEntryDto = {
        rank,
        roleId: item.roleId,
        name: item.name,
        occupation: item.occupation,
        level: item.level,
        currentLevel: item.currentLevel,
        reborn: item.reborn,
        combat: item.combat,
        kills: item.kills,
        zoneId: item.zoneId,
        appearance: item.appearance,
      };
      all.push(entry);
      byRole.set(item.roleId, entry);
    });
    return { entries: all.slice(0, this.topN()), byRole, computedAt };
  }

  /** 榜的排序：分数降序，同分按 roleId 升序（稳定，见类注释） */
  private compare(board: LeaderboardBoard, left: ScoredRole, right: ScoredRole): number {
    const diff = this.scoreOfBoard(board, right) - this.scoreOfBoard(board, left);
    if (diff !== 0) return diff;
    return left.roleId < right.roleId ? -1 : left.roleId > right.roleId ? 1 : 0;
  }

  /** 该榜用的分数（三个榜各自一个字段，没有加权合成 —— 加权会让「名次」变得无法解释） */
  private scoreOfBoard(board: LeaderboardBoard, role: ScoredRole): number {
    if (board === LEADERBOARD_BOARD.LEVEL) return role.level;
    if (board === LEADERBOARD_BOARD.COMBAT) return role.combat;
    return role.kills;
  }

  //#endregion

  //#region 原料

  /**
   * 一行存档 → 三个榜的原料
   *
   * 战力靠 `summarizeRoleAttributes` 现算（#541 起属性算法只有服务端这一份实现）。
   * **算不出来就给 0**，不让它把整次重算带崩：
   * 等级超出成长曲线（旧存档 / 后台手工改过）、存档 JSON 坏掉，都属于「这一个角色数据有问题」，
   * 不该让全区榜一起没了。
   */
  private scoreOf(row: RoleLeaderboardRow): ScoredRole {
    const data = this.parseStoredData(row.data);
    return {
      roleId: row.id,
      name: row.name,
      occupation: row.occupation,
      // 等级榜按**累计等级**（#1781）：转生掉级不该让人从榜上消失
      level: totalLevelOf(row.level, row.reborn_offset),
      // 展示用的另外两个数：当前等级 + 转生次数（客户端拼「N转M级[累计T级]」）
      currentLevel: Math.max(1, Math.floor(Number(row.level) || 1)),
      reborn: Math.max(0, Math.floor(Number(row.reborn) || 0)),
      kills: Math.max(0, Math.floor(row.kills) || 0),
      zoneId: row.zone_id,
      combat: this.combatOf(row, data),
      appearance: this.inShowAppearanceOf(data),
    };
  }

  /**
   * 公开内观外观：与 `player-presence.service.ts::readAppearance` 的 `sx / c / w`
   * 逐字段同口径 —— 客户端拿到后即可用 `RoleInShowView` 按角色弹窗同款显示。
   *
   * 槽位兼容 `{ id }` 与迁移前裸 id；性别兼容数字/字符串，坏档回落男号空装备，
   * 外观不该因为一条脏存档把整张榜带崩。
   */
  private inShowAppearanceOf(data: Record<string, unknown> | null): LeaderboardAppearanceDto {
    const equipments = (data?.equipments ?? {}) as Record<string, unknown>;
    const wornId = (slot: string): string => {
      const entry = equipments[slot];
      const id = entry && typeof entry === "object" ? (entry as Record<string, unknown>).id : entry;
      return typeof id === "string" ? id : "";
    };
    const sex = data?.sex === "2" || data?.sex === 2 ? "2" : "1";
    return {
      sex,
      cloth: wornId("cloth"),
      weapon: wornId("weapon"),
    };
  }

  /**
   * 战力（Q3：榜单**不含临时状态**，只算存档养成项）
   *
   * 统一走 `roleAttributeSourceOf` 入口（2026-12-04）—— 之前这里手拼入参、漏传了四维
   * `attrs`，导致「同一角色面板算四维、榜单不算」的口径分裂；还漏了时装。
   * 现在面板 / 榜单 / 成就吃同一份输入与公式，榜单只差「不叠状态倍率」这一点。
   */
  private combatOf(row: RoleLeaderboardRow, data: Record<string, unknown> | null): number {
    if (!data) return 0;
    const summary = summarizeRoleAttributes(roleAttributeSourceOf(row.level, data));
    // computeCombatPower 已在公式出口 floor；这里再夹一次是防御脏档（榜单条目恒为非负整数）
    return summary ? Math.max(0, Math.floor(summary.combat) || 0) : 0;
  }

  /** 解析存档文档（坏数据返回 null，由调用方给 0 —— 见 `scoreOf`） */
  private parseStoredData(raw: string): Record<string, unknown> | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  //#endregion

  //#region 配置

  /** 上榜条数（脏值回落默认：榜读错配置不该变成空榜） */
  private topN(): number {
    const raw = Number(this.config.get<number>("leaderboardTopN"));
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : LEADERBOARD_TOP_N_DEFAULT;
  }

  /** 重算周期（0 = 不起定时器，只有首次那份快照） */
  private refreshMs(): number {
    const raw = Number(this.config.get<number>("leaderboardRefreshMs"));
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : LEADERBOARD_REFRESH_MS_DEFAULT;
  }

  //#endregion
}
