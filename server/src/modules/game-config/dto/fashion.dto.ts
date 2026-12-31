import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { ACQUIRE_CHANNELS } from "../../../common/constants/game-config";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { FashionRow } from "../../../database/rows";
import { attributesFromRow, ConfigAttributesDto } from "./title.dto";
import { MALL_PRICE_MAX } from "./mall.dto";

/**
 * 时装配置（#257）—— 形状与称号 / 战魂高度同构（八项属性 + 渠道 + 价格），
 * 所以属性嵌套对象与行转换**直接复用** title.dto 的 ConfigAttributesDto / attributesFromRow
 * （FashionRow 的属性列与 TitleRow 拍平列同构）。
 */

/** 名称 / 描述的长度上限（与称号同一量级；描述给宽一点，是给运营写卖点的） */
export const FASHION_LABEL_MAX = 50;
export const FASHION_DESCRIPTION_MAX = 500;

/**
 * 资源路径的长度上限
 *
 * 只是**防御性上限**（挡住超长请求），不是资源路径的业务规则 —— 路径合法与否由素材目录决定，
 * 服务端不扫盘。给 200 是因为 `equipment/clothes/out/001` 这类最长的也就二十几个字符。
 */
export const FASHION_RES_MAX = 200;

/** 管理端看到的一条时装配置 */
export class FashionDto {
  @ApiProperty({ description: "时装 id（由配置快照带进来，如 \"cloth_2\"；序列固定，不可增删行）" })
  id: string;

  @ApiProperty({ description: "名称（后台可改）" })
  label: string;

  @ApiProperty({ description: "描述文案（后台可改）" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径；后台可改，空串 = 不显示）" })
  icon: string;

  @ApiProperty({ description: "内观静态图片路径（一张普通 png，无帧动画；空串 = 无；后台可改）" })
  inRes: string;

  @ApiProperty({ description: "外观资源路径（空串 = 无；后台可改）" })
  outRes: string;

  @ApiProperty({ description: "展示顺序（升序；越小越前，管理端列表与客户端衣柜共用）" })
  sort: number;

  @ApiProperty({ description: "售卖价（绑定元宝/件，后台可改）" })
  sellPrice: number;

  @ApiProperty({ description: "获得渠道（upgrade / grant / unavailable，默认 unavailable；后台可改）", enum: [...ACQUIRE_CHANNELS] })
  acquireChannel: string;

  @ApiProperty({ description: "八项属性加成（seed 时全 0，后台可改）", type: ConfigAttributesDto })
  attributes: ConfigAttributesDto;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: FashionRow): FashionDto {
    const dto = new FashionDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.inRes = row.in_res;
    dto.outRes = row.out_res;
    dto.sort = row.sort;
    dto.sellPrice = row.sell_price;
    dto.acquireChannel = row.acquire_channel;
    dto.attributes = attributesFromRow(row);
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 时装列表查询入参 */
export class FashionQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id 与名称" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: "按获得渠道筛（不落 schema 以免枚举键进两端生成物）", enum: [...ACQUIRE_CHANNELS] })
  @IsOptional()
  @IsString({ message: "获得渠道必须是字符串" })
  @IsIn([...ACQUIRE_CHANNELS], { message: "获得渠道取值不合法" })
  acquireChannel?: string;
}

/** 时装分页结果 */
export class FashionPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的时装配置", type: [FashionDto] })
  list: FashionDto[];
}

/**
 * 编辑时装入参（**部分更新**）
 *
 * **没有 Create / Delete**：时装 id 被客户端配置与未来的穿戴 / 衣柜链路引用，
 * 清单固定 —— 这是有意不提供的能力，不是漏了（e2e 会固化「POST/DELETE 路由不存在」）。
 * `icon` / `inRes` / `outRes` 自 #641 起也开放编辑：管理端有可视化图片选择器
 * （`IconField`），运营换一套素材不用改代码。传空串 = 不显示 / 不穿（与 seed 的空串语义一致）。
 */
export class UpdateFashionDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: FASHION_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(FASHION_LABEL_MAX, { message: `名称最长 ${FASHION_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "描述文案（不传则不改）", maxLength: FASHION_DESCRIPTION_MAX })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(FASHION_DESCRIPTION_MAX, { message: `描述最长 ${FASHION_DESCRIPTION_MAX} 个字` })
  description?: string;

  @ApiPropertyOptional({ description: "展示顺序（0~9999，升序；越小越前，不传则不改）", minimum: 0, maximum: 9999 })
  @IsOptional()
  @IsInt({ message: "排序值必须是整数" })
  @Min(0, { message: "排序值不能为负" })
  @Max(9999, { message: "排序值不能超过 9999" })
  sort?: number;

  @ApiPropertyOptional({ description: "售卖价（绑定元宝/件，不传则不改）", minimum: 0, maximum: MALL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(MALL_PRICE_MAX, { message: "售卖价超出防御性上限" })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "获得渠道（不传则不改）", enum: [...ACQUIRE_CHANNELS] })
  @IsOptional()
  @IsString({ message: "获得渠道必须是字符串" })
  @IsIn([...ACQUIRE_CHANNELS], { message: "获得渠道取值不合法" })
  acquireChannel?: string;

  @ApiPropertyOptional({ description: "图标（resources 相对路径，不传则不改；空串 = 不显示图标）", maxLength: FASHION_RES_MAX })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(FASHION_RES_MAX, { message: `图标路径最长 ${FASHION_RES_MAX} 个字符` })
  icon?: string;

  @ApiPropertyOptional({ description: "内观静态图片（一张普通 png 的 resources 相对路径，无帧动画；不传则不改；空串 = 内观不显示这套）", maxLength: FASHION_RES_MAX })
  @IsOptional()
  @IsString({ message: "内观资源必须是字符串" })
  @MaxLength(FASHION_RES_MAX, { message: `内观资源最长 ${FASHION_RES_MAX} 个字符` })
  inRes?: string;

  @ApiPropertyOptional({ description: "外观资源（resources 相对路径，不传则不改；空串 = 场景里不显示这套）", maxLength: FASHION_RES_MAX })
  @IsOptional()
  @IsString({ message: "外观资源必须是字符串" })
  @MaxLength(FASHION_RES_MAX, { message: `外观资源最长 ${FASHION_RES_MAX} 个字符` })
  outRes?: string;

  @ApiPropertyOptional({
    description: "八项属性（**整份提交、整份替换**，不传则不改；区间型要求 0 ≤ min ≤ max）",
    type: ConfigAttributesDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConfigAttributesDto)
  attributes?: ConfigAttributesDto;
}
