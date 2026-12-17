import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  ArrayMaxSize,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  CARD_ATTR_KEYS,
  CARD_DEFAULT_ATTR,
  CARD_DEFAULT_STAR_VALUE,
  CARD_ATTR_VALUE_MAX,
  CARD_ATTR_VALUE_MIN,
  CARD_ICON_MAX,
  CARD_LABEL_MAX,
  CARD_MATERIAL_COUNT_MAX,
  CARD_MATERIAL_KINDS_MAX,
  CARD_QUALITY_MAX,
  CARD_QUALITY_MIN,
  CARD_STAR_MAX,
  CARD_STAR_MIN,
} from "../../../common/constants/monster-cards";
import { MonsterCardRow } from "../../../database/rows";

/** 管理端看到的一张卡片定义 */
export class MonsterCardDto {
  @ApiProperty({ description: "卡片 id" })
  id: string;
  @ApiProperty({ description: "来源怪物 id（仅展示用，无外键）" })
  monsterId: string;
  @ApiProperty({ description: "卡片名称" })
  label: string;
  @ApiProperty({ description: "卡面图标资源路径（空 = 不显示）" })
  icon: string;
  @ApiProperty({ description: "品质等级（数值越大越高）" })
  quality: number;
  @ApiProperty({ description: "最高星级（1~10）" })
  maxStar: number;
  @ApiProperty({ description: "这张卡选定的属性键（全星共用，缺省 maxHp）" })
  attrKey: string;
  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: MonsterCardRow): MonsterCardDto {
    const dto = new MonsterCardDto();
    dto.id = row.id;
    dto.monsterId = row.monster_id;
    dto.label = row.label;
    dto.icon = row.icon;
    dto.quality = row.quality;
    dto.maxStar = row.max_star;
    dto.attrKey = row.attr_key;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 卡片定义列表查询入参 */
export class MonsterCardQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 来源怪物 id" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "只看某一品质等级", minimum: CARD_QUALITY_MIN })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "品质必须是整数" })
  quality?: number;
}

/** 卡片定义分页结果 */
export class MonsterCardPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的卡片定义", type: [MonsterCardDto] })
  list: MonsterCardDto[];
}

/** 合成材料的一项：某一星级的卡若干张 */
export class CardMaterialDto {
  @ApiProperty({ description: "材料星级", minimum: CARD_STAR_MIN, maximum: CARD_STAR_MAX })
  @Type(() => Number)
  @IsInt({ message: "材料星级必须是整数" })
  @Min(CARD_STAR_MIN, { message: `材料星级至少为 ${CARD_STAR_MIN}` })
  @Max(CARD_STAR_MAX, { message: `材料星级不能超过 ${CARD_STAR_MAX}` })
  star: number;

  @ApiProperty({ description: "需要的张数", minimum: 1, maximum: CARD_MATERIAL_COUNT_MAX })
  @Type(() => Number)
  @IsInt({ message: "材料数量必须是整数" })
  @Min(1, { message: "材料数量至少为 1" })
  @Max(CARD_MATERIAL_COUNT_MAX, { message: `材料数量不能超过 ${CARD_MATERIAL_COUNT_MAX}` })
  count: number;
}

/** 管理端看到的一条星级规则 */
export class MonsterCardStarDto {
  @ApiProperty({ description: "卡片 id" })
  cardId: string;
  @ApiProperty({ description: "目标星级（1~10；1 星是持有即享的基础加成，无需合成材料）" })
  targetStar: number;
  @ApiProperty({ description: "材料清单（星级 + 数量）", type: [CardMaterialDto] })
  materials: CardMaterialDto[];
  @ApiProperty({ description: "这一星的属性加成数（属性键由卡片定义指定，缺省 1）" })
  attrValue: number;
  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: import("../../../database/rows").MonsterCardStarRow): MonsterCardStarDto {
    const dto = new MonsterCardStarDto();
    dto.cardId = row.card_id;
    dto.targetStar = row.target_star;
    dto.materials = JSON.parse(row.materials) as CardMaterialDto[];
    dto.attrValue = row.attr_value;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 星级规则列表查询入参（按卡片筛） */
export class MonsterCardStarQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "只看某一张卡的星级规则" })
  @IsOptional()
  @IsString({ message: "卡片 id 必须是字符串" })
  cardId?: string;
}

/** 星级规则分页结果 */
export class MonsterCardStarPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的星级规则", type: [MonsterCardStarDto] })
  list: MonsterCardStarDto[];
}

/** 新建卡片 */
export class CreateMonsterCardDto {
  @ApiPropertyOptional({ description: "卡片 id（缺省 card_<怪物 id>）" })
  @IsOptional()
  @IsString({ message: "卡片 id 必须是字符串" })
  @MaxLength(CARD_LABEL_MAX, { message: `卡片 id 最长 ${CARD_LABEL_MAX} 个字` })
  id?: string;

  @ApiProperty({ description: "来源怪物 id" })
  @IsString({ message: "怪物 id 必须是字符串" })
  monsterId: string;

  @ApiPropertyOptional({ description: "卡片名称（缺省由服务端派生）" })
  @IsOptional()
  @IsString({ message: "卡片名称必须是字符串" })
  @MaxLength(CARD_LABEL_MAX, { message: `卡片名称最长 ${CARD_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "卡面图标资源路径" })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(CARD_ICON_MAX, { message: `图标路径最长 ${CARD_ICON_MAX} 个字` })
  icon?: string;

  @ApiPropertyOptional({ description: `品质等级（${CARD_QUALITY_MIN}~${CARD_QUALITY_MAX}，缺省 1）`, minimum: CARD_QUALITY_MIN })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "品质必须是整数" })
  @Min(CARD_QUALITY_MIN, { message: `品质至少为 ${CARD_QUALITY_MIN}` })
  @Max(CARD_QUALITY_MAX, { message: `品质不能超过 ${CARD_QUALITY_MAX}` })
  quality?: number;

  @ApiPropertyOptional({ description: `最高星级（${CARD_STAR_MIN}~${CARD_STAR_MAX}，缺省 ${CARD_STAR_MAX}）`, minimum: CARD_STAR_MIN, maximum: CARD_STAR_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "最高星级必须是整数" })
  @Min(CARD_STAR_MIN, { message: `最高星级至少为 ${CARD_STAR_MIN}` })
  @Max(CARD_STAR_MAX, { message: `最高星级不能超过 ${CARD_STAR_MAX}` })
  maxStar?: number;

  @ApiPropertyOptional({ description: `卡片属性键（缺省 ${CARD_DEFAULT_ATTR}，可选：${CARD_ATTR_KEYS.join("/")}）`, enum: CARD_ATTR_KEYS })
  @IsOptional()
  @IsString({ message: "属性键必须是字符串" })
  @IsIn(CARD_ATTR_KEYS, { message: `属性键必须是 ${CARD_ATTR_KEYS.join(" / ")} 之一` })
  attrKey?: string;
}

/** 编辑卡片（部分更新，id 不可改） */
export class UpdateMonsterCardDto {
  @ApiPropertyOptional({ description: "来源怪物 id" })
  @IsOptional()
  @IsString({ message: "怪物 id 必须是字符串" })
  monsterId?: string;

  @ApiPropertyOptional({ description: "卡片名称" })
  @IsOptional()
  @IsString({ message: "卡片名称必须是字符串" })
  @MaxLength(CARD_LABEL_MAX, { message: `卡片名称最长 ${CARD_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "卡面图标资源路径" })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(CARD_ICON_MAX, { message: `图标路径最长 ${CARD_ICON_MAX} 个字` })
  icon?: string;

  @ApiPropertyOptional({ description: "品质等级", minimum: CARD_QUALITY_MIN, maximum: CARD_QUALITY_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "品质必须是整数" })
  @Min(CARD_QUALITY_MIN, { message: `品质至少为 ${CARD_QUALITY_MIN}` })
  @Max(CARD_QUALITY_MAX, { message: `品质不能超过 ${CARD_QUALITY_MAX}` })
  quality?: number;

  @ApiPropertyOptional({ description: "最高星级", minimum: CARD_STAR_MIN, maximum: CARD_STAR_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "最高星级必须是整数" })
  @Min(CARD_STAR_MIN, { message: `最高星级至少为 ${CARD_STAR_MIN}` })
  @Max(CARD_STAR_MAX, { message: `最高星级不能超过 ${CARD_STAR_MAX}` })
  maxStar?: number;

  @ApiPropertyOptional({ description: `卡片属性键（缺省 ${CARD_DEFAULT_ATTR}，可选：${CARD_ATTR_KEYS.join("/")}）`, enum: CARD_ATTR_KEYS })
  @IsOptional()
  @IsString({ message: "属性键必须是字符串" })
  @IsIn(CARD_ATTR_KEYS, { message: `属性键必须是 ${CARD_ATTR_KEYS.join(" / ")} 之一` })
  attrKey?: string;
}

/** 删除卡片的结果（级联删掉几星级规则） */
export class RemoveMonsterCardResultDto {
  @ApiProperty({ description: "被删的卡片 id" })
  id: string;
  @ApiProperty({ description: "一并删掉的星级规则条数" })
  starsRemoved: number;
}

/** 建 / 改星级规则共用的 body（形状校验在 service：JSON 数值区间等） */
export class MonsterCardStarBodyDto {
  @ApiProperty({ description: "旧合成材料留档字段（已不参与升级判定，可省略）", type: [CardMaterialDto], required: false })
  @IsOptional()
  @IsArray({ message: "材料清单必须是数组" })
  @ArrayMaxSize(CARD_MATERIAL_KINDS_MAX, { message: `材料种类不能超过 ${CARD_MATERIAL_KINDS_MAX}` })
  @ValidateNested({ each: true })
  @Type(() => CardMaterialDto)
  materials?: CardMaterialDto[];

  @ApiProperty({
    description: `这一星的属性加成数（缺省 ${CARD_DEFAULT_STAR_VALUE}；属性键由卡片定义指定）`,
    minimum: CARD_ATTR_VALUE_MIN,
    maximum: CARD_ATTR_VALUE_MAX,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "属性加成数必须是整数" })
  @Min(CARD_ATTR_VALUE_MIN, { message: `属性加成数不能小于 ${CARD_ATTR_VALUE_MIN}` })
  @Max(CARD_ATTR_VALUE_MAX, { message: `属性加成数不能超过 ${CARD_ATTR_VALUE_MAX}` })
  attrValue: number;
}

/** 删除一条星级规则的结果 */
export class RemoveMonsterCardStarResultDto {
  @ApiProperty({ description: "卡片 id" })
  cardId: string;
  @ApiProperty({ description: "被删的目标星级" })
  targetStar: number;
}
