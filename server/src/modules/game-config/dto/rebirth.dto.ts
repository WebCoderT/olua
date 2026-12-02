import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  REBIRTH_LABEL_MAX,
  REBIRTH_LEVEL_MAX,
  REBIRTH_LEVEL_MIN,
  REBIRTH_RATE_MAX,
  REBIRTH_RATE_MIN,
} from "../../../common/constants/rebirth";
import { RebirthRow } from "../../../database/rows";

/** 管理端看到的一条转生配置 */
export class RebirthDto {
  @ApiProperty({ description: "第几转（1 起连续；就是这个配置行的身份）" })
  times: number;

  @ApiProperty({ description: "这一转要求的最低等级（`>=` 即达标）" })
  levelNeed: number;

  @ApiProperty({ description: "达到这一转之后的属性倍率（只乘等级曲线那一份；2 = 翻一倍）" })
  attrRate: number;

  @ApiProperty({ description: "展示名（客户端弹窗标题）" })
  label: string;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: RebirthRow): RebirthDto {
    const dto = new RebirthDto();
    dto.times = row.times;
    dto.levelNeed = row.level_need;
    dto.attrRate = row.attr_rate;
    dto.label = row.label;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 转生配置列表查询入参 */
export class RebirthQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配展示名" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 转生配置分页结果 */
export class RebirthPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的转生配置", type: [RebirthDto] })
  list: RebirthDto[];
}

/**
 * 新建一转
 *
 * **`times` 不接受入参**：永远接在最后一转后面（`max(times) + 1`）—— 与成长线新建
 * 「一律 max+1 进链」同一个理由（#1643）：跳号会让「第 1 转还没配就转第 2 转」
 * 这种状态出现，而 `nextRebirthOf` 只认 `reborn + 1`，那些号会永远转不了。
 */
export class CreateRebirthDto {
  @ApiProperty({
    description: "这一转要求的最低等级（角色等级 `>=` 它才能转）",
    minimum: REBIRTH_LEVEL_MIN,
    example: 1000,
  })
  @IsInt({ message: "门槛等级必须是整数" })
  @Min(REBIRTH_LEVEL_MIN, { message: `门槛等级至少为 ${REBIRTH_LEVEL_MIN}` })
  @Max(REBIRTH_LEVEL_MAX, { message: `门槛等级不能超过 ${REBIRTH_LEVEL_MAX}` })
  levelNeed: number;

  @ApiPropertyOptional({
    description: `属性倍率（缺省 = 上一转 +1，即 1 转 ×2 / 2 转 ×3），${REBIRTH_RATE_MIN} ~ ${REBIRTH_RATE_MAX}`,
    minimum: REBIRTH_RATE_MIN,
    example: 2,
  })
  @IsOptional()
  @IsNumber({}, { message: "属性倍率必须是数字" })
  @Min(REBIRTH_RATE_MIN, { message: `属性倍率至少为 ${REBIRTH_RATE_MIN}` })
  @Max(REBIRTH_RATE_MAX, { message: `属性倍率不能超过 ${REBIRTH_RATE_MAX}` })
  attrRate?: number;

  @ApiPropertyOptional({ description: "展示名（缺省「第 N 转」）", maxLength: REBIRTH_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "展示名必须是字符串" })
  @MinLength(1, { message: "展示名不能为空" })
  @MaxLength(REBIRTH_LABEL_MAX, { message: `展示名最长 ${REBIRTH_LABEL_MAX} 个字` })
  label?: string;
}

/**
 * 编辑一转（部分更新）
 *
 * `times` 不可改（路径参数就是主键）：改次数等于把「第 2 转」变成「第 3 转」，
 * 已经转过的玩家历史会对不上。
 */
export class UpdateRebirthDto {
  @ApiPropertyOptional({ description: "门槛等级（不传则不改）", minimum: REBIRTH_LEVEL_MIN })
  @IsOptional()
  @IsInt({ message: "门槛等级必须是整数" })
  @Min(REBIRTH_LEVEL_MIN, { message: `门槛等级至少为 ${REBIRTH_LEVEL_MIN}` })
  @Max(REBIRTH_LEVEL_MAX, { message: `门槛等级不能超过 ${REBIRTH_LEVEL_MAX}` })
  levelNeed?: number;

  @ApiPropertyOptional({ description: "属性倍率（不传则不改；改完全服立即生效）", minimum: REBIRTH_RATE_MIN })
  @IsOptional()
  @IsNumber({}, { message: "属性倍率必须是数字" })
  @Min(REBIRTH_RATE_MIN, { message: `属性倍率至少为 ${REBIRTH_RATE_MIN}` })
  @Max(REBIRTH_RATE_MAX, { message: `属性倍率不能超过 ${REBIRTH_RATE_MAX}` })
  attrRate?: number;

  @ApiPropertyOptional({ description: "展示名（不传则不改）", maxLength: REBIRTH_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "展示名必须是字符串" })
  @MinLength(1, { message: "展示名不能为空" })
  @MaxLength(REBIRTH_LABEL_MAX, { message: `展示名最长 ${REBIRTH_LABEL_MAX} 个字` })
  label?: string;
}

/** 删除一转的结果 */
export class RemoveRebirthResultDto {
  @ApiProperty({ description: "被删掉的第几转" })
  times: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}
