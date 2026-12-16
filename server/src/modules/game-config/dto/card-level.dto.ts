import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsInt, IsPositive, Min, ValidateNested } from "class-validator";

/** 一行星级门槛（全服统一） */
export class CardLevelThresholdDto {
  @ApiProperty({ description: "星级（1~10）", minimum: 1, maximum: 10 })
  @IsInt()
  @Min(1)
  star!: number;

  @ApiProperty({ description: "升到该星需要的持有张数", minimum: 1 })
  @IsInt()
  @IsPositive()
  requiredCount!: number;
}

/** 管理端整表提交门槛（一次 10 行） */
export class CardLevelThresholdBodyDto {
  @ApiProperty({ type: [CardLevelThresholdDto] })
  @ValidateNested({ each: true })
  @Type(() => CardLevelThresholdDto)
  @ArrayMaxSize(10)
  rows!: CardLevelThresholdDto[];
}

/** 管理端直接设定某角色某张卡的持有数量（验收 / 补发） */
export class RoleCardCountBodyDto {
  @ApiProperty({ description: "持有数量", minimum: 0 })
  @IsInt()
  @Min(0)
  count!: number;
}

/** 玩家一张卡的当前状态（星级 / 进度由 count + 门槛现算） */
export class RoleCardViewDto {
  @ApiProperty({ description: "卡片 id" })
  cardId!: string;

  @ApiProperty({ description: "持有数量" })
  count!: number;

  @ApiProperty({ description: "当前星级（0 = 还不到 1 星）" })
  star!: number;

  @ApiProperty({ description: "下一星级；已满级为 0" })
  nextStar!: number;

  @ApiProperty({ description: "下一级总需求张数；已满级为 0" })
  nextRequired!: number;
}
