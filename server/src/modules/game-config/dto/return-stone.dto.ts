import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  RETURN_STONE_DESCRIPTION_MAX,
  RETURN_STONE_LABEL_MAX,
  RETURN_STONE_SELL_PRICE_MAX,
  RETURN_STONE_STACK_DEFAULT,
  RETURN_STONE_STACK_MAX,
  RETURN_STONE_TARGET_MAP_ID_MAX,
} from "../../../common/constants/return-stones";
import { ReturnStoneRow } from "../../../database/rows";

/** 管理端看到的一颗回城石 */
export class ReturnStoneDto {
  @ApiProperty({ description: "物品 id（如 return_stone_0；背包按它引用）" })
  id: string;

  @ApiProperty({ description: "名称（如「回城石·青溪村」）" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径；空串 = 不显示图标）" })
  icon: string;

  @ApiProperty({
    description:
      "目标安全地图 id（`maps.id`）。使用后落到该图的**复活点** —— 落点不单独配，运营在地图页点复活点即可",
  })
  targetMapId: string;

  @ApiProperty({ description: "最大叠加数量（上限 9999）" })
  maxStack: number;

  @ApiProperty({ description: "售卖价（0 = 不可出售）" })
  sellPrice: number;

  @ApiProperty({ description: "掉落时强制绑定（#789）：true = 掉出来就绑定角色、不可交易" })
  @IsBoolean()
  bindOnDrop: boolean;

  @ApiProperty({ description: "获取时播报：true = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息" })
  @IsBoolean()
  broadcastOnGain: boolean;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: ReturnStoneRow): ReturnStoneDto {
    const dto = new ReturnStoneDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.targetMapId = row.target_map_id;
    dto.maxStack = row.max_stack;
    dto.sellPrice = row.sell_price;
    dto.bindOnDrop = row.bind_on_drop === 1;
    dto.broadcastOnGain = row.broadcast_on_gain === 1;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 回城石列表查询入参 */
export class ReturnStoneQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 描述 / 目标图 id" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "只看回某一张图的石头（目标地图 id）" })
  @IsOptional()
  @IsString({ message: "目标地图 id 必须是字符串" })
  @MaxLength(RETURN_STONE_TARGET_MAP_ID_MAX, { message: "目标地图 id 过长" })
  targetMapId?: string;
}

/** 回城石分页结果 */
export class ReturnStonePageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的回城石", type: [ReturnStoneDto] })
  list: ReturnStoneDto[];
}

/**
 * 新建回城石
 *
 * **只填目标图就能建**：`id` / 名称 / 描述都可省 —— 由 `returnStoneDraftOf`
 * 名按目标图派生（「回城石·图名」）；id 由服务端分配 UUID。
 * 同一张图建第二颗会撞 id（409）：想一图多颗（比如「回城石·主城（绑）」）就自己填 id。
 */
export class CreateReturnStoneDto {
  @ApiPropertyOptional({
    description: "回城石 id（UUID，由服务端分配；入参里的 id 会被忽略）",
    maxLength: 64,
  })
  @ApiProperty({ description: "目标安全地图 id（必须是 maps 里 type = 0 的图）", example: "0" })
  @IsString({ message: "目标地图 id 必须是字符串" })
  @MinLength(1, { message: "目标地图 id 不能为空" })
  @MaxLength(RETURN_STONE_TARGET_MAP_ID_MAX, { message: "目标地图 id 过长" })
  targetMapId: string;

  @ApiPropertyOptional({ description: "名称（缺省按目标图派生「回城石·图名」）", maxLength: RETURN_STONE_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(RETURN_STONE_LABEL_MAX, { message: `名称最长 ${RETURN_STONE_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（缺省按目标图生成）", maxLength: RETURN_STONE_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(RETURN_STONE_DESCRIPTION_MAX, { message: `描述最长 ${RETURN_STONE_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({
    description: "图标资源路径（resources 相对路径；留空 = 不显示图标）",
    maxLength: 200,
  })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiPropertyOptional({
    description: `最大叠加数量（缺省 ${RETURN_STONE_STACK_DEFAULT}，上限 ${RETURN_STONE_STACK_MAX}）`,
    minimum: 1,
    maximum: RETURN_STONE_STACK_MAX,
  })
  @IsOptional()
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  @Max(RETURN_STONE_STACK_MAX, { message: `叠加上限不能超过 ${RETURN_STONE_STACK_MAX}` })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（0 = 不可出售；缺省 0）", minimum: 0, maximum: RETURN_STONE_SELL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(RETURN_STONE_SELL_PRICE_MAX, { message: `售卖价不能超过 ${RETURN_STONE_SELL_PRICE_MAX}` })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（#789；缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;
}

/**
 * 编辑回城石（部分更新）
 *
 * **`id` 不可改**（路径参数就是主键）：改 id 等于换一件物品，玩家背包里的旧 id
 * 会全变成认不出的格子。`targetMapId` 可改且**立刻生效**（使用结算读库）——
 * 把一颗石头从「回新手村」改成「回主城」，下一次使用就按新目标走。
 */
export class UpdateReturnStoneDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: RETURN_STONE_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(RETURN_STONE_LABEL_MAX, { message: `名称最长 ${RETURN_STONE_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: RETURN_STONE_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(RETURN_STONE_DESCRIPTION_MAX, { message: `描述最长 ${RETURN_STONE_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（不传则不改）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiPropertyOptional({ description: "目标安全地图 id（不传则不改；必须是 type = 0 的图）" })
  @IsOptional()
  @IsString({ message: "目标地图 id 必须是字符串" })
  @MinLength(1, { message: "目标地图 id 不能为空" })
  @MaxLength(RETURN_STONE_TARGET_MAP_ID_MAX, { message: "目标地图 id 过长" })
  targetMapId?: string;

  @ApiPropertyOptional({
    description: "最大叠加数量（不传则不改）",
    minimum: 1,
    maximum: RETURN_STONE_STACK_MAX,
  })
  @IsOptional()
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  @Max(RETURN_STONE_STACK_MAX, { message: `叠加上限不能超过 ${RETURN_STONE_STACK_MAX}` })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（不传则不改）", minimum: 0, maximum: RETURN_STONE_SELL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(RETURN_STONE_SELL_PRICE_MAX, { message: `售卖价不能超过 ${RETURN_STONE_SELL_PRICE_MAX}` })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（#789；不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;
}

/** 删除回城石的结果（删掉了几行；不碰玩家存档） */
export class RemoveReturnStoneResultDto {
  @ApiProperty({ description: "被删除的回城石 id" })
  id: string;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}
