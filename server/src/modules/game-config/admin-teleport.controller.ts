import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { TELEPORT_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateTeleportDto,
  RemoveTeleportResultDto,
  TeleportAnimationsDto,
  TeleportDto,
  TeleportPageDto,
  TeleportQueryDto,
  UpdateTeleportDto,
} from "./dto/teleport.dto";

/**
 * 管理端 · 传送点（#1434）
 *
 * **表演配置**：一张表就是「哪张图的哪个位置、传去哪张图哪个落点、叫什么名字」。
 * 玩家踩上去触发换图的判定归地图模块（后续 issue 接）—— 在那之前接口只做
 * 运营维护，客户端没有任何消费方，所以**不进快照段**。
 *
 * 校验只做结构与归属：所在图 / 目标图必须是 `maps` 表里存在的行；
 * **不判坐标越界** —— 传送点坐标口径与踩点判定一起归地图模块，现在判了
 * 也是拿一个没人读的口径拦运营。同图同名不唯一（一张图摆两个「东门」是合法的）。
 *
 * 写操作带 `@AuditTarget("teleport")`。
 */
@ApiAudience("admin")
@Controller("admin/teleports")
export class AdminTeleportController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminTeleport.list",
    summary: "传送点列表",
    description:
      "分页列出传送点。`keyword` 模糊匹配名字；`mapId` 只看某张图（按所在图筛）。\n\n" +
      "`toMapId` / `toX` / `toY` 是目标图与落点 —— 玩家踩上传送点后去哪。\n\n" +
      "**传送逻辑还没接**：本表当前是表演配置，触发换图的判定归地图模块（后续接入），" +
      "配置先行不影响现有玩法。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(TELEPORT_SORT)}，\`order\` 取 asc / desc（默认 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(TeleportQueryDto)
  @ApiDataResponse(TeleportPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: TeleportQueryDto): PageResult<TeleportDto> {
    return this.gameConfigService.listTeleports(query);
  }

  @Get("animations")
  @ApiAdminDoc({
    operationId: "adminTeleport.animations",
    summary: "可选动画清单（传送点动画下拉的数据源）",
    description:
      "递归扫 `effect/` 下全部「`<目录>/<名>.plist + 同名 .png`」图集对，返回相对 resources 的路径\n\n" +
      "（去扩展名，如 `effect/light/light-1`），已按路径排序 —— 与客户端播放素材同一份目录，\n" +
      "由 compose 把 `game/resources` 挂进 server 容器（`EQUIPMENT_APPEARANCE_RES_DIR`）。\n\n" +
      "`effect` 存的就是这里的某个 key（空串 = 不播）。只校验格式不校验素材存在 ——\n" +
      "填错的 key 客户端跳过不播（与装备背景 key 同口径）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(TeleportAnimationsDto, { description: "资源目录 + 可选动画 key 清单" })
  animations(): TeleportAnimationsDto {
    return this.gameConfigService.listTeleportAnimations();
  }

  @Post()
  @AuditTarget("teleport")
  @ApiAdminDoc({
    operationId: "adminTeleport.create",
    summary: "新建传送点",
    description:
      "所在图与目标图都必须是 `maps` 表里存在的行（不存在 → 404 `50032`，与地图详情同一个业务码）。\n\n" +
      "- 坐标是世界坐标（原点左上、y 轴向上，与地图页画布同一口径）。\n" +
      "- **不判坐标越界**：传送点是表演配置，坐标口径与踩点判定一起归地图模块。\n" +
      "- 同图同名不唯一：一张图摆两个「东门」是合法的（各自一行，按 id 区分）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(TeleportDto, { description: "新建的传送点" })
  create(@Body() dto: CreateTeleportDto): TeleportDto {
    return this.gameConfigService.createTeleport(dto);
  }

  @Patch(":id")
  @AuditTarget("teleport")
  @ApiAdminDoc({
    operationId: "adminTeleport.update",
    summary: "编辑传送点",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `mapId` / `toMapId` 改了也要过「图存在」校验。\n" +
      "- **`id` 不可改**（路径参数就是主键）。\n" +
      "- `id` 不存在 → 404（`50052`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "传送点 id（自增主键）" })
  @ApiDataResponse(TeleportDto, { description: "更新后的传送点" })
  update(@Param("id") id: string, @Body() dto: UpdateTeleportDto): TeleportDto {
    return this.gameConfigService.updateTeleport(Number(id), dto);
  }

  @Delete(":id")
  @AuditTarget("teleport")
  @ApiAdminDoc({
    operationId: "adminTeleport.delete",
    summary: "删除传送点",
    description:
      "只删配置行（表演配置，没有玩家数据引用它）。`id` 不存在 → 404（`50052`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "传送点 id（自增主键）" })
  @ApiDataResponse(RemoveTeleportResultDto, { description: "删掉了几行" })
  remove(@Param("id") id: string): RemoveTeleportResultDto {
    return this.gameConfigService.removeTeleport(Number(id));
  }
}
