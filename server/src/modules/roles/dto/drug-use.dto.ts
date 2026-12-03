import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, Max, Min } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { BAG_COLS, BAG_ROWS } from "../role-data.util";
import { RoleDto } from "./role.dto";

/** 背包网格坐标上限（服务端固定 6 × 11，见 `role-data.util.BAG_ROWS`；越界坐标本来就不存在） */
export const DRUG_USE_ROW_MAX = BAG_ROWS - 1;
export const DRUG_USE_COL_MAX = BAG_COLS - 1;

/** 药品使用请求（玩家侧 #308：回复结算与扣减都在服务端，客户端只报「用哪一格」） */
export class DrugUseDto {
  @ApiProperty({ description: "背包行", minimum: 0, maximum: DRUG_USE_ROW_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(DRUG_USE_ROW_MAX)
  row!: number;

  @ApiProperty({ description: "背包列", minimum: 0, maximum: DRUG_USE_COL_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(DRUG_USE_COL_MAX)
  col!: number;

  @ApiProperty({
    description: "修订号（乐观锁，必填）：客户端读到的值，与服务端不一致时 20006，需先拉最新存档（B62 / #820）",
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

/** 药品使用结果（使用后的角色 + 本次回复量，客户端刷新血蓝/背包与飘字直接用） */
export class DrugUseResultDto extends RoleDto {
  @ApiProperty({ description: "使用的药品 id" })
  drugId: string;

  @ApiProperty({ description: "实际生效的生命回复量（封顶后；0 = 血量本已满）" })
  recoveredHp: number;

  @ApiProperty({ description: "实际生效的魔法回复量（封顶后；0 = 魔法本已满）" })
  recoveredMp: number;

  static fromRow(
    row: RoleRow,
    onlineRoleId: string | null,
    drugId: string,
    recoveredHp: number,
    recoveredMp: number,
  ): DrugUseResultDto {
    const dto = new DrugUseResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.drugId = drugId;
    dto.recoveredHp = recoveredHp;
    dto.recoveredMp = recoveredMp;
    return dto;
  }
}
