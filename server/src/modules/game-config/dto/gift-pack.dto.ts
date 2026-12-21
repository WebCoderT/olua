import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { GiftPackRow } from "../../../database/rows";
import { parseGiftItemsJson, serializeGiftItemsJson } from "../../../common/config-json";
import { effectiveAppearanceEffect } from "../../../common/constants/equipment-appearance";

/** 礼包 id 格式（小写字母开头，字母数字下划线，与货币道具同档） */
export const GIFT_PACK_ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
/** 名称 / 描述长度上限 */
export const GIFT_PACK_LABEL_MAX = 60;
export const GIFT_PACK_DESCRIPTION_MAX = 300;
/** 单个礼包最多装多少种物品（防止误配出几百条的礼包） */
export const GIFT_PACK_ITEMS_MAX = 60;
/** 获取方式 */
export const GIFT_PACK_MODES = ["all", "random"] as const;
export type GiftPackMode = (typeof GIFT_PACK_MODES)[number];
/** 每条物品数量上限 */
export const GIFT_PACK_ITEM_COUNT_MAX = 9999;
/** 售价上限（与物品 / 药品同档） */
export const GIFT_PACK_SELL_PRICE_MAX = 100_000_000;

/** 礼包里的一条物品（goodId 是任意系统物品 id，count 是数量） */
export class GiftPackItemDto {
  @ApiProperty({ description: "物品 id（任意系统：装备 / 药品 / 材料 / 货币道具 / 卷轴 / 卡片 …）" })
  @IsString({ message: "物品 id 必须是字符串" })
  @MinLength(1, { message: "物品 id 不能为空" })
  goodId!: string;

  @ApiProperty({ description: "数量（>= 1）", minimum: 1, maximum: GIFT_PACK_ITEM_COUNT_MAX })
  @Type(() => Number)
  @IsInt({ message: "数量必须是整数" })
  @Min(1, { message: "数量至少为 1" })
  @Max(GIFT_PACK_ITEM_COUNT_MAX, { message: `数量不能超过 ${GIFT_PACK_ITEM_COUNT_MAX}` })
  count!: number;

  @ApiPropertyOptional({ description: "随机抽取权重（>= 1；mode=all 时忽略，缺省 1）", minimum: 1, maximum: GIFT_PACK_ITEM_COUNT_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "权重必须是整数" })
  @Min(1, { message: "权重至少为 1" })
  @Max(GIFT_PACK_ITEM_COUNT_MAX, { message: `权重不能超过 ${GIFT_PACK_ITEM_COUNT_MAX}` })
  weight?: number;
}

/** 安全解析边框 effect JSON（脏数据不炸调用方） */
function parseBorderEffect(raw: string): { x: number; y: number; scale: number } | null {
  if (!raw) return null;
  try {
    return effectiveAppearanceEffect(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 解析礼包 items JSON（复用 common 纯函数；脏数据不炸调用方） */
export function parseGiftPackItems(json: string): GiftPackItemDto[] {
  return parseGiftItemsJson(json);
}

/** 序列化礼包 items JSON（只留 goodId / count 两列） */
export function serializeGiftPackItems(items: GiftPackItemDto[]): string {
  return serializeGiftItemsJson(items);
}

/** 管理端看到的一条礼包 */
export class GiftPackDto {
  @ApiProperty({ description: "礼包 id（也是背包物品 id）" })
  id: string;

  @ApiProperty({ description: "名称" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径）" })
  icon: string;

  @ApiProperty({ description: "内容清单（物品 id × 数量 × 权重）", type: [GiftPackItemDto] })
  items: GiftPackItemDto[];

  @ApiProperty({ description: "获取方式：all = 全发；random = 按权重随机抽 randomCount 种" })
  mode: string;

  @ApiProperty({ description: "随机抽取种数（mode=random 时有效）" })
  randomCount: number;

  @ApiProperty({ description: "动态边框 key（空串 = 无边框）" })
  borderKey: string;

  @ApiProperty({ description: "动态边框显示效果（{x,y,scale}；空对象 = 默认适配）" })
  borderEffect: { x: number; y: number; scale: number } | null;

  @ApiProperty({ description: "最大叠加数量" })
  maxStack: number;

  @ApiProperty({ description: "售卖价（0 = 不可出售）" })
  sellPrice: number;

  @ApiProperty({ description: "掉落时强制绑定" })
  bindOnDrop: boolean;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: GiftPackRow): GiftPackDto {
    const dto = new GiftPackDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.items = parseGiftPackItems(row.items);
    dto.mode = row.mode;
    dto.randomCount = row.random_count;
    dto.borderKey = row.border_key;
    dto.borderEffect = parseBorderEffect(row.border_effect);
    dto.maxStack = row.max_stack;
    dto.sellPrice = row.sell_price;
    dto.bindOnDrop = row.bind_on_drop === 1;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 礼包列表查询入参 */
export class GiftPackQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 礼包分页结果 */
export class GiftPackPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的礼包", type: [GiftPackDto] })
  list: GiftPackDto[];
}

/** 新建礼包 */
export class CreateGiftPackDto {
  @ApiProperty({ description: "礼包 id（小写字母开头，字母数字下划线）", maxLength: 64 })
  @IsString({ message: "id 必须是字符串" })
  @Matches(GIFT_PACK_ID_PATTERN, { message: "id 只能用小写字母、数字与下划线，且以字母开头" })
  id!: string;

  @ApiProperty({ description: "名称", maxLength: GIFT_PACK_LABEL_MAX })
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(GIFT_PACK_LABEL_MAX, { message: `名称最长 ${GIFT_PACK_LABEL_MAX} 个字` })
  label!: string;

  @ApiPropertyOptional({ description: "描述", maxLength: GIFT_PACK_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(GIFT_PACK_DESCRIPTION_MAX, { message: `描述最长 ${GIFT_PACK_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiProperty({ description: "内容清单（物品 id × 数量）", type: [GiftPackItemDto] })
  @IsArray({ message: "内容清单必须是数组" })
  @ArrayMaxSize(GIFT_PACK_ITEMS_MAX, { message: `一个礼包最多 ${GIFT_PACK_ITEMS_MAX} 种物品` })
  @ValidateNested({ each: true })
  @Type(() => GiftPackItemDto)
  items!: GiftPackItemDto[];

  @ApiPropertyOptional({ description: "获取方式：all = 全发（缺省）；random = 按权重随机抽 randomCount 种整条发" })
  @IsOptional()
  @IsIn([...GIFT_PACK_MODES], { message: "获取方式只能是 all 或 random" })
  mode?: GiftPackMode;

  @ApiPropertyOptional({ description: "随机抽取种数（mode=random 时必填，且 ≤ 清单条数）", minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "随机种数必须是整数" })
  @Min(0, { message: "随机种数不能为负" })
  randomCount?: number;

  @ApiPropertyOptional({ description: "动态边框 key（形如 border-30123；空串 = 无边框）", maxLength: 32 })
  @IsOptional()
  @IsString({ message: "边框 key 必须是字符串" })
  @MaxLength(32, { message: "边框 key 最长 32 个字符" })
  borderKey?: string;

  @ApiPropertyOptional({ description: "边框显示效果（{x,y,scale}；不传 = 默认适配）" })
  @IsOptional()
  borderEffect?: { x: number; y: number; scale: number };

  @ApiPropertyOptional({ description: "最大叠加数量（缺省 99）", minimum: 1, maximum: GIFT_PACK_ITEM_COUNT_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  @Max(GIFT_PACK_ITEM_COUNT_MAX, { message: `叠加上限不能超过 ${GIFT_PACK_ITEM_COUNT_MAX}` })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（0 = 不可出售；缺省 0）", minimum: 0, maximum: GIFT_PACK_SELL_PRICE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(GIFT_PACK_SELL_PRICE_MAX, { message: `售卖价不能超过 ${GIFT_PACK_SELL_PRICE_MAX}` })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;
}

/** 编辑礼包（部分更新；id 不可改） */
export class UpdateGiftPackDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: GIFT_PACK_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(GIFT_PACK_LABEL_MAX, { message: `名称最长 ${GIFT_PACK_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: GIFT_PACK_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(GIFT_PACK_DESCRIPTION_MAX, { message: `描述最长 ${GIFT_PACK_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（不传则不改）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiPropertyOptional({ description: "内容清单（不传则不改）", type: [GiftPackItemDto] })
  @IsOptional()
  @IsArray({ message: "内容清单必须是数组" })
  @ArrayMaxSize(GIFT_PACK_ITEMS_MAX, { message: `一个礼包最多 ${GIFT_PACK_ITEMS_MAX} 种物品` })
  @ValidateNested({ each: true })
  @Type(() => GiftPackItemDto)
  items?: GiftPackItemDto[];

  @ApiPropertyOptional({ description: "获取方式：all = 全发（不传则不改）；random = 按权重随机抽 randomCount 种整条发" })
  @IsOptional()
  @IsIn([...GIFT_PACK_MODES], { message: "获取方式只能是 all 或 random" })
  mode?: GiftPackMode;

  @ApiPropertyOptional({ description: "随机抽取种数（mode=random 时必填，且 ≤ 清单条数）", minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "随机种数必须是整数" })
  @Min(0, { message: "随机种数不能为负" })
  randomCount?: number;

  @ApiPropertyOptional({ description: "动态边框 key（形如 border-30123；空串 = 无边框）", maxLength: 32 })
  @IsOptional()
  @IsString({ message: "边框 key 必须是字符串" })
  @MaxLength(32, { message: "边框 key 最长 32 个字符" })
  borderKey?: string;

  @ApiPropertyOptional({ description: "边框显示效果（{x,y,scale}；不传 = 默认适配）" })
  @IsOptional()
  borderEffect?: { x: number; y: number; scale: number };

  @ApiPropertyOptional({ description: "最大叠加数量（不传则不改）", minimum: 1, maximum: GIFT_PACK_ITEM_COUNT_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  @Max(GIFT_PACK_ITEM_COUNT_MAX, { message: `叠加上限不能超过 ${GIFT_PACK_ITEM_COUNT_MAX}` })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（不传则不改）", minimum: 0, maximum: GIFT_PACK_SELL_PRICE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(GIFT_PACK_SELL_PRICE_MAX, { message: `售卖价不能超过 ${GIFT_PACK_SELL_PRICE_MAX}` })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;
}

/** 删除礼包的结果 */
export class RemoveGiftPackResultDto {
  @ApiProperty({ description: "被删除的礼包 id" })
  id: string;

  @ApiProperty({ description: "实际删除的行数" })
  removed: number;
}
