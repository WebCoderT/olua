import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNumber,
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
  SAMSARA_ATTR_MAX,
  SAMSARA_COST_COUNT_MAX,
  SAMSARA_COSTS_MAX,
  SAMSARA_CRIT_DAMAGE_MAX,
  SAMSARA_LABEL_MAX,
  SAMSARA_RATE_MAX,
} from "../../../common/constants/samsara";
import { ConfigAttributeRangeDto } from "./title.dto";

/**
 * 一道的加成（白名单；0 / 缺省 = 这一项不参与）
 *
 * 特殊项（暴击率 / 暴击倍率 / 破甲率）置顶 —— 它们是这个玩法的核心；
 * 面板项与称号共用 `ConfigAttributeRangeDto` 的 `{min, max}` 形状，管理端直接复用同一套编辑器。
 */
export class SamsaraBonusesDto {
  @ApiPropertyOptional({ description: "暴击率加成（0~1；0 = 不参与，本批只配置不接线）", minimum: 0, maximum: SAMSARA_RATE_MAX })
  @IsOptional()
  @IsNumber({}, { message: "暴击率必须是数字" })
  @Min(0, { message: "暴击率不能为负" })
  @Max(SAMSARA_RATE_MAX, { message: `暴击率不能超过 ${SAMSARA_RATE_MAX}` })
  critRate?: number;

  @ApiPropertyOptional({ description: "暴击倍率加成（0.2 = 暴击倍率 +0.2；不是相乘）", minimum: 0, maximum: SAMSARA_CRIT_DAMAGE_MAX })
  @IsOptional()
  @IsNumber({}, { message: "暴击倍率必须是数字" })
  @Min(0, { message: "暴击倍率不能为负" })
  @Max(SAMSARA_CRIT_DAMAGE_MAX, { message: `暴击倍率不能超过 ${SAMSARA_CRIT_DAMAGE_MAX}` })
  critDamage?: number;

  @ApiPropertyOptional({ description: "破甲率加成（0~1；0.1 = 10%，本批只配置不接伤害公式）", minimum: 0, maximum: SAMSARA_RATE_MAX })
  @IsOptional()
  @IsNumber({}, { message: "破甲率必须是数字" })
  @Min(0, { message: "破甲率不能为负" })
  @Max(SAMSARA_RATE_MAX, { message: `破甲率不能超过 ${SAMSARA_RATE_MAX}` })
  defIgnore?: number;

  @ApiPropertyOptional({ description: "生命上限加成（0 = 不参与）", minimum: 0, maximum: SAMSARA_ATTR_MAX })
  @IsOptional()
  @IsInt({ message: "生命上限加成必须是整数" })
  @Min(0, { message: "生命上限加成不能为负" })
  @Max(SAMSARA_ATTR_MAX, { message: `生命上限加成不能超过 ${SAMSARA_ATTR_MAX}` })
  maxHp?: number;

  @ApiPropertyOptional({ description: "魔法上限加成（0 = 不参与）", minimum: 0, maximum: SAMSARA_ATTR_MAX })
  @IsOptional()
  @IsInt({ message: "魔法上限加成必须是整数" })
  @Min(0, { message: "魔法上限加成不能为负" })
  @Max(SAMSARA_ATTR_MAX, { message: `魔法上限加成不能超过 ${SAMSARA_ATTR_MAX}` })
  maxMp?: number;

  @ApiPropertyOptional({ description: "每 5 秒回血加成（0 = 不参与）", minimum: 0, maximum: SAMSARA_ATTR_MAX })
  @IsOptional()
  @IsInt({ message: "回血加成必须是整数" })
  @Min(0, { message: "回血加成不能为负" })
  @Max(SAMSARA_ATTR_MAX, { message: `回血加成不能超过 ${SAMSARA_ATTR_MAX}` })
  hpRecover?: number;

  @ApiPropertyOptional({ description: "物理攻击区间加成", type: ConfigAttributeRangeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  physicalAttack?: ConfigAttributeRangeDto;

  @ApiPropertyOptional({ description: "魔法攻击区间加成", type: ConfigAttributeRangeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  magicAttack?: ConfigAttributeRangeDto;

  @ApiPropertyOptional({ description: "道术攻击区间加成", type: ConfigAttributeRangeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  taoistAttack?: ConfigAttributeRangeDto;

  @ApiPropertyOptional({ description: "物理防御区间加成", type: ConfigAttributeRangeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  physicalDefense?: ConfigAttributeRangeDto;

  @ApiPropertyOptional({ description: "魔法防御区间加成", type: ConfigAttributeRangeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  magicDefense?: ConfigAttributeRangeDto;

  @ApiPropertyOptional({ description: "道术防御区间加成", type: ConfigAttributeRangeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  taoistDefense?: ConfigAttributeRangeDto;
}

/** 一行晋升材料（存在 samsara_costs 表里） */
export class SamsaraCostDto {
  @ApiProperty({ description: "物品 id（items 表里的 MATERIAL / OTHER）" })
  goodId: string;

  @ApiProperty({ description: "晋升到下一道所需数量" })
  count: number;

  @ApiProperty({ description: "展示顺序（0 起；等于提交数组下标）" })
  sortOrder: number;
}

/** 管理端一行六道配置（材料随行返回，不另开详情接口） */
export class SamsaraPathDto {
  @ApiProperty({ description: "行 id（服务端 max(id)+1 分配，删后不复用）" })
  id: number;

  @ApiProperty({ description: "展示名，如「畜生道」" })
  label: string;

  @ApiProperty({ description: "晋升链顺序（0 起；唯一）" })
  sortOrder: number;

  @ApiProperty({ description: "页面说明文案" })
  description: string;

  @ApiProperty({ description: "预留图标路径（可空）" })
  icon: string;

  @ApiProperty({ description: "本道的固定加成（只生效当前道，不叠低阶）", type: SamsaraBonusesDto })
  bonuses: SamsaraBonusesDto;

  @ApiProperty({ description: "晋升下一道所需材料（最后一道可为空）", type: [SamsaraCostDto] })
  costs: SamsaraCostDto[];

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;
}

/** 六道分页结果 */
export class SamsaraPathPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的六道配置（按 sortOrder 升序）", type: [SamsaraPathDto] })
  list: SamsaraPathDto[];
}

/** 列表查询（keyword 模糊匹配 id / 名称） */
export class SamsaraPathQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 晋升材料入参（新建 / 编辑共用；顺序 = 数组下标） */
export class SamsaraCostInputDto {
  @ApiProperty({ description: "物品 id（必须存在于 items 表且为 MATERIAL / OTHER）", maxLength: 64 })
  @IsString({ message: "物品 id 必须是字符串" })
  @MinLength(1, { message: "物品 id 不能为空" })
  @MaxLength(64, { message: "物品 id 最长 64 个字符" })
  goodId: string;

  @ApiProperty({ description: "所需数量", minimum: 1, maximum: SAMSARA_COST_COUNT_MAX })
  @IsInt({ message: "材料数量必须是整数" })
  @Min(1, { message: "材料数量至少为 1" })
  @Max(SAMSARA_COST_COUNT_MAX, { message: `材料数量不能超过 ${SAMSARA_COST_COUNT_MAX}` })
  count: number;
}

/** 新建一道（id / 顺序由服务端分配） */
export class CreateSamsaraPathDto {
  @ApiProperty({ description: "展示名", minLength: 1, maxLength: SAMSARA_LABEL_MAX })
  @IsString({ message: "道名必须是字符串" })
  @MinLength(1, { message: "道名不能为空" })
  @MaxLength(SAMSARA_LABEL_MAX, { message: `道名最长 ${SAMSARA_LABEL_MAX} 个字` })
  label: string;

  @ApiPropertyOptional({ description: "页面说明文案（缺省空串）" })
  @IsOptional()
  @IsString({ message: "说明必须是字符串" })
  description?: string;

  @ApiPropertyOptional({ description: "预留图标路径（缺省空串）" })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  icon?: string;

  @ApiPropertyOptional({ description: "本道固定加成（缺省全 0）", type: SamsaraBonusesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SamsaraBonusesDto)
  bonuses?: SamsaraBonusesDto;

  @ApiPropertyOptional({
    description: `晋升下一道的材料（可空；最多 ${SAMSARA_COSTS_MAX} 种，同 goodId 不得重复）`,
    type: [SamsaraCostInputDto],
  })
  @IsOptional()
  @IsArray({ message: "材料清单必须是数组" })
  @ArrayMaxSize(SAMSARA_COSTS_MAX, { message: `材料清单最多 ${SAMSARA_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => SamsaraCostInputDto)
  costs?: SamsaraCostInputDto[];
}

/** 编辑一道（部分更新；id / sortOrder 不在这里改，排序走 PUT order） */
export class UpdateSamsaraPathDto {
  @ApiPropertyOptional({ description: "展示名（不传则不改）", minLength: 1, maxLength: SAMSARA_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "道名必须是字符串" })
  @MinLength(1, { message: "道名不能为空" })
  @MaxLength(SAMSARA_LABEL_MAX, { message: `道名最长 ${SAMSARA_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "页面说明文案（不传则不改）" })
  @IsOptional()
  @IsString({ message: "说明必须是字符串" })
  description?: string;

  @ApiPropertyOptional({ description: "预留图标路径（不传则不改）" })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  icon?: string;

  @ApiPropertyOptional({ description: "本道固定加成（整份替换；传空对象 = 清空加成）", type: SamsaraBonusesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SamsaraBonusesDto)
  bonuses?: SamsaraBonusesDto;

  @ApiPropertyOptional({
    description: "晋升材料（传了就整份替换：删一行 = 不要这种材料；空数组 = 清空）",
    type: [SamsaraCostInputDto],
  })
  @IsOptional()
  @IsArray({ message: "材料清单必须是数组" })
  @ArrayMaxSize(SAMSARA_COSTS_MAX, { message: `材料清单最多 ${SAMSARA_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => SamsaraCostInputDto)
  costs?: SamsaraCostInputDto[];
}

/** 整链重排：ids 必须与当前全部行一一对应 */
export class ReorderSamsaraDto {
  @ApiProperty({ description: "按新顺序排列的全部行 id（不多、不少、不重复）", type: [Number], minItems: 1 })
  @IsArray({ message: "ids 必须是数组" })
  @ArrayMinSize(1, { message: "ids 不能为空" })
  @IsInt({ each: true, message: "行 id 必须是整数" })
  ids: number[];
}

/** 删除结果 */
export class RemoveSamsaraPathResultDto {
  @ApiProperty({ description: "被删掉的行 id" })
  id: number;

  @ApiProperty({ description: "实际删除的道行数（正常为 1）" })
  removed: number;

  @ApiProperty({ description: "连带删除的材料行数" })
  removedCosts: number;
}
