import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, Max, Min } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { RoleDto } from "./role.dto";

/** 背包网格坐标上限（与货币道具同一档：客户端 4 × 6，这里只是防御性上界） */
export const RED_PACKET_USE_ROW_MAX = 99;
export const RED_PACKET_USE_COL_MAX = 99;

/** 使用红包的请求（玩家侧 #1798：客户端只报「用哪一格」，额度 / 比例 / 充值额度一律由服务端算） */
export class RedPacketUseDto {
  @ApiProperty({ description: "背包行", minimum: 0, maximum: RED_PACKET_USE_ROW_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(RED_PACKET_USE_ROW_MAX)
  row!: number;

  @ApiProperty({ description: "背包列", minimum: 0, maximum: RED_PACKET_USE_COL_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(RED_PACKET_USE_COL_MAX)
  col!: number;

  @ApiProperty({
    description: "修订号（乐观锁，必填）：与服务端不一致时 20006，需先拉最新存档",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

/**
 * 使用红包的结果（使用后的角色 + 本次兑换明细）
 *
 * 三个单位要分清：`amountYuan`（元）、`bindGoldGranted`（绑定元宝）、`rechargeTotal`（累计元）。
 * 客户端飘字 / 刷新 HUD / 展示贵族进度都直接用这里的值，不要再自己乘一次比例。
 */
export class RedPacketUseResultDto extends RoleDto {
  @ApiProperty({ description: "使用的红包 id" })
  itemId: string;

  @ApiProperty({ description: "本次红包额度（元，读服务端表）" })
  amountYuan: number;

  @ApiProperty({ description: "本次使用的兑换比例（1 元 = N 绑定元宝）" })
  bindGoldPerYuan: number;

  @ApiProperty({ description: "本次到账的绑定元宝 = 额度 × 比例" })
  bindGoldGranted: number;

  @ApiProperty({ description: "入账后的绑定元宝余额" })
  balance: number;

  @ApiProperty({ description: "累计充值额度（元；贵族等级按它判定）" })
  declare rechargeTotal: number;

  static fromRow(
    row: RoleRow,
    onlineRoleId: string | null,
    itemId: string,
    amountYuan: number,
    bindGoldPerYuan: number,
    bindGoldGranted: number,
    balance: number,
    rechargeTotal: number,
  ): RedPacketUseResultDto {
    const dto = new RedPacketUseResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.itemId = itemId;
    dto.amountYuan = amountYuan;
    dto.bindGoldPerYuan = bindGoldPerYuan;
    dto.bindGoldGranted = bindGoldGranted;
    dto.balance = balance;
    dto.rechargeTotal = rechargeTotal;
    return dto;
  }
}
