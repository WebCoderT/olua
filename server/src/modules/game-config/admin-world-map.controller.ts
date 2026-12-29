import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { GameConfigService } from "./game-config.service";
import {
  CreateWorldMapEdgeDto,
  RemoveWorldMapEdgeResultDto,
  RemoveWorldMapNodeResultDto,
  UpdateWorldMapEdgeDto,
  UpsertWorldMapNodeDto,
  WorldMapDto,
  WorldMapEdgeDto,
  WorldMapNodeDto,
  WORLD_MAP_CANVAS_HEIGHT,
  WORLD_MAP_CANVAS_WIDTH,
} from "./dto/world-map.dto";

/**
 * 管理端 · 世界地图编辑器（#1470）
 *
 * 画布 660×380（逻辑坐标，原点左上、y 轴向上，与地图世界坐标同一惯例）：
 * 运营把库里的图摆上画布（节点）、图与图之间连线（边）。连线 = 传送关系，
 * **传送逻辑还没接**（归地图模块，后续 issue）—— 线型分实线 / 虚线两种，
 * 客户端世界地图弹窗按快照原样画。
 *
 * 与 teleport 模块的差别：这里总量 ≤ 地图数、编辑器是「一屏一图」的操作流，
 * 所以**不分页**（全量 GET，单节点 / 单边 CRUD）。
 *
 * 写操作带 `@AuditTarget("world_map")`。
 */
@ApiAudience("admin")
@Controller("admin/world-map")
export class AdminWorldMapController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminWorldMap.get",
    summary: "世界地图全量（节点 + 连线）",
    description:
      "编辑器打开时一次拉全量。`nodes` 按图 id 排序、`edges` 按连线 id 排序。\n\n" +
      "画布逻辑坐标 **660×380，原点左上、y 轴向上** —— 管理端画布用 SVG viewBox 自适应缩放，" +
      "提交前把指针坐标除回缩放比即可；客户端弹窗按同一坐标系平移到 `world_map_area` 中心（y 轴不翻转）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(WorldMapDto, { description: "节点与连线全量" })
  get(): WorldMapDto {
    return this.gameConfigService.getWorldMap();
  }

  @Put("nodes/:id")
  @AuditTarget("world_map")
  @ApiAdminDoc({
    operationId: "adminWorldMap.upsertNode",
    summary: "摆节点 / 挪节点",
    description:
      "`id` 就是 mapId（upsert 语义：没摆过 = 摆上，摆过 = 挪位置）。\n\n" +
      "- 图必须是 `maps` 表里存在的行（不存在 → 404 `50032`）。\n" +
      "- 坐标钳在画布内（0–660 / 0–380）；越界值直接被收进来而不是报错 —— 纯画布上越界没有正当性。\n" +
      `- 画布逻辑尺寸 ${WORLD_MAP_CANVAS_WIDTH}×${WORLD_MAP_CANVAS_HEIGHT}（原点左上、y 轴向上）。`,
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "mapId（节点主键）" })
  @ApiDataResponse(WorldMapNodeDto, { description: "更新后的节点" })
  upsertNode(@Param("id") id: string, @Body() dto: UpsertWorldMapNodeDto): WorldMapNodeDto {
    return this.gameConfigService.upsertWorldMapNode(id, dto);
  }

  @Delete("nodes/:id")
  @AuditTarget("world_map")
  @ApiAdminDoc({
    operationId: "adminWorldMap.removeNode",
    summary: "把图从画布上拿下来",
    description:
      "删节点会**级联删掉它的全部连线**（悬空边比没有边更坑）。返回值带 `removedEdges`，前端据此刷新。\n\n" +
      "节点不存在 → 正常返回 `removed: 0`（幂等，画布刷新后自然一致）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "mapId（节点主键）" })
  @ApiDataResponse(RemoveWorldMapNodeResultDto, { description: "删掉的节点与连带连线数" })
  removeNode(@Param("id") id: string): RemoveWorldMapNodeResultDto {
    return this.gameConfigService.removeWorldMapNode(id);
  }

  @Post("edges")
  @AuditTarget("world_map")
  @ApiAdminDoc({
    operationId: "adminWorldMap.createEdge",
    summary: "连线",
    description:
      "两端图必须**已摆上画布**（节点存在，否则 40000 —— 悬在空中的线客户端画不出来）。\n\n" +
      "- 线是**无向**的：`fromMapId` / `toMapId` 谁先谁后都一样（存储时按字典序归一化）。\n" +
      "- 同一对图只允许一条线（重复 → 40000）；两端是同一张图 → 40000。\n" +
      "- `style` 缺省 `solid`（实线）；虚线传 `dashed`。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(WorldMapEdgeDto, { description: "新建的连线" })
  createEdge(@Body() dto: CreateWorldMapEdgeDto): WorldMapEdgeDto {
    return this.gameConfigService.createWorldMapEdge(dto);
  }

  @Patch("edges/:id")
  @AuditTarget("world_map")
  @ApiAdminDoc({
    operationId: "adminWorldMap.updateEdge",
    summary: "改线型（实线 ↔ 虚线）",
    description: "只改 `style`。连线不存在 → 404（`50053`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "连线 id（UUID）" })
  @ApiDataResponse(WorldMapEdgeDto, { description: "更新后的连线" })
  updateEdge(@Param("id") id: string, @Body() dto: UpdateWorldMapEdgeDto): WorldMapEdgeDto {
    return this.gameConfigService.updateWorldMapEdge(id, dto);
  }

  @Delete("edges/:id")
  @AuditTarget("world_map")
  @ApiAdminDoc({
    operationId: "adminWorldMap.removeEdge",
    summary: "删连线",
    description: "只删线本身，两端节点不动。连线不存在 → 404（`50053`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "连线 id（UUID）" })
  @ApiDataResponse(RemoveWorldMapEdgeResultDto, { description: "删掉了几行" })
  removeEdge(@Param("id") id: string): RemoveWorldMapEdgeResultDto {
    return this.gameConfigService.removeWorldMapEdge(id);
  }
}
