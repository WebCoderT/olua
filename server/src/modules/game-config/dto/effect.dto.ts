import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { EFFECT_PLACEMENT_LIMITS } from "../../../common/constants/effect-placement";
import {
  EFFECT_ACTION_MAX,
  EFFECT_DIRECTION_COUNT,
  EFFECT_DURATION_MAX,
  EFFECT_LAYER_LABELS,
  EFFECT_LAYER_VALUES,
  EFFECT_PLAY_MODE_LABELS,
  EFFECT_PLAY_MODE_VALUES,
  EFFECT_RESOURCE_PREFIX,
  parseEffectOffsets,
} from "../../../common/constants/effect";
import { EffectRow } from "../../../database/rows";
import { IconDisplayDto, IconDisplayInputDto } from "./icon-display.dto";

/**
 * 技能特效记录（#1656）
 *
 * 一条记录 = 一套特效图集 + 播放形态 + 8 方向偏移 + 缩放。技能行（`effect_id`）与状态行
 * （`statuses.effect_id`）按 id 引用它，同一条特效可以被多处复用（例：多个技能共用同一圈护盾光）。
 *
 * ## 没有「类别」字段（#1736）
 *
 * 原来 `category` 既声明「这条特效属于哪个槽位」又决定工作台参考物。库里长期只有一两条、
 * 技能侧引用大多为 0，它退化成一个徽章。现在：
 *
 * - **归属只由引用它的那一行表达**（技能 `effect_id` / 状态 `effect_id`），
 *   同一记录可以被任意技能 / 状态引用；
 * - 技能侧只在**施法者身上**播（#1742 起四槽位合并成「动作伴随特效」，不再贴目标 / 落地面）；
 * - 挂点工作台的参考物由运营在下拉里自选（纯预览，不落库）。
 *
 * 状态身上那层持续光**引用的是同一张表的记录**（#1685，`statuses.effect_id`）：状态侧
 * 不再有自己的资源路径与挂点，运营在这里配一次、状态页只做选择。
 *
 * ## 8 方向偏移
 *
 * 存 8 组 x / y，下标顺序与客户端 `configs/animation.directions` 一致：
 * 上 / 右上 / 右 / 右下 / 下 / 左下 / 左 / 左上。缩放八方向共用。
 * 全 0 落库为 `[]`（读侧补定长），所以列表里看到 8 个 0 不是「数据丢了」。
 */

/** 一个方向的偏移 */
export class EffectOffsetDto {
  @ApiPropertyOptional({ description: "水平偏移（像素，右为正）", minimum: -EFFECT_PLACEMENT_LIMITS.offsetMax, maximum: EFFECT_PLACEMENT_LIMITS.offsetMax })
  @IsOptional()
  @IsNumber({}, { message: "x 必须是数字" })
  @Min(-EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `x 不能小于 -${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  @Max(EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `x 不能大于 ${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  x?: number;

  @ApiPropertyOptional({ description: "垂直偏移（像素，上为正，与引擎世界坐标同口径）", minimum: -EFFECT_PLACEMENT_LIMITS.offsetMax, maximum: EFFECT_PLACEMENT_LIMITS.offsetMax })
  @IsOptional()
  @IsNumber({}, { message: "y 必须是数字" })
  @Min(-EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `y 不能小于 -${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  @Max(EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `y 不能大于 ${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  y?: number;
}

/** 管理端 / 客户端看到的一条特效记录 */
export class EffectDto {
  @ApiProperty({ description: "特效记录 id（UUID；技能的「动作伴随特效」与状态的身上特效都引用它；#1742）" })
  id: string;

  @ApiProperty({ description: "显示名（技能页下拉与列表显示它）" })
  name: string;

  @ApiProperty({ description: `图集路径（resources 相对路径，不含扩展名；管理端只从 ${EFFECT_RESOURCE_PREFIX} 选）` })
  resource: string;

  @ApiProperty({
    description:
      "动作分组（#1726）：图集里一套动作的分组名（帧路径中间那段，如 casting / loop）。空串 = 整包播（把图集里所有帧当一条序列）",
  })
  action: string;

  @ApiProperty({
    description: `播放形态：${EFFECT_PLAY_MODE_VALUES.map((value) => `${value}（${EFFECT_PLAY_MODE_LABELS[value]}）`).join(" / ")}`,
    enum: EFFECT_PLAY_MODE_VALUES,
  })
  playMode: string;

  @ApiProperty({ description: "持续时长（秒；0 = 跟施法动作时长）。播一次 / 停尾帧都按它决定何时销毁" })
  duration: number;

  @ApiProperty({
    description: `层级：${EFFECT_LAYER_VALUES.map((value) => `${value}（${EFFECT_LAYER_LABELS[value]}）`).join(" / ")}`,
    enum: EFFECT_LAYER_VALUES,
  })
  layer: string;

  @ApiProperty({
    description: `8 方向偏移（定长 ${EFFECT_DIRECTION_COUNT} 项，下标 = 上 / 右上 / 右 / 右下 / 下 / 左下 / 左 / 左上）`,
    type: [EffectOffsetDto],
  })
  offsets: EffectOffsetDto[];

  @ApiProperty({ description: "等比缩放（1 = 原始尺寸；0.1 ~ 10）" })
  scale: number;

  @ApiProperty({ description: "备注" })
  note: string;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  @ApiPropertyOptional({
    description: "图标展示配置（48×48 槽内的动态/静态、偏移、缩放；没有配置行时回退缺省）",
    type: IconDisplayDto,
    nullable: true,
  })
  iconDisplay: IconDisplayDto | null;

  @ApiPropertyOptional({ description: "被多少个技能 / 状态引用（列表页用；详情 / 客户端配置里不带）" })
  refCount?: number;

  static from(row: EffectRow, refCount?: number, iconDisplay: IconDisplayDto | null = null): EffectDto {
    const dto = new EffectDto();
    dto.id = row.id;
    dto.name = row.name;
    dto.resource = row.resource;
    dto.action = row.action ?? "";
    dto.playMode = row.play_mode;
    dto.duration = Number(row.duration) || 0;
    dto.layer = row.layer;
    dto.offsets = parseEffectOffsets(row.offsets);
    dto.scale = Number(row.scale) > 0 ? Number(row.scale) : 1;
    dto.note = row.note;
    dto.updatedAt = row.updated_at;
    dto.iconDisplay = iconDisplay;
    if (refCount !== undefined) dto.refCount = refCount;
    return dto;
  }
}

/** 特效列表查询入参 */
export class EffectQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配名称与资源路径" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 特效分页结果 */
export class EffectPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的特效记录", type: [EffectDto] })
  list: EffectDto[];
}

/** 编辑特效入参（**部分更新**：只改请求体里出现的字段） */
export class UpdateEffectDto {
  @ApiPropertyOptional({ description: "显示名（≤50 字）", maxLength: 50 })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  name?: string;

  @ApiPropertyOptional({
    description: `图集路径（≤200 字；必须落在 effect/ 下，管理端只列 ${EFFECT_RESOURCE_PREFIX}）`,
    maxLength: 200,
  })
  @IsOptional()
  @IsString({ message: "资源必须是字符串" })
  @MaxLength(200, { message: "资源路径不能超过 200 字" })
  resource?: string;

  @ApiPropertyOptional({
    description: `动作分组（#1726；≤${EFFECT_ACTION_MAX} 字，只允许字母 / 数字 / 下划线 / 连字符；空串 = 整包播）`,
    maxLength: EFFECT_ACTION_MAX,
  })
  @IsOptional()
  @IsString({ message: "动作分组必须是字符串" })
  @MaxLength(EFFECT_ACTION_MAX, { message: `动作分组不能超过 ${EFFECT_ACTION_MAX} 字` })
  action?: string;

  @ApiPropertyOptional({ description: "播放形态", enum: EFFECT_PLAY_MODE_VALUES })
  @IsOptional()
  @IsIn(EFFECT_PLAY_MODE_VALUES, { message: `playMode 必须是 ${EFFECT_PLAY_MODE_VALUES.join(" / ")} 之一` })
  playMode?: string;

  @ApiPropertyOptional({ description: `持续时长（秒；0 = 跟施法动作；上限 ${EFFECT_DURATION_MAX}）`, minimum: 0, maximum: EFFECT_DURATION_MAX })
  @IsOptional()
  @IsNumber({}, { message: "duration 必须是数字" })
  @Min(0, { message: "duration 不能小于 0" })
  @Max(EFFECT_DURATION_MAX, { message: `duration 不能大于 ${EFFECT_DURATION_MAX} 秒` })
  duration?: number;

  @ApiPropertyOptional({ description: "层级", enum: EFFECT_LAYER_VALUES })
  @IsOptional()
  @IsIn(EFFECT_LAYER_VALUES, { message: `layer 必须是 ${EFFECT_LAYER_VALUES.join(" / ")} 之一` })
  layer?: string;

  @ApiPropertyOptional({
    description: `8 方向偏移（整份替换；最多 ${EFFECT_DIRECTION_COUNT} 项，缺项按 0）`,
    type: [EffectOffsetDto],
  })
  @IsOptional()
  @IsArray({ message: "offsets 必须是数组" })
  @ArrayMaxSize(EFFECT_DIRECTION_COUNT, { message: `offsets 最多 ${EFFECT_DIRECTION_COUNT} 项` })
  @ValidateNested({ each: true })
  @Type(() => EffectOffsetDto)
  offsets?: EffectOffsetDto[];

  @ApiPropertyOptional({
    description: `等比缩放（${EFFECT_PLACEMENT_LIMITS.scaleMin} ~ ${EFFECT_PLACEMENT_LIMITS.scaleMax}；1 = 原始尺寸）`,
    minimum: EFFECT_PLACEMENT_LIMITS.scaleMin,
    maximum: EFFECT_PLACEMENT_LIMITS.scaleMax,
  })
  @IsOptional()
  @IsNumber({}, { message: "scale 必须是数字" })
  @Min(EFFECT_PLACEMENT_LIMITS.scaleMin, { message: `scale 不能小于 ${EFFECT_PLACEMENT_LIMITS.scaleMin}` })
  @Max(EFFECT_PLACEMENT_LIMITS.scaleMax, { message: `scale 不能大于 ${EFFECT_PLACEMENT_LIMITS.scaleMax}` })
  scale?: number;

  @ApiPropertyOptional({ description: "备注（≤200 字）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "备注必须是字符串" })
  @MaxLength(200, { message: "备注不能超过 200 字" })
  note?: string;

  @ApiPropertyOptional({
    description: "图标展示配置（48×48 槽内的动态/静态、偏移、缩放；整份提交，不传则不改）",
    type: IconDisplayInputDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => IconDisplayInputDto)
  iconDisplay?: IconDisplayInputDto;
}

/** 新建特效入参：名称 / 资源必填，其余取默认值 */
export class CreateEffectDto extends UpdateEffectDto {
  @ApiProperty({ description: "显示名（≤50 字）", maxLength: 50 })
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  declare name: string;

  @ApiProperty({ description: `图集路径（必须落在 effect/ 下，管理端只列 ${EFFECT_RESOURCE_PREFIX}）`, maxLength: 200 })
  @IsString({ message: "资源必须是字符串" })
  @MaxLength(200, { message: "资源路径不能超过 200 字" })
  declare resource: string;
}

/** 删除结果 */
export class EffectDeletedDto {
  @ApiProperty({ description: "被删掉的记录 id" })
  @IsInt()
  id: string;

  @ApiProperty({ description: "是否删除成功（引用检查通过才会走到这里）" })
  deleted: boolean;
}
