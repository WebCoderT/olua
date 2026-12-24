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
import { RankRow } from "../../../database/rows";
import { RANK_TIERS } from "../../../common/constants/game-enums";
import { parseRebirthCosts, RebirthCost } from "../../../common/constants/rebirth-runtime";
import { ConfigAttributesDto, ConfigAttributeRangeDto, SoulRowShape } from "./title.dto";

/** 名称 / 描述 / 大段名的长度上限（与称号同一档） */
export const RANK_LABEL_MAX = 20;
/** 军衔晋升消耗上限（与转生费用 `REBIRTH_BIND_GOLD_COST_MAX` 同档） */
export const RANK_BIND_GOLD_MAX = 999_999_999;
export const RANK_TIER_MAX = 20;
export const RANK_DESCRIPTION_MAX = 200;
/** 军衔晋升最多配几种所需道具（与转生 `REBIRTH_COSTS_MAX` 同档） */
export const RANK_COSTS_MAX = 20;
/** 军衔晋升单项道具数量上限（与转生 `REBIRTH_COST_COUNT_MAX` 同档） */
export const RANK_COST_COUNT_MAX = 999_999;
/** 军衔晋升道具 id 长度上限 */
export const RANK_COST_ID_MAX = 64;
/** 军衔晋升所需道具的类别取值域（与转生一致：只收后台「物品配置」里的物品道具） */
export const RANK_COST_KINDS: readonly RebirthCost["kind"][] = ["item"];

/** 一条军衔晋升所需道具（响应 / 快照同形） */
export class RankCostDto {
  @ApiProperty({ description: "消耗类别：固定为 item（后台「物品配置」里的物品道具；绑定元宝走 bindGold）", enum: RANK_COST_KINDS })
  kind: RebirthCost["kind"];

  @ApiProperty({ description: "道具 id（items 表里的一行）" })
  id: string;

  @ApiProperty({ description: "所需数量" })
  count: number;
}

/** 管理端看到的一条军衔配置 */
export class RankDto {
  @ApiProperty({ description: "阶数（1..100；序列固定，不可增删行）" })
  level: number;

  @ApiProperty({ description: "衔名（如「陪戎校尉」）" })
  label: string;

  @ApiProperty({ description: "大段名（如「校尉」；10 段 × 10 阶）" })
  tier: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "晋到该阶消耗的绑定元宝（管理端在军衔编辑弹窗里直接配置；0 = 不收）" })
  bindGold: number;

  @ApiProperty({
    description: "晋到该阶所需物品道具清单（与转生 costs 同口径：只含后台「物品配置」里的物品；空数组 = 无额外道具）",
    type: [RankCostDto],
  })
  costs: RankCostDto[];

  @ApiProperty({ description: "八项属性加成", type: ConfigAttributesDto })
  attributes: ConfigAttributesDto;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: RankRow): RankDto {
    const dto = new RankDto();
    dto.level = row.level;
    dto.label = row.label;
    dto.tier = row.tier;
    dto.description = row.description;
    dto.bindGold = row.bind_gold;
    dto.costs = parseRebirthCosts(row.costs);
    dto.attributes = attributesFromRankRow(row);
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 军衔属性列 → 嵌套属性对象（与称号 / 战魂同一形状；属性列同构，直接借 SoulRowShape 表达） */
function attributesFromRankRow(row: RankRow): ConfigAttributesDto {
  const shape = row as RankRow & SoulRowShape;
  const range = (min: number, max: number): ConfigAttributeRangeDto => {
    const out = new ConfigAttributeRangeDto();
    out.min = min;
    out.max = max;
    return out;
  };
  const out = new ConfigAttributesDto();
  out.maxHp = shape.max_hp;
  out.hpRecover = shape.hp_recover;
  out.physicalAttack = range(shape.physical_attack_min, shape.physical_attack_max);
  out.magicAttack = range(shape.magic_attack_min, shape.magic_attack_max);
  out.taoistAttack = range(shape.taoist_attack_min, shape.taoist_attack_max);
  out.physicalDefense = range(shape.physical_defense_min, shape.physical_defense_max);
  out.magicDefense = range(shape.magic_defense_min, shape.magic_defense_max);
  out.taoistDefense = range(shape.taoist_defense_min, shape.taoist_defense_max);
  return out;
}

/** 军衔列表查询入参 */
export class RankQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配衔名 / 大段名 / 描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "按大段名筛（取值：" + RANK_TIERS.join(" / ") + "；枚举清单派生自客户端配置，不落 schema 以免中文联合类型进两端生成物）" })
  @IsOptional()
  @IsString({ message: "大段名必须是字符串" })
  @IsIn(RANK_TIERS, { message: "大段名取值不合法" })
  tier?: string;
}

/** 军衔分页结果 */
export class RankPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的军衔配置", type: [RankDto] })
  list: RankDto[];
}

/**
 * 编辑军衔入参（**部分更新**）
 *
 * **没有 Create / Delete**：军衔阶数序列固定（1..100），后台只允许改 ——
 * 这是有意不提供的能力，不是漏了（e2e 会固化「POST/DELETE 路由不存在」）。
 * 价格（bindGold = 晋升消耗，绑定元宝）与所需道具（costs）都在军衔编辑弹窗里直接配置
 * （#2375 / #2377，与转生配置的「转生费用 + 所需道具」同口径）；军衔没有单独的成长列表弹窗。
 */
export class UpdateRankDto {
  @ApiPropertyOptional({ description: "衔名（不传则不改）", maxLength: RANK_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "衔名必须是字符串" })
  @MinLength(1, { message: "衔名不能为空" })
  @MaxLength(RANK_LABEL_MAX, { message: `衔名最长 ${RANK_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "大段名（不传则不改）", maxLength: RANK_TIER_MAX })
  @IsOptional()
  @IsString({ message: "大段名必须是字符串" })
  @MinLength(1, { message: "大段名不能为空" })
  @MaxLength(RANK_TIER_MAX, { message: `大段名最长 ${RANK_TIER_MAX} 个字` })
  tier?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: RANK_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(RANK_DESCRIPTION_MAX, { message: `描述最长 ${RANK_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({
    description: `晋到该阶消耗的绑定元宝（不传则不改；管理端编辑弹窗里直接配置，0 = 不消耗，上限 ${RANK_BIND_GOLD_MAX}）`,
    minimum: 0,
    maximum: RANK_BIND_GOLD_MAX,
  })
  @IsOptional()
  @IsInt({ message: "价格必须是整数" })
  @Min(0, { message: "价格不能为负" })
  @Max(RANK_BIND_GOLD_MAX, { message: `价格不能超过 ${RANK_BIND_GOLD_MAX}` })
  bindGold?: number;

  @ApiPropertyOptional({
    description: `晋到该阶所需物品道具清单（传了就整份替换：删一行 = 不再需要；空数组 = 清空；最多 ${RANK_COSTS_MAX} 条，同 id 不得重复；只收后台「物品配置」里的物品）`,
    type: [RankCostDto],
  })
  @IsOptional()
  @IsArray({ message: "所需道具清单必须是数组" })
  @ArrayMaxSize(RANK_COSTS_MAX, { message: `所需道具清单最多 ${RANK_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => RankCostInputDto)
  costs?: RankCostInputDto[];

  @ApiPropertyOptional({
    description: "八项属性（**整份提交、整份替换**，不传则不改；区间型要求 0 ≤ min ≤ max）",
    type: ConfigAttributesDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributesDto)
  attributes?: ConfigAttributesDto;
}

/** 一条晋升所需道具的入参（编辑军衔用；与转生 `RebirthCostInputDto` 同形） */
export class RankCostInputDto {
  @ApiProperty({ description: "消耗类别：固定为 item", enum: RANK_COST_KINDS })
  @IsIn(RANK_COST_KINDS, { message: `消耗类别只能是 ${RANK_COST_KINDS.join(" / ")}` })
  kind: RebirthCost["kind"];

  @ApiPropertyOptional({
    description: "道具 id（必须是后台「物品配置」items 表里的 id；绑定元宝走独立的 bindGold 字段）",
    maxLength: RANK_COST_ID_MAX,
  })
  @IsOptional()
  @IsString({ message: "道具 id 必须是字符串" })
  @MaxLength(RANK_COST_ID_MAX, { message: `道具 id 最长 ${RANK_COST_ID_MAX} 个字符` })
  id?: string;

  @ApiProperty({ description: "所需数量", minimum: 1, maximum: RANK_COST_COUNT_MAX })
  @IsInt({ message: "消耗数量必须是整数" })
  @Min(1, { message: "消耗数量至少为 1" })
  @Max(RANK_COST_COUNT_MAX, { message: `消耗数量不能超过 ${RANK_COST_COUNT_MAX}` })
  count: number;
}
