import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from "class-validator";

/** 名称不能只含空白字符（`@MinLength(1)` 对纯空格会通过） */
const ACTIVITY_NAME_NON_BLANK = /\S/;
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { ACTIVITY_KEY_MAX, ACTIVITY_KEY_PATTERN, ACTIVITY_NAME_MAX } from "../../../common/constants/activity";
import { ActivityEntryRow } from "../../../database/rows";

/** 管理端看到的一条客户端活动入口 */
export class ActivityEntryDto {
  @ApiProperty({ description: "活动 id（服务端分配，新建时不用传）" })
  id: string;

  @ApiProperty({ description: "活动名称（如「魔龙宝藏」）" })
  name: string;

  @ApiProperty({ description: "固定 key（与客户端按钮脚本上的 activityKey 一致）" })
  key: string;

  @ApiProperty({ description: "是否开启（客户端据此显示对应入口）" })
  enabled: boolean;

  @ApiProperty({ description: "展示顺序（小在前）" })
  sortOrder: number;

  @ApiProperty({ description: "关联到该活动的奖池数" })
  poolCount: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: ActivityEntryRow, poolCount: number): ActivityEntryDto {
    const dto = new ActivityEntryDto();
    dto.id = row.id;
    dto.name = row.name;
    dto.key = row.key;
    dto.enabled = row.enabled === 1;
    dto.sortOrder = row.sort_order;
    dto.poolCount = poolCount;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 活动分页结果 */
export class ActivityEntryPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的活动入口", type: [ActivityEntryDto] })
  list: ActivityEntryDto[];
}

/** 活动列表查询入参 */
export class ActivityEntryQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 固定 key" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 新建活动：名称 + 固定 key 是必填，其余可省 */
export class CreateActivityEntryDto {
  @ApiProperty({ description: "活动名称", minLength: 1, maxLength: ACTIVITY_NAME_MAX })
  @IsString({ message: "活动名称必须是字符串" })
  @MinLength(1, { message: "活动名称不能为空" })
  @MaxLength(ACTIVITY_NAME_MAX, { message: `活动名称最长 ${ACTIVITY_NAME_MAX} 个字` })
  @Matches(ACTIVITY_NAME_NON_BLANK, { message: "活动名称不能只含空白字符" })
  name: string;

  @ApiProperty({
    description: "固定 key（小写字母开头，只含小写字母 / 数字 / 下划线；与客户端按钮脚本上的 activityKey 一致）",
    minLength: 1,
    maxLength: ACTIVITY_KEY_MAX,
    example: "mo_long_bao_zang",
  })
  @IsString({ message: "固定 key 必须是字符串" })
  @MinLength(1, { message: "固定 key 不能为空" })
  @MaxLength(ACTIVITY_KEY_MAX, { message: `固定 key 最长 ${ACTIVITY_KEY_MAX} 个字符` })
  @Matches(ACTIVITY_KEY_PATTERN, { message: "固定 key 只能由小写字母开头，后接小写字母 / 数字 / 下划线" })
  key: string;

  @ApiPropertyOptional({ description: "是否开启（缺省 true）" })
  @IsOptional()
  @IsBoolean({ message: "开启开关必须是布尔值" })
  enabled?: boolean;

  @ApiPropertyOptional({ description: "展示顺序（缺省排在最后）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "展示顺序必须是整数" })
  @Min(0, { message: "展示顺序不能为负" })
  sortOrder?: number;
}

/** 编辑活动（部分更新；id 不可改，key 改了要同步奖池与客户端脚本） */
export class UpdateActivityEntryDto {
  @ApiPropertyOptional({ description: "活动名称（不传则不改）", minLength: 1, maxLength: ACTIVITY_NAME_MAX })
  @IsOptional()
  @IsString({ message: "活动名称必须是字符串" })
  @MinLength(1, { message: "活动名称不能为空" })
  @MaxLength(ACTIVITY_NAME_MAX, { message: `活动名称最长 ${ACTIVITY_NAME_MAX} 个字` })
  @Matches(ACTIVITY_NAME_NON_BLANK, { message: "活动名称不能只含空白字符" })
  name?: string;

  @ApiPropertyOptional({ description: "固定 key（不传则不改；改了要同步奖池与客户端脚本）", minLength: 1, maxLength: ACTIVITY_KEY_MAX })
  @IsOptional()
  @IsString({ message: "固定 key 必须是字符串" })
  @MinLength(1, { message: "固定 key 不能为空" })
  @MaxLength(ACTIVITY_KEY_MAX, { message: `固定 key 最长 ${ACTIVITY_KEY_MAX} 个字符` })
  @Matches(ACTIVITY_KEY_PATTERN, { message: "固定 key 只能由小写字母开头，后接小写字母 / 数字 / 下划线" })
  key?: string;

  @ApiPropertyOptional({ description: "是否开启（不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "开启开关必须是布尔值" })
  enabled?: boolean;

  @ApiPropertyOptional({ description: "展示顺序（不传则不改）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "展示顺序必须是整数" })
  @Min(0, { message: "展示顺序不能为负" })
  sortOrder?: number;
}

/** 删除结果 */
export class RemoveActivityEntryResultDto {
  @ApiProperty({ description: "被删除的活动 id" })
  id: string;

  @ApiProperty({ description: "实际删除的行数（正常为 1）" })
  removed: number;
}
