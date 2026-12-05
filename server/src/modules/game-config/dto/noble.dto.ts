import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  NOBLE_DESCRIPTION_MAX,
  NOBLE_DISCOUNT_MAX,
  NOBLE_LABEL_MAX,
  NOBLE_PRIVILEGE_EFFECT_MAX,
  NOBLE_PRIVILEGE_NAME_MAX,
  NOBLE_PRIVILEGE_TAG_MAX,
  NOBLE_PRIVILEGE_TIP_MAX,
  NOBLE_STATUS_IDS_MAX,
  NOBLE_THRESHOLD_MAX,
  parseNoblePrivilege,
  parseNobleStatusIds,
} from "../../../common/constants/nobles";
import { NobleRow } from "../../../database/rows";

/**
 * 贵族特权卡（#1951 设计稿 34）：管理端可配的一段展示文案
 *
 * 库里存 JSON 文本，对外是结构化对象；四段都是可选，运营留空的那段不显示。
 */
export class NoblePrivilegeDto {
  @ApiPropertyOptional({ description: "名称（如「黄金贵族」）", maxLength: NOBLE_PRIVILEGE_NAME_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(NOBLE_PRIVILEGE_NAME_MAX, { message: `名称最长 ${NOBLE_PRIVILEGE_NAME_MAX} 个字` })
  name?: string;

  @ApiPropertyOptional({ description: "类型标签（如「称号 · 外显 · 史诗」）", maxLength: NOBLE_PRIVILEGE_TAG_MAX })
  @IsOptional()
  @IsString({ message: "类型标签必须是字符串" })
  @MaxLength(NOBLE_PRIVILEGE_TAG_MAX, { message: `类型标签最长 ${NOBLE_PRIVILEGE_TAG_MAX} 个字` })
  tag?: string;

  @ApiPropertyOptional({ description: "效果 / 外显行（如「头顶名牌「黄金贵族」」）", maxLength: NOBLE_PRIVILEGE_EFFECT_MAX })
  @IsOptional()
  @IsString({ message: "效果必须是字符串" })
  @MaxLength(NOBLE_PRIVILEGE_EFFECT_MAX, { message: `效果最长 ${NOBLE_PRIVILEGE_EFFECT_MAX} 个字` })
  effect?: string;

  @ApiPropertyOptional({ description: "底部说明（如「获得后自动佩戴，升档自动替换」）", maxLength: NOBLE_PRIVILEGE_TIP_MAX })
  @IsOptional()
  @IsString({ message: "说明必须是字符串" })
  @MaxLength(NOBLE_PRIVILEGE_TIP_MAX, { message: `说明最长 ${NOBLE_PRIVILEGE_TIP_MAX} 个字` })
  tip?: string;
}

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

  @ApiProperty({ description: "商城折扣文案（如「9 折」；空 = 无折扣，设计稿 34）" })
  discount: string;

  @ApiProperty({ description: "专属称号特权卡（空 = 不显示，设计稿 34）", type: NoblePrivilegeDto })
  titlePrivilege: NoblePrivilegeDto;

  @ApiProperty({ description: "专属特效特权卡（空 = 不显示，设计稿 34）", type: NoblePrivilegeDto })
  effectPrivilege: NoblePrivilegeDto;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: NobleRow): NobleDto {
    const dto = new NobleDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.threshold = row.threshold;
    dto.statusIds = parseNobleStatusIds(row.status_ids);
    dto.discount = String(row.discount ?? "");
    dto.titlePrivilege = parseNoblePrivilege(row.title_privilege) as NoblePrivilegeDto;
    dto.effectPrivilege = parseNoblePrivilege(row.effect_privilege) as NoblePrivilegeDto;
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

  @ApiPropertyOptional({ description: "商城折扣文案（如「9 折」；空 = 无折扣）", maxLength: NOBLE_DISCOUNT_MAX })
  @IsOptional()
  @IsString({ message: "折扣文案必须是字符串" })
  @MaxLength(NOBLE_DISCOUNT_MAX, { message: `折扣文案最长 ${NOBLE_DISCOUNT_MAX} 个字` })
  discount?: string;

  @ApiPropertyOptional({ description: "专属称号特权卡（空 = 不显示）", type: NoblePrivilegeDto })
  @IsOptional()
  @IsObject({ message: "称号特权卡必须是对象" })
  @ValidateNested()
  @Type(() => NoblePrivilegeDto)
  titlePrivilege?: NoblePrivilegeDto;

  @ApiPropertyOptional({ description: "专属特效特权卡（空 = 不显示）", type: NoblePrivilegeDto })
  @IsOptional()
  @IsObject({ message: "特效特权卡必须是对象" })
  @ValidateNested()
  @Type(() => NoblePrivilegeDto)
  effectPrivilege?: NoblePrivilegeDto;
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

  @ApiPropertyOptional({ description: "商城折扣文案（不传则不改）", maxLength: NOBLE_DISCOUNT_MAX })
  @IsOptional()
  @IsString({ message: "折扣文案必须是字符串" })
  @MaxLength(NOBLE_DISCOUNT_MAX, { message: `折扣文案最长 ${NOBLE_DISCOUNT_MAX} 个字` })
  discount?: string;

  @ApiPropertyOptional({ description: "专属称号特权卡（不传则不改；传整份）", type: NoblePrivilegeDto })
  @IsOptional()
  @IsObject({ message: "称号特权卡必须是对象" })
  @ValidateNested()
  @Type(() => NoblePrivilegeDto)
  titlePrivilege?: NoblePrivilegeDto;

  @ApiPropertyOptional({ description: "专属特效特权卡（不传则不改；传整份）", type: NoblePrivilegeDto })
  @IsOptional()
  @IsObject({ message: "特效特权卡必须是对象" })
  @ValidateNested()
  @Type(() => NoblePrivilegeDto)
  effectPrivilege?: NoblePrivilegeDto;
}

/** 删除贵族等级的结果 */
export class RemoveNobleResultDto {
  @ApiProperty({ description: "被删除的档位 id" })
  id: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1）" })
  removed: number;
}
