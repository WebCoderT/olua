import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";
import { RebirthCost } from "../../../common/constants/rebirth-runtime";

/**
 * 成长线升级 / 转生共用的「所需物品道具」口径（称号 / 战魂 / 军衔 / 转生）
 *
 * 只收后台「物品配置」（`items` 表）里的物品道具；绑定元宝走各自独立的费用字段
 * （`bindGold` / `bindGoldCost`），不进这个清单。上限与转生 `REBIRTH_COST_*` 对齐
 * （两边保持一致，免得一套放行另一套拒绝）。
 */
export const ITEM_COSTS_MAX = 20;
export const ITEM_COST_COUNT_MAX = 999_999;
export const ITEM_COST_ID_MAX = 64;
export const ITEM_COST_KINDS: readonly RebirthCost["kind"][] = ["item"];

/** 成长线单档升级可配的绑定元宝上限（称号 / 战魂 / 军衔共用） */
export const GROWTH_BIND_GOLD_MAX = 999_999_999;

/** 一条所需物品道具（响应 / 快照同形；称号 / 战魂 / 军衔共用） */
export class ItemCostDto {
  @ApiProperty({ description: "消耗类别：固定为 item（后台「物品配置」里的物品道具；绑定元宝走 bindGold）", enum: ITEM_COST_KINDS })
  kind: RebirthCost["kind"];

  @ApiProperty({ description: "道具 id（items 表里的一行）" })
  id: string;

  @ApiProperty({ description: "所需数量" })
  count: number;
}

/** 一条所需物品道具的入参（新建 / 编辑共用） */
export class ItemCostInputDto {
  @ApiProperty({ description: "消耗类别：固定为 item", enum: ITEM_COST_KINDS })
  @IsIn(ITEM_COST_KINDS, { message: `消耗类别只能是 ${ITEM_COST_KINDS.join(" / ")}` })
  kind: RebirthCost["kind"];

  @ApiPropertyOptional({
    description: "道具 id（必须是后台「物品配置」items 表里的 id；绑定元宝走独立的 bindGold 字段）",
    maxLength: ITEM_COST_ID_MAX,
  })
  @IsOptional()
  @IsString({ message: "道具 id 必须是字符串" })
  @MaxLength(ITEM_COST_ID_MAX, { message: `道具 id 最长 ${ITEM_COST_ID_MAX} 个字符` })
  id?: string;

  @ApiProperty({ description: "所需数量", minimum: 1, maximum: ITEM_COST_COUNT_MAX })
  @IsInt({ message: "消耗数量必须是整数" })
  @Min(1, { message: "消耗数量至少为 1" })
  @Max(ITEM_COST_COUNT_MAX, { message: `消耗数量不能超过 ${ITEM_COST_COUNT_MAX}` })
  count: number;
}
