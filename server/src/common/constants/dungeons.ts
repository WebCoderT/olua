/**
 * 副本配置（dungeons 表）的取值域与规范化助手
 *
 * 一行 `dungeons` = 一个副本定义（运营在管理端「副本配置」页维护，随配置快照下发）。
 * **id 由服务端按 `MAX(id)+1` 分配**：管理端新建不填 id、建后不可改（与贵族 / 抽奖池等配置表同一口径）。
 * 每次进入副本时按这份定义**现开一场**（`map_instances` 加 `dungeon_id` / `party_id`）：
 * - `solo` 单人副本：每人各开一场，`maxPlayers` 恒为 1；
 * - `party` 组队副本：同一队伍共享一场（按 `party_id` 定位），开局时校验人数
 *   `minPlayers ~ maxPlayers`。
 *
 * 底图 `mapId` **必须是「副本地图」**（`maps.type = MapType.DUNGEON`）：副本不另配怪物，
 * 怪物 / 刷怪区 / 碰撞 / 地形全部用这张副本地图自己的配置（副本地图只在创建副本时用，
 * 平时不预加载、也不允许当普通地图直接进）。副本房创建时按地图刷怪区一次种满，数量固定、
 * 不刷新、不重生（`Room.fixedMonsters`）。
 *
 * 通关要求 `clearConditions`（JSON 数组，全部满足才算通关）：当前只有一种
 * `{ type: "clear_all" }` —— 击杀数达到「进本那一刻本场怪物总数」（清光全场）。
 *
 * 通关奖励 `clearRewards`（JSON）：与任务奖励同形 `{ bindGold, exp, items: [{ goodId, count }] }`。
 */
import { INSTANCE_LIMITS } from "./map-config";

/** 副本模式：单人 / 组队 */
export const DungeonMode = {
  SOLO: "solo",
  PARTY: "party",
} as const;
export type DungeonModeValue = (typeof DungeonMode)[keyof typeof DungeonMode];
export const DUNGEON_MODE_VALUES: DungeonModeValue[] = [DungeonMode.SOLO, DungeonMode.PARTY];
export const DUNGEON_MODE_LABELS: Record<DungeonModeValue, string> = {
  [DungeonMode.SOLO]: "单人副本",
  [DungeonMode.PARTY]: "组队副本",
};

/** 通关条件类型（当前只有清光全场；后续加条件时在 DTO / 运行时同步补） */
export const DungeonConditionType = {
  /** 清光全场（击杀数达到进本时的怪物总数） */
  CLEAR_ALL: "clear_all",
} as const;
export type DungeonConditionTypeValue = (typeof DungeonConditionType)[keyof typeof DungeonConditionType];
export const DUNGEON_CONDITION_TYPES: DungeonConditionTypeValue[] = [DungeonConditionType.CLEAR_ALL];

/** 新建时的缺省时限：30 分钟（与 `DEFAULT_INSTANCE_TTL_MS` 同一档） */
export const DUNGEON_DEFAULT_TTL_MS = 30 * 60_000;

/** 取值域（DTO 的 @Min/@Max 与服务的规范化读同一份数字） */
export const DUNGEON_LIMITS = {
  label: { min: 1, max: 24 },
  description: { max: 200 },
  /** 排序值（管理端列表顺序；越小越靠前） */
  sort: { min: 0, max: 9999 },
  /** 时限：至少 1 分钟（比 `INSTANCE_LIMITS.ttlMs` 的 1 秒更实用），最多 24 小时 */
  ttlMs: { min: 60_000, max: INSTANCE_LIMITS.ttlMs.max },
  /** 进入等级上限（与地图进入等级同一上限） */
  minLevel: { min: 0, max: 700 },
  /** 每日次数：0 = 不限，最多 999 */
  dailyLimit: { min: 0, max: 999 },
  /** 人数：1 ~ `INSTANCE_LIMITS.maxPlayers.max`；组队本 min ≤ max */
  players: { min: 1, max: INSTANCE_LIMITS.maxPlayers.max },
  /** 通关条件条数上限 */
  conditionsMax: 4,
  /** 通关奖励：物品条数上限 / 绑定元宝 / 经验上限 / 单条数量上限 */
  rewardItemsMax: 20,
  rewardBindGoldMax: 100_000_000,
  rewardExpMax: 100_000_000,
  rewardItemCount: { min: 1, max: 9999 },
} as const;

/** 一条通关条件（DTO 与落库 JSON 同形） */
export interface DungeonCondition {
  type: DungeonConditionTypeValue;
}

/** 通关奖励（与任务奖励同形） */
export interface DungeonRewardItem {
  goodId: string;
  count: number;
}

export interface DungeonRewards {
  bindGold: number;
  exp: number;
  items: DungeonRewardItem[];
}

/** 解析落库的 clear_conditions（脏数据 / 非数组 → 空数组） */
export function parseDungeonConditions(raw: string): DungeonCondition[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DungeonCondition[]) : [];
  } catch {
    return [];
  }
}

/** 解析落库的 clear_rewards（脏数据 / 缺字段 → 空奖励） */
export function parseDungeonRewards(raw: string): DungeonRewards {
  try {
    const parsed = JSON.parse(raw) as Partial<DungeonRewards> | null;
    if (!parsed || typeof parsed !== "object") return { bindGold: 0, exp: 0, items: [] };
    return {
      bindGold: Math.max(0, Math.floor(Number(parsed.bindGold) || 0)),
      exp: Math.max(0, Math.floor(Number(parsed.exp) || 0)),
      items: Array.isArray(parsed.items)
        ? parsed.items
            .filter((item) => item && typeof item.goodId === "string" && item.goodId)
            .map((item) => ({ goodId: item.goodId, count: Math.max(1, Math.floor(Number(item.count) || 0)) }))
        : [],
    };
  } catch {
    return { bindGold: 0, exp: 0, items: [] };
  }
}
