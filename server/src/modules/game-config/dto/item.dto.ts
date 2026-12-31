import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { ItemRow } from "../../../database/rows";
import { GOOD_TYPE_VALUES } from "../../../common/constants/game-config";

/** 名称 / 描述长度上限（与称号 / 军衔 / 药品同一档） */
export const ITEM_LABEL_MAX = 20;
export const ITEM_DESCRIPTION_MAX = 200;

/** 防御性上限 */
export const ITEM_MAX_STACK_MAX = 9_999;
export const ITEM_SELL_PRICE_MAX = 100_000_000;

/** 动态边框 key 长度上限（与礼包一致） */
export const ITEM_BORDER_KEY_MAX = 32;

/** 管理端看到的一条物品配置 */
export class ItemDto {
  @ApiProperty({ description: "物品 id（如 material_hide；被掉落表与脚本引用，删除前请确认不再使用）" })
  id: string;

  @ApiProperty({ description: "物品大类（GOOD_TYPE 的枚举值，如 material；结构字段不开放编辑）" })
  type: string;

  @ApiProperty({ description: "名称" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径，如 item/2010210）" })
  icon: string;

  @ApiProperty({ description: "等级需求（暂不开放编辑）" })
  level: number;

  @ApiProperty({ description: "售卖价（0 = 不可售卖；商城售价归商城定价管理，不在这里）" })
  sellPrice: number;

  @ApiProperty({ description: "最大叠加数量" })
  maxStack: number;

  @ApiProperty({ description: "掉落时强制绑定（#789）：true = 掉出来就绑定角色、不可交易" })
  @IsBoolean()
  bindOnDrop: boolean;

  @ApiProperty({ description: "获取时播报：true = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息" })
  @IsBoolean()
  broadcastOnGain: boolean;

  @ApiProperty({ description: "动态边框 key（#2358，形如 border-30123；空串 = 无边框，与礼包同口径）" })
  borderKey: string;

  @ApiProperty({ description: "动态边框显示效果（由快照按 borderKey 取边框清单自己的配置；空 = 无边框或清单没有该项）" })
  borderEffect: { x: number; y: number; scale: number } | null;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: ItemRow): ItemDto {
    const dto = new ItemDto();
    dto.id = row.id;
    dto.type = row.type;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.level = row.level;
    dto.sellPrice = row.sell_price;
    dto.maxStack = row.max_stack;
    dto.bindOnDrop = row.bind_on_drop === 1;
    dto.broadcastOnGain = row.broadcast_on_gain === 1;
    dto.borderKey = row.border_key ?? "";
    // 物品只存 borderKey，效果由快照按 key 取边框清单自己的配置下发（见 ClientConfigService.itemDtos）
    dto.borderEffect = null;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 物品列表查询入参 */
export class ItemQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({
    description: "按物品大类筛（取值：" + GOOD_TYPE_VALUES.join(" / ") + "；枚举清单派生自客户端配置，不落 schema 以免枚举字面量进两端生成物）",
  })
  @IsOptional()
  @IsString({ message: "物品大类必须是字符串" })
  @IsIn(GOOD_TYPE_VALUES, { message: "物品大类取值不合法" })
  type?: string;
}

/** 物品分页结果 */
export class ItemPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的物品配置", type: [ItemDto] })
  list: ItemDto[];
}

/**
 * 编辑物品入参（**部分更新**）
 *
 * `type` / `level` 不开放编辑（大类与等级属客户端结构约定）；
 * 新建 / 删除走 `CreateItemDto` / `DELETE /admin/items/:id`。
 */
export class UpdateItemDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: ITEM_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(ITEM_LABEL_MAX, { message: `名称最长 ${ITEM_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: ITEM_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(ITEM_DESCRIPTION_MAX, { message: `描述最长 ${ITEM_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({
    description:
      "图标（resources 相对路径，如 item/2010210；空串 = 不显示图标）。" +
      "**这是少数允许下发的资源路径** —— 药品 / 材料的图标与 id 之间没有可推导的约定" +
      "（地图 / 特效能按 id 拼路径，这两个拼不出来），只能存表",
    maxLength: 200,
  })
  @IsOptional()
  @IsString({ message: "图标必须是字符串" })
  @MaxLength(200, { message: "图标路径不能超过 200 字" })
  icon?: string;

  @ApiPropertyOptional({
    description: "售卖价（不传则不改；0 = 不可售卖。**商城售价不在这里** —— 唯一写入口归商城定价管理）",
    minimum: 0,
    maximum: ITEM_SELL_PRICE_MAX,
  })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(ITEM_SELL_PRICE_MAX, { message: "售卖价超出防御性上限" })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "最大叠加数量（不传则不改）", minimum: 1, maximum: ITEM_MAX_STACK_MAX })
  @IsOptional()
  @IsInt({ message: "堆叠上限必须是整数" })
  @Min(1, { message: "堆叠上限至少为 1" })
  @Max(ITEM_MAX_STACK_MAX, { message: "堆叠上限超出防御性上限" })
  maxStack?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（#789；不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;

  @ApiPropertyOptional({
    description: "动态边框 key（#2358，形如 border-30123；空串 = 无边框）。只引用 key，显示效果取边框清单里该 key 自己的配置",
    maxLength: ITEM_BORDER_KEY_MAX,
  })
  @IsOptional()
  @IsString({ message: "边框 key 必须是字符串" })
  @MaxLength(ITEM_BORDER_KEY_MAX, { message: `边框 key 最长 ${ITEM_BORDER_KEY_MAX} 个字符` })
  borderKey?: string;
}

/** 物品表只收 MATERIAL / OTHER 大类（装备与药品字段形态不同，各有自己的表与页面） */
export const ITEM_CREATABLE_TYPES = ["material", "other"] as const;

/** 新建物品的 id 形状：小写字母 / 数字开头，字母数字下划线（与物品表既有 id 同风格） */
export const ITEM_ID_PATTERN = /^[a-z0-9][a-z0-9_]{1,63}$/;

/** 新建物品入参（#2352：id / 大类 / 等级由运营填，文案与数值可省给默认值） */
export class CreateItemDto {
  @ApiProperty({ description: "物品大类：material（材料）/ other（其他）" })
  @IsString({ message: "物品大类必须是字符串" })
  @IsIn(ITEM_CREATABLE_TYPES, { message: "物品大类取值不合法（只收 material / other）" })
  type!: string;

  @ApiProperty({ description: "名称", maxLength: ITEM_LABEL_MAX })
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(ITEM_LABEL_MAX, { message: `名称最长 ${ITEM_LABEL_MAX} 个字` })
  label!: string;

  @ApiPropertyOptional({ description: "描述（缺省空串）", maxLength: ITEM_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(ITEM_DESCRIPTION_MAX, { message: `描述最长 ${ITEM_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({
    description: "图标资源路径（resources 相对路径，如 item/2010210；缺省空串 = 不显示图标）",
    maxLength: 200,
  })
  @IsOptional()
  @IsString({ message: "图标必须是字符串" })
  @MaxLength(200, { message: "图标路径不能超过 200 字" })
  icon?: string;

  @ApiPropertyOptional({ description: "等级需求（缺省 0；不开放编辑的字段，仅在新建时给初值）", minimum: 0, maximum: 10_000 })
  @IsOptional()
  @IsInt({ message: "等级必须是整数" })
  @Min(0, { message: "等级不能为负" })
  @Max(10_000, { message: "等级超出防御性上限" })
  level?: number;

  @ApiPropertyOptional({ description: "售卖价（0 = 不可售卖；缺省 0。商城售价归商城定价管理）", minimum: 0, maximum: ITEM_SELL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(ITEM_SELL_PRICE_MAX, { message: "售卖价超出防御性上限" })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "最大叠加数量（缺省 99）", minimum: 1, maximum: ITEM_MAX_STACK_MAX })
  @IsOptional()
  @IsInt({ message: "堆叠上限必须是整数" })
  @Min(1, { message: "堆叠上限至少为 1" })
  @Max(ITEM_MAX_STACK_MAX, { message: "堆叠上限超出防御性上限" })
  maxStack?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（#789；缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;

  @ApiPropertyOptional({
    description: "动态边框 key（#2358，形如 border-30123；缺省空串 = 无边框）。只引用 key，显示效果取边框清单里该 key 自己的配置",
    maxLength: ITEM_BORDER_KEY_MAX,
  })
  @IsOptional()
  @IsString({ message: "边框 key 必须是字符串" })
  @MaxLength(ITEM_BORDER_KEY_MAX, { message: `边框 key 最长 ${ITEM_BORDER_KEY_MAX} 个字符` })
  borderKey?: string;
}

/** 删除物品的响应 */
export class RemoveItemResultDto {
  @ApiProperty({ description: "被删除的物品 id" })
  id!: string;

  @ApiProperty({ description: "实际删除的行数（恒 1）" })
  removed!: number;
}
