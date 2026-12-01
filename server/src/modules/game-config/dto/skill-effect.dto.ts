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
  SKILL_EFFECT_ACTION_MAX,
  SKILL_EFFECT_CATEGORY_LABELS,
  SKILL_EFFECT_CATEGORY_VALUES,
  SKILL_EFFECT_DIRECTION_COUNT,
  SKILL_EFFECT_DURATION_MAX,
  SKILL_EFFECT_LAYER_LABELS,
  SKILL_EFFECT_LAYER_VALUES,
  SKILL_EFFECT_PLAY_MODE_LABELS,
  SKILL_EFFECT_PLAY_MODE_VALUES,
  SKILL_EFFECT_RESOURCE_PREFIX,
  parseSkillEffectOffsets,
} from "../../../common/constants/skill-effect";
import { SkillEffectRow } from "../../../database/rows";

/**
 * 技能特效记录（#1656）
 *
 * 一条记录 = 一套特效图集 + 类别 + 播放形态 + 8 方向偏移 + 缩放。技能行按四个槽位引用它，
 * 同一条特效可以被多个技能复用（例：多个技能共用同一圈护盾光）。
 *
 * ## 类别决定「贴谁」与「用哪个参考物对齐」
 *
 * - `attack` / `skill`：挂在施法者，分别按 8 方向攻击 / 施法动作对齐
 * - `target`：挂在目标（无有效目标退回施法者）
 * - `area`：落在地面点，默认人物下方（不然地面圈会盖住脚）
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
export class SkillEffectOffsetDto {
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
export class SkillEffectDto {
  @ApiProperty({ description: "自增 id（技能槽位引用它）" })
  id: number;

  @ApiProperty({ description: "显示名（技能页下拉与列表显示它）" })
  name: string;

  @ApiProperty({ description: `图集路径（resources 相对路径，不含扩展名；管理端只从 ${SKILL_EFFECT_RESOURCE_PREFIX} 选）` })
  resource: string;

  @ApiProperty({
    description:
      "动作分组（#1726）：图集里一套动作的分组名（帧路径中间那段，如 casting / loop）。空串 = 整包播（把图集里所有帧当一条序列）",
  })
  action: string;

  @ApiProperty({
    description: `类别：${SKILL_EFFECT_CATEGORY_VALUES.map((value) => `${value}（${SKILL_EFFECT_CATEGORY_LABELS[value]}）`).join(" / ")}`,
    enum: SKILL_EFFECT_CATEGORY_VALUES,
  })
  category: string;

  @ApiProperty({
    description: `播放形态：${SKILL_EFFECT_PLAY_MODE_VALUES.map((value) => `${value}（${SKILL_EFFECT_PLAY_MODE_LABELS[value]}）`).join(" / ")}`,
    enum: SKILL_EFFECT_PLAY_MODE_VALUES,
  })
  playMode: string;

  @ApiProperty({ description: "持续时长（秒；0 = 跟施法动作时长）。播一次 / 停尾帧都按它决定何时销毁" })
  duration: number;

  @ApiProperty({
    description: `层级：${SKILL_EFFECT_LAYER_VALUES.map((value) => `${value}（${SKILL_EFFECT_LAYER_LABELS[value]}）`).join(" / ")}`,
    enum: SKILL_EFFECT_LAYER_VALUES,
  })
  layer: string;

  @ApiProperty({
    description: `8 方向偏移（定长 ${SKILL_EFFECT_DIRECTION_COUNT} 项，下标 = 上 / 右上 / 右 / 右下 / 下 / 左下 / 左 / 左上）`,
    type: [SkillEffectOffsetDto],
  })
  offsets: SkillEffectOffsetDto[];

  @ApiProperty({ description: "等比缩放（1 = 原始尺寸；0.1 ~ 10）" })
  scale: number;

  @ApiProperty({ description: "备注" })
  note: string;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  @ApiPropertyOptional({ description: "被多少个技能槽位引用（列表页用；详情 / 客户端配置里不带）" })
  refCount?: number;

  static from(row: SkillEffectRow, refCount?: number): SkillEffectDto {
    const dto = new SkillEffectDto();
    dto.id = row.id;
    dto.name = row.name;
    dto.resource = row.resource;
    dto.action = row.action ?? "";
    dto.category = row.category;
    dto.playMode = row.play_mode;
    dto.duration = Number(row.duration) || 0;
    dto.layer = row.layer;
    dto.offsets = parseSkillEffectOffsets(row.offsets);
    dto.scale = Number(row.scale) > 0 ? Number(row.scale) : 1;
    dto.note = row.note;
    dto.updatedAt = row.updated_at;
    if (refCount !== undefined) dto.refCount = refCount;
    return dto;
  }
}

/** 特效列表查询入参 */
export class SkillEffectQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description: `类别筛选：${SKILL_EFFECT_CATEGORY_VALUES.join(" / ")}（不传 = 全部）`,
    enum: SKILL_EFFECT_CATEGORY_VALUES,
  })
  @IsOptional()
  @IsIn(SKILL_EFFECT_CATEGORY_VALUES, { message: `category 必须是 ${SKILL_EFFECT_CATEGORY_VALUES.join(" / ")} 之一` })
  declare category?: string;

  @ApiPropertyOptional({ description: "关键字：模糊匹配名称与资源路径" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 特效分页结果 */
export class SkillEffectPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的特效记录", type: [SkillEffectDto] })
  list: SkillEffectDto[];
}

/** 编辑特效入参（**部分更新**：只改请求体里出现的字段） */
export class UpdateSkillEffectDto {
  @ApiPropertyOptional({ description: "显示名（≤50 字）", maxLength: 50 })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  name?: string;

  @ApiPropertyOptional({
    description: `图集路径（≤200 字；必须落在 effect/ 下，管理端只列 ${SKILL_EFFECT_RESOURCE_PREFIX}）`,
    maxLength: 200,
  })
  @IsOptional()
  @IsString({ message: "资源必须是字符串" })
  @MaxLength(200, { message: "资源路径不能超过 200 字" })
  resource?: string;

  @ApiPropertyOptional({
    description: `动作分组（#1726；≤${SKILL_EFFECT_ACTION_MAX} 字，只允许字母 / 数字 / 下划线 / 连字符；空串 = 整包播）`,
    maxLength: SKILL_EFFECT_ACTION_MAX,
  })
  @IsOptional()
  @IsString({ message: "动作分组必须是字符串" })
  @MaxLength(SKILL_EFFECT_ACTION_MAX, { message: `动作分组不能超过 ${SKILL_EFFECT_ACTION_MAX} 字` })
  action?: string;

  @ApiPropertyOptional({ description: "类别", enum: SKILL_EFFECT_CATEGORY_VALUES })
  @IsOptional()
  @IsIn(SKILL_EFFECT_CATEGORY_VALUES, { message: `category 必须是 ${SKILL_EFFECT_CATEGORY_VALUES.join(" / ")} 之一` })
  category?: string;

  @ApiPropertyOptional({ description: "播放形态", enum: SKILL_EFFECT_PLAY_MODE_VALUES })
  @IsOptional()
  @IsIn(SKILL_EFFECT_PLAY_MODE_VALUES, { message: `playMode 必须是 ${SKILL_EFFECT_PLAY_MODE_VALUES.join(" / ")} 之一` })
  playMode?: string;

  @ApiPropertyOptional({ description: `持续时长（秒；0 = 跟施法动作；上限 ${SKILL_EFFECT_DURATION_MAX}）`, minimum: 0, maximum: SKILL_EFFECT_DURATION_MAX })
  @IsOptional()
  @IsNumber({}, { message: "duration 必须是数字" })
  @Min(0, { message: "duration 不能小于 0" })
  @Max(SKILL_EFFECT_DURATION_MAX, { message: `duration 不能大于 ${SKILL_EFFECT_DURATION_MAX} 秒` })
  duration?: number;

  @ApiPropertyOptional({ description: "层级", enum: SKILL_EFFECT_LAYER_VALUES })
  @IsOptional()
  @IsIn(SKILL_EFFECT_LAYER_VALUES, { message: `layer 必须是 ${SKILL_EFFECT_LAYER_VALUES.join(" / ")} 之一` })
  layer?: string;

  @ApiPropertyOptional({
    description: `8 方向偏移（整份替换；最多 ${SKILL_EFFECT_DIRECTION_COUNT} 项，缺项按 0）`,
    type: [SkillEffectOffsetDto],
  })
  @IsOptional()
  @IsArray({ message: "offsets 必须是数组" })
  @ArrayMaxSize(SKILL_EFFECT_DIRECTION_COUNT, { message: `offsets 最多 ${SKILL_EFFECT_DIRECTION_COUNT} 项` })
  @ValidateNested({ each: true })
  @Type(() => SkillEffectOffsetDto)
  offsets?: SkillEffectOffsetDto[];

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
}

/** 新建特效入参：名称 / 资源 / 类别必填，其余取默认值 */
export class CreateSkillEffectDto extends UpdateSkillEffectDto {
  @ApiProperty({ description: "显示名（≤50 字）", maxLength: 50 })
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  declare name: string;

  @ApiProperty({ description: `图集路径（必须落在 effect/ 下，管理端只列 ${SKILL_EFFECT_RESOURCE_PREFIX}）`, maxLength: 200 })
  @IsString({ message: "资源必须是字符串" })
  @MaxLength(200, { message: "资源路径不能超过 200 字" })
  declare resource: string;

  @ApiProperty({ description: "类别", enum: SKILL_EFFECT_CATEGORY_VALUES })
  @IsIn(SKILL_EFFECT_CATEGORY_VALUES, { message: `category 必须是 ${SKILL_EFFECT_CATEGORY_VALUES.join(" / ")} 之一` })
  declare category: string;
}

/** 删除结果 */
export class SkillEffectDeletedDto {
  @ApiProperty({ description: "被删掉的记录 id" })
  @IsInt()
  id: number;

  @ApiProperty({ description: "是否删除成功（引用检查通过才会走到这里）" })
  deleted: boolean;
}
