import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsNumber, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { TeleportRow } from "../../../database/rows";

/** 名字长度上限（与 NPC / 刷怪区名称同一档） */
export const TELEPORT_LABEL_MAX = 50;

/**
 * 动画帧文件格式（#1439）：客户端特效图集路径，相对 resources、去扩展名，
 * 如 `effect/light/light-1`。只校验形状（`effect/` 前缀 + 无 `..` 逃逸），
 * **不校验素材存在** —— 与装备背景 key 同口径：填错的 key 客户端跳过不播。
 */
export const TELEPORT_EFFECT_PATTERN = /^effect\/[\w@][\w@/-]*$/;
export const TELEPORT_EFFECT_MAX = 120;

/** 列表排序可选字段（`sort` 取值域；文档里自动列出） */
export const TELEPORT_SORT_FIELDS = ["id", "label", "mapId", "toMapId", "updatedAt"] as const;

/** 管理端看到的一条传送点 */
export class TeleportDto {
  @ApiProperty({ description: "传送点 id（自增主键）" })
  id: number;

  @ApiProperty({ description: "所在图的 mapId" })
  mapId: string;

  @ApiProperty({ description: "名字（运营文案，如「前往东海湾」）" })
  label: string;

  @ApiProperty({ description: "传送点世界坐标 x（原点左上、y 轴向上，与地图页画布同一口径）" })
  x: number;

  @ApiProperty({ description: "传送点世界坐标 y" })
  y: number;

  @ApiProperty({ description: "目标图的 mapId" })
  toMapId: string;

  @ApiProperty({ description: "落点世界坐标 x" })
  toX: number;

  @ApiProperty({ description: "落点世界坐标 y" })
  toY: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  @ApiProperty({
    description:
      "动画帧文件：客户端特效图集路径（相对 resources、去扩展名，如 `effect/light/light-1`），空串 = 不播。可选清单见 GET /admin/teleports/animations",
  })
  effect: string;

  static from(row: TeleportRow): TeleportDto {
    const dto = new TeleportDto();
    dto.id = row.id;
    dto.mapId = row.map_id;
    dto.label = row.label;
    dto.x = row.x;
    dto.y = row.y;
    dto.toMapId = row.to_map_id;
    dto.toX = row.to_x;
    dto.toY = row.to_y;
    dto.updatedAt = row.updated_at;
    dto.effect = row.effect;
    return dto;
  }
}

/** 传送点列表查询入参 */
export class TeleportQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配名字" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "只看某张图的传送点（按所在图筛）" })
  @IsOptional()
  @IsString({ message: "所在图必须是字符串" })
  mapId?: string;
}

/** 传送点分页结果 */
export class TeleportPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的传送点", type: [TeleportDto] })
  list: TeleportDto[];
}

/**
 * 新建传送点
 *
 * 所在图 / 目标图都必须是 `maps` 表里存在的行（不存在 → 404 `50032`，
 * 与地图详情同一个业务码口径）。**不做坐标越界判定** —— 传送点是表演配置，
 * 坐标口径与玩家踩点判定一起归地图模块（后续接）。
 */
export class CreateTeleportDto {
  @ApiProperty({ description: "所在图的 mapId" })
  @IsString({ message: "所在图必须是字符串" })
  @MinLength(1, { message: "所在图不能为空" })
  @MaxLength(64, { message: "所在图最长 64 个字符" })
  mapId: string;

  @ApiProperty({ description: "名字（如「前往东海湾」）", maxLength: TELEPORT_LABEL_MAX })
  @IsString({ message: "名字必须是字符串" })
  @MinLength(1, { message: "名字不能为空" })
  @MaxLength(TELEPORT_LABEL_MAX, { message: `名字最长 ${TELEPORT_LABEL_MAX} 个字` })
  label: string;

  @ApiProperty({ description: "传送点世界坐标 x" })
  @IsNumber({}, { message: "坐标 x 必须是数字" })
  x: number;

  @ApiProperty({ description: "传送点世界坐标 y" })
  @IsNumber({}, { message: "坐标 y 必须是数字" })
  y: number;

  @ApiProperty({ description: "目标图的 mapId" })
  @IsString({ message: "目标图必须是字符串" })
  @MinLength(1, { message: "目标图不能为空" })
  @MaxLength(64, { message: "目标图最长 64 个字符" })
  toMapId: string;

  @ApiProperty({ description: "落点世界坐标 x" })
  @IsNumber({}, { message: "落点 x 必须是数字" })
  toX: number;

  @ApiProperty({ description: "落点世界坐标 y" })
  @IsNumber({}, { message: "落点 y 必须是数字" })
  toY: number;

  @ApiPropertyOptional({
    description:
      "动画帧文件：客户端特效图集路径（如 `effect/light/light-1`），不传或空串 = 不播。可选清单见 GET /admin/teleports/animations",
    maxLength: TELEPORT_EFFECT_MAX,
  })
  @IsOptional()
  @IsString({ message: "动画必须是字符串" })
  @ValidateIf((o) => o.effect !== "")
  @Matches(TELEPORT_EFFECT_PATTERN, { message: "动画必须是 effect/ 下的图集路径（如 effect/light/light-1）" })
  @MaxLength(TELEPORT_EFFECT_MAX, { message: `动画路径最长 ${TELEPORT_EFFECT_MAX} 个字符` })
  effect?: string;
}

/**
 * 编辑传送点（部分更新）
 *
 * **`id` 不可改**（路径参数就是主键）。所在图 / 目标图改了也要过「图存在」校验。
 */
export class UpdateTeleportDto {
  @ApiPropertyOptional({ description: "所在图的 mapId（不传则不改）" })
  @IsOptional()
  @IsString({ message: "所在图必须是字符串" })
  @MinLength(1, { message: "所在图不能为空" })
  @MaxLength(64, { message: "所在图最长 64 个字符" })
  mapId?: string;

  @ApiPropertyOptional({ description: "名字（不传则不改）", maxLength: TELEPORT_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名字必须是字符串" })
  @MinLength(1, { message: "名字不能为空" })
  @MaxLength(TELEPORT_LABEL_MAX, { message: `名字最长 ${TELEPORT_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "传送点世界坐标 x（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "坐标 x 必须是数字" })
  x?: number;

  @ApiPropertyOptional({ description: "传送点世界坐标 y（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "坐标 y 必须是数字" })
  y?: number;

  @ApiPropertyOptional({ description: "目标图的 mapId（不传则不改）" })
  @IsOptional()
  @IsString({ message: "目标图必须是字符串" })
  @MinLength(1, { message: "目标图不能为空" })
  @MaxLength(64, { message: "目标图最长 64 个字符" })
  toMapId?: string;

  @ApiPropertyOptional({ description: "落点世界坐标 x（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "落点 x 必须是数字" })
  toX?: number;

  @ApiPropertyOptional({ description: "落点世界坐标 y（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "落点 y 必须是数字" })
  toY?: number;

  @ApiPropertyOptional({ description: "动画帧文件（不传则不改；空串 = 不播）", maxLength: TELEPORT_EFFECT_MAX })
  @IsOptional()
  @IsString({ message: "动画必须是字符串" })
  @ValidateIf((o) => o.effect !== "")
  @Matches(TELEPORT_EFFECT_PATTERN, { message: "动画必须是 effect/ 下的图集路径（如 effect/light/light-1）" })
  @MaxLength(TELEPORT_EFFECT_MAX, { message: `动画路径最长 ${TELEPORT_EFFECT_MAX} 个字符` })
  effect?: string;
}

/** 动画帧文件扫描结果（#1439）：管理端「动画」下拉的可选清单 */
export class TeleportAnimationsDto {
  @ApiProperty({ description: "实际扫描的资源目录（排查挂载问题时看它）" })
  dir: string;

  @ApiProperty({
    description: "可选动画清单：特效图集路径（相对 resources、去扩展名，如 `effect/light/light-1`），已按路径排序",
    type: [String],
  })
  keys: string[];
}

/** 删除传送点的结果（删掉了几行） */
export class RemoveTeleportResultDto {
  @ApiProperty({ description: "被删除的传送点 id" })
  id: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}

/** 排序入参共用（列表接口文档描述用） */
export const TELEPORT_SORT_HINT = TELEPORT_SORT_FIELDS.join(" / ");
