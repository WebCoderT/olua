import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, Max, Min } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { RoleDto } from "./role.dto";

/** 背包网格坐标上限（与药品 / 货币道具同一档） */
export const GIFT_USE_ROW_MAX = 99;
export const GIFT_USE_COL_MAX = 99;

/** 使用礼包请求（玩家侧：客户端只报「用哪一格」，礼包内容一律读服务端表） */
export class GiftUseDto {
  @ApiProperty({ description: "背包行", minimum: 0, maximum: GIFT_USE_ROW_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(GIFT_USE_ROW_MAX)
  row!: number;

  @ApiProperty({ description: "背包列", minimum: 0, maximum: GIFT_USE_COL_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(GIFT_USE_COL_MAX)
  col!: number;

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

/** 使用礼包后获得的物品明细 */
export class GiftUseGainDto {
  @ApiProperty({ description: "物品 id" })
  goodId: string;

  @ApiProperty({ description: "获得数量" })
  count: number;
}

/** 使用礼包结果（使用后的角色 + 本次获得的物品，客户端刷背包 / 飘字直接用） */
export class GiftUseResultDto extends RoleDto {
  @ApiProperty({ description: "使用的礼包 id" })
  giftId: string;

  @ApiProperty({ description: "本次获得的物品", type: [GiftUseGainDto] })
  gains: GiftUseGainDto[];

  static fromRow(
    row: RoleRow,
    onlineRoleId: string | null,
    giftId: string,
    gains: GiftUseGainDto[],
  ): GiftUseResultDto {
    const dto = new GiftUseResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.giftId = giftId;
    dto.gains = gains;
    return dto;
  }
}
