import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { ACQUIRE_CHANNELS } from "../../../common/constants/game-config";
import { parseRebirthCosts } from "../../../common/constants/rebirth-runtime";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { TitleRow } from "../../../database/rows";
import { IconDisplayDto, IconDisplayInputDto } from "./icon-display.dto";
import { GROWTH_BIND_GOLD_MAX, ITEM_COSTS_MAX, ItemCostDto, ItemCostInputDto } from "./item-cost.dto";

/** 名称 / 描述 / 动画资源的长度上限（描述给宽一点，是给运营写玩法说明的） */
export const TITLE_LABEL_MAX = 20;
export const TITLE_DESCRIPTION_MAX = 200;
export const TITLE_ANIMATION_MAX = 100;

/** 一项区间型属性（下限 / 上限；跨字段的大小关系由 service 合并后校验） */
export class ConfigAttributeRangeDto {
  @ApiProperty({ description: "下限", minimum: 0 })
  @IsInt({ message: "属性下限必须是整数" })
  @Min(0, { message: "属性下限不能为负" })
  min: number;

  @ApiProperty({ description: "上限", minimum: 0 })
  @IsInt({ message: "属性上限必须是整数" })
  @Min(0, { message: "属性上限不能为负" })
  max: number;
}

/** 八项属性（与客户端 TitleAttributes / SoulAttributes 同构；整份提交、整份替换） */
export class ConfigAttributesDto {
  @ApiProperty({ description: "生命上限加成" })
  @IsInt({ message: "maxHp 必须是整数" })
  @Min(0, { message: "maxHp 不能为负" })
  maxHp: number;

  @ApiProperty({ description: "每 5 秒回血" })
  @IsInt({ message: "hpRecover 必须是整数" })
  @Min(0, { message: "hpRecover 不能为负" })
  hpRecover: number;

  @ApiProperty({ description: "物理攻击 [下限, 上限]", type: ConfigAttributeRangeDto })
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  physicalAttack: ConfigAttributeRangeDto;

  @ApiProperty({ description: "魔法攻击 [下限, 上限]", type: ConfigAttributeRangeDto })
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  magicAttack: ConfigAttributeRangeDto;

  @ApiProperty({ description: "道术攻击 [下限, 上限]", type: ConfigAttributeRangeDto })
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  taoistAttack: ConfigAttributeRangeDto;

  @ApiProperty({ description: "物理防御 [下限, 上限]", type: ConfigAttributeRangeDto })
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  physicalDefense: ConfigAttributeRangeDto;

  @ApiProperty({ description: "魔法防御 [下限, 上限]", type: ConfigAttributeRangeDto })
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  magicDefense: ConfigAttributeRangeDto;

  @ApiProperty({ description: "道术防御 [下限, 上限]", type: ConfigAttributeRangeDto })
  @ValidateNested()
  @Type(() => ConfigAttributeRangeDto)
  taoistDefense: ConfigAttributeRangeDto;
}

/** 管理端看到的一条称号配置 */
export class TitleDto {
  @ApiProperty({ description: "行 id（#1727 起由服务端分配，运营不填也改不了；序号本身没有业务含义）" })
  id: number;

  @ApiProperty({ description: "名称" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "动画资源目录（resources 相对路径）" })
  animation: string;

  @ApiProperty({ description: "动画帧率" })
  animationFrameRate: number;

  @ApiProperty({ description: "升到该级消耗的绑定元宝（管理端在称号编辑弹窗里配置；0 = 不收）" })
  bindGold: number;

  @ApiProperty({
    description: "升到该级所需物品道具清单（与转生 / 军衔同口径：只含后台「物品配置」里的物品；空数组 = 无额外道具）",
    type: [ItemCostDto],
  })
  costs: ItemCostDto[];

  @ApiProperty({ description: "获得渠道", enum: [...ACQUIRE_CHANNELS] })
  acquireChannel: string;

  @ApiProperty({
    description: "称号成长列表顺序（仅 upgrade 渠道的行持有，1 起；拖动排序改的就是它）",
    nullable: true,
    type: Number,
  })
  upgradeOrder: number | null;

  @ApiProperty({ description: "八项属性加成", type: ConfigAttributesDto })
  attributes: ConfigAttributesDto;

  @ApiPropertyOptional({
    description: "图标展示配置（48×48 槽内的动态/静态、偏移、缩放；没有配置行时客户端回退缺省）",
    type: IconDisplayDto,
    nullable: true,
  })
  @ValidateNested()
  @Type(() => IconDisplayDto)
  iconDisplay: IconDisplayDto | null;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: TitleRow, iconDisplay: IconDisplayDto | null = null): TitleDto {
    const dto = new TitleDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.animation = row.animation;
    dto.animationFrameRate = row.animation_frame_rate;
    dto.bindGold = row.bind_gold;
    dto.costs = parseRebirthCosts(row.costs);
    dto.acquireChannel = row.acquire_channel;
    dto.upgradeOrder = row.upgrade_order;
    dto.attributes = attributesFromRow(row);
    dto.iconDisplay = iconDisplay;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 拍平的属性列 → 与客户端同构的嵌套对象（TitleRow / SoulRow 共用这一份转换） */
export function attributesFromRow(row: TitleRow | SoulRowShape): ConfigAttributesDto {
  const out = new ConfigAttributesDto();
  out.maxHp = row.max_hp;
  out.hpRecover = row.hp_recover;
  out.physicalAttack = range(row.physical_attack_min, row.physical_attack_max);
  out.magicAttack = range(row.magic_attack_min, row.magic_attack_max);
  out.taoistAttack = range(row.taoist_attack_min, row.taoist_attack_max);
  out.physicalDefense = range(row.physical_defense_min, row.physical_defense_max);
  out.magicDefense = range(row.magic_defense_min, row.magic_defense_max);
  out.taoistDefense = range(row.taoist_defense_min, row.taoist_defense_max);
  return out;
}

function range(min: number, max: number): ConfigAttributeRangeDto {
  const out = new ConfigAttributeRangeDto();
  out.min = min;
  out.max = max;
  return out;
}

/** attributesFromRow 能接受的行形状（TitleRow / SoulRow 的属性列同构） */
export type SoulRowShape = Pick<
  TitleRow,
  | "max_hp"
  | "hp_recover"
  | "physical_attack_min"
  | "physical_attack_max"
  | "magic_attack_min"
  | "magic_attack_max"
  | "taoist_attack_min"
  | "taoist_attack_max"
  | "physical_defense_min"
  | "physical_defense_max"
  | "magic_defense_min"
  | "magic_defense_max"
  | "taoist_defense_min"
  | "taoist_defense_max"
>;

/** 称号列表查询入参 */
export class TitleQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配名称与描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "获得渠道筛选", enum: [...ACQUIRE_CHANNELS] })
  @IsOptional()
  @IsString({ message: "获得渠道必须是字符串" })
  @IsIn([...ACQUIRE_CHANNELS], { message: "获得渠道取值不合法" })
  acquireChannel?: string;
}

/** 称号分页结果 */
export class TitlePageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的称号配置", type: [TitleDto] })
  list: TitleDto[];
}

/**
 * 成长列表重排入参（**整串提交**；战魂用这一份，字段是阶数）
 *
 * `levels` 就是拖完后的完整顺序（按阶数列出，第 1 个是列表第 1 位）。
 * 服务端要求它**恰好等于**全部阶数集合 —— 多、少、重复都拒收：整串提交保证运营
 * 看到的顺序就是落库的顺序，没有增量合并的歧义。
 */
export class UpgradeOrderDto {
  @ApiProperty({ description: "重排后的阶数全序列（须与当前阶数集合完全一致）", type: [Number] })
  @IsArray({ message: "levels 必须是数组" })
  @IsInt({ each: true, message: "levels 里必须是整数阶数" })
  @Min(1, { each: true, message: "levels 从 1 起" })
  levels: number[];
}

/**
 * 称号成长列表重排入参（**整串提交**，#1727：行 id 替代等级号）
 *
 * `ids` 就是拖完后的完整顺序（按行 id 列出，第 1 个是列表第 1 位）。
 * 服务端要求它**恰好等于**当前 upgrade 渠道的行 id 集合 —— 多、少、重复、混入非 upgrade
 * 渠道的行都拒收：整串提交保证运营看到的顺序就是落库的顺序，没有增量合并的歧义。
 */
export class TitleUpgradeOrderDto {
  @ApiProperty({ description: "重排后的称号行 id 全序列（须与当前 upgrade 渠道的 id 集合完全一致）", type: [Number] })
  @IsArray({ message: "ids 必须是数组" })
  @IsInt({ each: true, message: "ids 里必须是整数" })
  @Min(1, { each: true, message: "ids 从 1 起" })
  ids: number[];
}

/**
 * 新建称号入参（#1727 起**不带行 id**）
 *
 * 行 id 由服务端分配（`max(id)+1`）：运营只需要写「叫什么、长什么样、给什么属性」，
 * 序号没有任何业务含义（哪一档在前只由成长列表决定）。所以这里没有可填的编号，
 * 也没有「撞号 409」这回事。
 *
 * 升级顺序与 id 无关：`acquireChannel = "upgrade"` 时自动追加到成长列表尾
 * （`maxUpgradeOrder + 1`），之后要调顺序仍只能拖成长列表。
 * 资源不校验素材是否存在（与传送点 / NPC 同口径）：填错的 key 客户端跳过不播。
 */
export class CreateTitleDto {
  @ApiProperty({ description: "名称", maxLength: TITLE_LABEL_MAX })
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(TITLE_LABEL_MAX, { message: `名称最长 ${TITLE_LABEL_MAX} 个字` })
  label: string;

  @ApiPropertyOptional({ description: "描述（缺省空串）", maxLength: TITLE_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(TITLE_DESCRIPTION_MAX, { message: `描述最长 ${TITLE_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiProperty({
    description: "动画资源目录（resources 相对路径，从 GET /admin/titles/animations 的清单里选）",
    maxLength: TITLE_ANIMATION_MAX,
  })
  @IsString({ message: "动画资源必须是字符串" })
  @MinLength(1, { message: "动画资源不能为空" })
  @MaxLength(TITLE_ANIMATION_MAX, { message: `动画资源最长 ${TITLE_ANIMATION_MAX} 个字` })
  animation: string;

  @ApiPropertyOptional({ description: "动画帧率（缺省 10）", minimum: 1 })
  @IsOptional()
  @IsInt({ message: "帧率必须是整数" })
  @Min(1, { message: "帧率至少为 1" })
  animationFrameRate?: number;

  @ApiPropertyOptional({
    description: `升到该级消耗的绑定元宝（缺省 0；上限 ${GROWTH_BIND_GOLD_MAX}）`,
    minimum: 0,
    maximum: GROWTH_BIND_GOLD_MAX,
  })
  @IsOptional()
  @IsInt({ message: "价格必须是整数" })
  @Min(0, { message: "价格不能为负" })
  @Max(GROWTH_BIND_GOLD_MAX, { message: `价格不能超过 ${GROWTH_BIND_GOLD_MAX}` })
  bindGold?: number;

  @ApiPropertyOptional({
    description: `升到该级所需物品道具清单（最多 ${ITEM_COSTS_MAX} 条，同 id 不得重复；只收后台「物品配置」里的物品）`,
    type: [ItemCostInputDto],
  })
  @IsOptional()
  @IsArray({ message: "所需道具清单必须是数组" })
  @ArrayMaxSize(ITEM_COSTS_MAX, { message: `所需道具清单最多 ${ITEM_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => ItemCostInputDto)
  costs?: ItemCostInputDto[];

  @ApiPropertyOptional({
    description: `获得渠道（缺省 unavailable = 先不放出来）；切到 upgrade 时自动追加到成长列表尾`,
    enum: [...ACQUIRE_CHANNELS],
  })
  @IsOptional()
  @IsString({ message: "获得渠道必须是字符串" })
  @IsIn([...ACQUIRE_CHANNELS], { message: "获得渠道取值不合法" })
  acquireChannel?: string;

  @ApiPropertyOptional({
    description: "八项属性（缺省全 0；区间型要求 0 ≤ min ≤ max）",
    type: ConfigAttributesDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributesDto)
  attributes?: ConfigAttributesDto;

  @ApiPropertyOptional({
    description: "图标展示配置（新建时一起写；不传 = 静态缺省）",
    type: IconDisplayInputDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => IconDisplayInputDto)
  iconDisplay?: IconDisplayInputDto;
}

/**
 * 编辑称号入参（**部分更新**）
 *
 * 新建走 `CreateTitleDto`（#1727），删除走 `DELETE /admin/titles/{id}` ——
 * 行可以增删，但**升级链仍只由成长列表拖拽决定**（改内容不改顺序）。
 */
export class UpdateTitleDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: TITLE_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(TITLE_LABEL_MAX, { message: `名称最长 ${TITLE_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: TITLE_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(TITLE_DESCRIPTION_MAX, { message: `描述最长 ${TITLE_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "动画资源目录（不传则不改）", maxLength: TITLE_ANIMATION_MAX })
  @IsOptional()
  @IsString({ message: "动画资源必须是字符串" })
  @MinLength(1, { message: "动画资源不能为空" })
  @MaxLength(TITLE_ANIMATION_MAX, { message: `动画资源最长 ${TITLE_ANIMATION_MAX} 个字` })
  animation?: string;

  @ApiPropertyOptional({ description: "动画帧率（不传则不改）", minimum: 1 })
  @IsOptional()
  @IsInt({ message: "帧率必须是整数" })
  @Min(1, { message: "帧率至少为 1" })
  animationFrameRate?: number;

  @ApiPropertyOptional({
    description: `升到该级消耗的绑定元宝（不传则不改；上限 ${GROWTH_BIND_GOLD_MAX}）`,
    minimum: 0,
    maximum: GROWTH_BIND_GOLD_MAX,
  })
  @IsOptional()
  @IsInt({ message: "价格必须是整数" })
  @Min(0, { message: "价格不能为负" })
  @Max(GROWTH_BIND_GOLD_MAX, { message: `价格不能超过 ${GROWTH_BIND_GOLD_MAX}` })
  bindGold?: number;

  @ApiPropertyOptional({
    description: `升到该级所需物品道具清单（传了就整份替换：删一行 = 不再需要；空数组 = 清空；最多 ${ITEM_COSTS_MAX} 条，同 id 不得重复；只收后台「物品配置」里的物品）`,
    type: [ItemCostInputDto],
  })
  @IsOptional()
  @IsArray({ message: "所需道具清单必须是数组" })
  @ArrayMaxSize(ITEM_COSTS_MAX, { message: `所需道具清单最多 ${ITEM_COSTS_MAX} 条` })
  @ValidateNested({ each: true })
  @Type(() => ItemCostInputDto)
  costs?: ItemCostInputDto[];

  @ApiPropertyOptional({ description: "获得渠道（不传则不改）", enum: [...ACQUIRE_CHANNELS] })
  @IsOptional()
  @IsString({ message: "获得渠道必须是字符串" })
  @IsIn([...ACQUIRE_CHANNELS], { message: "获得渠道取值不合法" })
  acquireChannel?: string;

  @ApiPropertyOptional({
    description: "八项属性（**整份提交、整份替换**，不传则不改；区间型要求 0 ≤ min ≤ max）",
    type: ConfigAttributesDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributesDto)
  attributes?: ConfigAttributesDto;

  @ApiPropertyOptional({
    description: "图标展示配置（整份提交；不传则不改）",
    type: IconDisplayInputDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => IconDisplayInputDto)
  iconDisplay?: IconDisplayInputDto;
}

