import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import {
  RED_PACKET_AMOUNT_MAX,
  RED_PACKET_SELL_PRICE_MAX,
  RED_PACKET_STACK_MAX,
} from "../../../common/constants/red-packets";
import { RedPacketRow } from "../../../database/rows";

/** 管理端看到的一条红包 */
export class RedPacketDto {
  @ApiProperty({ description: "物品 id（如 red_packet_6；背包按它引用）" })
  id: string;

  @ApiProperty({ description: "名称" })
  label: string;

  @ApiProperty({ description: "描述" })
  description: string;

  @ApiProperty({ description: "图标资源路径（resources 相对路径，如 item/red-packet/6）" })
  icon: string;

  @ApiProperty({ description: "红包额度（人民币「元」）" })
  amountYuan: number;

  @ApiProperty({ description: "最大叠加数量" })
  maxStack: number;

  @ApiProperty({ description: "售卖价（0 = 不可出售）" })
  sellPrice: number;

  @ApiProperty({ description: "掉落时强制绑定（#789）：true = 掉出来就绑定角色" })
  @IsBoolean()
  bindOnDrop: boolean;

  @ApiProperty({ description: "获取时播报：true = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息" })
  @IsBoolean()
  broadcastOnGain: boolean;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: RedPacketRow): RedPacketDto {
    const dto = new RedPacketDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.description = row.description;
    dto.icon = row.icon;
    dto.amountYuan = row.amount_yuan;
    dto.maxStack = row.max_stack;
    dto.sellPrice = row.sell_price;
    dto.bindOnDrop = row.bind_on_drop === 1;
    dto.broadcastOnGain = row.broadcast_on_gain === 1;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 红包列表查询入参 */
export class RedPacketQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id / 名称 / 描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 红包分页结果 */
export class RedPacketPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的红包", type: [RedPacketDto] })
  list: RedPacketDto[];
}

/** 新建红包：只填额度就能建（id 由服务端分配 UUID），名称 / 描述按额度派生 */
export class CreateRedPacketDto {
  @ApiPropertyOptional({
    description: "物品 id（缺省 = red_packet_<额度>）；小写字母开头、字母数字下划线",
    maxLength: 64,
  })
  @ApiProperty({
    description: "红包额度（人民币「元」；使用后按兑换比例换成绑定元宝，并按这个数累进充值额度）",
    minimum: 1,
    maximum: RED_PACKET_AMOUNT_MAX,
    example: 6,
  })
  @IsInt({ message: "红包额度必须是整数（元）" })
  @Min(1, { message: "红包额度必须大于 0" })
  @Max(RED_PACKET_AMOUNT_MAX, { message: `红包额度不能超过 ${RED_PACKET_AMOUNT_MAX} 元` })
  amountYuan: number;

  @ApiPropertyOptional({ description: "名称（缺省 = 「红包（N 元）」）", maxLength: 64 })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(64, { message: "名称最长 64 个字" })
  label?: string;

  @ApiPropertyOptional({ description: "描述（缺省 = 按额度派生）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(200, { message: "描述最长 200 个字" })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（resources 相对路径，不带扩展名）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiPropertyOptional({ description: "最大叠加数量（缺省 9999）", minimum: 1, maximum: RED_PACKET_STACK_MAX })
  @IsOptional()
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  @Max(RED_PACKET_STACK_MAX, { message: `叠加上限不能超过 ${RED_PACKET_STACK_MAX}` })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（0 = 不可出售；缺省 0）", minimum: 0, maximum: RED_PACKET_SELL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(RED_PACKET_SELL_PRICE_MAX, { message: `售卖价不能超过 ${RED_PACKET_SELL_PRICE_MAX}` })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（缺省 false）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;
}

/** 编辑红包（部分更新；id 不可改） */
export class UpdateRedPacketDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: 64 })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MinLength(1, { message: "名称不能为空" })
  @MaxLength(64, { message: "名称最长 64 个字" })
  label?: string;

  @ApiPropertyOptional({ description: "描述（不传则不改）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(200, { message: "描述最长 200 个字" })
  description?: string;

  @ApiPropertyOptional({ description: "图标资源路径（不传则不改）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标路径必须是字符串" })
  @MaxLength(200, { message: "图标路径最长 200 个字符" })
  icon?: string;

  @ApiPropertyOptional({
    description: "红包额度（元；改完立刻生效，下一次使用按新额度算）",
    minimum: 1,
    maximum: RED_PACKET_AMOUNT_MAX,
  })
  @IsOptional()
  @IsInt({ message: "红包额度必须是整数（元）" })
  @Min(1, { message: "红包额度必须大于 0" })
  @Max(RED_PACKET_AMOUNT_MAX, { message: `红包额度不能超过 ${RED_PACKET_AMOUNT_MAX} 元` })
  amountYuan?: number;

  @ApiPropertyOptional({ description: "最大叠加数量（不传则不改）", minimum: 1, maximum: RED_PACKET_STACK_MAX })
  @IsOptional()
  @IsInt({ message: "叠加上限必须是整数" })
  @Min(1, { message: "叠加上限至少为 1" })
  @Max(RED_PACKET_STACK_MAX, { message: `叠加上限不能超过 ${RED_PACKET_STACK_MAX}` })
  maxStack?: number;

  @ApiPropertyOptional({ description: "售卖价（不传则不改）", minimum: 0, maximum: RED_PACKET_SELL_PRICE_MAX })
  @IsOptional()
  @IsInt({ message: "售卖价必须是整数" })
  @Min(0, { message: "售卖价不能为负" })
  @Max(RED_PACKET_SELL_PRICE_MAX, { message: `售卖价不能超过 ${RED_PACKET_SELL_PRICE_MAX}` })
  sellPrice?: number;

  @ApiPropertyOptional({ description: "掉落时强制绑定（不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "掉落强制绑定必须是布尔值" })
  bindOnDrop?: boolean;

  @ApiPropertyOptional({ description: "获取时播报（不传则不改）：勾上后任何人通过任何途径获得该物品时，全服公告跑马灯 + 聊天框系统消息" })
  @IsOptional()
  @IsBoolean({ message: "获取时播报必须是布尔值" })
  broadcastOnGain?: boolean;
}

/** 删除红包的结果 */
export class RemoveRedPacketResultDto {
  @ApiProperty({ description: "被删除的红包 id" })
  id: string;

  @ApiProperty({ description: "实际删除的行数（正常为 1）" })
  removed: number;
}
