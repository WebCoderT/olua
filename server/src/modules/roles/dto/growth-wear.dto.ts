import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, Max, Min } from "class-validator";
import { GROWTH_WEAR_FIELD, GrowthWearKind, GrowthWearSlot } from "../role-growth-wear";

/** 有佩戴槽的线（军衔没有外显素材也没有总览弹窗，不参与双槽位） */
export const GROWTH_WEAR_KINDS = ["title", "soul"] as const;

/** 槽位种类（佩戴=外显 / 生效=属性按这档算） */
export const GROWTH_WEAR_SLOTS = ["worn", "effective"] as const;

/** 目标档上界（防脏数据；与 GROWTH_LEVEL_MAX 同量级） */
const GROWTH_WEAR_LEVEL_MAX = 10_000;

/** kind/slot 组合白名单的字段名（无对应字段就拒绝，防止打到未定义的存档键上） */
export function isGrowthWearTarget(kind: string, slot: string): boolean {
  return (
    (GROWTH_WEAR_KINDS as readonly string[]).includes(kind) &&
    (GROWTH_WEAR_SLOTS as readonly string[]).includes(slot) &&
    Boolean(GROWTH_WEAR_FIELD[kind as GrowthWearKind]?.[slot as GrowthWearSlot])
  );
}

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
    description: "目标档位：worn 允许 0（不佩戴，隐藏外显）；effective 必须 ≥1 且为已获得的档位",
    minimum: 0,
    maximum: GROWTH_WEAR_LEVEL_MAX,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(GROWTH_WEAR_LEVEL_MAX)
  level!: number;

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006，需先拉最新存档（B62 / #820）",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}
