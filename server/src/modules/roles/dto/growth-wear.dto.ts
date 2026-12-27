import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsString, Min } from "class-validator";
import { GrowthWearKind, GrowthWearSlot } from "../role-growth-wear";

/** 有佩戴槽的线（军衔没有外显素材也没有总览弹窗，不参与双槽位） */
export const GROWTH_WEAR_KINDS = ["title", "soul"] as const;

/** 槽位种类（佩戴=外显 / 生效=属性按这档算） */
export const GROWTH_WEAR_SLOTS = ["worn", "effective"] as const;


/**
 * 成长线佩戴请求（玩家侧；#1406 双槽位）
 *
 * 佩戴（外显）与属性生效是两个独立槽位，可分别指向不同档位：
 * - `worn`：头顶名牌 / 灵体外显，**允许 0**（= 不佩戴，隐藏外显）；
 * - `effective`：属性按这一档算，**不允许 0**（总览里选中「不佩戴」空卡时该按钮置灰）。
 *
 * 目标档必须已获得（链序 ≤ 进度链序），校验在服务端（`RolesService.wearGrowth`）。
 */
export class GrowthWearDto {
  @ApiProperty({ description: "成长线：title 称号 / soul 战魂（军衔没有双槽位）", enum: GROWTH_WEAR_KINDS })
  @IsIn(GROWTH_WEAR_KINDS)
  kind!: GrowthWearKind;

  @ApiProperty({ description: "槽位：worn 佩戴（外显）/ effective 属性生效", enum: GROWTH_WEAR_SLOTS })
  @IsIn(GROWTH_WEAR_SLOTS)
  slot!: GrowthWearSlot;

  @ApiProperty({
    description:
      "目标档位：称号传 title 的行 id（worn 允许空串 = 不佩戴）；战魂传阶数（字符串形式，0 = 不佩戴）；" +
      "effective 必须已获得",
  })
  @IsString({ message: "level 必须是字符串" })
  level!: string;

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006，需先拉最新存档（B62 / #820）",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}
