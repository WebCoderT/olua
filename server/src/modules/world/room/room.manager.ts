import { Injectable, Logger } from "@nestjs/common";
import { MapType } from "../../../common/constants/map-config";
import { MapRuleRepository, mapRulesOf } from "../../../database/repositories/map-rule.repository";
import { MapRepository } from "../../../database/repositories/map.repository";
import { MapSpawnAreaRepository } from "../../../database/repositories/map-spawn-area.repository";
import { MonsterRepository } from "../../../database/repositories/monster.repository";
import { WorldMonsterRepository } from "../../../database/repositories/world-monster.repository";
import { MapSpawnAreaRow } from "../../../database/rows";
import {
  MapPixelRect,
  clampPointToMap,
  clampRectToMap,
  findAreaAt,
  spawnAreaInBounds,
  spawnAreaOverflow,
  spawnAreaOverflowText,
} from "../../../common/utils/spawn-area-bounds.util";
import { nextRefreshAt, randomSpawnCount, refreshIntervalMsOf } from "../../../common/utils/spawn-refresh.util";
import { PUBLIC_SLOT, channelOfSlot, instanceIdOf, isInstanceSlot, parseInstanceSeq, roomKey, splitRoomKey } from "../../../common/utils/room-key.util";
import { Room, roomIsFull } from "./room";
import { WorldMonster, fromWorldMonsterRow, processRespawns } from "../world-monster";


/** 裁剪时的「正在被打」保护窗（毫秒）：这段时间内被攻击过的怪不删 */
export const DENSITY_TRIM_PROTECT_MS = 5_000;

/**
 * 房间管理（#809 / docs/20 §5.1）：房间的建 / 查 / 销毁 / 播种 / 卸载，全在这一处
 *
 * ===========================================================================
 * 与 WorldService 的分工
 * ===========================================================================
 * - **RoomManager**：管「有哪些房间、每间房里有哪些实例」。建房子（从库恢复或按刷怪区
 *   播种）、拆房子（空闲卸载 / 重载）、发牌（instanceId 序号）、容量，都是它的事。
 * - **WorldService**：管「时间」。tick 里的定时刷新、裁剪、节流落盘、代际作废 —— 那些
 *   与「有几间房」无关，只是遍历房间做事。
 *
 * 这条边界是有意画的：改造前 `WorldService` 同时持有 800 行里的「状态容器 + 时间循环」，
 * 结果每次「加载 / 卸载 / 作废 / 重载」都要在四个地方同步增删同一批字段，漏一个就是
 * 脏状态（内存里有这间房、序号却从 1 重来）。
 *
 * ===========================================================================
 * 播种口径（从 WorldService 原样搬过来，别在这里改玩法）
 * ===========================================================================
 * 播种只发生在**空房间**上：库里（或本次恢复）已有实例就一概沿用、刷怪区整份忽略。
 * 普通房播种来源 = `map_spawn_areas`：每区域按 **max** 铺满逐只落点（区域内均匀随机，
 * 公式与客户端旧版完全一致），怪 key 对照 `monsters` 表（直读库而非生成物快照 ——
 * 管理端改了数值 / 清单即时生效），不认识的跳过并报警（#852 的「只报一次」）。
 * 越界区域不再把怪刷到图外：落点先用「区域 ∩ 地图」裁一刀再取随机点（#850）。
 *
 * **副本地图上的副本房例外**：副本地图（`maps.type = MapType.DUNGEON`）只在创建副本时用，
 * 平时不预加载（`preloadRooms` 跳过）、不常驻；副本房按这张副本地图自己的 `map_spawn_areas`
 * 一次铺满（每区 `max` 只），之后数量固定 —— 不刷新、不补缺、不裁剪、不重生
 * （`fixedMonsters` / `WorldMonster.noRespawn`）。副本配置里没有单独的怪物表：
 * 地图上的刷怪区就是这一场的怪物配置。
 */
@Injectable()
export class RoomManager {
  private readonly logger = new Logger(RoomManager.name);

  /** `roomId` → 房间（内存里只留「看过」的房，空闲回收） */
  private readonly rooms = new Map<string, Room>();
  /**
   * 已经报过「区域不可用 / 越界」的区域（#852 / #850：补种每秒都跑，不记账会刷屏；按 `mapId#areaId` 记）
   *
   * 放在管理器而不是房间上：区域配置是**图级**的，同一张图的两条线会各自遇到同一个坏区域，
   * 记在房间上等于每条线各报一次。
   */
  private readonly warnedAreaKeys = new Set<string>();

  constructor(
    private readonly worldMonsters: WorldMonsterRepository,
    private readonly monsterConfigs: MonsterRepository,
    private readonly spawnAreas: MapSpawnAreaRepository,
    private readonly mapConfigs: MapRepository,
    private readonly mapRules: MapRuleRepository,
  ) {}

  //#region 查询

  /** 取一间房（未加载返回 null；不会触发加载 —— 加载只该由「有人进图」触发） */
  get(roomId: string): Room | null {
    return this.rooms.get(roomId) ?? null;
  }

  /** 全部已加载的房间（tick 遍历用；只读，别在里面删房间） */
  list(): Room[] {
    return [...this.rooms.values()];
  }

  /** 一张图在这个区里的所有线（分线与副本都算；管理端监控按它列线） */
  listByMap(zoneId: number, mapId: string): Room[] {
    return [...this.rooms.values()].filter((room) => room.zoneId === zoneId && room.mapId === mapId);
  }

  /** 有人看的房间（怪物 AI tick / 监控采样的输入；#323 / #887） */
  viewedRooms(): Room[] {
    return [...this.rooms.values()].filter((room) => room.viewers.size > 0);
  }

  /** 所有房间里的所有实例（刷新 / 裁剪 / 落盘用的扁平视图；只读） */
  allMonsters(): WorldMonster[] {
    return [...this.rooms.values()].flatMap((room) => [...room.monsters.values()]);
  }

  /** 一间房里的一只实例（结算校验用；**不跨房间找** —— instanceId 全局唯一，跨房间找等于掩盖错 id） */
  monsterOf(roomId: string, instanceId: string): WorldMonster | null {
    return this.rooms.get(roomId)?.monsters.get(instanceId) ?? null;
  }

  /**
   * 选一条线（#1000）：`prefer` 优先，其次是 `0..maxChannels-1` 里第一条没满的
   *
   * 「没满」= 未加载（`ensure()` 时才播种）或观看者数还没到容量；容量 0（不限）时第 0 条
   * 永远不满 —— 等价于「不分线」，出厂行为与今天完全一致。
   *
   * **容量现读 `map_rules`，不信 `room.capacity` 那份缓存**：房间是等空出来才回收重建的，
   * 而「人满了」正是想调上限的那一刻 —— 缓存永远等不到刷新。顺手把缓存本身也对齐
   * （世界帧与监控页显示的是它），所以这里对 `room.capacity` 的赋值是刻意的。
   *
   * `prefer`（客户端想进的线 / 换线的目标线）**不再是硬要求**：满了就退回自动选，
   * 所以换线要判「是不是真拿到了想要的那条」得比对返回的 `channel`，不能只看 `full`。
   *
   * **全满时仍返回一条线**（`viewers` 最少的）并置 `full: true`：调用方据此决定
   * 「拒之门外」还是「照进不误」—— 已经站在图里的人（断线重连 / 登录）不该被自己那张图
   * 的容量锁在门外，塞到最空的那条线即可。
   */
  pickSlot(
    zoneId: number,
    mapId: string,
    prefer?: number,
  ): { slot: string; channel: number; full: boolean; maxChannels: number; capacity: number } {
    const maxChannels = Math.max(1, Math.trunc(this.rulesOf(mapId).maxChannels));
    const capacity = this.capacityOf(mapId);
    /** 这间房满了没有（顺带把缓存容量对齐到当前配置） */
    const fullOf = (room: Room): boolean => {
      room.capacity = capacity;
      return roomIsFull(room);
    };
    // 想进的那条线先试一次（越界 / 非整数当没提，不报错：客户端多带一个字段不值得回 error）
    const wanted = Number.isInteger(prefer) && (prefer as number) >= 0 && (prefer as number) < maxChannels ? prefer : undefined;
    if (wanted !== undefined) {
      const room = this.rooms.get(roomKey(zoneId, mapId, String(wanted)));
      if (!room || !fullOf(room)) return { slot: String(wanted), channel: wanted, full: false, maxChannels, capacity };
    }
    let emptiest: Room | null = null;
    for (let channel = 0; channel < maxChannels; channel += 1) {
      if (channel === wanted) continue; // 上面刚确认过它满了
      const slot = String(channel);
      const room = this.rooms.get(roomKey(zoneId, mapId, slot));
      if (!room || !fullOf(room)) return { slot, channel, full: false, maxChannels, capacity };
      if (!emptiest || room.viewers.size < emptiest.viewers.size) emptiest = room;
    }
    const slot = emptiest?.slot ?? PUBLIC_SLOT;
    return { slot, channel: channelOfSlot(slot), full: true, maxChannels, capacity };
  }

  /**
   * 一个账号此刻在哪间房（`null` = 没进图）
   *
   * 换线要知道「他现在站在哪张图的哪条线」，否则旧的观看者关系没法退干净。
   * 与 `leave()` 同一个理由用全表扫：有观看者的房间只有在线人数那么多。
   */
  roomOf(accountId: string): Room | null {
    for (const room of this.rooms.values()) {
      if (room.viewers.has(accountId)) return room;
    }
    return null;
  }

  //#endregion

  //#region 观看者

  /**
   * 登记一个观看者（进图 / 重连都走这里）
   *
   * **换图时也要调用 `leave(accountId)` 先把人从旧房退掉** —— 世界层的 `join` 负责
   * 这个顺序（一个人同一时刻只在一张图里，见 docs/20 §5.6）；管理器只做机械登记，
   * 不猜调用方的意图。
   */
  addViewer(room: Room, accountId: string): void {
    room.viewers.add(accountId);
    room.emptySince = null;
  }

  /**
   * 把一个账号从**所有**房间的观看者里退掉，返回因此变空的房间
   *
   * 为什么全表扫而不是维护「账号 → 房间」索引：有观看者的房间本来就只有在线人数那个量级，
   * 扫一遍比多养一份可能与真相错位的索引便宜；顺带还能纠正历史遗留的错位记录
   * （一个人同时挂在两张图上）。
   */
  leave(accountId: string, now: number): Room[] {
    const emptied: Room[] = [];
    for (const room of this.rooms.values()) {
      if (!room.viewers.delete(accountId)) continue;
      if (room.viewers.size === 0) {
        room.emptySince = now;
        emptied.push(room);
      }
    }
    return emptied;
  }

  //#endregion

  //#region 加载 / 播种 / 销毁

  /**
   * 安全地图不长怪（#1177 双保险的第二道）：接口层已拦「新建 / 改区」，这里再把
   * **三个播种入口**（首播 `ensure` / 热重载 `reload` / 检查点刷新 `refreshSpawnAreas`）统一掐掉——
   * 哪怕有人绕过接口直接往库里插行（或存量迁移漏了），安全地图也长不出怪。
   * 判据读落库类型；**库恢复不受影响**（恢复的是上一场的世界，不新鲜播种）。
   */
  private seedableAreasOf(mapId: string) {
    return this.mapConfigs.getById(mapId)?.type === MapType.NORMAL ? [] : this.spawnAreas.listByMap(mapId);
  }

  /** 这张图是不是副本地图（`maps.type = DUNGEON`：副本专用、平时不常驻、不能普通进入） */
  private isDungeonMap(mapId: string): boolean {
    return this.mapConfigs.getById(mapId)?.type === MapType.DUNGEON;
  }


  /**
   * 取一间房，没有就从库里恢复或按刷怪区播种（惰性加载：第一个观看者进图时才建）
   *
   * 三层兜底顺序与改造前一致：**内存 → 库 → 播种**。播种只发生在「库里这一区一行都没有」
   * 的情况 —— 库里已有实例就一概沿用（否则每次重启都会在原有怪身上再撒一份）。
   */
  ensure(roomId: string): Room {
    const existing = this.rooms.get(roomId);
    if (existing) return existing;

    const { zoneId, mapId, slot } = splitRoomKey(roomId);
    const room: Room = {
      roomId,
      zoneId,
      mapId,
      slot,
      monsters: new Map<string, WorldMonster>(),
      viewers: new Set<string>(),
      emptySince: null,
      seq: 0,
      trimGraceUntil: 0,
      refreshAt: new Map(),
      capacity: this.capacityOf(mapId),
      lastEmptyTickAt: 0,
      fixedMonsters: false,
    };

    /**
     * 副本房（#1001 第二刀）：**不从库恢复**
     *
     * 普通房间的生命周期是「内存 → 库 → 播种」，副本反过来：它的世界只属于这一场，
     * 进程重启 / 房间被销毁之后，库里那批 `i<n>` 的怪是**上一场的残骸**。
     * 按普通房间那样恢复，等于把「半场打完的副本」复活成一场新的（血都不满、怪死了一半），
     * 而玩家以为自己进的是刚开的场。所以这里直接清残留行、按本场的怪物来源现播种。
     *
     * 真正拦「上一场的人还想进来」是 `MapInstanceService` 的判据（`started_at` 非空
     * 但房间不在内存 → 拒绝 + 收场），这一行只是兜底保证「即便走进来了，世界也是新的」。
     */
    const restore = !isInstanceSlot(slot);
    if (!restore) this.worldMonsters.removeByRoom(zoneId, mapId, slot);
    const rows = restore ? this.worldMonsters.listByRoom(zoneId, mapId, slot) : [];
    // 首播走统一的「可播种区域」口径（#1177：安全地图返回空清单）；副本房读副本地图自己的刷怪区
    const areas = this.seedableAreasOf(mapId);
    const mapPixel = this.mapPixelOf(mapId);

    let maxSeq = 0;
    let backfilled = 0;
    for (const row of rows) {
      const monster = fromWorldMonsterRow(row);
      // 老档（#852 之前播种的实例）没有 area_id：按出生点反查归属区回填，
      // 命中不了（区域已被删 / 挪走）就保持 null —— 那几只不计入任何区的配额
      if (monster.areaId === null) {
        const home = findAreaAt(areas, monster.x, monster.y);
        if (home) {
          monster.areaId = home.id;
          monster.dirty = true;
          backfilled += 1;
        }
      }
      room.monsters.set(monster.instanceId, monster);
      maxSeq = Math.max(maxSeq, parseInstanceSeq(monster.instanceId));
    }
    room.seq = maxSeq;

    if (!restore) {
      // 副本地图上的副本房：按这张图自己的刷怪区一次铺满，之后数量固定（不刷新、不补缺、
      // 不裁剪、不重生）；其它图上手开的测试场沿用旧刷怪区那套（刷新 / 重生照旧）
      room.fixedMonsters = this.isDungeonMap(mapId);
      this.seed(room, areas, mapPixel);
      if (room.fixedMonsters) {
        this.logger.log(`副本房间 ${roomId} 已创建：按副本地图 ${mapId} 的刷怪区生成 ${room.monsters.size} 只怪（固定数量，不刷新不重生）`);
      } else {
        this.initRefreshSchedule(room, areas, Date.now());
        processRespawns(room.monsters, Date.now(), (monster) => this.respawnPointOf(monster));
      }
    } else {
      if (rows.length === 0) this.seed(room, areas, mapPixel);
      // 检查点从「下一个未来点」开始（#1559）：9:40 加载的图不会当场刷一次，间隔 1 小时就等 10:00
      this.initRefreshSchedule(room, areas, Date.now());
      // 恢复 / 播种之后，把卸载期间到期未处理的重生一次性补上（与 tick 同一条口径）：
      // 房间空闲卸载期间不跑 tick，回来时那些「其实早该刷了」的怪要当场站起来；
      // 落点与 tick 同源——在归属刷怪区里重新随机撒点（#1226）
      processRespawns(room.monsters, Date.now(), (monster) => this.respawnPointOf(monster));
    }
    this.rooms.set(roomId, room);

    if (backfilled > 0) {
      this.logger.log(`房间 ${roomId} 有 ${backfilled} 只老实例按出生点回填了归属刷怪区（#852）`);
    }
    if (room.monsters.size > rows.length) {
      this.logger.log(`房间 ${roomId} 已加载：库里恢复 ${rows.length} 只，播种新建 ${room.monsters.size - rows.length} 只`);
    }
    return room;
  }

  /**
   * 启动预加载（#1559：地图必须一直在）
   *
   * 范围 = 本片负责的活区 × **有刷怪区**的地图 × 公共线。分线仍按需创建（没人看就回收，
   * 它只是容量的延伸）；副本不预加载（生死归 `MapInstanceService`）。
   *
   * 只加载有刷怪区的地图：没有怪的地图（城镇 / 安全地图）建一间空房没有意义，
   * 玩家进图时照样会 `ensure` 出来。
   */
  preloadRooms(zoneIds: number[]): { rooms: number; monsters: number } {
    let rooms = 0;
    let monsters = 0;
    for (const zoneId of zoneIds) {
      for (const map of this.mapConfigs.listAll()) {
        // 副本地图只在创建副本时按需建副本房：不预加载、不占常驻房间
        if (map.type === MapType.DUNGEON) continue;
        if (this.seedableAreasOf(map.map_id).length === 0) continue;
        const room = this.ensure(roomKey(zoneId, map.map_id, PUBLIC_SLOT));
        rooms += 1;
        monsters += room.monsters.size;
      }
    }
    return { rooms, monsters };
  }

  /**
   * 按刷怪区把一间空房铺到「每区 max 只」（首播不节流；之后的补缺交给检查点）
   *
   * 首播铺满 `max`：这是「进图就有怪」的唯一来源，也保证启动 / 加载那一拍不会空场。
   * 之后被打死的空档由 #1559 的检查点按 `min~max` 补，不再每秒补。
   */
  private seed(room: Room, areas: MapSpawnAreaRow[], mapPixel: MapPixelRect | null): number {
    let seeded = 0;
    for (const area of areas) {
      if (!this.areaUsable(room.mapId, area)) continue;
      const target = Math.max(0, Math.floor(area.max));
      for (let index = 0; index < target; index += 1) {
        const point = this.pickSpawnPoint(room.mapId, area, mapPixel);
        this.createMonster(room, { monsterKey: area.monster_key, areaId: area.id, x: point.x, y: point.y });
        seeded += 1;
      }
    }
    if (seeded > 0) {
      this.logger.log(`房间 ${room.roomId} 空房播种：按 ${areas.length} 个刷怪区铺了 ${seeded} 只怪`);
    }
    return seeded;
  }

  /**
   * 每个区的下一个检查点（#1559）
   *
   * 只在「房间加载 / 热重载」时重置：所有区都从**下一个未来点**起算，
   * 所以间隔 1 小时、9:40 启动的服务器，第一次检查就是 10:00。
   */
  private initRefreshSchedule(room: Room, areas: MapSpawnAreaRow[], now: number): void {
    room.refreshAt.clear();
    for (const area of areas) {
      const intervalMs = refreshIntervalMsOf(area.refresh_sec);
      if (intervalMs > 0) room.refreshAt.set(area.id, nextRefreshAt(now, intervalMs));
    }
  }

  /**
   * 单图热重载的执行体（#809）：删库行 → 清内存 → 按当前刷怪区重播 → 序号归零
   *
   * **整份重播而不是差量对齐**：运营改完区域要立刻看到「配置里的样子」。新配置的补缺
   * 要等这一区的下一个检查点（间隔 1 小时就等 1 小时，见 #1559），而这段时间里旧区域的怪
   * 还在（「我删了这块区域，怪怎么还在打人」）。重播是唯一「立刻按新配置铺满」的入口。
   *
   * 序号从头开始（`removed` 之后库是空的）：不重置的话 id 会一直往上飘，运维对比日志时
   * 「这张图的第 200 号怪」永远对不上重载后的样子。
   */
  reload(room: Room): { removed: number; seeded: number } {
    const removed = this.worldMonsters.removeByRoom(room.zoneId, room.mapId, room.slot);
    room.monsters.clear();
    room.seq = 0;
    room.trimGraceUntil = 0;
    const areas = this.seedableAreasOf(room.mapId);
    const seeded = this.seed(room, areas, this.mapPixelOf(room.mapId));
    if (!room.fixedMonsters) {
      // 固定怪物房（副本地图副本房）重载 = 按地图当前刷怪区重来一份，不建检查点、不重生
      this.initRefreshSchedule(room, areas, Date.now());
    }
    return { removed, seeded };
  }

  /** 从内存摘掉一间房（状态已在库里；调用方负责先落盘脏行） */
  destroy(roomId: string): void {
    this.rooms.delete(roomId);
  }

  /** 整份作废（世界代际变化时用；观看者集合保留 —— 他们的连接还活着，账还得记） */
  evictAll(): string[] {
    const evicted = [...this.rooms.keys()];
    this.rooms.clear();
    return evicted;
  }

  /**
   * 只作废一个区的房间（#961 区级代际）
   *
   * 与 `evictAll` 同一套语义（观看者集合由调用方搬回重建出来的房），只是范围收窄到
   * 一个区：合并区只该让参与合并的那些区重建，别的区照常跑 —— 否则「合一个区，
   * 全服每张图的怪都重刷一次」，玩家看到的是莫名其妙的集体重生。
   */
  evictZone(zoneId: number): Room[] {
    const evicted: Room[] = [];
    for (const [roomId, room] of this.rooms) {
      if (room.zoneId !== zoneId) continue;
      this.rooms.delete(roomId);
      evicted.push(room);
    }
    return evicted;
  }

  /**
   * 空闲回收（`idleMs <= 0` 表示不回收，与改造前 `worldMapIdleMs` 的语义一致）
   *
   * **公共线永不回收**（#1559）：地图必须一直在 —— 定时刷新按自然时间对齐，
   * 房间卸载了检查点就没人执行。分线没人看才回收（它只是容量的延伸，公共线才是本体）。
   *
   * **副本房不在这里回收**（#1001 第二刀）：它的生死由 `MapInstanceService` 管
   * （空房宽限到期 / 超时 / 通关），那边收场时会自己 `destroy`。两边都收的后果是
   * 「房间先被这轮囤掉、收场那一拍找不到房间」，残留行与在里面的观看者就没人清了。
   * @returns 被卸载的房间
   */
  reclaimIdle(now: number, idleMs: number): Room[] {
    if (idleMs <= 0) return [];
    const reclaimed: Room[] = [];
    for (const [roomId, room] of this.rooms) {
      if (isInstanceSlot(room.slot)) continue;
      if (room.slot === PUBLIC_SLOT) continue;
      if (room.emptySince === null || now - room.emptySince < idleMs) continue;
      this.rooms.delete(roomId);
      reclaimed.push(room);
    }
    return reclaimed;
  }

  //#endregion

  //#region 刷新与裁剪（#852 → #1559）

  /**
   * 每秒的「多退少不补」
   *
   * 两件事：
   * - 清掉区域已删的实例（`area_id` 指向不存在的区）—— 1 秒内清场，别让「删了区域怪还在」；
   * - 裁到 `max` 以内 —— 运营把上限改小、合并区搬迁超量时，下一秒就收敛。
   *
   * **补缺不在这里**（#1559）：补由检查点 `refreshSpawnAreas` 按区间隔做，
   * 运营要的是「每 N 秒刷一次」的时间可循，而不是「改完配置满屏怪」。
   */
  alignTrim(room: Room, now: number): number {
    // 副本配置房：怪是固定配置的（数量就是配置条数），不按刷怪区密度裁剪
    if (room.fixedMonsters) return 0;
    const areas = this.seedableAreasOf(room.mapId);
    if (areas.length === 0) return 0;

    const byArea = new Map<string, WorldMonster[]>();
    for (const monster of room.monsters.values()) {
      if (monster.areaId === null) continue;
      const bucket = byArea.get(monster.areaId);
      if (bucket) bucket.push(monster);
      else byArea.set(monster.areaId, [monster]);
    }

    let changes = 0;
    // 区域被删掉的那些实例：1 秒内清场，别让「删了区域怪还在」变成常态
    const known = new Set(areas.map((area) => area.id));
    const orphans = [...room.monsters.values()].filter(
      (monster) =>
        monster.areaId !== null &&
        !known.has(monster.areaId) &&
        !(monster.alive && monster.lastDamagedAt !== null && now - monster.lastDamagedAt < DENSITY_TRIM_PROTECT_MS),
    );
    if (orphans.length > 0) {
      this.worldMonsters.removeMany(orphans.map((monster) => monster.instanceId));
      for (const monster of orphans) room.monsters.delete(monster.instanceId);
      changes += orphans.length;
    }
    // 宽限期内不裁（合并区的搬迁不该被当成「配置改小了」）
    if (now < room.trimGraceUntil) return changes;

    for (const area of areas) {
      const bucket = byArea.get(area.id) ?? [];
      const max = Math.max(0, Math.floor(area.max));
      if (bucket.length <= max) continue;
      changes += this.trimExcess(room, bucket, bucket.length - max, now);
    }
    return changes;
  }

  /**
   * 到点的刷怪区补缺（#1559；tick 每秒调一次，只有到点的那一拍会动）
   *
   * 检查点按**自然时间**对齐（`nextRefreshAt`）：30 秒 = 每分钟 :00/:30，3600 秒 = 每个整点。
   * 房间加载 / 重播时 `initRefreshSchedule` 把每个区初始化成「下一个未来点」，所以
   * 9:40 启动、1 小时间隔的服务器第一次检查是 10:00。
   *
   * 跨过多个周期（停服 / 空房很久）只补执行一次：`nextCheckAt` 直接推到下一个未来点，
   * 不连环刷 —— 否则开服瞬间会把错过的几十轮一次性刷出来。
   *
   * @returns 这一轮清掉 + 补了几只（调用方据此决定要不要广播）
   */
  refreshSpawnAreas(room: Room, now: number): number {
    // 副本配置房：不刷新、不补怪（底图刷怪区不参与副本）
    if (room.fixedMonsters) return 0;
    const areas = this.seedableAreasOf(room.mapId);
    if (areas.length === 0) return 0;
    const mapPixel = this.mapPixelOf(room.mapId);

    let changes = 0;
    for (const area of areas) {
      const intervalMs = refreshIntervalMsOf(area.refresh_sec);
      if (intervalMs <= 0) continue;
      const next = room.refreshAt.get(area.id);
      if (next === undefined) {
        room.refreshAt.set(area.id, nextRefreshAt(now, intervalMs));
        continue;
      }
      if (now < next) continue;
      room.refreshAt.set(area.id, nextRefreshAt(now, intervalMs));
      if (!this.areaUsable(room.mapId, area)) continue;
      changes += this.refreshArea(room, area, mapPixel);
    }
    return changes;
  }

  /**
   * 一个区的检查点动作：清尸体 → 按存活数补到 `min~max`
   *
   * 口径（用户 2026-11-30 定）：
   * - **不复活**：死亡实例留到检查点统一清掉，刷新 = 换一批新实例；
   * - 存活数在 `[min, max]` 之间跳过；
   * - 存活数 < `min` → 随机取 `min~max` 作为目标，补差额；
   * - 超过 `max` 的裁剪不在这里（`alignTrim` 每秒做，配置改小不用等一个间隔）。
   */
  private refreshArea(room: Room, area: MapSpawnAreaRow, mapPixel: MapPixelRect | null): number {
    let changes = 0;
    const dead = [...room.monsters.values()].filter((monster) => monster.areaId === area.id && !monster.alive);
    if (dead.length > 0) {
      this.worldMonsters.removeMany(dead.map((monster) => monster.instanceId));
      for (const monster of dead) room.monsters.delete(monster.instanceId);
      changes += dead.length;
    }

    const alive = [...room.monsters.values()].filter((monster) => monster.areaId === area.id && monster.alive).length;
    const min = Math.max(0, Math.floor(area.min));
    const max = Math.max(min, Math.floor(area.max));
    if (alive >= min) return changes;

    const target = randomSpawnCount(min, max);
    for (let index = alive; index < target; index += 1) {
      const point = this.pickSpawnPoint(room.mapId, area, mapPixel);
      this.createMonster(room, { monsterKey: area.monster_key, areaId: area.id, x: point.x, y: point.y });
      changes += 1;
    }
    return changes;
  }

  /** 删掉一区里多出来的实例（死亡中的先删，存活里删最久没被攻击的；返回删了几只） */
  private trimExcess(room: Room, bucket: WorldMonster[], excess: number, now: number): number {
    const candidates = [...bucket].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? 1 : -1;
      return (a.lastDamagedAt ?? 0) - (b.lastDamagedAt ?? 0);
    });
    const doomed: string[] = [];
    for (const monster of candidates) {
      if (doomed.length >= excess) break;
      // 正在被打的不删：5 秒内被攻击过的活着实例跳过（打一半的怪凭空消失是最难查的一类现象）
      if (monster.alive && monster.lastDamagedAt !== null && now - monster.lastDamagedAt < DENSITY_TRIM_PROTECT_MS) continue;
      doomed.push(monster.instanceId);
    }
    if (doomed.length === 0) return 0;
    this.worldMonsters.removeMany(doomed);
    for (const instanceId of doomed) room.monsters.delete(instanceId);
    return doomed.length;
  }

  //#endregion

  //#region 实例创建与落点
  /**
   * 在一间房里新建一只实例（发牌序号在房间上，房间之间互不干扰）
   *
   * 直读 monsters 表（#258）：管理端改了 maxHp 即时生效 —— 播种 / 重播 / 密度补种都走这里。
   */
  createMonster(
    room: Room,
    entry: { monsterKey: string; areaId: string | null; x: number; y: number },
  ): WorldMonster | null {
    const stats = this.monsterConfigs.findByKey(entry.monsterKey);
    if (!stats) {
      this.logger.warn(`怪物 ${entry.monsterKey} 在 monsters 表里不存在（清库了？），跳过播种`);
      return null;
    }
    const seq = room.seq + 1;
    room.seq = seq;
    const monster: WorldMonster = {
      instanceId: instanceIdOf(room.mapId, room.zoneId, room.slot, seq),
      mapId: room.mapId,
      zoneId: room.zoneId,
      slot: room.slot,
      monsterKey: entry.monsterKey,
      areaId: entry.areaId,
      noRespawn: room.fixedMonsters,
      x: entry.x,
      y: entry.y,
      hp: Number(stats.max_hp),
      maxHp: Number(stats.max_hp),
      alive: true,
      killedAt: null,
      respawnAt: null,
      lastDamagedAt: null,
      dirty: true,
    };
    room.monsters.set(monster.instanceId, monster);
    return monster;
  }

  /** 这张图在库里的像素几何（行没补过几何时返回 null：越界判定跳过，免得把 62 个区全刷成警告） */
  private mapPixelOf(mapId: string): MapPixelRect | null {
    const mapRow = this.mapConfigs.getById(mapId);
    if (!mapRow || mapRow.pixel_width <= 0) return null;
    return { width: mapRow.pixel_width, height: mapRow.pixel_height };
  }

  /** 这一区能不能刷怪：怪物 key 必须在 monsters 表里（不认识的跳过，日志只报一次） */
  private areaUsable(mapId: string, area: MapSpawnAreaRow): boolean {
    if (this.monsterConfigs.findByKey(area.monster_key)) return true;
    const id = `${mapId}#${area.id}`;
    if (!this.warnedAreaKeys.has(id)) {
      this.warnedAreaKeys.add(id);
      this.logger.warn(`地图 ${mapId} 刷怪区「${area.name}」的怪物 key（${area.monster_key}）在 monsters 表里不存在，跳过`);
    }
    return false;
  }

  /**
   * 在区域里取一个**落在图内**的落点（#850：越界区域不再把怪刷到图外）
   *
   * 两步：
   * 1. 优先用「区域 ∩ 地图」取点 —— 半截在外的区域因此保留了图内那半边的分布；
   * 2. 整块在图外 / 零面积区域（老数据里有点状区域）退回「原区域取点再钳进图内」，
   *    宁可让它们贴着图边站，也不让这一区凭空消失（#586 的教训：少刷比刷错更难查）。
   *
   * 越界只在**第一次**打日志：裁剪每秒都跑，不记账会一秒一条把日志刷满。
   */
  private pickSpawnPoint(mapId: string, area: MapSpawnAreaRow, mapPixel: MapPixelRect | null): { x: number; y: number } {
    const raw = () => pickPointInArea(area.cx, area.cy, area.w, area.h);
    if (!mapPixel) return raw();
    const id = `${mapId}#${area.id}`;
    if (!spawnAreaInBounds(area, mapPixel) && !this.warnedAreaKeys.has(id)) {
      this.warnedAreaKeys.add(id);
      this.logger.warn(
        `地图 ${mapId} 刷怪区「${area.name}」越出地图边界（${spawnAreaOverflowText(spawnAreaOverflow(area, mapPixel))}）—— ` +
          `中心 (${area.cx}, ${area.cy}) ${area.w}×${area.h}，图 ${mapPixel.width}×${mapPixel.height}；` +
          "落点已钳制到图内，但多半是库表还留着旧口径（去地图管理页把这块区域重画一遍）",
      );
    }
    const clipped = clampRectToMap(area, mapPixel);
    return clampPointToMap(clipped ? pickPointInArea(clipped.cx, clipped.cy, clipped.w, clipped.h) : raw(), mapPixel);
  }

  /**
   * 这只怪的下一个刷新检查点（#1559）
   *
   * 死亡时只用来给客户端倒计时（「距下次刷新」）。没有归属区 / 区已被删 / 间隔非法 → null，
   * 调用方退回全局 `WORLD_RESPAWN_MS`（只对没有区的老实例有效，它们仍走逐只重生）。
   */
  refreshAtOf(monster: Pick<WorldMonster, "areaId">, now: number): number | null {
    if (monster.areaId === null) return null;
    const area = this.spawnAreas.findById(monster.areaId);
    if (!area) return null;
    const intervalMs = refreshIntervalMsOf(area.refresh_sec);
    return intervalMs > 0 ? nextRefreshAt(now, intervalMs) : null;
  }

  /**
   * 一只怪的**重生落点**（#1226）：在它归属的刷怪区里重新随机撒一个点
   *
   * 与播种（`pickSpawnPoint`）同一条路——越界钳制 / 零面积退化都一样，重生的怪不会
   * 落到播种刷不出来的地方。取不到落点（区被删 / 换了图 / 老档 `areaId` 为空）返回 null，
   * 调用方退回原地：配置变更是运营的事，不该由重生把怪丢出图外。
   */
  respawnPointOf(monster: Pick<WorldMonster, "mapId" | "areaId">): { x: number; y: number } | null {
    if (monster.areaId === null) return null;
    const area = this.spawnAreas.findById(monster.areaId);
    if (!area || area.map_id !== monster.mapId) return null;
    return this.pickSpawnPoint(monster.mapId, area, this.mapPixelOf(monster.mapId));
  }

  /**
   * 一张图的玩法规则（现读库）
   *
   * 容量 / 分线数每间房、每次选线都要看同一个来源；`map_rules` 一行不存在时
   * `mapRulesOf(null)` 给出厂默认，所以这里不用区分「有没有配过」。
   */
  private rulesOf(mapId: string) {
    return mapRulesOf(this.mapRules.find(mapId));
  }

  /** 一间房的容量（`map_rules.max_players_per_room`；一行不存在 = 出厂 30） */
  private capacityOf(mapId: string): number {
    return Math.max(0, Math.trunc(this.rulesOf(mapId).maxPlayersPerRoom));
  }

  /**
   * 这张图的空房要不要继续跑世界（`map_rules.simulate_when_empty`；#1001）
   *
   * **现读库、不在 Room 上缓存**（与 `pickSlot` 的容量同一取向）：空房 tick 本来就
   * 每 `EMPTY_ROOM_TICK_MS` 才问一次，一秒一次读库换「运营改完下一拍生效」是划算的；
   * 缓存到 `ensure` 的写法会让「改了配置、房间还挂着」的图必须等回收重建才认。
   */
  simulateWhenEmptyOf(mapId: string): boolean {
    return this.rulesOf(mapId).simulateWhenEmpty;
  }

  //#endregion
}

/**
 * 刷怪区内随机取一点（世界坐标）。
 * 与客户端旧版 MonsterAreaSpawner 完全同一公式：矩形内均匀取值（地图节点未旋转缩放）。
 * rand 可注入 —— e2e 用固定序列断言落点确定性与边界。
 */
export function pickPointInArea(
  cx: number,
  cy: number,
  w: number,
  h: number,
  rand: () => number = Math.random,
): { x: number; y: number } {
  return { x: cx + (rand() - 0.5) * w, y: cy + (rand() - 0.5) * h };
}

