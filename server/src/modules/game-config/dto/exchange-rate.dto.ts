import { ApiProperty } from "@nestjs/swagger";
import { IsInt, Max, Min } from "class-validator";
import { EXCHANGE_RATE_MAX } from "../../../common/constants/red-packets";
import { ExchangeRateRow } from "../../../database/rows";

/**
 * 兑换比例（全服单行设置项）
 *
 * **空表是合法状态**：`configured = false` / `bindGoldPerYuan = 0` 表示运营还没配，
 * 此时红包使用接口明确报错（`EXCHANGE_RATE_NOT_CONFIGURED`），不静默按 1:1 兜底。
 */
export class ExchangeRateDto {
  @ApiProperty({ description: "是否已配置（空表 = false，此时红包不可使用）" })
  configured: boolean;

  @ApiProperty({ description: "1 元可兑换的绑定元宝数量（未配置为 0）" })
  bindGoldPerYuan: number;

  @ApiProperty({ description: "最近更新时间（毫秒；未配置为 0）" })
  updatedAt: number;

  static from(row: ExchangeRateRow | undefined): ExchangeRateDto {
    const dto = new ExchangeRateDto();
    dto.configured = row !== undefined && row.bind_gold_per_yuan > 0;
    dto.bindGoldPerYuan = row ? Math.max(0, Math.floor(Number(row.bind_gold_per_yuan) || 0)) : 0;
    dto.updatedAt = row ? Math.max(0, Math.floor(Number(row.updated_at) || 0)) : 0;
    return dto;
  }
}

/** 设置兑换比例（1 元 = N 绑定元宝；单行表，PUT 即 upsert，没有删除语义） */
export class UpdateExchangeRateDto {
  @ApiProperty({
    description: "1 元 = N 绑定元宝（N 为正整数；改完下一次使用红包就按新比例算）",
    minimum: 1,
    maximum: EXCHANGE_RATE_MAX,
    example: 100,
  })
  @IsInt({ message: "兑换比例必须是整数" })
  @Min(1, { message: "1 元至少要换 1 绑定元宝" })
  @Max(EXCHANGE_RATE_MAX, { message: `兑换比例不能超过 ${EXCHANGE_RATE_MAX}` })
  bindGoldPerYuan: number;
}
