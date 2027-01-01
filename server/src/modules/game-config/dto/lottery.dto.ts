import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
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
  LOTTERY_COST_MAX,
  LOTTERY_DAILY_LIMIT_MAX,
  LOTTERY_ITEM_COUNT_MAX,
  LOTTERY_ITEMS_PER_POOL_MAX,
  LOTTERY_NAME_MAX,
  LOTTERY_WEIGHT_MAX,
} from "../../../common/constants/lottery";
import { LotteryItemRow, LotteryPoolRow } from "../../../database/rows";

/** 管理端看到的一条奖池（**不含物品清单** —— 物品走详情 / 整份替换接口） */
export class LotteryPoolDto {
  @ApiProperty({ description: "奖池 id（服务端分配，新建时不用传）" })
  id: string;

  @ApiProperty({ description: "奖池名" })
  name: string;

  @ApiProperty({ description: "关联的客户端活动固定 key（空 = 不挂活动）" })
  activityKey: string;

  @ApiProperty({ description: "每抽消耗（绑定元宝）" })
  costBindGold: number;

  @ApiProperty({ description: "每角色每日限抽次数（0 = 不限）" })
  dailyLimit: number;

  @ApiProperty({ description: "是否启用（停用后玩家侧不可见）" })
  enabled: boolean;

  @ApiProperty({ description: "玩家侧展示顺序（小在前）" })
  sortOrder: number;

  @ApiProperty({ description: "物品数" })
  itemCount: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: LotteryPoolRow, itemCount: number): LotteryPoolDto {
    const dto = new LotteryPoolDto();
    dto.id = row.id;
    dto.name = row.name;
    dto.activityKey = row.activity_key ?? "";
    dto.costBindGold = row.cost_bind_gold;
    dto.dailyLimit = row.daily_limit;
    dto.enabled = row.enabled === 1;
    dto.sortOrder = row.sort_order;
    dto.itemCount = itemCount;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 管理端看到的一条奖池物品（带服务端算好的概率展示值） */
export class LotteryItemDto {
  @ApiProperty({ description: "物品 id" })
  goodId: string;

  @ApiProperty({ description: "权重" })
  weight: number;

  @ApiProperty({ description: "抽中一次发几件" })
  count: number;

  @ApiProperty({ description: "是不是该池的大奖（每池最多一个）" })
  isGrand: boolean;

  @ApiProperty({ description: "概率（百分比，两位小数；weight / 池内 Σweight）" })
  chancePct: number;

  static from(row: LotteryItemRow, chancePct: number): LotteryItemDto {
    const dto = new LotteryItemDto();
    dto.goodId = row.good_id;
    dto.weight = row.weight;
    dto.count = row.count;
    dto.isGrand = row.is_grand === 1;
    dto.chancePct = chancePct;
    return dto;
  }
}

/** 奖池分页结果 */
export class LotteryPoolPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的奖池（不含物品清单，物品走详情接口）", type: [LotteryPoolDto] })
  list: LotteryPoolDto[];

  @ApiProperty({ description: "全部奖池中当前启用数（不受分页 / 关键字影响；创建 / 改启用时上限 5）" })
  enabledCount: number;
}

/** 管理端看到的奖池详情（池 + 物品清单） */
export class LotteryPoolDetailDto extends LotteryPoolDto {
  @ApiProperty({ description: "物品清单（按展示顺序；`sortOrder` 由数组下标决定）", type: [LotteryItemDto] })
  items: LotteryItemDto[];

  static fromRow(row: LotteryPoolRow, itemCount: number, items: LotteryItemDto[]): LotteryPoolDetailDto {
    const dto = LotteryPoolDto.from(row, itemCount) as LotteryPoolDetailDto;
    dto.items = items;
    return dto;
  }
}


/** 奖池列表查询入参 */
export class LotteryPoolQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 奖池物品入参（新建 / 整份替换共用） */
export class LotteryItemInputDto {
  @ApiProperty({ description: "物品 id（已有物品；装备可配基础件，抽奖结算时抽变体）", maxLength: 64 })
  @IsString({ message: "物品 id 必须是字符串" })
  @MinLength(1, { message: "物品 id 不能为空" })
  @MaxLength(64, { message: "物品 id 最长 64 个字符" })
  goodId: string;

  @ApiProperty({ description: "权重（概率 = weight / 池内 Σweight）", minimum: 1, maximum: LOTTERY_WEIGHT_MAX })
  @IsInt({ message: "权重必须是整数" })
  @Min(1, { message: "权重至少为 1" })
  @Max(LOTTERY_WEIGHT_MAX, { message: `权重不能超过 ${LOTTERY_WEIGHT_MAX}` })
  weight: number;

  @ApiProperty({ description: "抽中一次发几件", minimum: 1, maximum: LOTTERY_ITEM_COUNT_MAX })
  @IsInt({ message: "数量必须是整数" })
  @Min(1, { message: "数量至少为 1" })
  @Max(LOTTERY_ITEM_COUNT_MAX, { message: `数量不能超过 ${LOTTERY_ITEM_COUNT_MAX}` })
  count: number;

  @ApiPropertyOptional({ description: "是否设为该池大奖（每池最多一条；缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "大奖标记必须是布尔值" })
  isGrand?: boolean;
}

/** 新建奖池（id / 物品数由服务端管，运营不填 id） */
export class CreateLotteryPoolDto {
  @ApiProperty({ description: "奖池名", minLength: 1, maxLength: LOTTERY_NAME_MAX })
  @IsString({ message: "奖池名必须是字符串" })
  @MinLength(1, { message: "奖池名不能为空" })
  @MaxLength(LOTTERY_NAME_MAX, { message: `奖池名最长 ${LOTTERY_NAME_MAX} 个字` })
  name: string;

  @ApiPropertyOptional({ description: "关联的客户端活动固定 key（空 = 不挂活动；必须已在活动管理里配好）" })
  @IsOptional()
  @IsString({ message: "活动 key 必须是字符串" })
  @MaxLength(64, { message: "活动 key 最长 64 个字符" })
  activityKey?: string;

  @ApiProperty({ description: "每抽消耗（绑定元宝）", minimum: 1, maximum: LOTTERY_COST_MAX, example: 100 })
  @IsInt({ message: "每抽消耗必须是整数" })
  @Min(1, { message: "每抽消耗必须大于 0" })
  @Max(LOTTERY_COST_MAX, { message: `每抽消耗不能超过 ${LOTTERY_COST_MAX}` })
  costBindGold: number;

  @ApiPropertyOptional({ description: "每角色每日限抽次数（0 = 不限；缺省 0）", minimum: 0, maximum: LOTTERY_DAILY_LIMIT_MAX })
  @IsOptional()
  @IsInt({ message: "每日限抽必须是整数" })
  @Min(0, { message: "每日限抽不能为负" })
  @Max(LOTTERY_DAILY_LIMIT_MAX, { message: `每日限抽不能超过 ${LOTTERY_DAILY_LIMIT_MAX}` })
  dailyLimit?: number;

  @ApiPropertyOptional({ description: "是否启用（缺省 true）" })
  @IsOptional()
  @IsBoolean({ message: "启用开关必须是布尔值" })
  enabled?: boolean;

  @ApiPropertyOptional({ description: "玩家侧展示顺序（缺省排在最后）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "展示顺序必须是整数" })
  @Min(0, { message: "展示顺序不能为负" })
  sortOrder?: number;

  @ApiPropertyOptional({
    description: `物品清单（可空 = 建一个还没配奖品的池；最多 ${LOTTERY_ITEMS_PER_POOL_MAX} 条，goodId 不得重复）`,
    type: [LotteryItemInputDto],
  })
  @IsOptional()
  @IsArray({ message: "物品清单必须是数组" })
  @ArrayMaxSize(LOTTERY_ITEMS_PER_POOL_MAX, { message: `物品清单最多 ${LOTTERY_ITEMS_PER_POOL_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => LotteryItemInputDto)
  items?: LotteryItemInputDto[];
}

/** 编辑奖池（部分更新；id 不可改） */
export class UpdateLotteryPoolDto {
  @ApiPropertyOptional({ description: "奖池名（不传则不改）", minLength: 1, maxLength: LOTTERY_NAME_MAX })
  @IsOptional()
  @IsString({ message: "奖池名必须是字符串" })
  @MinLength(1, { message: "奖池名不能为空" })
  @MaxLength(LOTTERY_NAME_MAX, { message: `奖池名最长 ${LOTTERY_NAME_MAX} 个字` })
  name?: string;

  @ApiPropertyOptional({ description: "关联的客户端活动固定 key（空 = 不挂活动；不传则不改；必须已在活动管理里配好）" })
  @IsOptional()
  @IsString({ message: "活动 key 必须是字符串" })
  @MaxLength(64, { message: "活动 key 最长 64 个字符" })
  activityKey?: string;

  @ApiPropertyOptional({
    description: "每抽消耗（绑定元宝；改完立刻生效，下一次抽奖按新值算）",
    minimum: 1,
    maximum: LOTTERY_COST_MAX,
  })
  @IsOptional()
  @IsInt({ message: "每抽消耗必须是整数" })
  @Min(1, { message: "每抽消耗必须大于 0" })
  @Max(LOTTERY_COST_MAX, { message: `每抽消耗不能超过 ${LOTTERY_COST_MAX}` })
  costBindGold?: number;

  @ApiPropertyOptional({ description: "每角色每日限抽次数（0 = 不限；不传则不改）", minimum: 0, maximum: LOTTERY_DAILY_LIMIT_MAX })
  @IsOptional()
  @IsInt({ message: "每日限抽必须是整数" })
  @Min(0, { message: "每日限抽不能为负" })
  @Max(LOTTERY_DAILY_LIMIT_MAX, { message: `每日限抽不能超过 ${LOTTERY_DAILY_LIMIT_MAX}` })
  dailyLimit?: number;

  @ApiPropertyOptional({ description: "是否启用（不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "启用开关必须是布尔值" })
  enabled?: boolean;

  @ApiPropertyOptional({ description: "玩家侧展示顺序（不传则不改）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "展示顺序必须是整数" })
  @Min(0, { message: "展示顺序不能为负" })
  sortOrder?: number;
}

/** 奖池物品整份替换（全对才落库：goodId 必须真实存在、不得重复） */
export class SaveLotteryItemsDto {
  @ApiProperty({
    description: `物品清单整份替换（空数组 = 清空该池奖品；最多 ${LOTTERY_ITEMS_PER_POOL_MAX} 条）`,
    type: [LotteryItemInputDto],
  })
  @IsArray({ message: "物品清单必须是数组" })
  @ArrayMaxSize(LOTTERY_ITEMS_PER_POOL_MAX, { message: `物品清单最多 ${LOTTERY_ITEMS_PER_POOL_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => LotteryItemInputDto)
  items: LotteryItemInputDto[];
}

/** 删除奖池的结果 */
export class RemoveLotteryPoolResultDto {
  @ApiProperty({ description: "被删除的奖池 id" })
  id: string;

  @ApiProperty({ description: "实际删除的池行数（正常为 1）" })
  removed: number;

  @ApiProperty({ description: "连带删除的物品行数" })
  removedItems: number;
}
