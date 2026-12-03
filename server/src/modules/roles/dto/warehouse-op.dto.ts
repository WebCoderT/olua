import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, Max, Min, ValidateNested } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { WAREHOUSE_CELL_COUNT, WAREHOUSE_COLS, WAREHOUSE_ROWS } from "../role-data.util";
import { BagOpCellDto } from "./bag-op.dto";
import { RoleDto } from "./role.dto";

/**
 * 仓库操作的动作集合（#1410）
 *
 * 三个动作共用一个接口（与 bag-op 同一形态）：
 * - `deposit`：把背包某一格存入仓库（落点 = 仓库第一个空格，服务端找）；
 * - `withdraw`：把仓库某一格取出到背包（落点 = 背包第一个空格，服务端找）；
 * - `tidy`：整理仓库 —— 与背包同一纪律，**服务端不排序**，只验守恒，排布听客户端的。
 *
 * 没有装备 / 丢弃 / 搬运：仓库只当「更大的背包格子」用 —— 穿戴只能从背包走（仓库里的
 * 装备先取出再穿），丢弃在背包里做就够了（想扔先取出来）。
 */
export const WAREHOUSE_OP_ACTIONS = ["deposit", "withdraw", "tidy"] as const;
export type WarehouseOpAction = (typeof WAREHOUSE_OP_ACTIONS)[number];

/**
 * 仓库操作请求
 *
 * 字段与动作的对应关系（服务端会逐条校验，缺字段 / 多字段都拒绝）：
 * | action | 必填 | 说明 |
 * |---|---|---|
 * | `deposit` | `row` `col` | 背包这一格（须有物品）存入仓库 |
 * | `withdraw` | `row` `col` | 仓库这一格（须有物品）取出到背包 |
 * | `tidy` | `cells` | 操作后的仓库内容（稀疏），服务端只验守恒 |
 */
export class WarehouseOpDto {
  @ApiProperty({ description: "动作", enum: WAREHOUSE_OP_ACTIONS, example: "deposit" })
  @IsIn(WAREHOUSE_OP_ACTIONS as unknown as string[])
  action!: WarehouseOpAction;

  @ApiProperty({ description: "背包行（deposit）或仓库行（withdraw；仓库固定 28 行）", required: false, minimum: 0, maximum: WAREHOUSE_ROWS - 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(WAREHOUSE_ROWS - 1)
  row?: number;

  @ApiProperty({ description: "背包列（deposit）或仓库列（withdraw；仓库固定 11 列）", required: false, minimum: 0, maximum: WAREHOUSE_COLS - 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(WAREHOUSE_COLS - 1)
  col?: number;

  @ApiProperty({
    description: "操作后的仓库内容（tidy；稀疏格子，只报有东西的格子）",
    required: false,
    type: [BagOpCellDto],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WAREHOUSE_CELL_COUNT)
  @ValidateNested({ each: true })
  @Type(() => BagOpCellDto)
  cells?: BagOpCellDto[];

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006，需先拉最新存档",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

/** 仓库操作结果（操作后的角色；客户端整份抄回 bag / warehouse / revision 后刷新两边网格） */
export class WarehouseOpResultDto extends RoleDto {
  @ApiProperty({ description: "本次执行的动作", enum: WAREHOUSE_OP_ACTIONS })
  action: string;

  static fromRow(row: RoleRow, onlineRoleId: string | null, action: string): WarehouseOpResultDto {
    const dto = new WarehouseOpResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.action = action;
    return dto;
  }
}
