import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  DUNGEON_CONDITION_TYPES,
  DUNGEON_LIMITS,
  DUNGEON_MODE_LABELS,
  DUNGEON_MODE_VALUES,
  DungeonCondition,
  DungeonConditionTypeValue,
  DungeonModeValue,
  DungeonRewards,
  parseDungeonConditions,
  parseDungeonRewards,
} from "../../../common/constants/dungeons";
import { DungeonRow } from "../../../database/rows";

/** 一条通关要求（管理端 / 客户端同形；当前只有 clear_all 清光全场） */
export class DungeonConditionDto {
  @ApiProperty({ description: "条件类型：clear_all 清光全场（击杀数达到进本那一刻本场的怪物总数）", enum: DUNGEON_CONDITION_TYPES })
  type: DungeonConditionTypeValue;
}

/** 通关奖励里的一条物品 */
export class DungeonRewardItemDto {
  @ApiProperty({ description: "物品 id" })
  goodId: string;

  @ApiProperty({ description: "数量" })
  count: number;
}

/** 通关奖励（与任务奖励同形：绑定元宝 / 经验 / 物品清单） */
export class DungeonRewardsDto {
  @ApiProperty({ description: "绑定元宝" })
  bindGold: number;

  @ApiProperty({ description: "经验" })
  exp: number;

  @ApiProperty({ description: "物品清单", type: [DungeonRewardItemDto] })
  items: DungeonRewardItemDto[];
}

/** 管理端看到一个副本定义 */
export class DungeonDto {
  @ApiProperty({ description: "副本 id（服务端分配的 UUID，建后不可改）" })
  id: string;

  @ApiProperty({ description: "名称" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "排序值（越小越靠前）" })
  sort: number;

  @ApiProperty({ description: "是否上架（false = 客户端不显示入口，已开的场次不受影响）" })
  enabled: boolean;

  @ApiProperty({ description: "模式：solo 单人副本 / party 组队副本", enum: DUNGEON_MODE_VALUES })
  mode: DungeonModeValue;

  @ApiProperty({ description: "副本底图 id（maps.id；必须是地图类型为「副本地图」的图）" })
  mapId: string;

  @ApiPropertyOptional({ description: "进本落点 x（空 = 用底图出生点）", nullable: true })
  entryX: number | null;

  @ApiPropertyOptional({ description: "进本落点 y（空 = 用底图出生点）", nullable: true })
  entryY: number | null;

  @ApiProperty({ description: "收场后直接传送回哪张图（非空 = 一律传回这张图，不留副本内；空 = 进本前那张图）" })
  originMapId: string;

  @ApiProperty({ description: "时限（毫秒；到期未通关 = 失败收场）" })
  ttlMs: number;

  @ApiProperty({ description: "进入等级门槛" })
  minLevel: number;

  @ApiProperty({ description: "每人每日次数（0 = 不限；进本即扣）" })
  dailyLimit: number;

  @ApiProperty({ description: "最少人数（单人副本恒为 1）" })
  minPlayers: number;

  @ApiProperty({ description: "最多人数（单人副本恒为 1）" })
  maxPlayers: number;

  @ApiProperty({ description: "通关要求（全部满足才算通关；当前只有清光全场）", type: [DungeonConditionDto] })
  clearConditions: DungeonConditionDto[];

  @ApiProperty({ description: "通关奖励", type: DungeonRewardsDto })
  clearRewards: DungeonRewardsDto;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: DungeonRow): DungeonDto {
    const dto = new DungeonDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.sort = row.sort;
    dto.enabled = row.enabled === 1;
    dto.mode = (row.mode === "party" ? "party" : "solo") as DungeonModeValue;
    dto.mapId = row.map_id;
    dto.entryX = row.entry_x;
    dto.entryY = row.entry_y;
    dto.originMapId = row.origin_map_id;
    dto.ttlMs = row.ttl_ms;
    dto.minLevel = row.min_level;
    dto.dailyLimit = row.daily_limit;
    dto.minPlayers = row.min_players;
    dto.maxPlayers = row.max_players;
    dto.clearConditions = parseDungeonConditions(row.clear_conditions)
      .filter((condition) => condition.type === "clear_all")
      .map(() => ({ type: "clear_all" as const }));
    const rewards = parseDungeonRewards(row.clear_rewards);
    dto.clearRewards = { bindGold: rewards.bindGold, exp: rewards.exp, items: rewards.items };
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 副本列表查询入参 */
export class DungeonQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 描述 / 底图 id（id 是服务端分配的 UUID）" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "模式筛选：solo / party" })
  @IsOptional()
  @IsIn(DUNGEON_MODE_VALUES, { message: "模式只能是 solo / party" })
  mode?: string;
}

/** 副本分页结果 */
export class DungeonPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的副本定义", type: [DungeonDto] })
  list: DungeonDto[];
}

/** 写入通关条件的一条（校验比读形状严：type 必须合法；当前只接受 clear_all） */
export class DungeonConditionEditDto {
  @ApiProperty({ description: "条件类型：clear_all（清光全场）", enum: DUNGEON_CONDITION_TYPES })
  @IsIn(DUNGEON_CONDITION_TYPES, { message: `条件类型只能是 ${DUNGEON_CONDITION_TYPES.join(" / ")}` })
  type: DungeonConditionTypeValue;
}

/** 写入通关奖励的一条物品 */
export class DungeonRewardItemEditDto {
  @ApiProperty({ description: "物品 id", maxLength: 64 })
  @IsString({ message: "物品 id 必须是字符串" })
  @MinLength(1, { message: "物品 id 不能为空" })
  @MaxLength(64, { message: "物品 id 不能超过 64 字" })
  goodId: string;

  @ApiProperty({ description: "数量（1~9999）", minimum: 1, maximum: DUNGEON_LIMITS.rewardItemCount.max })
  @IsInt({ message: "物品数量必须是整数" })
  @Min(DUNGEON_LIMITS.rewardItemCount.min, { message: `物品数量至少为 ${DUNGEON_LIMITS.rewardItemCount.min}` })
  @Max(DUNGEON_LIMITS.rewardItemCount.max, { message: `物品数量不能超过 ${DUNGEON_LIMITS.rewardItemCount.max}` })
  count: number;
}

/** 写入通关奖励（全部可选，缺省按 0 / 空） */
export class DungeonRewardsEditDto {
  @ApiPropertyOptional({ description: "绑定元宝（≥0）", minimum: 0, maximum: DUNGEON_LIMITS.rewardBindGoldMax })
  @IsOptional()
  @IsInt({ message: "绑定元宝必须是整数" })
  @Min(0, { message: "绑定元宝不能为负" })
  @Max(DUNGEON_LIMITS.rewardBindGoldMax, { message: `绑定元宝不能超过 ${DUNGEON_LIMITS.rewardBindGoldMax}` })
  bindGold?: number;

  @ApiPropertyOptional({ description: "经验（≥0）", minimum: 0, maximum: DUNGEON_LIMITS.rewardExpMax })
  @IsOptional()
  @IsInt({ message: "经验必须是整数" })
  @Min(0, { message: "经验不能为负" })
  @Max(DUNGEON_LIMITS.rewardExpMax, { message: `经验不能超过 ${DUNGEON_LIMITS.rewardExpMax}` })
  exp?: number;

  @ApiPropertyOptional({ description: "物品清单（≤20 条）", type: [DungeonRewardItemEditDto] })
  @IsOptional()
  @IsArray({ message: "物品清单必须是数组" })
  @ArrayMaxSize(DUNGEON_LIMITS.rewardItemsMax, { message: `物品清单不能超过 ${DUNGEON_LIMITS.rewardItemsMax} 条` })
  @ValidateNested({ each: true })
  @Type(() => DungeonRewardItemEditDto)
  items?: DungeonRewardItemEditDto[];
}

/** 新建副本定义（**不用填 id**：由服务端按 `MAX(id)+1` 分配） */
export class CreateDungeonDto {
  @ApiProperty({ description: "名称（1~24 字）" })
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(DUNGEON_LIMITS.label.max, { message: `名称最长 ${DUNGEON_LIMITS.label.max} 个字` })
  label: string;

  @ApiPropertyOptional({ description: "描述（≤200 字）" })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(DUNGEON_LIMITS.description.max, { message: `描述最长 ${DUNGEON_LIMITS.description.max} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "排序值（0~9999；缺省 0）" })
  @IsOptional()
  @IsInt({ message: "排序值必须是整数" })
  @Min(DUNGEON_LIMITS.sort.min, { message: "排序值不能为负" })
  @Max(DUNGEON_LIMITS.sort.max, { message: `排序值不能超过 ${DUNGEON_LIMITS.sort.max}` })
  sort?: number;

  @ApiPropertyOptional({ description: "是否上架（缺省 true）" })
  @IsOptional()
  @IsBoolean({ message: "是否上架必须是布尔值" })
  enabled?: boolean;

  @ApiPropertyOptional({ description: "模式：solo 单人 / party 组队（缺省 solo）", enum: DUNGEON_MODE_VALUES })
  @IsOptional()
  @IsIn(DUNGEON_MODE_VALUES, { message: "模式只能是 solo / party" })
  mode?: DungeonModeValue;

  @ApiProperty({ description: "副本底图 id（maps.id，必须存在）" })
  @IsString({ message: "底图 id 必须是字符串" })
  @MinLength(1, { message: "底图 id 不能为空" })
  @MaxLength(64, { message: "底图 id 不能超过 64 字" })
  mapId: string;

  @ApiPropertyOptional({ description: "进本落点 x（空 = 底图出生点）", nullable: true })
  @IsOptional()
  @IsNumber({}, { message: "进本落点 x 必须是数字" })
  entryX?: number | null;

  @ApiPropertyOptional({ description: "进本落点 y（空 = 底图出生点）", nullable: true })
  @IsOptional()
  @IsNumber({}, { message: "进本落点 y 必须是数字" })
  entryY?: number | null;

  @ApiPropertyOptional({ description: "收场后直接传送回哪张图（非空 = 一律传回这张图；空 = 进本前那张图）" })
  @IsOptional()
  @IsString({ message: "回图 id 必须是字符串" })
  @MaxLength(64, { message: "回图 id 不能超过 64 字" })
  originMapId?: string;

  @ApiPropertyOptional({
    description: `时限毫秒（缺省 1800000 = 30 分钟；${DUNGEON_LIMITS.ttlMs.min}~${DUNGEON_LIMITS.ttlMs.max}）`,
    minimum: DUNGEON_LIMITS.ttlMs.min,
    maximum: DUNGEON_LIMITS.ttlMs.max,
  })
  @IsOptional()
  @IsInt({ message: "时限必须是整数（毫秒）" })
  @Min(DUNGEON_LIMITS.ttlMs.min, { message: `时限至少 ${DUNGEON_LIMITS.ttlMs.min} 毫秒` })
  @Max(DUNGEON_LIMITS.ttlMs.max, { message: `时限不能超过 ${DUNGEON_LIMITS.ttlMs.max} 毫秒` })
  ttlMs?: number;

  @ApiPropertyOptional({ description: "进入等级门槛（0~700，缺省 0）", minimum: 0, maximum: DUNGEON_LIMITS.minLevel.max })
  @IsOptional()
  @IsInt({ message: "等级门槛必须是整数" })
  @Min(DUNGEON_LIMITS.minLevel.min, { message: "等级门槛不能为负" })
  @Max(DUNGEON_LIMITS.minLevel.max, { message: `等级门槛不能超过 ${DUNGEON_LIMITS.minLevel.max}` })
  minLevel?: number;

  @ApiPropertyOptional({ description: "每人每日次数（0 = 不限，缺省 0）", minimum: 0, maximum: DUNGEON_LIMITS.dailyLimit.max })
  @IsOptional()
  @IsInt({ message: "每日次数必须是整数" })
  @Min(DUNGEON_LIMITS.dailyLimit.min, { message: "每日次数不能为负" })
  @Max(DUNGEON_LIMITS.dailyLimit.max, { message: `每日次数不能超过 ${DUNGEON_LIMITS.dailyLimit.max}` })
  dailyLimit?: number;

  @ApiPropertyOptional({ description: "组队本最少人数（1~100；单人本忽略）", minimum: 1, maximum: DUNGEON_LIMITS.players.max })
  @IsOptional()
  @IsInt({ message: "最少人数必须是整数" })
  @Min(DUNGEON_LIMITS.players.min, { message: "最少人数至少为 1" })
  @Max(DUNGEON_LIMITS.players.max, { message: `最少人数不能超过 ${DUNGEON_LIMITS.players.max}` })
  minPlayers?: number;

  @ApiPropertyOptional({ description: "组队本最多人数（1~100；单人本忽略）", minimum: 1, maximum: DUNGEON_LIMITS.players.max })
  @IsOptional()
  @IsInt({ message: "最多人数必须是整数" })
  @Min(DUNGEON_LIMITS.players.min, { message: "最多人数至少为 1" })
  @Max(DUNGEON_LIMITS.players.max, { message: `最多人数不能超过 ${DUNGEON_LIMITS.players.max}` })
  maxPlayers?: number;

  @ApiPropertyOptional({
    description: "通关要求（全部满足才算通关；至少 1 条、最多 4 条）",
    type: [DungeonConditionEditDto],
  })
  @IsOptional()
  @IsArray({ message: "通关要求必须是数组" })
  @ArrayMaxSize(DUNGEON_LIMITS.conditionsMax, { message: `通关要求最多 ${DUNGEON_LIMITS.conditionsMax} 条` })
  @ValidateNested({ each: true })
  @Type(() => DungeonConditionEditDto)
  clearConditions?: DungeonConditionEditDto[];

  @ApiPropertyOptional({ description: "通关奖励", type: DungeonRewardsEditDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DungeonRewardsEditDto)
  clearRewards?: DungeonRewardsEditDto;

}

/** 编辑副本定义（部分更新；传了的字段整份替换） */
export class UpdateDungeonDto {
  @ApiPropertyOptional({ description: "名称（1~24 字）" })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(DUNGEON_LIMITS.label.max, { message: `名称最长 ${DUNGEON_LIMITS.label.max} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（≤200 字）" })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(DUNGEON_LIMITS.description.max, { message: `描述最长 ${DUNGEON_LIMITS.description.max} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "排序值（0~9999）" })
  @IsOptional()
  @IsInt({ message: "排序值必须是整数" })
  @Min(DUNGEON_LIMITS.sort.min, { message: "排序值不能为负" })
  @Max(DUNGEON_LIMITS.sort.max, { message: `排序值不能超过 ${DUNGEON_LIMITS.sort.max}` })
  sort?: number;

  @ApiPropertyOptional({ description: "是否上架" })
  @IsOptional()
  @IsBoolean({ message: "是否上架必须是布尔值" })
  enabled?: boolean;

  @ApiPropertyOptional({ description: "模式：solo 单人 / party 组队", enum: DUNGEON_MODE_VALUES })
  @IsOptional()
  @IsIn(DUNGEON_MODE_VALUES, { message: "模式只能是 solo / party" })
  mode?: DungeonModeValue;

  @ApiPropertyOptional({ description: "副本底图 id（必须存在）" })
  @IsOptional()
  @IsString({ message: "底图 id 必须是字符串" })
  @MinLength(1, { message: "底图 id 不能为空" })
  @MaxLength(64, { message: "底图 id 不能超过 64 字" })
  mapId?: string;

  @ApiPropertyOptional({ description: "进本落点 x（null = 用底图出生点）", nullable: true })
  @IsOptional()
  @IsNumber({}, { message: "进本落点 x 必须是数字" })
  entryX?: number | null;

  @ApiPropertyOptional({ description: "进本落点 y（null = 用底图出生点）", nullable: true })
  @IsOptional()
  @IsNumber({}, { message: "进本落点 y 必须是数字" })
  entryY?: number | null;

  @ApiPropertyOptional({ description: "收场后直接传送回哪张图（非空 = 一律传回这张图；空 = 进本前那张图）" })
  @IsOptional()
  @IsString({ message: "回图 id 必须是字符串" })
  @MaxLength(64, { message: "回图 id 不能超过 64 字" })
  originMapId?: string;

  @ApiPropertyOptional({ description: "时限毫秒（60000~86400000）" })
  @IsOptional()
  @IsInt({ message: "时限必须是整数（毫秒）" })
  @Min(DUNGEON_LIMITS.ttlMs.min, { message: `时限至少 ${DUNGEON_LIMITS.ttlMs.min} 毫秒` })
  @Max(DUNGEON_LIMITS.ttlMs.max, { message: `时限不能超过 ${DUNGEON_LIMITS.ttlMs.max} 毫秒` })
  ttlMs?: number;

  @ApiPropertyOptional({ description: "进入等级门槛（0~700）" })
  @IsOptional()
  @IsInt({ message: "等级门槛必须是整数" })
  @Min(DUNGEON_LIMITS.minLevel.min, { message: "等级门槛不能为负" })
  @Max(DUNGEON_LIMITS.minLevel.max, { message: `等级门槛不能超过 ${DUNGEON_LIMITS.minLevel.max}` })
  minLevel?: number;

  @ApiPropertyOptional({ description: "每人每日次数（0 = 不限）" })
  @IsOptional()
  @IsInt({ message: "每日次数必须是整数" })
  @Min(DUNGEON_LIMITS.dailyLimit.min, { message: "每日次数不能为负" })
  @Max(DUNGEON_LIMITS.dailyLimit.max, { message: `每日次数不能超过 ${DUNGEON_LIMITS.dailyLimit.max}` })
  dailyLimit?: number;

  @ApiPropertyOptional({ description: "组队本最少人数" })
  @IsOptional()
  @IsInt({ message: "最少人数必须是整数" })
  @Min(DUNGEON_LIMITS.players.min, { message: "最少人数至少为 1" })
  @Max(DUNGEON_LIMITS.players.max, { message: `最少人数不能超过 ${DUNGEON_LIMITS.players.max}` })
  minPlayers?: number;

  @ApiPropertyOptional({ description: "组队本最多人数" })
  @IsOptional()
  @IsInt({ message: "最多人数必须是整数" })
  @Min(DUNGEON_LIMITS.players.min, { message: "最多人数至少为 1" })
  @Max(DUNGEON_LIMITS.players.max, { message: `最多人数不能超过 ${DUNGEON_LIMITS.players.max}` })
  maxPlayers?: number;

  @ApiPropertyOptional({ description: "通关要求（传了就整份替换）", type: [DungeonConditionEditDto] })
  @IsOptional()
  @IsArray({ message: "通关要求必须是数组" })
  @ArrayMaxSize(DUNGEON_LIMITS.conditionsMax, { message: `通关要求最多 ${DUNGEON_LIMITS.conditionsMax} 条` })
  @ValidateNested({ each: true })
  @Type(() => DungeonConditionEditDto)
  clearConditions?: DungeonConditionEditDto[];

  @ApiPropertyOptional({ description: "通关奖励（传了就整份替换）", type: DungeonRewardsEditDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DungeonRewardsEditDto)
  clearRewards?: DungeonRewardsEditDto;

}

/** 删除回执 */
export class RemoveDungeonResultDto {
  @ApiProperty({ description: "被删除的副本 id" })
  id: string;

  @ApiProperty({ description: "删掉了几行（0 = 本来就不存在）" })
  removed: number;
}

/** 把服务端规范化后的条件 / 奖励序列化成落库 JSON（供 service 用） */
export function serializeDungeonConditions(conditions: DungeonCondition[]): string {
  return JSON.stringify(conditions.map(() => ({ type: "clear_all" as const })));
}

export function serializeDungeonRewards(rewards: Partial<DungeonRewards>): string {
  return JSON.stringify({
    bindGold: Math.max(0, Math.floor(rewards.bindGold || 0)),
    exp: Math.max(0, Math.floor(rewards.exp || 0)),
    items: (rewards.items ?? []).map((item) => ({ goodId: item.goodId, count: Math.max(1, Math.floor(item.count || 0)) })),
  });
}

/** 模式中文名（错误提示与描述用） */
export function dungeonModeLabel(mode: string): string {
  return DUNGEON_MODE_LABELS[mode as DungeonModeValue] ?? mode;
}
