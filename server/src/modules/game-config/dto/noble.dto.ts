import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsOptional, IsNumber, IsString, Max, MaxLength, Min } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  NOBLE_DESCRIPTION_MAX,
  NOBLE_DISCOUNT_DECIMALS,
  NOBLE_DISCOUNT_MAX,
  NOBLE_DISCOUNT_MIN,
  NOBLE_LABEL_MAX,
  NOBLE_STATUS_IDS_MAX,
  NOBLE_THRESHOLD_MAX,
  parseNobleDiscount,
  parseNobleStatusIds,
} from "../../../common/constants/nobles";
import { NobleRow } from "../../../database/rows";
import { EffectDto } from "./effect.dto";
import { TitleDto } from "./title.dto";

/** 管理端看到的一档贵族等级 */
export class NobleDto {
  @ApiProperty({ description: "行 id（服务端按 max+1 分配，运营不填也改不了）" })
  id: number;

  @ApiProperty({ description: "档位名（如「青铜贵族」）" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径；空串 = 不显示）" })
  icon: string;

  @ApiProperty({ description: "激活所需的累计充值额度（元）" })
  threshold: number;

  @ApiProperty({ description: "该档生效的状态 id 列表（只激活最高档的这一份，低档不叠加）", type: [String] })
  statusIds: string[];

  @ApiProperty({
    description: "商城折扣倍率（0.9 = 9 折；0 / 1 = 不打折）。服务端结算按它乘价，客户端展示「9 折」由数字现算",
  })
  discount: number;

  @ApiProperty({ description: "该档自动获得的称号 id（titles.id；0 = 不配）。达到档位自动获得，属性仍走称号自己的激活槽" })
  titleId: number;

  @ApiProperty({ description: "该档自动获得的特效 id（effects.id；0 = 不配）。达到档位自动常驻播放" })
  effectId: number;

  @ApiProperty({ description: "关联的称号记录（titleId = 0 或称号被删时为 null；展示由它自动生成）", nullable: true, type: TitleDto })
  title: TitleDto | null;

  @ApiProperty({ description: "关联的特效记录（effectId = 0 或特效被删时为 null；展示由它自动生成）", nullable: true, type: EffectDto })
  effect: EffectDto | null;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(
    row: NobleRow,
    titlesById?: Map<number, TitleDto>,
    effectsById?: Map<number, EffectDto>,
  ): NobleDto {
    const dto = new NobleDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.threshold = row.threshold;
    dto.statusIds = parseNobleStatusIds(row.status_ids);
    dto.discount = parseNobleDiscount(row.discount);
    dto.titleId = Math.max(0, Math.floor(Number(row.title_id) || 0));
    dto.effectId = Math.max(0, Math.floor(Number(row.effect_id) || 0));
    dto.title = (dto.titleId && titlesById?.get(dto.titleId)) || null;
    dto.effect = (dto.effectId && effectsById?.get(dto.effectId)) || null;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 贵族等级列表查询入参 */
export class NobleQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配名称 / 描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 贵族等级分页结果 */
export class NoblePageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的贵族等级", type: [NobleDto] })
  list: NobleDto[];
}

/** 新建贵族等级：id 由服务端分配，阈值与状态清单必填 */
export class CreateNobleDto {
  @ApiProperty({ description: "档位名", maxLength: NOBLE_LABEL_MAX })
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(NOBLE_LABEL_MAX, { message: `名称最长 ${NOBLE_LABEL_MAX} 个字` })
  label: string;

  @ApiPropertyOptional({ description: "描述", maxLength: NOBLE_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(NOBLE_DESCRIPTION_MAX, { message: `描述最长 ${NOBLE_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（resources 相对路径，不带扩展名）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiProperty({
    description: "激活所需的累计充值额度（元）；取所有满足 threshold <= 额度里最高的一档",
    minimum: 0,
    maximum: NOBLE_THRESHOLD_MAX,
    example: 100,
  })
  @IsInt({ message: "阈值必须是整数（元）" })
  @Min(0, { message: "阈值不能为负" })
  @Max(NOBLE_THRESHOLD_MAX, { message: `阈值不能超过 ${NOBLE_THRESHOLD_MAX} 元` })
  threshold: number;

  @ApiProperty({
    description: "该档对应的状态 id 列表（1 ~ N 个；必须都是已存在的角色状态）",
    type: [String],
    example: ["2001"],
  })
  @IsArray({ message: "状态 id 清单必须是数组" })
  @ArrayMinSize(1, { message: "每个贵族等级至少要有 1 个对应的状态" })
  @ArrayMaxSize(NOBLE_STATUS_IDS_MAX, { message: `单档最多挂 ${NOBLE_STATUS_IDS_MAX} 个状态` })
  @IsString({ each: true, message: "状态 id 必须是字符串" })
  statusIds: string[];

  @ApiPropertyOptional({
    description: "商城折扣倍率（0.9 = 9 折；0 = 不打折；最多两位小数，不能大于 1）",
    minimum: NOBLE_DISCOUNT_MIN,
    maximum: NOBLE_DISCOUNT_MAX,
    example: 0.9,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: NOBLE_DISCOUNT_DECIMALS }, { message: `折扣最多 ${NOBLE_DISCOUNT_DECIMALS} 位小数` })
  @Min(NOBLE_DISCOUNT_MIN, { message: "折扣不能为负" })
  @Max(NOBLE_DISCOUNT_MAX, { message: "折扣不能大于 1（1 等于不打折）" })
  discount?: number;

  @ApiPropertyOptional({
    description: "该档自动获得的称号 id（titles.id；0 = 不配；非 0 必须是已存在的称号）",
    minimum: 0,
  })
  @IsOptional()
  @IsInt({ message: "称号 id 必须是整数" })
  @Min(0, { message: "称号 id 不能为负" })
  titleId?: number;

  @ApiPropertyOptional({
    description: "该档自动获得的特效 id（effects.id；0 = 不配；非 0 必须是已存在的特效）",
    minimum: 0,
  })
  @IsOptional()
  @IsInt({ message: "特效 id 必须是整数" })
  @Min(0, { message: "特效 id 不能为负" })
  effectId?: number;
}

/** 编辑贵族等级（部分更新；id 不可改） */
export class UpdateNobleDto {
  @ApiPropertyOptional({ description: "档位名（不传则不改）", maxLength: NOBLE_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(NOBLE_LABEL_MAX, { message: `名称最长 ${NOBLE_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: NOBLE_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(NOBLE_DESCRIPTION_MAX, { message: `描述最长 ${NOBLE_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（不传则不改）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiPropertyOptional({
    description: "激活阈值（元；改完下一次读就换档，不需要重新激活）",
    minimum: 0,
    maximum: NOBLE_THRESHOLD_MAX,
  })
  @IsOptional()
  @IsInt({ message: "阈值必须是整数（元）" })
  @Min(0, { message: "阈值不能为负" })
  @Max(NOBLE_THRESHOLD_MAX, { message: `阈值不能超过 ${NOBLE_THRESHOLD_MAX} 元` })
  threshold?: number;

  @ApiPropertyOptional({
    description: "该档对应的状态 id 列表（整份替换；不传则不改）",
    type: [String],
  })
  @IsOptional()
  @IsArray({ message: "状态 id 清单必须是数组" })
  @ArrayMinSize(1, { message: "每个贵族等级至少要有 1 个对应的状态" })
  @ArrayMaxSize(NOBLE_STATUS_IDS_MAX, { message: `单档最多挂 ${NOBLE_STATUS_IDS_MAX} 个状态` })
  @IsString({ each: true, message: "状态 id 必须是字符串" })
  statusIds?: string[];

  @ApiPropertyOptional({
    description: "商城折扣倍率（不传则不改；0.9 = 9 折，0 = 不打折）",
    minimum: NOBLE_DISCOUNT_MIN,
    maximum: NOBLE_DISCOUNT_MAX,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: NOBLE_DISCOUNT_DECIMALS }, { message: `折扣最多 ${NOBLE_DISCOUNT_DECIMALS} 位小数` })
  @Min(NOBLE_DISCOUNT_MIN, { message: "折扣不能为负" })
  @Max(NOBLE_DISCOUNT_MAX, { message: "折扣不能大于 1（1 等于不打折）" })
  discount?: number;

  @ApiPropertyOptional({ description: "自动获得的称号 id（不传则不改；0 = 清空）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "称号 id 必须是整数" })
  @Min(0, { message: "称号 id 不能为负" })
  titleId?: number;

  @ApiPropertyOptional({ description: "自动获得的特效 id（不传则不改；0 = 清空）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "特效 id 必须是整数" })
  @Min(0, { message: "特效 id 不能为负" })
  effectId?: number;
}

/** 删除贵族等级的结果 */
export class RemoveNobleResultDto {
  @ApiProperty({ description: "被删除的档位 id" })
  id: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1）" })
  removed: number;
}
