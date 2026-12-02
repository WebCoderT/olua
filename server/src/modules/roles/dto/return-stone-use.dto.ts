import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, Max, Min } from "class-validator";
import { RoleRow } from "../../../database/rows";
import { RoleDto } from "./role.dto";

/** 背包网格坐标上限（与药品 / 货币道具 / 升级卷轴同一档：客户端 4 × 6，这里只是防御性上界） */
export const RETURN_STONE_USE_ROW_MAX = 99;
export const RETURN_STONE_USE_COL_MAX = 99;

/**
 * 使用回城石的请求（#1780）
 *
 * 客户端只报「用背包哪一格」：目标图、是否安全图、扣减都由服务端读库决定 ——
 * 改包说「我要回主城」没有用，石头指向哪张图就回哪张图。
 */
export class ReturnStoneUseDto {
  @ApiProperty({ description: "背包行", minimum: 0, maximum: RETURN_STONE_USE_ROW_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(RETURN_STONE_USE_ROW_MAX)
  row!: number;

  @ApiProperty({ description: "背包列", minimum: 0, maximum: RETURN_STONE_USE_COL_MAX, example: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(RETURN_STONE_USE_COL_MAX)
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

/**
 * 使用回城石的结果（使用后的角色 + 去哪儿）
 *
 * `mapId` / `landingX` / `landingY` 是给客户端切图用的：服务端已经把 `mapAt` 写成目标图，
 * 客户端拿它调 `MapTransition.changeOnMap(mapId, {x, y})` 即可 —— 进图门槛与传送代价
 * 都会因为「目标图 == 服务端记的位置」直接放行（回城石不是买票）。
 *
 * 落点一律是**目标图的复活点**（`maps.revive_cx/cy`，已经是世界坐标）；目标图没设复活点
 * 时服务端直接拒用（20035），不会返回一个「落点为空」的成功。
 */
export class ReturnStoneUseResultDto extends RoleDto {
  @ApiProperty({ description: "使用的回城石 id（如 return_stone_0）" })
  itemId: string;

  @ApiProperty({ description: "目标安全地图 id（客户端据此切图）" })
  mapId: string;

  @ApiProperty({ description: "目标地图名（提示文案用）" })
  mapLabel: string;

  @ApiProperty({ description: "落点世界坐标 X（目标图复活点）" })
  landingX: number;

  @ApiProperty({ description: "落点世界坐标 Y（目标图复活点）" })
  landingY: number;

  static fromRow(
    row: RoleRow,
    onlineRoleId: string | null,
    itemId: string,
    mapId: string,
    mapLabel: string,
    landingX: number,
    landingY: number,
  ): ReturnStoneUseResultDto {
    const dto = new ReturnStoneUseResultDto();
    Object.assign(dto, RoleDto.from(row, onlineRoleId));
    dto.itemId = itemId;
    dto.mapId = mapId;
    dto.mapLabel = mapLabel;
    dto.landingX = landingX;
    dto.landingY = landingY;
    return dto;
  }
}
