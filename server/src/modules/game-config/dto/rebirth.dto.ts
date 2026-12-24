import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  REBIRTH_BIND_GOLD_COST_MAX,
  REBIRTH_COST_COUNT_MAX,
  REBIRTH_COST_ID_MAX,
  REBIRTH_COST_KINDS,
  REBIRTH_COSTS_MAX,
  REBIRTH_LABEL_MAX,
  REBIRTH_LEVEL_MAX,
  REBIRTH_LEVEL_MIN,
} from "../../../common/constants/rebirth";
import { parseBindGoldCost, parseRebirthCosts, RebirthCost } from "../../../common/constants/rebirth-runtime";
import { RebirthRow } from "../../../database/rows";

/** 一条转生所需道具（响应 / 快照同形） */
export class RebirthCostDto {
  @ApiProperty({ description: "消耗类别：固定为 item（后台「物品配置」里的物品道具；绑定元宝走 bindGoldCost）", enum: REBIRTH_COST_KINDS })
  kind: RebirthCost["kind"];

  @ApiProperty({ description: "道具 id（items 表里的一行）" })
  id: string;

  @ApiProperty({ description: "所需数量" })
  count: number;
}

/** 管理端看到的一条转生配置 */
export class RebirthDto {
  @ApiProperty({ description: "第几转（1 起连续；就是这个配置行的身份）" })
  times: number;

  @ApiProperty({ description: "这一转要求的累计等级（`当前等级 + 累计基准 >=` 即达标）" })
  levelNeed: number;

  @ApiProperty({ description: "展示名（客户端弹窗标题）" })
  label: string;

  @ApiProperty({ description: "转生费用（绑定元宝，角色账本扣；0 = 不收）", minimum: 0, maximum: REBIRTH_BIND_GOLD_COST_MAX })
  bindGoldCost: number;

  @ApiProperty({ description: "转生所需物品道具清单（只含后台「物品配置」里的物品；空数组 = 无额外道具）", type: [RebirthCostDto] })
  costs: RebirthCostDto[];

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: RebirthRow): RebirthDto {
    const dto = new RebirthDto();
    dto.times = row.times;
    dto.levelNeed = row.level_need;
    dto.label = row.label;
    dto.bindGoldCost = parseBindGoldCost(row.bind_gold_cost);
    dto.costs = parseRebirthCosts(row.costs);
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

/** 一条所需道具的入参（新建 / 编辑共用） */
export class RebirthCostInputDto {
  @ApiProperty({ description: "消耗类别：固定为 item", enum: REBIRTH_COST_KINDS })
  @IsIn(REBIRTH_COST_KINDS, { message: `消耗类别只能是 ${REBIRTH_COST_KINDS.join(" / ")}` })
  kind: RebirthCost["kind"];

  @ApiPropertyOptional({
    description: "道具 id（必须是后台「物品配置」items 表里的 id；货币道具与绑定元宝不在这里配）",
    maxLength: REBIRTH_COST_ID_MAX,
  })
  @IsOptional()
  @IsString({ message: "道具 id 必须是字符串" })
  @MaxLength(REBIRTH_COST_ID_MAX, { message: `道具 id 最长 ${REBIRTH_COST_ID_MAX} 个字符` })
  id?: string;

  @ApiProperty({ description: "所需数量", minimum: 1, maximum: REBIRTH_COST_COUNT_MAX })
  @IsInt({ message: "消耗数量必须是整数" })
  @Min(1, { message: "消耗数量至少为 1" })
  @Max(REBIRTH_COST_COUNT_MAX, { message: `消耗数量不能超过 ${REBIRTH_COST_COUNT_MAX}` })
  count: number;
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
    description: "这一转要求的累计等级（角色累计等级 `>=` 它才能转）",
    minimum: REBIRTH_LEVEL_MIN,
    example: 60,
  })
  @IsInt({ message: "门槛等级必须是整数" })
  @Min(REBIRTH_LEVEL_MIN, { message: `门槛等级至少为 ${REBIRTH_LEVEL_MIN}` })
  @Max(REBIRTH_LEVEL_MAX, { message: `门槛等级不能超过 ${REBIRTH_LEVEL_MAX}` })
  levelNeed: number;

  @ApiPropertyOptional({ description: "展示名（缺省「第 N 转」）", maxLength: REBIRTH_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "展示名必须是字符串" })
  @MinLength(1, { message: "展示名不能为空" })
  @MaxLength(REBIRTH_LABEL_MAX, { message: `展示名最长 ${REBIRTH_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({
    description: "转生费用（绑定元宝，角色账本扣；缺省 0 = 不收）",
    minimum: 0,
    maximum: REBIRTH_BIND_GOLD_COST_MAX,
  })
  @IsOptional()
  @IsInt({ message: "转生费用必须是整数" })
  @Min(0, { message: "转生费用不能为负" })
  @Max(REBIRTH_BIND_GOLD_COST_MAX, { message: `转生费用不能超过 ${REBIRTH_BIND_GOLD_COST_MAX}` })
  bindGoldCost?: number;

  @ApiPropertyOptional({
    description: `转生所需物品道具清单（可空；最多 ${REBIRTH_COSTS_MAX} 条，同 id 不得重复；只收后台「物品配置」里的物品）`,
    type: [RebirthCostInputDto],
  })
  @IsOptional()
  @IsArray({ message: "消耗清单必须是数组" })
  @ArrayMaxSize(REBIRTH_COSTS_MAX, { message: `消耗清单最多 ${REBIRTH_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => RebirthCostInputDto)
  costs?: RebirthCostInputDto[];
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

  @ApiPropertyOptional({ description: "展示名（不传则不改）", maxLength: REBIRTH_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "展示名必须是字符串" })
  @MinLength(1, { message: "展示名不能为空" })
  @MaxLength(REBIRTH_LABEL_MAX, { message: `展示名最长 ${REBIRTH_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({
    description: "转生费用（绑定元宝，角色账本扣；不传则不改；0 = 清空费用）",
    minimum: 0,
    maximum: REBIRTH_BIND_GOLD_COST_MAX,
  })
  @IsOptional()
  @IsInt({ message: "转生费用必须是整数" })
  @Min(0, { message: "转生费用不能为负" })
  @Max(REBIRTH_BIND_GOLD_COST_MAX, { message: `转生费用不能超过 ${REBIRTH_BIND_GOLD_COST_MAX}` })
  bindGoldCost?: number;

  @ApiPropertyOptional({
    description: "转生所需物品道具清单（传了就整份替换：删一行 = 不再需要；空数组 = 清空；只收后台「物品配置」里的物品）",
    type: [RebirthCostInputDto],
  })
  @IsOptional()
  @IsArray({ message: "消耗清单必须是数组" })
  @ArrayMaxSize(REBIRTH_COSTS_MAX, { message: `消耗清单最多 ${REBIRTH_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => RebirthCostInputDto)
  costs?: RebirthCostInputDto[];
}

/** 删除一转的结果 */
export class RemoveRebirthResultDto {
  @ApiProperty({ description: "被删掉的第几转" })
  times: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}
