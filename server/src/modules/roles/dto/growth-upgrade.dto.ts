import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsString, Min } from "class-validator";

/** 成长线种类（三条线同构：称号 / 战魂 / 军衔） */
export const GROWTH_KINDS = ["title", "soul", "rank"] as const;
export type GrowthKind = (typeof GROWTH_KINDS)[number];

/** 成长线升级请求（玩家侧；扣费与阶位推进都在服务端，客户端只报「想升哪条线、升到哪阶」） */
export class GrowthUpgradeDto {
  @ApiProperty({ description: "成长线：title 称号 / soul 战魂 / rank 军衔", enum: GROWTH_KINDS })
  @IsIn(GROWTH_KINDS)
  kind!: GrowthKind;

  @ApiProperty({
    description: "目标阶位（必须是升级链上当前阶位的下一阶，防跳级）：称号传 title 的行 id，战魂 / 军衔传阶数（字符串形式）",
  })
  @IsString({ message: "targetLevel 必须是字符串" })
  targetLevel!: string;

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006，需先拉最新存档（B62 / #820）",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}
