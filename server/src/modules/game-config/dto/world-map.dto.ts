import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsNumber, IsOptional, IsString, Max, Min, MinLength, MaxLength } from "class-validator";
import { WorldMapEdgeRow, WorldMapNodeRow } from "../../../database/rows";

/** 世界地图画布逻辑尺寸（与客户端弹窗画域同口径，WorldMapDialog.mapArea） */
export const WORLD_MAP_CANVAS_WIDTH = 760;
export const WORLD_MAP_CANVAS_HEIGHT = 560;

/** 线型：实线 / 虚线（#1470 拍板只有两种；连线 = 传送关系，触发逻辑归地图模块后续接） */
export const WORLD_MAP_EDGE_STYLES = ["solid", "dashed"] as const;

/** map_id 长度上限（与传送点 / 通用图引用同一档） */
export const WORLD_MAP_ID_MAX = 64;

/**
 * 弧度上限（画布单位，绝对值）
 *
 * 只是防呆：画布 760×560，控制点偏出 ±400 已经绕到画布外，运营也不会那么拖。
 * 管理端 `WorldMapPage` 的 `CURVE_LIMIT` 是同值镜像（拖拽臂长在那边先钳一次）。
 */
export const WORLD_MAP_EDGE_CURVE_LIMIT = 400;

/** 管理端看到的画布节点 */
export class WorldMapNodeDto {
  @ApiProperty({ description: "摆上画布的图（maps.map_id）" })
  mapId: string;

  @ApiProperty({ description: "画布逻辑坐标 x（760×560，原点左上、y 轴向上）" })
  x: number;

  @ApiProperty({ description: "画布逻辑坐标 y" })
  y: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: WorldMapNodeRow): WorldMapNodeDto {
    const dto = new WorldMapNodeDto();
    dto.mapId = row.map_id;
    dto.x = row.x;
    dto.y = row.y;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 管理端看到的一条连线 */
export class WorldMapEdgeDto {
  @ApiProperty({ description: "连线 id（自增主键）" })
  id: number;

  @ApiProperty({ description: "端点图（归一化后字典序较小的一端）" })
  fromMapId: string;

  @ApiProperty({ description: "端点图（归一化后字典序较大的一端）" })
  toMapId: string;

  @ApiProperty({ description: "线型：solid 实线 / dashed 虚线", enum: WORLD_MAP_EDGE_STYLES })
  style: string;

  @ApiProperty({
    description:
      "弧度（#1495）：二次贝塞尔控制点相对连线中点的垂直偏移（画布单位，正 = 沿 fromMapId→toMapId 的左手侧），0 = 直线",
  })
  curve: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: WorldMapEdgeRow): WorldMapEdgeDto {
    const dto = new WorldMapEdgeDto();
    dto.id = row.id;
    dto.fromMapId = row.from_map_id;
    dto.toMapId = row.to_map_id;
    dto.style = row.style;
    dto.curve = row.curve ?? 0;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 世界地图全量（编辑器与快照共用一个形状，不分页 —— 总量 ≤ 地图数） */
export class WorldMapDto {
  @ApiProperty({ description: "画布节点（按 mapId 排序）", type: [WorldMapNodeDto] })
  nodes: WorldMapNodeDto[];

  @ApiProperty({ description: "连线（按 id 排序）", type: [WorldMapEdgeDto] })
  edges: WorldMapEdgeDto[];
}

/** 摆节点 / 挪节点入参（id = mapId，upsert 语义） */
export class UpsertWorldMapNodeDto {
  @ApiProperty({ description: "画布逻辑坐标 x（0–760）" })
  @IsNumber({}, { message: "坐标 x 必须是数字" })
  @Min(0, { message: "坐标 x 不能小于画布左边界（0）" })
  @Max(WORLD_MAP_CANVAS_WIDTH, { message: `坐标 x 不能超出画布右边界（${WORLD_MAP_CANVAS_WIDTH}）` })
  x: number;

  @ApiProperty({ description: "画布逻辑坐标 y（0–560）" })
  @IsNumber({}, { message: "坐标 y 必须是数字" })
  @Min(0, { message: "坐标 y 不能小于画布下边界（0）" })
  @Max(WORLD_MAP_CANVAS_HEIGHT, { message: `坐标 y 不能超出画布上边界（${WORLD_MAP_CANVAS_HEIGHT}）` })
  y: number;
}

/** 新建连线入参（两端图必须已摆上画布；无向，两端谁先谁后都一样） */
export class CreateWorldMapEdgeDto {
  @ApiProperty({ description: "端点图的 mapId" })
  @IsString({ message: "端点图必须是字符串" })
  @MinLength(1, { message: "端点图不能为空" })
  @MaxLength(WORLD_MAP_ID_MAX, { message: `端点图最长 ${WORLD_MAP_ID_MAX} 个字符` })
  fromMapId: string;

  @ApiProperty({ description: "另一端图的 mapId" })
  @IsString({ message: "端点图必须是字符串" })
  @MinLength(1, { message: "端点图不能为空" })
  @MaxLength(WORLD_MAP_ID_MAX, { message: `端点图最长 ${WORLD_MAP_ID_MAX} 个字符` })
  toMapId: string;

  @ApiPropertyOptional({ description: "线型（默认 solid）", enum: WORLD_MAP_EDGE_STYLES })
  @IsOptional()
  @IsIn(WORLD_MAP_EDGE_STYLES, { message: "线型只能是 solid（实线）或 dashed（虚线）" })
  style?: string;
}

/**
 * 改连线入参（#1495：部分更新，`style` / `curve` 各自独立，至少给一个）
 *
 * 两个字段都必须 `@IsOptional` —— 管理端「拖弧度」只发 curve，「切线型」只发 style，
 * 任何一方强制必填都会逼调用方回传一个它并不想改的值（回传就会覆盖别人的并发修改）。
 */
export class UpdateWorldMapEdgeDto {
  @ApiPropertyOptional({ description: "线型（不传则不改）", enum: WORLD_MAP_EDGE_STYLES })
  @IsOptional()
  @IsIn(WORLD_MAP_EDGE_STYLES, { message: "线型只能是 solid（实线）或 dashed（虚线）" })
  style?: string;

  @ApiPropertyOptional({
    description: `弧度（不传则不改）：控制点相对中点的垂直偏移，0 = 直线，绝对值 ≤ ${WORLD_MAP_EDGE_CURVE_LIMIT}`,
  })
  @IsOptional()
  @IsNumber({}, { message: "弧度必须是数字" })
  @Min(-WORLD_MAP_EDGE_CURVE_LIMIT, { message: `弧度不能小于 -${WORLD_MAP_EDGE_CURVE_LIMIT}` })
  @Max(WORLD_MAP_EDGE_CURVE_LIMIT, { message: `弧度不能大于 ${WORLD_MAP_EDGE_CURVE_LIMIT}` })
  curve?: number;
}

/** 删除节点结果（连带删掉的连线数一起报，方便前端刷新） */
export class RemoveWorldMapNodeResultDto {
  @ApiProperty({ description: "被删除的节点（mapId）" })
  mapId: string;

  @ApiProperty({ description: "实际删除的节点行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;

  @ApiProperty({ description: "连带删除的连线条数" })
  removedEdges: number;
}

/** 删除连线结果 */
export class RemoveWorldMapEdgeResultDto {
  @ApiProperty({ description: "被删除的连线 id" })
  id: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}
