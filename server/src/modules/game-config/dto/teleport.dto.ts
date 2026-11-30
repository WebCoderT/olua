import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  TELEPORT_EFFECT_MAX,
  TELEPORT_EFFECT_PATTERN,
  TELEPORT_LABEL_MAX,
  TELEPORT_SRC_MAX,
  TELEPORT_SRC_PATTERN,
} from "../../../common/constants/teleport";
import { TeleportRow } from "../../../database/rows";

// 常量实际定义在 common/constants/teleport.ts（模板与地图放置两个域共用）；
// 这里再导出一次，保持 dto 作为「传送点契约入口」的既有引用习惯
export { TELEPORT_EFFECT_MAX, TELEPORT_EFFECT_PATTERN, TELEPORT_LABEL_MAX, TELEPORT_SRC_MAX, TELEPORT_SRC_PATTERN };

/** 缩放与偏移界限（与 `npcs` 的外观字段同口径） */
const MIN_SCALE = 0.1;
const MAX_SCALE = 10;
const MAX_OFFSET = 4000;

/** 管理端看到的一条传送点模板 */
export class TeleportDto {
  @ApiProperty({ description: "模板 id（自增主键）" })
  id: number;

  @ApiProperty({ description: "名字（运营文案，如「洞穴入口」）" })
  label: string;

  @ApiProperty({ description: "素材图集目录（resources 相对路径，如 teleport/00001；空串 = 不显示）" })
  src: string;

  @ApiProperty({
    description:
      "附加光效：客户端特效图集路径（相对 resources、去扩展名，如 `effect/light/light-1`），空串 = 不播。可选清单见 GET /admin/teleports/animations",
  })
  effect: string;

  @ApiProperty({ description: "横向缩放（1 = 原尺寸）" })
  scaleX: number;

  @ApiProperty({ description: "纵向缩放" })
  scaleY: number;

  @ApiProperty({ description: "相对落点的横向偏移（像素）" })
  posX: number;

  @ApiProperty({ description: "相对落点的纵向偏移（像素）" })
  posY: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  @ApiProperty({ description: "被多少个「地图放置」引用（删除前看它；0 = 可以删）" })
  usageCount: number;

  static from(row: TeleportRow, usageCount = 0): TeleportDto {
    const dto = new TeleportDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.src = row.src;
    dto.effect = row.effect;
    dto.scaleX = row.scale_x;
    dto.scaleY = row.scale_y;
    dto.posX = row.pos_x;
    dto.posY = row.pos_y;
    dto.updatedAt = row.updated_at;
    dto.usageCount = usageCount;
    return dto;
  }
}

/** 传送点模板列表查询入参 */
export class TeleportQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配名字" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 传送点模板分页结果 */
export class TeleportPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的模板", type: [TeleportDto] })
  list: TeleportDto[];
}

/**
 * 新建传送点模板
 *
 * **不填所在图 / 目标图**（#1472）：模板只是可复用的外观，放在哪张图、通向哪里
 * 是「地图放置」（`POST /admin/maps/{id}/teleports`）的事。
 */
export class CreateTeleportDto {
  @ApiProperty({ description: "名字（如「洞穴入口」）", maxLength: TELEPORT_LABEL_MAX })
  @IsString({ message: "名字必须是字符串" })
  @MinLength(1, { message: "名字不能为空" })
  @MaxLength(TELEPORT_LABEL_MAX, { message: `名字最长 ${TELEPORT_LABEL_MAX} 个字` })
  label: string;

  @ApiPropertyOptional({
    description: "素材图集目录（resources 相对路径，如 teleport/00001；缺省空串 = 不显示）",
    maxLength: TELEPORT_SRC_MAX,
  })
  @IsOptional()
  @IsString({ message: "素材目录必须是字符串" })
  @ValidateIf((o) => o.src !== "")
  @Matches(TELEPORT_SRC_PATTERN, { message: "素材必须是 teleport/ 下的图集目录（如 teleport/00001）" })
  @MaxLength(TELEPORT_SRC_MAX, { message: `素材目录最长 ${TELEPORT_SRC_MAX} 个字符` })
  src?: string;

  @ApiPropertyOptional({
    description:
      "附加光效：客户端特效图集路径（如 `effect/light/light-1`），不传或空串 = 不播。可选清单见 GET /admin/teleports/animations",
    maxLength: TELEPORT_EFFECT_MAX,
  })
  @IsOptional()
  @IsString({ message: "动画必须是字符串" })
  @ValidateIf((o) => o.effect !== "")
  @Matches(TELEPORT_EFFECT_PATTERN, { message: "动画必须是 effect/ 下的图集路径（如 effect/light/light-1）" })
  @MaxLength(TELEPORT_EFFECT_MAX, { message: `动画路径最长 ${TELEPORT_EFFECT_MAX} 个字符` })
  effect?: string;

  @ApiPropertyOptional({ description: `横向缩放（${MIN_SCALE}~${MAX_SCALE}，缺省 1）` })
  @IsOptional()
  @IsNumber({}, { message: "横向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `横向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `横向缩放不能大于 ${MAX_SCALE}` })
  scaleX?: number;

  @ApiPropertyOptional({ description: `纵向缩放（${MIN_SCALE}~${MAX_SCALE}，缺省 1）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `纵向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `纵向缩放不能大于 ${MAX_SCALE}` })
  scaleY?: number;

  @ApiPropertyOptional({ description: `横向偏移（像素，±${MAX_OFFSET}，缺省 0）` })
  @IsOptional()
  @IsNumber({}, { message: "横向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `横向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `横向偏移不能大于 ${MAX_OFFSET}` })
  posX?: number;

  @ApiPropertyOptional({ description: `纵向偏移（像素，±${MAX_OFFSET}，缺省 0）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `纵向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `纵向偏移不能大于 ${MAX_OFFSET}` })
  posY?: number;
}

/** 编辑传送点模板（部分更新；`id` 不可改，路径参数就是主键） */
export class UpdateTeleportDto {
  @ApiPropertyOptional({ description: "名字（不传则不改）", maxLength: TELEPORT_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名字必须是字符串" })
  @MinLength(1, { message: "名字不能为空" })
  @MaxLength(TELEPORT_LABEL_MAX, { message: `名字最长 ${TELEPORT_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "素材图集目录（不传则不改；空串 = 不显示）", maxLength: TELEPORT_SRC_MAX })
  @IsOptional()
  @IsString({ message: "素材目录必须是字符串" })
  @ValidateIf((o) => o.src !== "")
  @Matches(TELEPORT_SRC_PATTERN, { message: "素材必须是 teleport/ 下的图集目录（如 teleport/00001）" })
  @MaxLength(TELEPORT_SRC_MAX, { message: `素材目录最长 ${TELEPORT_SRC_MAX} 个字符` })
  src?: string;

  @ApiPropertyOptional({ description: "附加光效（不传则不改；空串 = 不播）", maxLength: TELEPORT_EFFECT_MAX })
  @IsOptional()
  @IsString({ message: "动画必须是字符串" })
  @ValidateIf((o) => o.effect !== "")
  @Matches(TELEPORT_EFFECT_PATTERN, { message: "动画必须是 effect/ 下的图集路径（如 effect/light/light-1）" })
  @MaxLength(TELEPORT_EFFECT_MAX, { message: `动画路径最长 ${TELEPORT_EFFECT_MAX} 个字符` })
  effect?: string;

  @ApiPropertyOptional({ description: `横向缩放（${MIN_SCALE}~${MAX_SCALE}，不传则不改）` })
  @IsOptional()
  @IsNumber({}, { message: "横向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `横向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `横向缩放不能大于 ${MAX_SCALE}` })
  scaleX?: number;

  @ApiPropertyOptional({ description: `纵向缩放（${MIN_SCALE}~${MAX_SCALE}，不传则不改）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `纵向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `纵向缩放不能大于 ${MAX_SCALE}` })
  scaleY?: number;

  @ApiPropertyOptional({ description: `横向偏移（像素，±${MAX_OFFSET}，不传则不改）` })
  @IsOptional()
  @IsNumber({}, { message: "横向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `横向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `横向偏移不能大于 ${MAX_OFFSET}` })
  posX?: number;

  @ApiPropertyOptional({ description: `纵向偏移（像素，±${MAX_OFFSET}，不传则不改）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `纵向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `纵向偏移不能大于 ${MAX_OFFSET}` })
  posY?: number;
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

/** 删除传送点模板的结果（删掉了几行） */
export class RemoveTeleportResultDto {
  @ApiProperty({ description: "被删除的模板 id" })
  id: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}

