import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { OCCUPATION_HINT, ROLE_OCCUPATION_CODES } from "../../../common/constants/game-enums";
import { SkillBookRow } from "../../../database/rows";

/** 技能书 id 的形态：小写字母开头，字母 / 数字 / 下划线 */
export const SKILL_BOOK_ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/** 管理端看到的一条技能书 */
export class SkillBookDto {
  @ApiProperty({ description: "物品 id（背包按它引用）" })
  id: string;

  @ApiProperty({ description: "技能书名称" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径）" })
  icon: string;

  @ApiProperty({ description: "使用后教会的技能 id（指向 skills.id）" })
  skillId: string;

  @ApiProperty({ description: `使用职业限制（${OCCUPATION_HINT}；4 = 全职业都能用）` })
  occupation: string;

  @ApiProperty({ description: "最大叠加数量" })
  maxStack: number;

  @ApiProperty({ description: "售卖价（0 = 不可出售）" })
  sellPrice: number;

  @ApiProperty({ description: "掉落时强制绑定" })
  bindOnDrop: boolean;

  @ApiProperty({ description: "获取时播报：true = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息" })
  @IsBoolean()
  broadcastOnGain: boolean;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: SkillBookRow): SkillBookDto {
    const dto = new SkillBookDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.skillId = row.skill_id;
    dto.occupation = row.occupation;
    dto.maxStack = row.max_stack;
    dto.sellPrice = row.sell_price;
    dto.bindOnDrop = row.bind_on_drop === 1;
    dto.broadcastOnGain = row.broadcast_on_gain === 1;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 技能书列表查询入参 */
export class SkillBookQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 描述 / 教会技能 id" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: `使用职业限制（${OCCUPATION_HINT}）` })
  @IsOptional()
  @IsIn(ROLE_OCCUPATION_CODES, { message: `occupation 必须是 ${OCCUPATION_HINT} 之一` })
  declare occupation?: string;
}

/** 技能书分页结果 */
export class SkillBookPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的技能书", type: [SkillBookDto] })
  list: SkillBookDto[];
}

/** 新建技能书：id 由运营填写，必须按背包物品 id 的形态 */
export class CreateSkillBookDto {
  @ApiProperty({ description: "技能书名称" })
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(40, { message: "名称最长 40 个字" })
  label: string;

  @ApiPropertyOptional({ description: "描述" })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(200, { message: "描述最长 200 个字" })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（resources 相对路径）" })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiProperty({ description: "使用后教会的技能 id（指向 skills.id）" })
  @IsString({ message: "skillId 必须是字符串" })
  @MinLength(1, { message: "skillId 不能为空" })
  @MaxLength(64, { message: "skillId 最长 64 个字符" })
  skillId: string;

  @ApiPropertyOptional({ description: `使用职业限制（${OCCUPATION_HINT}；缺省 4 = 全职业）` })
  @IsOptional()
  @IsIn(ROLE_OCCUPATION_CODES, { message: `occupation 必须是 ${OCCUPATION_HINT} 之一` })
  occupation?: string;

  @ApiPropertyOptional({ description: "最大叠加数量（缺省 999）", minimum: 1 })
  @IsOptional()
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（缺省 0）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "bindOnDrop 必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;
}

/** 编辑技能书（id 是行身份，不可改） */
export class UpdateSkillBookDto {
  @ApiProperty({ description: "技能书名称" })
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(40, { message: "名称最长 40 个字" })
  label: string;

  @ApiProperty({ description: "描述" })
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(200, { message: "描述最长 200 个字" })
  description: string;

  @ApiProperty({ description: "图标资源路径" })
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon: string;

  @ApiProperty({ description: "使用后教会的技能 id" })
  @IsString({ message: "skillId 必须是字符串" })
  @MinLength(1, { message: "skillId 不能为空" })
  @MaxLength(64, { message: "skillId 最长 64 个字符" })
  skillId: string;

  @ApiProperty({ description: `使用职业限制（${OCCUPATION_HINT}）` })
  @IsIn(ROLE_OCCUPATION_CODES, { message: `occupation 必须是 ${OCCUPATION_HINT} 之一` })
  occupation: string;

  @ApiProperty({ description: "最大叠加数量", minimum: 1 })
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  maxStack: number;

  @ApiProperty({ description: "售卖价", minimum: 0 })
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  sellPrice: number;

  @ApiProperty({ description: "掉落时强制绑定" })
  @IsBoolean({ message: "bindOnDrop 必须是布尔值" })
  bindOnDrop: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;
}
