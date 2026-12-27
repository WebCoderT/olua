import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { BizCode } from "../../common/constants/biz-code";
import {
  COLLISION_POLY_LIMITS,
  MAP_TYPE_GROUPS,
  MAP_TYPE_LABELS,
  MapType,
  MapTypeValue,
  SPAWN_AREA_LIMITS,
} from "../../common/constants/map-config";
import { BizException } from "../../common/errors/biz.exception";
import { newId } from "../../common/utils/id.util";
import { defaultTeleportStand } from "../../common/constants/teleport";
import { parseMonitorEvent, parseMonitorSnapshot } from "../../common/map-monitor";
import { AuthenticatedUser } from "../../common/interfaces/api-envelope.interface";
import {
  parsePolygonPoints,
  polygonBBoxFullyOutside,
  polygonPointsJson,
  polygonSelfIntersects,
  type PolyPoint,
} from "../../common/utils/polygon.util";
import {
  pointInBounds,
  pointOverflowText,
  spawnAreaInBounds,
  spawnAreaOverflow,
} from "../../common/utils/spawn-area-bounds.util";
import { MapRuleRepository, mapRulesOf, type MapRules } from "../../database/repositories/map-rule.repository";
import {
  DEFAULT_INSTANCE_MAX_PLAYERS,
  DEFAULT_INSTANCE_TTL_MS,
  INSTANCE_CLOSE_REASON,
  MapInstanceRepository,
} from "../../database/repositories/map-instance.repository";

/**
 * 规则的类型随地图域一起导出（#812）
 *
 * 消费方（实时进程的结算）要标 `MapRules` 时从这里引，**不要**去摸
 * `database/repositories/map-rule.repository` —— 边界审计对 type-only import 同样计数，
 * 而仓储文件只对「拥有这张表的域」开放。
 */
export type { MapRules } from "../../database/repositories/map-rule.repository";
import { MapCollisionRepository } from "../../database/repositories/map-collision.repository";
import { MapMonitorRepository } from "../../database/repositories/map-monitor.repository";
import { MapNpcRepository } from "../../database/repositories/map-npc.repository";
import { MapTeleportRepository } from "../../database/repositories/map-teleport.repository";
import { NpcRepository } from "../../database/repositories/npc.repository";
import { TeleportRepository } from "../../database/repositories/teleport.repository";
import { MapSpawnAreaRepository } from "../../database/repositories/map-spawn-area.repository";
import { MapRepository } from "../../database/repositories/map.repository";
import { ReturnStoneRepository } from "../../database/repositories/return-stone.repository";
import { MonsterRepository } from "../../database/repositories/monster.repository";
import { WorldMonsterRepository } from "../../database/repositories/world-monster.repository";
import { ZoneRepository } from "../../database/repositories/zone.repository";
import {
  defaultForceAt,
  ReloadMode,
  WorldReloadRequestRepository,
} from "../../database/repositories/world-reload-request.repository";
import { PUBLIC_SLOT, roomKey } from "../../common/utils/room-key.util";
import {
  MapCollisionRow,
  MapInstanceRow,
  MapNpcRow,
  MapRow,
  MapSpawnAreaRow,
  MapTeleportRow,
  NpcRow,
  TeleportRow,
} from "../../database/rows";
import { EMPTY_MAP_CONTENT, EMPTY_MAP_PIXEL_SIZE, MapContent, MapPixelSize } from "./map-content";
import { TmxSourceService } from "./tmx-source.service";
import {
  MapMonitorDto,
  MapMonitorEventDto,
  MapMonitorMonsterDto,
  MapMonitorPlayerDto,
} from "./dto/map-monitor.dto";
import {
  CreateMapDto,
  ChangeMapResourcesDto,
  CreateMapCollisionsDto,
  CreateMapCollisionsResultDto,
  MapCollisionDeletedDto,
  MapCollisionDto,
  MapCreatedDto,
  MapDeletedDto,
  MapResourcesChangedDto,
  MapResourcesDto,
  MapCollisionPolygonDto,
  MapConfigDto,
  MapConfigTeleportDto,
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
  MapSpawnAreaPointDto,
  MapSummaryDto,
  MapWorldMonsterDto,
  MapReloadBatchDto,
  MapReloadResultDto,
  MapRulesDto,
  ReloadWorldDto,
  SaveMapCollisionDto,
  SaveMapConfigDto,
  SaveMapNpcDto,
  SaveMapRulesDto,
  SaveRevivePointDto,
  SaveSpawnAreaDto,
  CloseInstanceDto,
  CreateInstanceDto,
  MapInstanceDto,
  MapInstanceListDto,
  MapInitialDto,
  MapTeleportDto,
  CreateMapTeleportDto,
  UpdateMapTeleportDto,
  RemoveMapTeleportResultDto,
} from "./dto/map.dto";

/**
 * 「新角色落地地图」的**兜底** id（#1449）
 *
 * 运营没在地图列表顶部选过落地图时（`maps.is_initial` 全 0）就用它 —— 与 #1449 之前
 * 硬编码的行为逐字一致：客户端新号落这里（`entities/Role.ts` 的 `onMap`），服务端对
 * 「还没有位置记录」的号也只准进这张 —— 见 `RealtimeService.mapEnterRejectOf`（#859）。
 *
 * **别再直接用它当"新手村"**：要拿当前生效的落地图，调 `MapService.startMapId()`。
 */
export const DEFAULT_START_MAP_ID = "0";

/**
 * 进图被拒的原因（#606）
 *
 * 只给「哪一项 / 差多少 / 图名」，不给完整中文句子：文案归客户端（`configs/texts` 的
 * `reject_map_level` / `reject_map_unknown` /
 * `reject_map_start`），服务端给结构化字段，换语言 / 改措辞不用改服务端。
 *
 * `unknown` / `start` 两个「不是数值门槛」的取值是 #859 加的：前者是「这张图配置里没有」，
 * 后者是「你还没有位置记录，只能进新手村」。它们跟等级 / 战力 / 战魂不同 —— 没有「差多少」
 * （`need` 恒 0），客户端只看 `field` 选文案。
 */
export interface MapEnterReject {
  /** 缺哪一项（决定客户端取哪条文案） */
  field: "level" | "unknown" | "start" | "zone" | "dungeon";
  /** 这张图要求的值（`unknown` / `start` 恒 0） */
  need: number;
  /** 图名（客户端提示里要用；`unknown` 时是客户端报上来的那个 id） */
  mapLabel: string;
}

/**
 * 地图（#571 观测台 / #573 玩法配置归服务端）
 *
 * ## 这一层现在管什么
 *
 * | 数据 | 存放 | 谁能改 |
 * |---|---|---|
 * | `label` / `type` / `level` | `maps` 表 | **管理端**（`save`） |
 * | `layers` / `groups` / 尺寸 | `maps` 表的几何列 + `content` JSON（源自 TMX） | 改 TMX + 跑 `import-map-resources` |
 * | `spawnAreas` | `map_spawn_areas` 表 | **管理端绘制**（`createSpawnArea` / `updateSpawnArea` / `deleteSpawnArea`）；**安全地图（`type = 0`）建 / 改一律拒**，删放行（#1157） |
 * | `npcPoints` | `map_npcs` 表 | **管理端点放 / 拖动**（`createNpc` / `updateNpc` / `deleteNpc`） |
 * | `revivePoint` | `maps.revive_cx/cy` | **管理端点选**（`setRevivePoint` / `clearRevivePoint`） |
 * | `collisions` | `map_collisions` 表 | **管理端绘制**（`createCollision` / `updateCollision` / `deleteCollision`） |
 * | `teleports` | `map_teleports` 表（外观取 `teleports` 模板） | **管理端点放**（`createMapTeleport` / `updateMapTeleport` / `deleteMapTeleport`）；随快照下发客户端（#1502） |
 * | `worldMonsters` | `world_monsters` 表 | 世界服务运行时写 |
 *
 * 资源本体（TMX / 底图 / 预览图）仍在客户端资源包里 —— 所以**没有「新建地图」**：
 * 行由管理端导入的配置快照带进来，一张没有 TMX 的「地图」
 * 在客户端点开就是黑屏，后台不该造得出来。
 *
 * ## 进图条件（#606：判定在服务端，客户端只是提前提示）
 *
 * #573 把配置搬上来了，但判定留在客户端 `StorageManager.changeOnMap` —— 数据在服务端、
 * 判定在客户端是**权威倒挂**：改个包（或干脆调自己的 `changeOnMap`）就能进任意地图。
 * 所以现在 `enterRejectOf` 是唯一判据，两处消费：
 *
 * - 实时通道的 `mapEnter`（换图**意图**）：客户端切场景**之前**先问一句，被拒就原地提示、
 *   不切图 —— 这样被拦的人不会先进一张空图再被踢回来；
 * - 实时通道的 `worldJoin`（真正落地那一刻）：再判一次。绕过 `mapEnter` 直发 worldJoin
 *   的改包走的就是这条，它必须拦得住。
 *
 * 客户端 `GameHelper.getMapEnterRejectReason` 保留一份同顺序的判据，只做**即时反馈**
 * （点了就有反应，不必等一个往返），不是权威。
 *
 * 三条边界（#573 踩出来的，动之前先读）：
 *
 * 1. **登录不算换图**：`worldJoin` 的目标图 == 服务端记下的位置（`data.mapAt`）时一律放行，
 *    哪怕运营刚把门槛调到这个人够不着 —— 否则站在图里的低等级玩家下次登录就黑屏，
 *    而且他自己没有任何办法出来。这不是放水，是「他已经在那里」这个事实优先于配置。
 * 2. **服务端还没有位置记录时只准进新手村**（刚建号 / 老档第一次上线，#859）：以前是
 *    「一律放行」——那一刻玩家在哪由客户端决定，于是「新号直接落到任意图」成了门槛的
 *    永久后门（`setMapAt` 还会把这次放行记下来，下一次就按新位置判）。收窄成新手村不挡人
 *    （新号本来就在那儿，客户端默认位置也是 `0`）。位置一旦记下就不再接受客户端的
 *    改口 —— `mapAt` 是服务端独占字段（见 `role-authority.ts`），只有「被接受的 worldJoin」
 *    与「管理端摆位」能写它。
 * 3. **不认识的图直接拒**（#859）：以前是「没有配置行就没有门槛」+ 世界层给它建一份空图 ——
 *    等于「拼错一个地图 id 就能进一张没有地形、没有怪、没有复活点的表外世界」，而且运营
 *    永远不知道有人在那儿。现在拒绝（`field = unknown`）。代价是加新图必须先配 `maps` 行
 *    （跑 `import-map-resources` / 出厂快照），但那本来就是这张表的唯一入口 ——
 *    没有 TMX 的图在客户端点开就是黑屏，放行也没意义。
 */
@Injectable()
export class MapService {
  private readonly logger = new Logger(MapService.name);

  constructor(
    private readonly maps: MapRepository,
    private readonly tmxSource: TmxSourceService,
    private readonly spawnAreas: MapSpawnAreaRepository,
    private readonly npcPoints: MapNpcRepository,
    private readonly mapTeleports: MapTeleportRepository,
    private readonly teleports: TeleportRepository,
    private readonly collisions: MapCollisionRepository,
    private readonly worldMonsters: WorldMonsterRepository,
    private readonly monsters: MonsterRepository,
    private readonly npcs: NpcRepository,
    private readonly monitorRows: MapMonitorRepository,
    private readonly mapRules: MapRuleRepository,
    private readonly reloadRequests: WorldReloadRequestRepository,
    private readonly zones: ZoneRepository,
    private readonly instances: MapInstanceRepository,
    /** 回城石（#1780）：改类型 / 删图前要查「还有石头指着它」 */
    private readonly returnStones: ReturnStoneRepository,
  ) {}


  /** 列表：全部图 + 各类对象计数（客户端资源）+ 服务端三处统计 */
  /** map 目录可选资源清单（#1446，直接透传扫盘结果） */
  resources(): MapResourcesDto {
    return this.tmxSource.listTmx();
  }

  /**
   * 当前生效的「新角色落地地图」id（#1449）
   *
   * 建号（`RolesService` 写 `onMap`）与两处「还没有位置记录只准进这张」的准入闸
   * （`RealtimeService.mapEnterRejectOf` / `PlayerPresenceService.updatePosition`）都走这里 ——
   * 三处必须是**同一个值**，否则新号会落在一张自己进不去的图上。
   *
   * 每次现查库（SQLite 一条主键等价查询，建号 / 首次进图才调，不在热路径上）：
   * 缓存就要在改落地图时失效，多进程（api + realtime）还要跨进程失效 —— 不值得。
   *
   * 运营没选过 → 回退 `DEFAULT_START_MAP_ID`；选过但那张图被删了 → 同样回退
   * （删图时本来就会拦，这里是双保险，保证建号永远有个能站的地方）。
   */
  startMapId(): string {
    const configured = this.maps.initialMapId();
    if (!configured) return DEFAULT_START_MAP_ID;
    if (!this.maps.getById(configured)) {
      this.logger.warn(`新角色落地地图 ${configured} 在 maps 表里不存在（被删了？），本次回退 ${DEFAULT_START_MAP_ID}`);
      return DEFAULT_START_MAP_ID;
    }
    return configured;
  }

  /**
   * 改「新角色落地地图」（#1449）
   *
   * 只收安全图且无等级门槛：新角色恒 1 级，落到一张要求 30 级的图上等于「刚建号就进不去」，
   * 客户端只会在加载页收到一句 `start` 拒绝 —— 这种配置不该能存进去，所以在保存口就挡。
   */
  setInitialMap(mapId: string, actor: AuthenticatedUser): MapInitialDto {
    const row = this.requireRow(mapId);
    if (row.type !== MapType.NORMAL) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `「${row.label}」是${MAP_TYPE_LABELS[row.type as MapTypeValue] ?? row.type}，新角色落地图只能选安全地图` +
          "（安全图里没有怪，新号一进游戏就能安心看引导）",
      );
    }
    if (row.level > 1) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `「${row.label}」要 ${row.level} 级才能进，而新角色恒为 1 级 —— 落地图不能有等级门槛`,
      );
    }
    this.maps.setInitial(mapId);
    this.logger.log(`新角色落地地图已改为 ${mapId}（${row.label}，操作人 ${actor.username}）`);
    const dto = new MapInitialDto();
    dto.id = mapId;
    dto.label = row.label;
    dto.configured = true;
    return dto;
  }

  /** 当前落地地图（管理端下拉回读；`configured=false` 表示走的是兜底 0 号图） */
  initial(): MapInitialDto {
    const configured = this.maps.initialMapId();
    const id = this.startMapId();
    const row = this.maps.getById(id);
    const dto = new MapInitialDto();
    dto.id = id;
    dto.label = row?.label ?? "";
    // 「配过」还要「配的就是现在生效的」：配的那行被删时 startMapId() 会回退 0，
    // 这时仍是「没指定」的观感，页面该显示未设置态而不是骗人说已设置
    dto.configured = configured !== null && configured === id;
    return dto;
  }

  list(): MapListDto {
    const spawnCounts = new Map(this.spawnAreas.countByMap().map((row) => [row.map_id, row.total]));
    const npcCounts = new Map(this.npcPoints.countByMap().map((row) => [row.map_id, row.total]));
    const collisionCounts = new Map(this.collisions.countByMap().map((row) => [row.map_id, row.total]));
    const monsterCounts = this.worldMonsterTotals();

    const list = this.maps
      .listAll()
      .map((row) =>
        this.summaryOf(
          row,
          spawnCounts.get(row.map_id) ?? 0,
          monsterCounts.get(row.map_id) ?? 0,
          npcCounts.get(row.map_id) ?? 0,
          collisionCounts.get(row.map_id) ?? 0,
        ),
      );
    const dto = new MapListDto();
    dto.total = list.length;
    dto.list = list;
    // 类型下拉的选项（含当下没有图在用的类型 —— 运营得能把一张图改成「战魂地图」）
    dto.types = MAP_TYPE_GROUPS.map((group) => ({ type: group.type, label: group.label }));
    return dto;
  }

  /**
   * 玩法配置的精简列表（**配置快照用**）
   *
   * 客户端进游戏要的是：凭 `src` 加载资源（#1401，出厂图按 id、派生图按来源 TMX 目录）、凭 `label` 显示名字、凭 `type` 分桶、
   * 凭三个数值判「能不能进」，以及点位与碰撞盒（NPC / 复活点 / 刷怪区中心 / 碰撞矩形）——
   * 这四样以前客户端是从 TMX 的对象组里读的。**#676 起 TMX 里一个对象组都没了**
   * （地图文件只做显示），所以客户端除了瓦片之外的一切都来自这一段。
   * 尺寸与图层数仍然不发：客户端自己有 TMX。
   */
  configs(): MapConfigDto[] {
    // 规则一次全读、按 mapId 索引：一行 `map_rules` 都没有时 `mapRulesOf(null)` 给出厂默认，
    // 所以每张图都会带上三项（客户端不需要区分「没配过」与「配成默认值」）
    const rulesOf = new Map(this.mapRules.list().map((row) => [row.map_id, mapRulesOf(row)]));
    // 传送点（#1502）：放置与模板各读一次，按图 / 按 id 索引 —— 地图几百张，逐图查是 N+1。
    // 模板只为摊平外观（素材 / 光效 / 缩放偏移），客户端不认得 `teleports` 这张表。
    // `pairOf` 是 #1587 的落点反查：A→B 的落点 = B 图「通向 A」那扇门的进门站位，
    // 全表只读一次就能给每条放置找到回程门（键 = 所在图 + 目标图，唯一索引兜底至多一条）
    const placements = this.mapTeleports.listAll();
    const placementsOf = new Map<string, MapTeleportRow[]>();
    const pairOf = new Map<string, MapTeleportRow>();
    for (const placement of placements) {
      const list = placementsOf.get(placement.map_id);
      if (list) list.push(placement);
      else placementsOf.set(placement.map_id, [placement]);
      pairOf.set(pairKey(placement.map_id, placement.to_map_id), placement);
    }
    const templates = new Map(this.teleports.listAll().map((row) => [row.id, row]));
    return this.maps.listAll().map((row) => {
      const rules = rulesOf.get(row.map_id) ?? mapRulesOf(null);
      return {
        id: row.map_id,
        // #1401：客户端按 src 加载 TMX（出厂图 = 自身 id，派生图 = 来源 TMX 目录）
        src: this.srcOf(row),
        label: row.label,
        type: row.type,
        typeLabel: MAP_TYPE_LABELS[row.type as MapTypeValue] ?? row.type,
        level: row.level,
        npcs: this.npcPoints.listByMap(row.map_id).map((point) => this.npcPointDtoOf(point)),
        revive: this.revivePointDtoOf(row),
        spawnAreas: this.spawnAreas.listByMap(row.map_id).map((area) => this.spawnAreaPointDtoOf(area)),
        collisions: this.collisions.listByMap(row.map_id).map((box) => this.collisionPolygonDtoOf(box)),
        // #1502：传送点（模板被删这种脏数据直接丢掉，不下发「没有外观」的空行）
        // #1587：落点现算 —— 目标图那扇回程门的进门站位，没有回程门时退复活点 / 图心
        teleports: (placementsOf.get(row.map_id) ?? [])
          .map((placement) =>
            this.configTeleportDtoOf(
              placement,
              templates.get(placement.teleport_id),
              pairOf.get(pairKey(placement.to_map_id, placement.map_id)) ?? null,
            ),
          )
          .filter((dto): dto is MapConfigTeleportDto => dto !== null),
        // 只进「客户端要预判」的三项（#812 / docs/20 §12 第 10 条）：
        // 倍率一律不进 —— 客户端算的经验与服务端给的迟早会漂
        maxPlayersPerRoom: rules.maxPlayersPerRoom,
        maxChannels: rules.maxChannels,
        transferCostMoney: rules.transferCostMoney,
        // 传送弹窗可见开关：老库补列后默认 1，运营取消勾选才隐藏；
        // 副本地图永远不进传送弹窗（只能从副本入口进）
        allowTeleport: row.allow_teleport !== 0 && row.type !== MapType.DUNGEON,
      };
    });
  }

  //#region 进图条件（#606）

  /**
   * 能不能进这张图（`null` = 可以进）
   *
   * 判定项与顺序：**等级 → 战斗力 → 战魂阶**，与客户端 `GameHelper.getMapEnterRejectReason`
   * 完全同一套（客户端那份只做提前提示）。数值 `0` = 不限制（安全地图就是 0/0/0），
   * 所以判据是「配置 > 0 且配置 > 角色值」。三条边界见类顶部。
   *
   * 返回「哪一项不够 + 差多少 + 图名」而不是一句中文：客户端按 `field` 取自己的文案 key
   * （`reject_map_level` 等）拼提示，服务端不生产面向玩家的句子 —— 文案归客户端，
   * 与其余实时帧同一口径。
   *
   * @param mapId 目标地图 id
   * @param role  角色当前的三项门槛值（等级取行里的索引列，战斗力按服务端口径现算）
   */
  enterRejectOf(mapId: string, role: { level: number }, options?: { allowDungeon?: boolean }): MapEnterReject | null {
    const row = this.maps.getById(mapId);
    // 不认识的图：拒（#859）。放行会让「拼错 id」变成一条进空白世界的通道，见类顶部边界 3
    if (!row) return { field: "unknown", need: 0, mapLabel: mapId };
    // 副本地图只能通过副本入口 / 自己所在的那场副本房进，不能当普通图 worldJoin
    if (row.type === MapType.DUNGEON && !options?.allowDungeon) {
      return { field: "dungeon", need: 0, mapLabel: row.label };
    }
    // 门槛只剩等级一项（#1177）：战斗力 / 战魂阶已删。数值 0 = 不限制，
    // 判据是「配置 > 0 且配置 > 角色值」
    if (row.level > 0 && row.level > role.level) return { field: "level", need: row.level, mapLabel: row.label };
    return null;
  }

  /** 是不是副本地图（`maps.type = DUNGEON`：平时不预加载、不能普通进入，只在开副本时用） */
  isDungeonMap(mapId: string): boolean {
    return this.maps.getById(mapId)?.type === MapType.DUNGEON;
  }

  /**
   * 这张图存在吗（#859）
   *
   * 进图放行的**第一道**判据要用它，而不是「先查位置再查门槛」：`enterRejectOf` 里那条
   * `unknown` 只在「换图」时才走到，新号拿着不存在的 id 会先撞上「只准进新手村」，
   * 报出的原因就成了「你不在新手村」—— 语义完全不对（他压根没说要去哪张图）。
   */
  exists(mapId: string): boolean {
    return !!this.maps.getById(mapId);
  }

  /** 地图名（客户端提示里要用）；没有这张图就回 id 本身 —— 提示里总要有个能念出来的东西 */
  labelOf(mapId: string): string {
    return this.maps.getById(mapId)?.label ?? mapId;
  }

  /**
   * 一张图的**可行走几何**（#854：怪物 AI 的移动碰撞与边界钳制要用；#1190 起是多边形）
   *
   * 返回世界坐标口径的尺寸与碰撞多边形：一张图占 `x ∈ [0, width]`、`y ∈ [-height, 0]`
   * （左上角原点、y 轴向上，与刷怪区的 `pointInBounds` 同一套约定）；`polys` 就是
   * `map_collisions` 的顶点序列，客户端建静态碰撞体用的是同一批数据。
   *
   * **为什么由地图域给**：可行走区是地图的事实，不是 AI 的事实。AI 自己拼一份
   * 「图多大、墙在哪」，早晚会和客户端那一份对不上（客户端撞不过去的地方，怪能穿过去）。
   *
   * 没有几何列（`pixel_width = 0`，导入工具没跑）时返回 `null`：调用方按「不判碰撞」处理，
   * 与 `sizeOf` 的既有兜底一致 —— 拿 0 当图宽会把所有怪钳到原点。
   * 顶点 JSON 坏了的行**跳过并告警**（几何是加固手段，一行坏数据不能拖垮整张图的判定）。
   */
  walkGeometryOf(mapId: string): {
    width: number;
    height: number;
    polys: PolyPoint[][];
  } | null {
    const row = this.maps.getById(mapId);
    if (!row || !(row.pixel_width > 0) || !(row.pixel_height > 0)) return null;
    const polys: PolyPoint[][] = [];
    for (const box of this.collisions.listByMap(mapId)) {
      const poly = parsePolygonPoints(box.points);
      if (poly) polys.push(poly);
      else this.logger.warn(`地图 ${mapId} 的碰撞行 #${box.id} 顶点 JSON 坏了，本轮跳过不判`);
    }
    return {
      width: row.pixel_width,
      height: row.pixel_height,
      polys,
    };
  }

  //#endregion

  /**
   * 实时地图监控（#665）：这张图此刻的样子 + 最近的文字流
   *
   * ## 为什么读库而不是问实时进程
   *
   * 世界状态只活在实时进程内存里，本进程（存档 / 管理端 API）拿不到；两个进程之间只有
   * 共享 SQLite（同 `monster-ai` 顶部说明）。实时进程的 `MapMonitorService` 每秒把状态投影
   * 进 `map_monitor_state`，击杀 / 刷新写 `map_monitor_events` —— 这里只做「读 + 拼」。
   *
   * ## 三个必须照实返回的东西
   *
   * 1. **`staleMs`**：没人在那张图里时采集器不采样，快照会停住。页面必须能说
   *    「最后采样 3 分钟前」，否则一张停更的图看起来和「图里没人、怪也都不在」一模一样；
   * 2. **`zones`**：同一张图每个区各有一份世界（#295），监控得能切区；
   * 3. **`cursor`**：事件按 id 增量拉，页面不会每秒重画 300 行。
   *
   * 快照坏掉（半截 JSON）时返回空列表 + `sampledAt = null`，不抛 500 —— 一张图的镜像
   * 坏了不该让整个监控接口挂掉，页面会显示「没有可用快照」。
   */
  monitor(id: string, query: { zone?: number; since?: string; limit?: number; slot?: string }): MapMonitorDto {
    const row = this.requireRow(id);
    const size = this.sizeOf(row);
    const states = this.monitorRows.listStates(id);
    // 不指定区就用「最新写过快照的那个区」—— 玩家在哪个区，就看到哪个区
    const zoneId = query.zone ?? states[0]?.zone_id ?? 1;
    // 线（#809）：不传 = 公共线。指定了线就**只认这一条线的帧**，不拿别的线凑 ——
    // 「切到 1 线却看到 0 线的怪」比看到空图更糟（运营会以为分线没生效）
    const slot = query.slot ?? PUBLIC_SLOT;
    const state = this.monitorRows.findState(zoneId, id, slot);
    const snapshot = parseMonitorSnapshot(state?.payload);
    const now = Date.now();
    const since = query.since ?? "";
    const limit = Math.min(200, Math.max(1, query.limit ?? 60));

    const eventRows = this.monitorRows.listEvents(zoneId, id, since, limit);
    const events: MapMonitorEventDto[] = [];
    for (const eventRow of eventRows) {
      const parsed = parseMonitorEvent(eventRow.payload);
      if (!parsed) continue;
      const dto = new MapMonitorEventDto();
      dto.id = eventRow.id;
      dto.at = parsed.at;
      dto.kind = parsed.kind;
      dto.instanceId = parsed.instanceId;
      dto.monsterKey = parsed.monsterKey;
      dto.label = parsed.label;
      dto.x = parsed.x;
      dto.y = parsed.y;
      // 不适用的字段一律给默认值（DTO 注释里的同一口径）：前端不必为每种 kind 判 undefined
      dto.killer = "";
      dto.drops = [];
      dto.respawnAt = 0;
      dto.attacker = "";
      dto.skillId = "";
      dto.skillLabel = "";
      dto.amount = 0;
      dto.hpBefore = 0;
      dto.hpAfter = 0;
      dto.maxHp = 0;
      dto.killed = false;
      dto.pushDistance = 0;
      dto.target = "";
      dto.targetAccountId = "";
      dto.phase = "";
      dto.reason = "";
      dto.distance = 0;
      switch (parsed.kind) {
        case "kill":
          dto.killer = parsed.killer;
          dto.drops = parsed.drops;
          dto.respawnAt = parsed.respawnAt;
          break;
        case "damage":
          dto.attacker = parsed.attacker;
          dto.skillId = parsed.skillId;
          dto.skillLabel = parsed.skillLabel;
          dto.amount = parsed.amount;
          dto.hpBefore = parsed.hpBefore;
          dto.hpAfter = parsed.hpAfter;
          dto.maxHp = parsed.maxHp;
          dto.killed = parsed.killed;
          dto.pushDistance = parsed.pushDistance;
          break;
        case "chase":
          dto.target = parsed.target;
          dto.targetAccountId = parsed.targetAccountId;
          dto.phase = parsed.phase;
          dto.reason = parsed.reason;
          dto.distance = parsed.distance;
          break;
        case "cast":
          dto.skillId = parsed.skillId;
          dto.skillLabel = parsed.skillLabel;
          dto.target = parsed.target;
          dto.targetAccountId = parsed.targetAccountId;
          dto.amount = parsed.damage;
          dto.hpBefore = parsed.hpBefore;
          dto.hpAfter = parsed.hpAfter;
          dto.maxHp = parsed.maxHp;
          dto.killed = parsed.killed;
          break;
        case "hit":
          dto.target = parsed.target;
          dto.targetAccountId = parsed.targetAccountId;
          dto.amount = parsed.damage;
          dto.hpBefore = parsed.hpBefore;
          dto.hpAfter = parsed.hpAfter;
          dto.maxHp = parsed.maxHp;
          dto.killed = parsed.killed;
          break;
        default:
          break;
      }
      events.push(dto);
    }

    const dto = new MapMonitorDto();
    dto.mapId = id;
    dto.mapLabel = row.label;
    dto.width = size.width;
    dto.height = size.height;
    dto.zoneId = zoneId;
    dto.zones = states.map((item) => item.zone_id).sort((left, right) => left - right);
    // 有哪些线可切：至少包含当下这条线（这张图从没被采样过时 `states` 是空的，
    // 但页面上的选择器不能因此消失 —— 它得能显示「当前在 0 线」）
    dto.slot = slot;
    const slotOptions = new Set<string>(states.map((item) => item.slot));
    slotOptions.add(slot);
    dto.slots = [...slotOptions].sort((left, right) => {
      if (left === PUBLIC_SLOT) return -1;
      if (right === PUBLIC_SLOT) return 1;
      return left.localeCompare(right, "en");
    });
    dto.sampledAt = snapshot?.sampledAt ?? null;
    dto.updatedAt = state?.updated_at ?? null;
    dto.staleMs = state ? Math.max(0, now - state.updated_at) : null;
    dto.monsters = (snapshot?.monsters ?? []).map((monster) => {
      const item = new MapMonitorMonsterDto();
      item.instanceId = monster.instanceId;
      item.monsterKey = monster.monsterKey;
      item.label = monster.label;
      item.x = monster.x;
      item.y = monster.y;
      item.hp = monster.hp;
      item.maxHp = monster.maxHp;
      item.alive = monster.alive;
      // 倒计时按「现在」重算：快照里的 respawnInMs 是采样那一刻的数，页面晚 300ms 打开就偏了
      item.respawnInMs =
        monster.respawnAt === null ? null : Math.max(0, monster.respawnAt - now);
      item.respawnAt = monster.respawnAt;
      return item;
    });
    dto.players = (snapshot?.players ?? []).map((player) => {
      const item = new MapMonitorPlayerDto();
      item.accountId = player.accountId;
      item.name = player.name;
      item.x = player.x;
      item.y = player.y;
      item.hp = player.hp;
      item.maxHp = player.maxHp;
      item.moving = player.moving;
      return item;
    });
    dto.events = events;
    // 没有新事件时游标不能往前跳：原样回传 since，页面下一轮还从老地方问
    const lastId = events.length > 0 ? events[events.length - 1].id : "";
    dto.cursor = lastId || since;
    return dto;
  }

  //#region 单图热重载（#809 / 收 #669）

  /**
   * 让这张图的房间**按现在的刷怪区重新播种**（改完区域立刻生效的正常路径）
   *
   * ## 为什么写一张表而不是直接调实时进程
   *
   * 世界只在实时进程（3101）内存里，本进程（3100）够不着；而「实时进程没起来 / 正在重启」
   * 又是常态。写一行 `pending` 让它在下一轮自己执行，天然是「谁在跑谁干活」，也不必处理
   * HTTP 回调失败重试（重试由 `RoomReloadService` 的尝试计数负责）。
   *
   * ## 为什么一次发给每个区
   *
   * 刷怪区（`map_spawn_areas`）是**全服共用的配置**，但每个存活区各有一份这张图的世界。
   * 只重载区 1 的话，区 2 的玩家继续看到改之前的怪 —— 那正是 #669 里「改完只对新区生效」
   * 的那类不一致。所以按 `zones.listLive()` 逐个房间（区 × 图 × 线）各排一条。
   *
   * ## `plan` 说的是「会不会排队」，不是「现在几个人」
   *
   * 有没有人在房里只有实时进程知道。这里能给的是：`reload`（连 AI 一起重载）与
   * `forceAfterMs = 0`（立刻强制）都**不等**，标 `immediate`；其余情况可能先排队
   * （没人则下个 tick 就执行），标 `queued`。
   */
  reloadWorld(id: string, dto: ReloadWorldDto, actor: AuthenticatedUser): MapReloadBatchDto {
    const row = this.requireRow(id);
    const slot = dto.slot ?? PUBLIC_SLOT;
    const mode: ReloadMode = dto.mode;
    const now = Date.now();
    const forceAt = defaultForceAt(now, dto.forceAfterMs);
    const plan: "immediate" | "queued" = mode === "reload" || dto.forceAfterMs === 0 ? "immediate" : "queued";

    const batch = new MapReloadBatchDto();
    batch.requestedAt = now;
    batch.items = this.zones.listLive().map((zone) => {
      const { id: requestId, merged } = this.reloadRequests.enqueue({
        zoneId: zone.id,
        mapId: id,
        slot,
        mode,
        requestedBy: actor.username,
        requestedAt: now,
        forceAt,
      });
      const item = new MapReloadResultDto();
      item.requestId = requestId;
      item.merged = merged;
      item.roomId = roomKey(zone.id, id, slot);
      item.slot = slot;
      item.mode = mode;
      item.forceAt = forceAt;
      item.plan = plan;
      return item;
    });
    this.logger.log(
      `地图 ${id}（${row.label}）请求重载：mode=${mode} / slot=${slot} / plan=${plan} / ` +
        `房间 ${batch.items.map((item) => `${item.roomId}${item.merged ? "(合并)" : ""}`).join("、") || "（没有存活区）"}`,
    );
    return batch;
  }

  //#endregion

  //#region 副本（#1001 第二刀）

  /**
   * 开一场副本（`POST /admin/maps/:id/instances`）
   *
   * ## 为什么是「写一行」而不是「通知实时进程建房」
   *
   * 世界只在实时进程内存里，而开副本这一刻还**不需要**世界 —— 房间由第一个进场的人
   * 惰性加载（`RoomManager.ensure` 按刷怪区现播种）。所以这里只写登记行：实时进程
   * 自己会在下一拍扫地时看到它，玩家进场时按行判「能不能进」。实时进程没起来也不影响
   * 开场（这正是写库而不是 HTTP 回调的好处，与单图重载同一套理由）。
   *
   * 出厂值：30 分钟 / 6 人 / 谁都能进；`originMapId` 不填 = 这张图的公共线（散场「出门」）。
   */
  createInstance(id: string, zoneId: number, dto: CreateInstanceDto, actor: AuthenticatedUser): MapInstanceDto {
    const row = this.requireRow(id);
    const now = Date.now();
    const created = this.instances.create({
      zoneId,
      mapId: row.map_id,
      originMapId: dto.originMapId ?? row.map_id,
      ownerRoleIds: dto.ownerRoleIds ?? [],
      maxPlayers: dto.maxPlayers ?? DEFAULT_INSTANCE_MAX_PLAYERS,
      ttlMs: dto.ttlMs ?? DEFAULT_INSTANCE_TTL_MS,
      createdBy: actor.username,
      now,
    });
    this.logger.log(
      `地图 ${id}（${row.label}）开了第 ${created.id} 场副本：` +
        `${created.slot} / ${created.max_players} 人 / ${Math.round(created.ttl_ms / 1000)}s / 区 ${zoneId}`,
    );
    return this.instanceDtoOf(created, now);
  }

  /** 这张图在当前区的副本（还开着的 + 最近收场的 10 场） */
  instancesOf(id: string, zoneId: number): MapInstanceListDto {
    this.requireRow(id);
    const now = Date.now();
    const dto = new MapInstanceListDto();
    dto.mapId = id;
    dto.zoneId = zoneId;
    dto.open = this.instances.listOpenByMap(zoneId, id).map((row) => this.instanceDtoOf(row, now));
    dto.total = dto.open.length;
    dto.recent = this.instances.listRecentClosed(zoneId, id, 10).map((row) => this.instanceDtoOf(row, now));
    return dto;
  }

  /**
   * 让一场副本收场（通关 / 强制散场）
   *
   * **只标记，不驱赶**：把人送回原图、销毁房间是实时进程那一拍扫地的事（它才持有连接）。
   * 这里写完行，玩家最多在一个扫地的间隔（1 秒）内收到 `world` 帧被送回原图 ——
   * 比「管理端直接改内存」这种跨进程幻想靠谱。
   *
   * 已经收过的场再点一次：不报错、原样回当前状态（幂等；按钮连点两下不该红）。
   */
  closeInstance(id: string, zoneId: number, slot: string, dto: CloseInstanceDto, actor: AuthenticatedUser): MapInstanceDto {
    const row = this.requireRow(id);
    const instance = this.instances.findBySlot(zoneId, id, slot);
    if (!instance) throw new BizException(BizCode.MAP_INSTANCE_NOT_FOUND, `这张图没有这一场副本（${slot}）`, HttpStatus.NOT_FOUND);
    const now = Date.now();
    const reason = dto.reason ?? INSTANCE_CLOSE_REASON.FORCED;
    // 幂等：已经收过的场不回写理由（先到的那个才是真原因），也不打第二条日志 ——
    // 但回执仍按**库里那份**给，让界面显示真实原因而不是这次点按钮想要的那个
    const changed = this.instances.close(instance.id, reason, now);
    if (changed) {
      this.logger.log(`地图 ${id}（${row.label}）的第 ${instance.id} 场副本被收场（${reason}，操作人 ${actor.username}）`);
    }
    return this.instanceDtoOf(this.instances.findById(instance.id) ?? instance, now);
  }

  /**
   * 一行 → DTO
   *
   * `players` 是**投影**（`map_monitor_state` 里实时进程每秒写的那份），不是权威：
   * 界面上写「约 N 人」，别拿它当容量判据 —— 容量判据在进副本那一刻由实时进程算。
   */
  private instanceDtoOf(row: MapInstanceRow, now: number): MapInstanceDto {
    const dto = new MapInstanceDto();
    dto.instanceId = roomKey(row.zone_id, row.map_id, row.slot);
    dto.slot = row.slot;
    dto.zoneId = row.zone_id;
    dto.mapId = row.map_id;
    dto.originMapId = row.origin_map_id;
    dto.maxPlayers = row.max_players;
    dto.ttlMs = row.ttl_ms;
    dto.createdAt = row.created_at;
    dto.expiresAt = row.expires_at;
    dto.remainMs = row.closed_at !== null ? 0 : Math.max(0, row.expires_at - now);
    dto.startedAt = row.started_at;
    dto.closedAt = row.closed_at;
    dto.closeReason = row.close_reason;
    dto.ownerRoleIds = parseOwnerIds(row.owner_role_ids);
    dto.players = this.playersInRoomOf(row.zone_id, row.map_id, row.slot);
    return dto;
  }

  /** 一间房此刻几个人（读实时进程的投影；没有投影 = 还没人进过这条线） */
  private playersInRoomOf(zoneId: number, mapId: string, slot: string): number {
    const state = this.monitorRows.findState(zoneId, mapId, slot);
    if (!state) return 0;
    try {
      const payload = JSON.parse(state.payload) as { players?: unknown };
      return Array.isArray(payload.players) ? payload.players.length : 0;
    } catch {
      return 0;
    }
  }

  //#endregion

  //#region 地图玩法规则（#809）

  /**
   * 一张图的玩法规则
   *
   * `inherited = true` 是**重要信息**：库里没有这一行，返回的是出厂默认值。管理端要把它
   * 显示成「未覆盖」，否则运营会以为「这张图单独配了 30 人上限」—— 哪天默认值改了，
   * 他会发现这张图「自己变了」。
   */
  rulesOf(id: string): MapRulesDto {
    this.requireRow(id);
    return this.rulesDtoOf(id);
  }

  /**
   * 一张图的玩法规则（#812）：没有 `map_rules` 行 = 出厂默认 `DEFAULT_MAP_RULES`
   *
   * 这是给**运行时消费方**（实时进程的结算与房间）的那份，与上面的 `rulesOf` 刻意分开：
   * - `rulesOf` 是管理端视图（带 `inherited` 与落款、地图不存在抛 404）；
   * - 这一份只要配置值，**不抛异常也不校验地图存在** —— 结算发生在已经进图的角色身上，
   *   地图必然存在，不该让「读个倍率」多一条失败路径。
   * 现读库、不缓存：运营改完倍率下一刀结算就生效，不需要重载房间。
   */
  rulesConfigOf(id: string): MapRules {
    return mapRulesOf(this.mapRules.find(id));
  }

  /**
   * 保存一张图的规则（**整份覆盖**）
   *
   * 不写「部分更新」：15 个字段里 7 个开关，「没传」与「传了 false」在 JSON 里长得一样，
   * 静默把一个开关关掉是最难查的一类问题。管理端先读（拿到含默认的全量）再整份提交。
   *
   * 生效范围：倍率在**服务端结算时**乘（不进客户端快照）；人数上限 / 分线数由实时进程的
   * `RoomManager` 每次现读 —— 所以保存后不需要再触发一次重载（改的是「这间房能装几个人」，
   * 不是「房里有几只怪」）。
   */
  saveRules(id: string, dto: SaveMapRulesDto, actor: AuthenticatedUser): MapRulesDto {
    const row = this.requireRow(id);
    // 安全地图不允许开 PK（#1177）：「安全地图」的语义就是不刷怪、不 PK。
    // 判据读**落库的当前类型**（与 requireSpawnableMap 同一取向）——管理端改完类型立刻生效
    if (dto.allowPk && row.type === MapType.NORMAL) {
      throw BizException.conflict(
        BizCode.MAP_SAFE_ALLOW_PK,
        `地图 ${id}（${row.label}）是安全地图 —— 安全地图不允许 PK，allowPk 得先关掉`,
      );
    }
    const before = mapRulesOf(this.mapRules.find(id));
    const now = Date.now();
    this.mapRules.save({
      map_id: id,
      exp_rate: dto.expRate,
      drop_rate: dto.dropRate,
      money_rate: dto.moneyRate,
      allow_pk: dto.allowPk ? 1 : 0,
      allow_auto_battle: dto.allowAutoBattle ? 1 : 0,
      allow_recall: dto.allowRecall ? 1 : 0,
      allow_drop: dto.allowDrop ? 1 : 0,
      max_players_per_room: dto.maxPlayersPerRoom,
      max_channels: dto.maxChannels,
      transfer_cost_money: dto.transferCostMoney,
      transfer_cooldown_ms: dto.transferCooldownMs,
      deny_transfer_in_combat: dto.denyTransferInCombat ? 1 : 0,
      respawn_ms_override: dto.respawnMsOverride ?? null,
      simulate_when_empty: dto.simulateWhenEmpty ? 1 : 0,
      updated_by: actor.username,
      updated_at: now,
    });
    this.logger.log(
      `地图 ${id}（${row.label}）规则已更新：经验×${before.expRate}→${dto.expRate} / 掉落×${before.dropRate}→${dto.dropRate} / ` +
        `金钱×${before.moneyRate}→${dto.moneyRate} / 人数 ${before.maxPlayersPerRoom}→${dto.maxPlayersPerRoom} / ` +
        `分线 ${before.maxChannels}→${dto.maxChannels}`,
    );
    return this.rulesDtoOf(id);
  }

  //#endregion

  /** 详情：基础 + 图层 + 刷怪区 + NPC/复活点 + 碰撞盒 + 传送点 + 场上怪物 + 来源说明 */
  detail(id: string): MapDetailDto {
    const row = this.requireRow(id);
    const content = this.contentOf(row);

    // 越界判定按「这张图的实际像素尺寸」算（maps 表的几何列，与 TMX 头一致）。
    // 判据只在服务端一处：页面直接显示 inBounds，不自己再算一遍 —— 两边各算迟早会分叉。
    const mapPixel = this.sizeOf(row);
    const areas: MapSpawnAreaDto[] = this.spawnAreas.listByMap(id).map((area) => this.areaDtoOf(area, mapPixel));
    const npcPoints: MapNpcDto[] = this.npcPoints.listByMap(id).map((point) => this.npcDtoOf(point, mapPixel));
    const collisions: MapCollisionDto[] = this.collisions.listByMap(id).map((box) => this.collisionDtoOf(box, mapPixel));

    const worldMonsters: MapWorldMonsterDto[] = this.worldMonsters
      .countByMap()
      .filter((item) => item.map_id === id)
      .map((item) => ({ zoneId: item.zone_id, total: item.total, alive: Number(item.alive) || 0 }));

    const summary = this.summaryOf(
      row,
      areas.length,
      worldMonsters.reduce((total, item) => total + item.total, 0),
      npcPoints.length,
      collisions.length,
    );
    const detail = Object.assign(new MapDetailDto(), summary);
    detail.layers = content.layers.map((layer) => {
      const dto = new MapLayerDto();
      dto.name = layer.name;
      dto.type = layer.type === "image" ? "image" : "tile";
      dto.width = layer.width;
      dto.height = layer.height;
      if (dto.type === "image") {
        dto.offsetX = layer.offsetX ?? 0;
        dto.offsetY = layer.offsetY ?? 0;
        dto.source = layer.source;
      }
      return dto;
    });
    detail.spawnAreas = areas;
    detail.npcPoints = npcPoints;
    detail.revivePoint = this.revivePointOf(row, mapPixel);
    detail.collisions = collisions;
    detail.teleports = this.mapTeleports
      .listByMap(id)
      .map((row) =>
        this.teleportDtoOf(row, mapPixel, this.mapTeleports.findByPair(row.to_map_id, id)),
      );
    detail.worldMonsters = worldMonsters;
    detail.sources = this.sources();
    return detail;
  }

  /**
   * 保存一张图的玩法配置（整份覆盖）
   *
   * **读库即最新**：快照接口每次查表，所以保存后下一位进游戏的玩家就按新条件判 ——
   * 不需要「刷新运行时覆盖层」那一层（那是给战斗数值用的，地图没有参与结算的数值）。
   */
  save(id: string, dto: SaveMapConfigDto, actor: AuthenticatedUser): MapSummaryDto {
    const before = this.requireRow(id);
    // 反方向的守点（#1157）：这次要把类型改成安全地图、而图里还有刷怪区 → 先删区。
    // 只在「类型由别的值切到安全地图」时拦：存量里本来就是安全地图且带区的图，
    // 改名字 / 改门槛不该被这一条挡死（运营自己会去收拾那批历史数据）。
    if (dto.type === MapType.NORMAL && before.type !== MapType.NORMAL) {
      const areas = this.spawnAreas.countByMap().find((item) => item.map_id === id)?.total ?? 0;
      if (areas > 0) {
        throw BizException.conflict(
          BizCode.MAP_SAFE_WITH_SPAWN_AREAS,
          `地图 ${id}（${before.label}）还有 ${areas} 个刷怪区 —— 安全地图不刷怪，改成安全地图之前先把它们删掉，或者换成野外 / Boss 地图`,
        );
      }
    }
    // 反方向（#1780）：这张图被回城石指着、而这次要把它改成非安全图 —— 那些石头会全部失效。
    // 与「安全图不许带刷怪区」同一取向：挡住，并点名是哪些石头，让运营先去改目标图 / 删石头
    if (before.type === MapType.NORMAL && dto.type !== MapType.NORMAL) {
      const stones = this.returnStones.countByTargetMap(id);
      if (stones > 0) {
        throw BizException.conflict(
          BizCode.MAP_IN_USE,
          `地图 ${id}（${before.label}）还有 ${stones} 颗回城石指向它 —— 回城石只能回安全地图，` +
            `先把它们的「目标地图」改到别的安全图（或删掉这些石头），再改这张图的类型`,
        );
      }
    }
    const row: MapRow = {
      ...before,
      label: dto.label.trim(),
      type: dto.type,
      level: dto.level,
      // 不传 = 保持原值（老管理端 / 只改名称的调用不会把开关悄悄复位）
      // 副本地图永远不出现在传送弹窗（只能从副本入口进），忽略传进来的开关
      allow_teleport: dto.type === MapType.DUNGEON ? 0 : dto.allowTeleport === undefined ? before.allow_teleport : dto.allowTeleport ? 1 : 0,
      updated_by: actor.username,
      updated_at: Date.now(),
    };
    this.maps.update(row);
    this.logger.log(
      `地图 ${id} 配置已更新：${before.label} → ${row.label} / 类型 ${before.type}→${row.type} / ` +
        `等级 ${before.level}→${row.level} / 传送弹窗${row.allow_teleport === 1 ? "显示" : "隐藏"}`,
    );
    return this.summaryOf(
      row,
      this.spawnAreas.countByMap().find((item) => item.map_id === id)?.total ?? 0,
      0,
      this.npcPoints.listByMap(id).length,
      this.collisions.listByMap(id).length,
    );
  }

  /**
   * 新增一张地图配置（#1401：一张客户端地图 → 多份服务端配置）
   *
   * `sourceMapId` 必须是一张已有的地图（出厂行或派生行都行）。几何 / 图层整份复制，
   * 玩法字段（名称 / 类型 / 等级）取本次入参；复活点**不继承** —— 它是玩法配置的一部分，
   * 新图从零开始配，避免运营看到「刚建的图怎么自动有个复活点」。
   *
   * `src_map_id` 展平到来源真正的 TMX 目录（若来源本身是派生图，用它的 src_map_id），
   * 所以派生图的派生图也能正常加载，不会出现链式 src。
   */
  createMap(dto: CreateMapDto, actor: AuthenticatedUser): MapCreatedDto {
    const id = newId();
    const tmxId = dto.tmxId.trim();
    // 资源从 map 目录的 TMX 即时解析（#1446：不再「从已有地图复制」）——
    // 几何六列 + content 全来自 TMX，src_map_id 指向 TMX 目录（客户端按它拼资源路径）
    const geometry = this.tmxSource.requireTmxId(tmxId);
    const row: MapRow = {
      ...geometry,
      map_id: id,
      src_map_id: tmxId,
      label: dto.label.trim(),
      type: dto.type,
      level: dto.level,
      revive_cx: null,
      revive_cy: null,
      // 新地图不会是落地图（#1449）：要设落地图走 PATCH /admin/maps/initial
      is_initial: 0,
      // 新图默认出现在传送弹窗，运营可在详情页取消勾选；副本地图不进传送弹窗
      allow_teleport: dto.type === MapType.DUNGEON ? 0 : 1,
      updated_by: actor.username,
      updated_at: Date.now(),
    };
    this.maps.insert(row);
    // 预览图不选就跟随 TMX 目录自带的 preview.jpg；另选则复制覆盖（影响共用目录的派生图，日志说明）
    const previewFrom = dto.previewFrom?.trim();
    if (previewFrom && previewFrom !== tmxId) {
      this.tmxSource.copyPreview(previewFrom, tmxId);
      this.logger.log(`地图 ${id} 预览图已从 map/${previewFrom}/preview.jpg 复制到 map/${tmxId}/preview.jpg（共用该目录的派生图会跟着变）`);
    }
    this.logger.log(`地图 ${id} 已新建：TMX map/${tmxId}/${tmxId}.tmx（${row.pixel_width}x${row.pixel_height}），名称 ${row.label}，类型 ${row.type}，等级 ${row.level}`);
    return this.summaryOf(row, 0, 0, 0, 0);
  }

  /**
   * 换资源（#1446）：换 TMX（重算几何 / 图层 / 资源目录）与换预览图（复制覆盖），可各自单独传
   *
   * 换 TMX 直接换（用户拍板）：越界的刷怪区 / 碰撞盒**不删除**，管理端详情页保留现有的
   * 红色越界提示，运营自己调整。预览图覆盖会影响共用目标目录的其它派生图，日志点名。
   */
  changeResources(id: string, dto: ChangeMapResourcesDto, actor: AuthenticatedUser): MapResourcesChangedDto {
    const row = this.requireRow(id);
    const applied: string[] = [];
    const tmxId = dto.tmxId?.trim();
    const previewFrom = dto.previewFrom?.trim();
    if (!tmxId && !previewFrom) {
      throw new BizException(BizCode.PARAM_INVALID, "tmxId 与 previewFrom 至少传一个 —— 什么都不换就不用调这个接口");
    }
    if (tmxId) {
      const geometry = this.tmxSource.requireTmxId(tmxId);
      const before = row.src_map_id || row.map_id;
      this.maps.updateGeometry({ ...row, ...geometry });
      if (tmxId !== before) this.maps.updateSourceMapId(id, tmxId);
      applied.push("tmx");
      this.logger.log(
        `地图 ${id} 资源目录 ${before} → ${tmxId}（几何重算 ${geometry.pixel_width}x${geometry.pixel_height}，操作人 ${actor.username}；越界的刷怪区 / 碰撞盒未删除）`,
      );
    }
    const targetDir = (tmxId ?? row.src_map_id) || row.map_id;
    if (previewFrom) {
      if (previewFrom === targetDir) {
        throw new BizException(BizCode.PARAM_INVALID, `预览图来源 ${previewFrom} 与本图资源目录相同 —— 预览图已经就是这份，不用换`);
      }
      this.tmxSource.copyPreview(previewFrom, targetDir);
      applied.push("preview");
      this.logger.log(`地图 ${id} 预览图已从 map/${previewFrom}/preview.jpg 复制到 map/${targetDir}/preview.jpg（操作人 ${actor.username}；共用该目录的派生图会跟着变）`);
    }
    return { changed: true, src: this.srcOf({ ...row, src_map_id: tmxId ?? row.src_map_id }), applied };
  }


  /**
   * 删除一张地图配置（#1401：只删库里这行，客户端 TMX 资源不动）
   *
   * 八类引用全部检查（配置四类 + 运行时三类 + 派生图），有任一非空就 409 —— 不连带删、
   * 不留悬空：派生图还指着这张图的 TMX 目录时尤其不能删，否则派生图会变成黑屏。
   */
  deleteMap(id: string, actor: AuthenticatedUser): MapDeletedDto {
    this.requireRow(id);
    // 落地图（#1449）不是「被谁引用」，而是它自己就是建号落点：删掉的话下一个新号
    // 只能靠 startMapId() 的回退兜住 —— 那种「删了才发现」应该在这里就挡
    if (this.maps.isInitialMap(id)) {
      throw BizException.conflict(
        BizCode.MAP_IN_USE,
        `地图 ${id} 是「新角色落地地图」，新号建号就落在这张图 —— 先在地图列表顶部把落地图换成别的安全图，再删它`,
      );
    }
    const refs = this.maps.referencingOf(id);
    if (refs.length > 0) {
      throw BizException.conflict(
        BizCode.MAP_IN_USE,
        `地图 ${id} 还被 ${refs.join("、")} 引用，先清理这些配置再删（本操作只删库里的地图行，不会删除客户端的 TMX 资源）`,
      );
    }
    this.maps.remove(id);
    this.logger.log(`地图 ${id} 已删除（操作人 ${actor.username}；客户端资源未动）`);
    return { deleted: true, id };
  }

  //#region 刷怪区（#667：后台直接画）

  /**
   * 新建一个刷怪区
   *
   * 四道校验都在这里，**不放进 DTO**：DTO 只拦格式（非空、范围、数字），
   * 「怪物 key 在不在 monsters 表」「矩形在不在图内」需要读库、读这张图的几何，
   * 属于业务判断。放在一处也让 e2e 能直接对着文案断言。
   */
  createSpawnArea(mapId: string, dto: SaveSpawnAreaDto, actor: AuthenticatedUser): MapSpawnAreaDto {
    const { row, mapPixel } = this.requireDrawableMap(mapId);
    this.requireSpawnableMap(row);
    const name = dto.name.trim();
    this.requireMonster(dto.monsterKey);
    this.requireNameFree(mapId, name, null);
    const box = this.requireAreaBox(mapPixel, dto);
    this.requireSpawnCounts(dto.min ?? 0, dto.count);

    const created = this.spawnAreas.insert({
      id: newId(),
      map_id: mapId,
      name,
      monster_key: dto.monsterKey,
      // #1559：min 转正（0 = 不保底），刷新间隔缺省 30 秒
      min: dto.min ?? 0,
      max: dto.count,
      refresh_sec: dto.refreshSec ?? 30,
      cx: box.cx,
      cy: box.cy,
      w: box.w,
      h: box.h,
      updated_at: Date.now(),
    });
    this.logger.log(
      `地图 ${mapId} 新增刷怪区 #${created.id}「${name}」：${dto.monsterKey} × ${dto.count} @ ` +
        `(${box.cx}, ${box.cy}) ${box.w}×${box.h}（by ${actor.username}）`,
    );
    return this.areaDtoOf(created, mapPixel);
  }

  /**
   * 改一个刷怪区（整份覆盖，不是部分更新）
   *
   * 位置尺寸也允许改：画完发现框偏了一点，重画一个再删掉旧的太笨。
   * #1559：`min` / `refreshSec` 变成表单字段；老客户端不传时沿用库里的旧值
   * （不能默认写 0 / 30 把运营配过的下限与间隔悄悄抹掉）。
   */
  updateSpawnArea(mapId: string, areaId: string, dto: SaveSpawnAreaDto, actor: AuthenticatedUser): MapSpawnAreaDto {
    const { row, mapPixel } = this.requireDrawableMap(mapId);
    // 先确认「要改的那一行确实在这张图上」（跨图 / 已被删 → 404），再判这张图能不能配怪（400）：
    // 「你改的东西不存在」比「这张图不能配怪」更贴近事实，也保住了跨图隔离那条断言
    const before = this.requireArea(mapId, areaId);
    this.requireSpawnableMap(row);
    const name = dto.name.trim();
    this.requireMonster(dto.monsterKey);
    this.requireNameFree(mapId, name, areaId);
    const box = this.requireAreaBox(mapPixel, dto);
    const min = dto.min ?? before.min;
    const refreshSec = dto.refreshSec ?? before.refresh_sec;
    this.requireSpawnCounts(min, dto.count);

    this.spawnAreas.update({
      ...before,
      name,
      monster_key: dto.monsterKey,
      min,
      max: dto.count,
      refresh_sec: refreshSec,
      cx: box.cx,
      cy: box.cy,
      w: box.w,
      h: box.h,
      updated_at: Date.now(),
    });
    this.logger.log(
      `地图 ${mapId} 刷怪区 #${areaId}「${before.name}」已更新：${before.monster_key} × ${before.max} → ` +
        `${dto.monsterKey} × ${min}~${dto.count} / ${refreshSec} 秒（by ${actor.username}）`,
    );
    const updated = this.spawnAreas.findById(areaId);
    if (!updated) throw new Error(`刷怪区 #${areaId} 刚更新却读不回来，库状态异常`);
    return this.areaDtoOf(updated, mapPixel);
  }

  /** 删一个刷怪区（删完这张图少一个区域；场上已有的怪不会消失，下一轮加载才按新区域播种） */
  deleteSpawnArea(mapId: string, areaId: string, actor: AuthenticatedUser): { deleted: true; id: string } {
    const before = this.requireArea(mapId, areaId);
    this.spawnAreas.remove(areaId);
    this.logger.log(`地图 ${mapId} 刷怪区 #${areaId}「${before.name}」已删除（by ${actor.username}）`);
    return { deleted: true, id: areaId };
  }

  /**
   * 能画的图：必须存在，且**必须有几何尺寸**
   *
   * 少了后半条会出现最难受的一种失败：图没有像素尺寸 → `spawnAreaInBounds` 把所有矩形都判越界
   * → 报「越出地图边界 8192px」这种看着像坐标算错、实际是「这张图还没导入过几何」的话。
   * 直接说不行，比让人去猜好。
   */
  private requireDrawableMap(mapId: string): { row: MapRow; mapPixel: MapPixelSize } {
    const row = this.requireRow(mapId);
    const mapPixel = this.sizeOf(row);
    if (mapPixel.width <= 0 || mapPixel.height <= 0) {
      throw new BizException(
        BizCode.MAP_NOT_FOUND,
        `地图 ${mapId} 没有像素尺寸（库里几何列是 0），没法判断区域是否在图内 —— 先跑 node tools/import-map-resources.cjs 补齐几何`,
      );
    }
    return { row, mapPixel };
  }

  /**
   * 这张图能不能配怪：安全地图不行（#1157）
   *
   * 判定读**落库的当前类型**，不读 DTO —— 类型在管理端改完立刻生效，不需要重载房间。
   * 安全地图的语义就是「主城 / 新手村，不刷怪」，界面上类型下拉的文案、刷怪区列表的空态、
   * docs/19 的口径都这么写；这里把它从文案变成会失败的约束。
   */
  private requireSpawnableMap(row: MapRow): void {
    if (row.type !== MapType.NORMAL) return;
    throw new BizException(
      BizCode.MAP_SPAWN_AREA_ON_SAFE_MAP,
      `地图 ${row.map_id}（${row.label}）是安全地图 —— 安全地图不刷怪。要在这张图上配怪，先把「类型」改成野外 / Boss / 副本地图`,
    );
  }

  /** 怪物 key 必须在 monsters 表里（播种时也是同一判据：不认识就跳过并告警，这里提前拦住） */
  private requireMonster(monsterKey: string): void {
    if (!this.monsters.findByKey(monsterKey)) {
      throw BizException.notFound(BizCode.MONSTER_NOT_FOUND, `怪物 ${monsterKey} 不存在（monsters 表里没有这个 key）`);
    }
  }

  /** 同图区域名唯一（`exceptId` = 改的时候排除自己） */
  private requireNameFree(mapId: string, name: string, exceptId: string | null): void {
    const twin = this.spawnAreas.findByName(mapId, name);
    if (twin && twin.id !== exceptId) {
      throw BizException.conflict(BizCode.MAP_SPAWN_AREA_NAME_TAKEN, `这张图里已经有一个叫「${name}」的刷怪区（#${twin.id}）`);
    }
  }

  /**
   * 矩形合法性 + 在图内
   *
   * 越界**直接拒**（#586 只对历史数据告警，是因为那时候区域是导入进来的、拦了会变成
   * 「这张图一只怪都没有」）。现在区域是人在图上画的 —— 画的时候就在图上，
   * 越界只可能是算错了坐标，没有理由放行。数值统一收两位小数，与导入工具的落库口径一致。
   */
  private requireAreaBox(
    mapPixel: MapPixelSize,
    dto: SaveSpawnAreaDto,
  ): { cx: number; cy: number; w: number; h: number } {
    const box = { cx: round2(dto.cx), cy: round2(dto.cy), w: round2(dto.w), h: round2(dto.h) };
    if (box.w < SPAWN_AREA_LIMITS.minSize || box.h < SPAWN_AREA_LIMITS.minSize) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `刷怪区太小（${box.w}×${box.h}），宽高都不能小于 ${SPAWN_AREA_LIMITS.minSize} 像素`,
      );
    }
    if (!spawnAreaInBounds(box, mapPixel)) {
      const overflow = spawnAreaOverflow(box, mapPixel);
      const parts = [
        overflow.left > 0 ? `左 ${overflow.left}` : "",
        overflow.right > 0 ? `右 ${overflow.right}` : "",
        overflow.top > 0 ? `上 ${overflow.top}` : "",
        overflow.bottom > 0 ? `下 ${overflow.bottom}` : "",
      ].filter(Boolean);
      throw new BizException(
        BizCode.PARAM_INVALID,
        `刷怪区超出地图边界（${parts.join("、")} px），地图是 ${mapPixel.width}×${mapPixel.height} —— ` +
          `世界坐标范围 x ∈ [0, ${mapPixel.width}]、y ∈ [-${mapPixel.height}, 0]`,
      );
    }
    return box;
  }

  /**
   * 最少 / 最多只数（#1559）
   *
   * `min > max` 必须拒：检查点会永远判「不足」，每轮都补到上限 —— 运营看到的
   * 是「配置写反了，怪却一直在刷」，比报错更难查。
   */
  private requireSpawnCounts(min: number, max: number): void {
    if (min > max) {
      throw new BizException(BizCode.PARAM_INVALID, `最少只数（${min}）不能大于最多只数（${max}）`);
    }
  }

  /** 取一个刷怪区，且必须属于路径里那张图（防止拿 A 图的 areaId 去改 B 图） */
  private requireArea(mapId: string, areaId: string): MapSpawnAreaRow {
    const area = this.spawnAreas.findById(areaId);
    if (!area || area.map_id !== mapId) {
      throw BizException.notFound(BizCode.MAP_SPAWN_AREA_NOT_FOUND, `地图 ${mapId} 没有刷怪区 #${areaId}`);
    }
    return area;
  }

  /** 行 → DTO（越界量与读接口同源：`spawnAreaInBounds` 是唯一判据） */
  private areaDtoOf(area: MapSpawnAreaRow, mapPixel: MapPixelSize): MapSpawnAreaDto {
    return {
      id: area.id,
      name: area.name,
      monsterKey: area.monster_key,
      monsterLabel: this.monsterLabelOf(area.monster_key),
      min: area.min,
      max: area.max,
      refreshSec: area.refresh_sec,
      cx: area.cx,
      cy: area.cy,
      w: area.w,
      h: area.h,
      inBounds: spawnAreaInBounds(area, mapPixel),
      overflow: spawnAreaOverflow(area, mapPixel),
    };
  }

  //#endregion

  //#region 点位（#672：NPC 与复活点从 TMX 搬到后台）

  /**
   * 放一个 NPC 点位
   *
   * 四道校验与刷怪区同款（图有几何 / NPC 存在 / 同图不重复 / 点在图内），
   * 只是「名字唯一」换成了「(map_id, npc_id) 唯一」—— 同一个 NPC 在一张图摆两份没有意义，
   * 在**不同图**各摆一个是正常的（传送使者就是每张图一个）。
   */
  createNpc(mapId: string, dto: SaveMapNpcDto, actor: AuthenticatedUser): MapNpcDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const npc = this.requireNpc(dto.npcId);
    this.requireNpcFree(mapId, npc.id, null);
    const point = this.requirePointInBounds(mapPixel, dto, "NPC 点位");

    const created = this.npcPoints.insert({
      id: newId(),
      map_id: mapId,
      npc_id: npc.id,
      cx: point.cx,
      cy: point.cy,
      updated_at: Date.now(),
    });
    this.logger.log(
      `地图 ${mapId} 新增 NPC 点位 #${created.id}：${npc.label}(${npc.id}) @ (${point.cx}, ${point.cy})（by ${actor.username}）`,
    );
    return this.npcDtoOf(created, mapPixel);
  }

  /**
   * 改一个 NPC 点位（整份覆盖：换 NPC 与挪位置是同一次动作）
   *
   * 画布上拖动走的也是它 —— 拖完只提交新坐标，`npcId` 原样带回。
   */
  updateNpc(mapId: string, pointId: string, dto: SaveMapNpcDto, actor: AuthenticatedUser): MapNpcDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const before = this.requireNpcPoint(mapId, pointId);
    const npc = this.requireNpc(dto.npcId);
    this.requireNpcFree(mapId, npc.id, pointId);
    const point = this.requirePointInBounds(mapPixel, dto, "NPC 点位");

    this.npcPoints.update({ ...before, npc_id: npc.id, cx: point.cx, cy: point.cy, updated_at: Date.now() });
    this.logger.log(
      `地图 ${mapId} NPC 点位 #${pointId} 已更新：${before.npc_id} (${before.cx}, ${before.cy}) → ` +
        `${npc.id} (${point.cx}, ${point.cy})（by ${actor.username}）`,
    );
    const updated = this.npcPoints.findById(pointId);
    if (!updated) throw new Error(`NPC 点位 #${pointId} 刚更新却读不回来，库状态异常`);
    return this.npcDtoOf(updated, mapPixel);
  }

  /** 删一个 NPC 点位（客户端下次进图就没有这个 NPC 了；已经在图里的人要换图才生效） */
  deleteNpc(mapId: string, pointId: string, actor: AuthenticatedUser): MapNpcDeletedDto {
    const before = this.requireNpcPoint(mapId, pointId);
    this.npcPoints.remove(pointId);
    this.logger.log(`地图 ${mapId} NPC 点位 #${pointId}（${before.npc_id}）已删除（by ${actor.username}）`);
    return { deleted: true, id: pointId };
  }

  /**
   * 设 / 挪复活点（每张图一个，`PUT` 即覆盖）
   *
   * 没有**独立的**「设」与「挪」：两件事写的是同一对列，多一个接口只会多一条要测的分支。
   */
  setRevivePoint(mapId: string, dto: SaveRevivePointDto, actor: AuthenticatedUser): MapRevivePointDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const point = this.requirePointInBounds(mapPixel, dto, "复活点");
    this.maps.setRevivePoint(mapId, point.cx, point.cy);
    this.logger.log(`地图 ${mapId} 复活点已设为 (${point.cx}, ${point.cy})（by ${actor.username}）`);
    return { cx: point.cx, cy: point.cy, inBounds: pointInBounds(point, mapPixel) };
  }

  /** 清掉复活点（幂等：本来就没有也返回 cleared —— 清空是「变成没有」，不是「删一行」） */
  clearRevivePoint(mapId: string, actor: AuthenticatedUser): MapRevivePointClearedDto {
    this.requireRow(mapId);
    this.maps.setRevivePoint(mapId, null, null);
    this.logger.log(`地图 ${mapId} 复活点已清除（by ${actor.username}）`);
    return { cleared: true };
  }

  /** NPC 必须在 npcs 表里（清单固定，没有「新建 NPC」接口 —— 这里拦住拼错的 id） */
  private requireNpc(npcId: string): NpcRow {
    const npc = this.npcs.findByKey(npcId.trim());
    if (!npc) {
      throw BizException.notFound(BizCode.MAP_NPC_NOT_FOUND, `NPC ${npcId} 不存在（npcs 表里没有这个 id）`);
    }
    return npc;
  }

  /** 同图同 NPC 唯一（`exceptId` = 改的时候排除自己） */
  private requireNpcFree(mapId: string, npcId: string, exceptId: string | null): void {
    const twin = this.npcPoints.findByNpc(mapId, npcId);
    if (twin && twin.id !== exceptId) {
      throw BizException.conflict(
        BizCode.MAP_NPC_DUPLICATED,
        `这张图已经有一个 NPC ${npcId} 了（点位 #${twin.id}）—— 想摆第二个请先挪走或删掉它`,
      );
    }
  }

  /** 取一个点位，且必须属于路径里那张图（防止拿 A 图的点位 id 去改 B 图） */
  private requireNpcPoint(mapId: string, pointId: string): MapNpcRow {
    const point = this.npcPoints.findById(pointId);
    if (!point || point.map_id !== mapId) {
      throw BizException.notFound(BizCode.MAP_NPC_POINT_NOT_FOUND, `地图 ${mapId} 没有 NPC 点位 #${pointId}`);
    }
    return point;
  }

  /**
   * 点位在图内（与刷怪区同一套边界判据、同一个容差）
   *
   * 越界直接拒：点位是在画布上点出来的，点到图外只有两种可能 —— 手滑，或者坐标口径搞错了
   * （y 忘了取反）。报「右 32 / 下 96」而不是只说「越界」，就是为了让人一眼看出是哪种。
   */
  private requirePointInBounds(
    mapPixel: MapPixelSize,
    point: { cx: number; cy: number },
    what: string,
  ): { cx: number; cy: number } {
    const rounded = { cx: round2(point.cx), cy: round2(point.cy) };
    if (!pointInBounds(rounded, mapPixel)) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `${what}超出地图边界（${pointOverflowText(rounded, mapPixel)} px），地图是 ${mapPixel.width}×${mapPixel.height} —— ` +
          `世界坐标范围 x ∈ [0, ${mapPixel.width}]、y ∈ [-${mapPixel.height}, 0]`,
      );
    }
    return rounded;
  }

  /** 行 → DTO（越界结论与读接口同源：`pointInBounds` 是唯一判据） */
  private npcDtoOf(point: MapNpcRow, mapPixel: MapPixelSize): MapNpcDto {
    return {
      id: point.id,
      npcId: point.npc_id,
      npcLabel: this.npcLabelOf(point.npc_id),
      cx: point.cx,
      cy: point.cy,
      inBounds: pointInBounds(point, mapPixel),
    };
  }

  /** 复活点 → DTO（两列任一为空就当没有：它们同生同灭，半截数据按「没有」处理） */
  private revivePointOf(row: MapRow, mapPixel: MapPixelSize): MapRevivePointDto | null {
    if (row.revive_cx === null || row.revive_cy === null) return null;
    const point = { cx: row.revive_cx, cy: row.revive_cy };
    return { ...point, inBounds: pointInBounds(point, mapPixel) };
  }

  /** NPC 名（查不到就回落成 id：删了一行 NPC 配置也不该让地图页 500） */
  private npcLabelOf(npcId: string): string {
    return this.npcs.findByKey(npcId)?.label ?? npcId;
  }

  /** 下发客户端用的点位（只有「谁」和「在哪」；管理端那一份走 `npcDtoOf`，多 id 与越界结论） */
  private npcPointDtoOf(point: MapNpcRow): MapNpcPointDto {
    return { npcId: point.npc_id, x: point.cx, y: point.cy };
  }

  /**
   * 下发客户端用的刷怪区（#1778：客户端要画四角框与两行字，名字 / 宽高也得给）
   *
   * 数量与刷新间隔仍然不发 —— 那是发牌参数，客户端不参与判定的东西不该有副本。
   */
  private spawnAreaPointDtoOf(area: MapSpawnAreaRow): MapSpawnAreaPointDto {
    return { monsterKey: area.monster_key, name: area.name, cx: area.cx, cy: area.cy, w: area.w, h: area.h };
  }

  /** 下发客户端用的复活点（两列任一为空就当没有） */
  private revivePointDtoOf(row: MapRow): MapPositionDto | null {
    if (row.revive_cx === null || row.revive_cy === null) return null;
    return { x: row.revive_cx, y: row.revive_cy };
  }

  /**
   * 下发客户端用的一条传送点（#1502）：把模板的外观摊平进来
   *
   * 模板找不到（正常路径删不掉 —— 还有放置引用时删会 409 `TELEPORT_IN_USE`；只有手改库
   * 才会出现）返回 `null`：宁可少画一个门，也不下发一条「素材去哪了」的空行 ——
   * 客户端拿到 `src = ""` 只会静默不画，查起来反而不如在快照里就没有这一条。
   *
   * `back` 是目标图里「通向本图」的那扇门（#1587）：`toX / toY` 由它派生，
   * 客户端字段名不变，拿到的永远是「从那扇门进来站哪」。
   */
  private configTeleportDtoOf(
    placement: MapTeleportRow,
    template: TeleportRow | undefined,
    back: MapTeleportRow | null,
  ): MapConfigTeleportDto | null {
    if (!template) return null;
    const landing = this.landingOf(placement.to_map_id, back);
    return {
      id: placement.id,
      teleportId: placement.teleport_id,
      label: placement.label,
      x: placement.x,
      y: placement.y,
      toMapId: placement.to_map_id,
      toX: landing.x,
      toY: landing.y,
      src: template.src,
      effect: template.effect,
      scaleX: template.scale_x,
      scaleY: template.scale_y,
      posX: template.pos_x,
      posY: template.pos_y,
    };
  }

  //#region 传送点放置（#1472：模板是「外观」，这里才是「哪张图的哪一点通向哪里」）

  /**
   * 在地图上放一扇门
   *
   * 五道校验：图有几何 / 模板存在 / 目标图存在 / 入口在图内 / **这对图之间还没有门**。
   * 「同一套模板在这张图摆几个」不拦 —— 主城南门北门用同一套素材是常态；
   * 但「一对图两扇门」要拦（#1587）：落点靠反查唯一那一扇，多了就没法确定落哪。
   */
  createMapTeleport(mapId: string, dto: CreateMapTeleportDto, actor: AuthenticatedUser): MapTeleportDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const template = this.requireTeleportTemplate(dto.teleportId);
    const point = this.requirePointInBounds(mapPixel, { cx: dto.x, cy: dto.y }, "传送点");
    this.requirePairFree(mapId, dto.toMapId, null);
    const stand = this.standOf(mapPixel, point, dto, null);

    const created = this.mapTeleports.insert({
      id: newId(),
      map_id: mapId,
      teleport_id: template.id,
      // 显示名缺省跟模板名走；放置名是独立文案（改模板名不会回头覆盖它）
      label: (dto.label ?? "").trim() || template.label,
      x: point.cx,
      y: point.cy,
      to_map_id: dto.toMapId,
      land_x: stand.cx,
      land_y: stand.cy,
      updated_at: Date.now(),
    });
    this.logger.log(
      `地图 ${mapId} 新增传送点 #${created.id}：模板 ${template.id}（${template.label}）` +
        ` @ (${point.cx}, ${point.cy}) → ${dto.toMapId}，进门站位 (${stand.cx}, ${stand.cy})（by ${actor.username}）`,
    );
    return this.teleportDtoOf(created, mapPixel, this.mapTeleports.findByPair(dto.toMapId, mapId));
  }

  /**
   * 改一处传送点（整份覆盖）
   *
   * 换模板、改显示名、挪位置、换目标图、拖进门站位都是同一次动作 —— 画布上拖动走的也是它。
   */
  updateMapTeleport(
    mapId: string,
    teleportRowId: string,
    dto: UpdateMapTeleportDto,
    actor: AuthenticatedUser,
  ): MapTeleportDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const before = this.requireMapTeleport(mapId, teleportRowId);
    const template = this.requireTeleportTemplate(dto.teleportId ?? before.teleport_id);
    const toMapId = dto.toMapId ?? before.to_map_id;
    this.requirePairFree(mapId, toMapId, before.id);
    const point = this.requirePointInBounds(mapPixel, { cx: dto.x ?? before.x, cy: dto.y ?? before.y }, "传送点");
    // 没传站位就保持原值：门挪了位置不自动带着站位走（运营拖过的手感不能被一次改名冲掉）
    const stand = this.standOf(mapPixel, point, dto, { cx: before.land_x, cy: before.land_y });

    this.mapTeleports.update({
      ...before,
      teleport_id: template.id,
      // 显示名清空 → 回落模板名（不留一条「没有名字」的放置）
      label: (dto.label ?? before.label).trim() || template.label,
      x: point.cx,
      y: point.cy,
      to_map_id: toMapId,
      land_x: stand.cx,
      land_y: stand.cy,
      updated_at: Date.now(),
    });
    this.logger.log(
      `地图 ${mapId} 传送点 #${teleportRowId} 已更新 → ${toMapId}，进门站位 (${stand.cx}, ${stand.cy})（by ${actor.username}）`,
    );
    const updated = this.mapTeleports.findById(teleportRowId);
    if (!updated) throw new Error(`传送点 #${teleportRowId} 刚更新却读不回来，库状态异常`);
    return this.teleportDtoOf(updated, mapPixel, this.mapTeleports.findByPair(toMapId, mapId));
  }

  /** 删一处传送点（客户端下次进图就没有这个圈了；已经在图里的人要换图才生效） */
  deleteMapTeleport(mapId: string, teleportRowId: string, actor: AuthenticatedUser): RemoveMapTeleportResultDto {
    const before = this.requireMapTeleport(mapId, teleportRowId);
    this.mapTeleports.remove(teleportRowId);
    this.logger.log(`地图 ${mapId} 传送点 #${teleportRowId}（${before.label}）已删除（by ${actor.username}）`);
    return { id: teleportRowId, removed: 1 };
  }

  /**
   * 放置行 → DTO（越界结论与读接口同源：`pointInBounds` 是唯一判据）
   *
   * 写入时入口已经被 `requirePointInBounds` 挡过，所以新写的行必然在图内；这里再判一次是为了
   * **存量行**：换 TMX 换到更小的图之后，老坐标会落到图外 —— 与 NPC 点位同一个处理（画布画红虚线 + 徽标计数）。
   * 进门站位同理（`standInBounds`）。
   */
  private teleportDtoOf(row: MapTeleportRow, mapPixel: MapPixelSize, back: MapTeleportRow | null): MapTeleportDto {
    const dto = MapTeleportDto.from(row);
    dto.inBounds = pointInBounds({ cx: row.x, cy: row.y }, mapPixel);
    dto.standInBounds = pointInBounds({ cx: row.land_x, cy: row.land_y }, mapPixel);
    const landing = this.landingOf(row.to_map_id, back);
    dto.toX = landing.x;
    dto.toY = landing.y;
    dto.landingFrom = landing.from;
    dto.backTeleportId = back ? back.id : null;
    return dto;
  }

  /**
   * 落点从哪来（#1587）：目标图那扇回程门的进门站位 → 目标图复活点 → 图心
   *
   * 单边先建（对面还没门）时 `back` 为 null：落点退到复活点，运营在列表里能看到
   * 「缺回程门」的标；连复活点都没设的图（新导入）才退图心 —— 三级都不改任何存量行为，
   * 只是把「没有回程门」这件事从「落点乱填」变成「有明确兜底 + 有提示」。
   */
  private landingOf(
    toMapId: string,
    back: MapTeleportRow | null,
  ): { x: number; y: number; from: "pair" | "revive" | "center" } {
    if (back) return { x: back.land_x, y: back.land_y, from: "pair" };
    const target = this.maps.getById(toMapId);
    if (target && target.revive_cx !== null && target.revive_cy !== null) {
      return { x: target.revive_cx, y: target.revive_cy, from: "revive" };
    }
    const box = target ? this.sizeOf(target) : EMPTY_MAP_PIXEL_SIZE;
    return { x: box.width / 2, y: -box.height / 2, from: "center" };
  }

  /**
   * 取 / 校验进门站位
   *
   * - 请求里 x 与 y 都给 → 按本图边界校验（与入口同一口径）；
   * - 都没给 → 新建按门位置给默认值，编辑保持原值（`fallback`）；
   * - 只给一个 → 视为「没给」：半个坐标没有意义，按默认值走，避免落成一个 (x, 0) 的怪点。
   *
   * 默认值来自 `common/constants/teleport` 的 `defaultTeleportStand` —— **管理端预填用的也是
   * 这一份**（#1649），所以「表单里显示的值」与「不填时落库的值」不可能算岔。
   */
  private standOf(
    mapPixel: MapPixelSize,
    point: { cx: number; cy: number },
    dto: { landX?: number; landY?: number },
    fallback: { cx: number; cy: number } | null,
  ): { cx: number; cy: number } {
    if (dto.landX !== undefined && dto.landY !== undefined) {
      return this.requirePointInBounds(mapPixel, { cx: dto.landX, cy: dto.landY }, "进门站位");
    }
    return fallback ?? defaultTeleportStand(point, mapPixel);
  }

  /** 这对图之间还没放过门（#1587：一对图只允许一扇，落点才能反查唯一） */
  private requirePairFree(mapId: string, toMapId: string, selfId: string | null): void {
    const existing = this.mapTeleports.findByPair(mapId, toMapId);
    if (!existing || existing.id === selfId) return;
    throw new BizException(
      BizCode.PARAM_INVALID,
      `${mapId} 已经有一扇通向 ${toMapId} 的门（#${existing.id}「${existing.label}」）—— ` +
        `一对地图之间只放一扇，落点才能唯一对上；要换位置就改那一扇`,
    );
  }

  /** 模板必须在 teleports 表里（#1472：先建模板，再摆到图上） */
  private requireTeleportTemplate(id: string): TeleportRow {
    const template = this.teleports.findByKey(id);
    if (!template) {
      throw BizException.notFound(
        BizCode.TELEPORT_NOT_FOUND,
        `传送点模板 ${id} 不存在 —— 先去「传送点管理」建一个，再摆到图上`,
      );
    }
    return template;
  }

  /**
   * 取一处放置，且必须属于路径里那张图（防止拿 A 图的 id 去改 B 图）
   */
  private requireMapTeleport(mapId: string, teleportRowId: string): MapTeleportRow {
    const row = this.mapTeleports.findById(teleportRowId);
    if (!row || row.map_id !== mapId) {
      throw BizException.notFound(BizCode.MAP_TELEPORT_NOT_FOUND, `地图 ${mapId} 没有传送点 #${teleportRowId}`);
    }
    return row;
  }

  //#endregion

  //#endregion

  //#region 碰撞盒（#676：碰撞区域从 TMX 搬到后台）

  /**
   * 画一个碰撞盒
   *
   * 只有两道校验（图有几何 / 宽高不是零），**故意没有「在图内」那一条**：
   * 每张图四面围墙本来就画在图外（`x = -64`、宽 8320），那是「把玩家关在图里」的手段。
   * 拿刷怪区那条判据套上来，第一张图就会被判 4 个错 —— 判据错了比没有判据更糟。
   */
  createCollision(mapId: string, dto: SaveMapCollisionDto, actor: AuthenticatedUser): MapCollisionDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const points = this.requirePolygon(dto.points);

    const created = this.collisions.insert({
      id: newId(),
      map_id: mapId,
      points: polygonPointsJson(points),
      updated_at: Date.now(),
    });
    this.logger.log(
      `地图 ${mapId} 新增碰撞多边形 #${created.id}：${points.length} 个顶点（by ${actor.username}）`,
    );
    return this.collisionDtoOf(created, mapPixel);
  }

  /**
   * 批量新建碰撞多边形（#1560：一张 TMX 复用的多张图共用同一套碰撞）
   *
   * 管理端「碰撞盒」清单里的**粘贴**走它 —— 复制一次，粘到多张复用同一份 TMX 的图。
   *
   * **先全部校验再动库**（不是边插边校验）：校验是纯计算，一块不合法就直接拒，
   * 事务里只剩「清空 + 插入」这种不会半路失败的动作。文案带「第 k 块」，几百块里能直接
   * 定位是哪一块坏了 —— 只说「有个多边形自交」等于没说。
   *
   * `mode=replace` 的清空与插入在**同一个事务**里：否则「删完再插失败」会把这张图的碰撞删空。
   */
  createCollisions(mapId: string, dto: CreateMapCollisionsDto, actor: AuthenticatedUser): CreateMapCollisionsResultDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    if (dto.polygons.length === 0) {
      throw new BizException(BizCode.PARAM_INVALID, "粘贴的碰撞多边形是空的：至少要有一块");
    }
    const polygons = dto.polygons.map((item, index) => {
      try {
        return this.requirePolygon(item);
      } catch (error) {
        if (error instanceof BizException) {
          throw new BizException(BizCode.PARAM_INVALID, `第 ${index + 1} 块：${error.message}`);
        }
        throw error;
      }
    });
    const mode = dto.mode ?? "append";
    const now = Date.now();
    const { created, replaced } = this.collisions.transaction(() => {
      const removed = mode === "replace" ? this.collisions.removeByMap(mapId) : 0;
      const rows = polygons.map((points) =>
        this.collisions.insert({ id: newId(), map_id: mapId, points: polygonPointsJson(points), updated_at: now }),
      );
      return { created: rows, replaced: removed };
    });
    this.logger.log(
      `地图 ${mapId} 批量新建碰撞多边形 ${created.length} 块` +
        `${mode === "replace" ? `（先清空 ${replaced} 块）` : ""}（by ${actor.username}）`,
    );
    return { created: created.map((row) => this.collisionDtoOf(row, mapPixel)), replaced };
  }

  /**
   * 改一个碰撞多边形（整份覆盖：挪顶点 / 增删顶点是同一次动作）
   *
   * 画布上拖顶点走的也是它 —— 拖完提交整份顶点序列，id 不变。
   */
  updateCollision(mapId: string, boxId: string, dto: SaveMapCollisionDto, actor: AuthenticatedUser): MapCollisionDto {
    const { mapPixel } = this.requireDrawableMap(mapId);
    const before = this.requireCollision(mapId, boxId);
    const points = this.requirePolygon(dto.points);

    this.collisions.update({ ...before, points: polygonPointsJson(points), updated_at: Date.now() });
    this.logger.log(
      `地图 ${mapId} 碰撞多边形 #${boxId} 已更新：${parsePolygonPoints(before.points)?.length ?? "?"} 点 → ` +
        `${points.length} 点（by ${actor.username}）`,
    );
    const updated = this.collisions.findById(boxId);
    if (!updated) throw new Error(`碰撞多边形 #${boxId} 刚更新却读不回来，库状态异常`);
    return this.collisionDtoOf(updated, mapPixel);
  }

  /**
   * 删一个碰撞多边形
   *
   * **立刻生效**（不是「下次进图」）：碰撞体是客户端进图时按快照铺的，图里的人要换图 / 重进
   * 才没有它 —— 与点位同一条生效时机，页面照实提示。
   */
  deleteCollision(mapId: string, boxId: string, actor: AuthenticatedUser): MapCollisionDeletedDto {
    this.requireCollision(mapId, boxId);
    this.collisions.remove(boxId);
    this.logger.log(`地图 ${mapId} 碰撞多边形 #${boxId} 已删除（by ${actor.username}）`);
    return { deleted: true, id: boxId };
  }

  /**
   * 碰撞多边形的语义校验
   *
   * 数值统一收两位小数（与刷怪区同一口径：拖出来的 `123.4567` 进库没有意义，
   * 也让 e2e 能直接对数字）。顶点数 / 边长 / 自交的边界见 `COLLISION_POLY_LIMITS`：
   * 自交的多边形射线法判定会碎成「哪边算里面都说不清」，入库前直接拒绝。
   */
  private requirePolygon(raw: number[][]): Array<PolyPoint> {
    if (!Array.isArray(raw)) {
      throw new BizException(BizCode.PARAM_INVALID, "碰撞多边形的顶点必须是一个数组");
    }
    if (raw.length < COLLISION_POLY_LIMITS.minVertices || raw.length > COLLISION_POLY_LIMITS.maxVertices) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `碰撞多边形需要 ${COLLISION_POLY_LIMITS.minVertices}~${COLLISION_POLY_LIMITS.maxVertices} 个顶点，收到 ${raw.length} 个`,
      );
    }
    const points: Array<PolyPoint> = [];
    for (const item of raw) {
      if (!Array.isArray(item) || item.length !== 2) {
        throw new BizException(BizCode.PARAM_INVALID, "碰撞多边形的每个顶点必须是 [x, y] 两个数字");
      }
      const x = round2(item[0]);
      const y = round2(item[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new BizException(BizCode.PARAM_INVALID, "碰撞多边形的顶点坐标必须是数字");
      }
      points.push({ x, y });
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) < COLLISION_POLY_LIMITS.minEdge) {
        throw new BizException(
          BizCode.PARAM_INVALID,
          `碰撞多边形第 ${i + 1} 个顶点与相邻顶点太近，顶点间距不能小于 ${COLLISION_POLY_LIMITS.minEdge} 像素`,
        );
      }
    }
    if (polygonSelfIntersects(points)) {
      throw new BizException(BizCode.PARAM_INVALID, "碰撞多边形不能自交（边与边相交会算不出哪边是里面）");
    }
    return points;
  }

  /** 取一个碰撞多边形，且必须属于路径里那张图（防止拿 A 图的行 id 去改 B 图） */
  private requireCollision(mapId: string, boxId: string): MapCollisionRow {
    const box = this.collisions.findById(boxId);
    if (!box || box.map_id !== mapId) {
      throw BizException.notFound(BizCode.MAP_COLLISION_NOT_FOUND, `地图 ${mapId} 没有碰撞多边形 #${boxId}`);
    }
    return box;
  }

  /** 行 → 管理端 DTO（`fullyOutside` 与读接口同源，只此一处判；坏 JSON 当作空顶点回显） */
  private collisionDtoOf(box: MapCollisionRow, mapPixel: MapPixelSize): MapCollisionDto {
    const points = parsePolygonPoints(box.points) ?? [];
    return {
      id: box.id,
      points: points.map((p) => [p.x, p.y]),
      fullyOutside: polygonBBoxFullyOutside(points, mapPixel),
    };
  }

  /** 行 → 下发客户端的多边形（字段名对齐客户端的 `MapCollisionPolygon`：直接建碰撞体） */
  private collisionPolygonDtoOf(box: MapCollisionRow): MapCollisionPolygonDto {
    const points = parsePolygonPoints(box.points) ?? [];
    return { points: points.map((p) => [p.x, p.y]) };
  }

  //#endregion

  /** 取一行，没有就 404（用 notFound：`new BizException(code, msg)` 默认是 400） */
  private requireRow(id: string): MapRow {
    const row = this.maps.getById(id);
    if (!row) {
      throw BizException.notFound(BizCode.MAP_NOT_FOUND, `地图 ${id} 不存在（资源清单里没有这张图）`);
    }
    return row;
  }

  /**
   * 资源路径（#1401 起以来源地图为准）
   *
   * 出厂图 `src_map_id` 为空 → 仍按 `map/<id>/<id>`，与改动前逐字一致；
   * 派生图指向来源图的 TMX 目录 → `map/<来源id>/<来源id>`，客户端按这个字段加载，
   * 而不是拿自己的 id 去拼一个不存在的目录（会黑屏）。来源若也是派生图，新增时已经
   * 展平到最初的 TMX 目录，这里不会链式解析。
   */
  private srcOf(row: MapRow): string {
    const id = row.src_map_id || row.map_id;
    return `map/${id}/${id}`;
  }

  /** 一行规则 → DTO（少了 `inherited` 与两个落款字段，那三个不属于 map_rules 的业务形状） */
  private rulesDtoOf(id: string): MapRulesDto {
    const stored = this.mapRules.find(id);
    const rules = mapRulesOf(stored);
    const dto = new MapRulesDto();
    dto.mapId = id;
    dto.inherited = stored === null;
    dto.expRate = rules.expRate;
    dto.dropRate = rules.dropRate;
    dto.moneyRate = rules.moneyRate;
    dto.allowPk = rules.allowPk;
    dto.allowAutoBattle = rules.allowAutoBattle;
    dto.allowRecall = rules.allowRecall;
    dto.allowDrop = rules.allowDrop;
    dto.maxPlayersPerRoom = rules.maxPlayersPerRoom;
    dto.maxChannels = rules.maxChannels;
    dto.transferCostMoney = rules.transferCostMoney;
    dto.transferCooldownMs = rules.transferCooldownMs;
    dto.denyTransferInCombat = rules.denyTransferInCombat;
    dto.respawnMsOverride = rules.respawnMsOverride;
    dto.simulateWhenEmpty = rules.simulateWhenEmpty;
    dto.updatedBy = stored?.updated_by ?? "";
    dto.updatedAt = stored?.updated_at ?? 0;
    return dto;
  }

  /** 尺寸（`maps` 表的几何列）；一行没补过几何时按 0 展示，并留一条 warn 便于批量排查 */
  private sizeOf(row: MapRow): MapPixelSize {
    if (row.pixel_width > 0 && row.pixel_height > 0) {
      return {
        cols: row.grid_cols,
        rows: row.grid_rows,
        tileWidth: row.tile_width,
        tileHeight: row.tile_height,
        width: row.pixel_width,
        height: row.pixel_height,
      };
    }
    this.logger.warn(`地图 ${row.map_id} 没有几何（重跑 node tools/import-map-resources.cjs）`);
    return EMPTY_MAP_PIXEL_SIZE;
  }

  /** 图层 + 对象组（`maps.content` 列；JSON 坏了只影响这一张图的详情，不让列表 500） */
  private contentOf(row: MapRow): MapContent {
    try {
      const parsed = JSON.parse(row.content || "{}") as Partial<MapContent>;
      if (Array.isArray(parsed.layers) && Array.isArray(parsed.groups)) {
        return { layers: parsed.layers, groups: parsed.groups };
      }
    } catch {
      /* 落到下面的空内容 + warn */
    }
    this.logger.warn(`地图 ${row.map_id} 的内容列不是合法 JSON（重跑 node tools/import-map-resources.cjs）`);
    return EMPTY_MAP_CONTENT;
  }

  private monsterLabelOf(key: string): string {
    // 数值（含名称）的唯一来源是 monsters 表（#588）：表里没有这只怪（种子没灌 / 被删行）就显示 key
    return this.monsters.findByKey(key)?.label ?? key;
  }

  /** map_id → 全场实例数（跨区合计），列表只需要这个数 */
  private worldMonsterTotals(): Map<string, number> {
    const totals = new Map<string, number>();
    for (const row of this.worldMonsters.countByMap()) {
      totals.set(row.map_id, (totals.get(row.map_id) ?? 0) + row.total);
    }
    return totals;
  }

  /** 列表/详情共用的一份基础字段 */
  private summaryOf(
    row: MapRow,
    spawnAreaCount: number,
    worldMonsterCount: number,
    npcPointCount: number,
    collisionCount: number,
  ): MapSummaryDto {
    const id = row.map_id;
    const size = this.sizeOf(row);
    const content = this.contentOf(row);

    const dto = new MapSummaryDto();
    dto.id = id;
    dto.label = row.label;
    dto.type = row.type;
    dto.typeLabel = MAP_TYPE_LABELS[row.type as MapTypeValue] ?? row.type;
    dto.level = row.level;
    dto.allowTeleport = row.allow_teleport !== 0 && row.type !== MapType.DUNGEON;
    dto.src = this.srcOf(row);
    dto.cols = size.cols;
    dto.rows = size.rows;
    dto.tileWidth = size.tileWidth;
    dto.tileHeight = size.tileHeight;
    dto.width = size.width;
    dto.height = size.height;
    dto.layerCount = content.layers.length;
    dto.npcPointCount = npcPointCount;
    dto.hasRevivePoint = row.revive_cx !== null && row.revive_cy !== null;
    dto.collisionCount = collisionCount;
    dto.spawnAreaCount = spawnAreaCount;
    dto.worldMonsterCount = worldMonsterCount;
    dto.isInitial = row.is_initial === 1;
    return dto;
  }

  /** 每一块数据的来源（页面按 section 匹配并打徽标） */
  private sources(): MapSourceDto[] {
    return [
      {
        section: "config",
        label: "地图玩法配置",
        origin: "db",
        ref: "maps 表",
        note: "名称 / 类型 / 进入条件是服务端的整理结果，**就在这一页改**，保存即生效（服务端进图校验读同一张表）。",
      },
      {
        section: "resource",
        label: "资源本体（TMX / 底图 / 预览图）",
        origin: "config",
        ref: "client/assets/resources/map/<id>/",
        note: "资源在客户端资源包里，后台改不了；换图要换资源，再跑 tools/import-map-resources.cjs 重新读几何与图层。**#676 起 TMX 里只有瓦片与图层**（对象组已整组删除），所以这张图的一切配置都在下面几块里。",
      },
      {
        section: "size",
        label: "地图尺寸",
        origin: "db",
        ref: "maps 表（几何列）",
        note: "由 tools/import-map-resources.cjs 从 TMX 头直接写库；换图后重跑工具即可，页面只读。",
      },
      {
        section: "layers",
        label: "图层",
        origin: "db",
        ref: "maps 表（content 列）",
        note: "TMX 的图层结构（JSON）；瓦片数据留在客户端资源里，这里只列结构。这是「地图文件」里仅剩的数据。",
      },
      {
        section: "collisions",
        label: "碰撞盒（服务端整理后）",
        origin: "db",
        ref: "map_collisions 表",
        note: "在地图页上拖框绘制（#676 起归后台）；客户端按快照建静态碰撞体、自动战斗也拿它当静态障碍。允许超出地图边界（四面围墙就在图外），只有「整块在图外」会标出来。",
      },
      {
        section: "spawnAreas",
        label: "刷怪区（服务端整理后）",
        origin: "db",
        ref: "map_spawn_areas 表",
        note: "在地图页上拖框绘制（#667 起归后台）；世界播种直接读它。改动在该图世界实例重新加载后生效。",
      },
      {
        section: "npcPoints",
        label: "NPC 点位（服务端整理后）",
        origin: "db",
        ref: "map_npcs 表",
        note: "在地图页上点放 / 拖动（#672 起归后台）；客户端进游戏按快照摆节点。改动下次进游戏生效。",
      },
      {
        section: "teleports",
        label: "传送点（服务端整理后）",
        origin: "db",
        ref: "map_teleports 表",
        note: "在地图页上点放（#1472）；外观（素材 / 光效 / 缩放）取自「传送点管理」的模板（teleports 表）。这里配「本图哪一点通向哪张图」，以及这扇门的**进门站位**（从别处进来站哪，#1587）；落点不在这里配 —— A→B 的落点恒等于 B 图那扇回程门的进门站位。客户端下次进图生效。",
      },
      {
        section: "revivePoint",
        label: "复活点（服务端整理后）",
        origin: "db",
        ref: "maps 表（revive_cx / revive_cy）",
        note: "在地图页上点选（#672 起归后台）；客户端用它做进图定位与安全复活。没设 = 不进图定位。",
      },
      {
        section: "worldMonsters",
        label: "场上怪物实例",
        origin: "db",
        ref: "world_monsters 表",
        note: "服务端世界运行时独家写入；进程重启后按刷怪区重新播种，本页只读。",
      },
    ];
  }
}

/**
 * 坐标收两位小数
 *
 * 画布拖出来的是浮点（`1234.5678`），表里存两位就够了 —— 与导入工具当年的
 * `round()` 同一口径，也让「重画一次同样的框」落库后逐字节一致（对比 / 重放都省心）。
 */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 「一对图」在 Map 里的键（#1587）
 *
 * `map_id` 与 `to_map_id` 都是运营可填的字符串，用 `\u0000` 分隔而不是 `|` 或 `:` ——
 * 那两个字符本身可能在 id 里出现（`00000`、`dungeon:1`），拼出来的键会撞。
 */
function pairKey(mapId: string, toMapId: string): string {
  return `${mapId}\u0000${toMapId}`;
}

/**
 * `map_instances.owner_role_ids` 那列的解析（脏 JSON 按「谁都能进」处理）
 *
 * 与 `MapInstanceService` 的 `parseOwners` 同一取向：名单是**白名单**，坏掉的名单
 * 不该把所有人挡在外面（副本开出来却谁也进不去，运营只会以为「开副本没生效」）。
 * 真出了脏数据，看管理端列表里 `ownerRoleIds` 是空数组就知道。
 */
function parseOwnerIds(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}
