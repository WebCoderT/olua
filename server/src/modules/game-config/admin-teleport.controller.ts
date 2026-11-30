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
 * 管理端 · 传送点模板（#1434 / #1472）
 *
 * **模板 = 可复用的外观**：名字 + 素材（`teleport/` 下的图集）+ 附加光效 + 缩放/偏移。
 * **不含所在图与目标图** —— 「某张图的哪个位置通向哪张图的哪个落点」是「地图放置」，
 * 归地图模块（`/admin/maps/{id}/teleports`）。同一个模板可以在多张图上摆多次。
 *
 * **表演配置**：玩家踩上去触发换图的判定归地图模块（后续 issue 接）—— 在那之前接口
 * 只做运营维护，客户端没有任何消费方，所以**不进快照段**。
 *
 * 校验只做结构与长度：素材 / 光效只校验形状，**不校验素材存在**（与 npcs.src /
 * 装备背景 key 同口径：填错的 key 客户端跳过不画）。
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
    summary: "传送点模板列表",
    description:
      "分页列出**传送点模板**（可复用的外观）。`keyword` 模糊匹配名字。\n\n" +
      "`usageCount` 是这个模板被多少个「地图放置」引用 —— 0 才允许删除。\n\n" +
      "**所在图 / 目标图不在本接口**：模板只描述外观，放置关系（本图哪一点通向哪张图的哪个落点）\n" +
      "在地图详情 GET /admin/maps/{id} 的 `teleports` 段里，写入入口是 POST /admin/maps/{id}/teleports。\n\n" +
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
    summary: "新建传送点模板",
    description:
      "只填**外观**：名字 + 素材（`teleport/` 下的图集）+ 可选光效 / 缩放 / 偏移。\n\n" +
      "- **不填所在图 / 目标图**：放在哪张图、通向哪里走地图详情页的「添加传送点」\n" +
      "  （`POST /admin/maps/{id}/teleports`）。\n" +
      "- 素材与光效只校验形状 / 长度，**不校验素材存在**（与 `npcs.src` 同口径）。\n" +
      "- 名字不唯一：两套素材可以叫同一个名字（按 id 区分）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(TeleportDto, { description: "新建的模板" })
  create(@Body() dto: CreateTeleportDto): TeleportDto {
    return this.gameConfigService.createTeleport(dto);
  }

  @Patch(":id")
  @AuditTarget("teleport")
  @ApiAdminDoc({
    operationId: "adminTeleport.update",
    summary: "编辑传送点模板",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- **`id` 不可改**（路径参数就是主键）。\n" +
      "- `id` 不存在 → 404（`50052`）。\n" +
      "- 改模板会同步影响所有引用它的地图放置（显示名在放置里单独存，不会被覆盖）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "模板 id（自增主键）" })
  @ApiDataResponse(TeleportDto, { description: "更新后的模板" })
  update(@Param("id") id: string, @Body() dto: UpdateTeleportDto): TeleportDto {
    return this.gameConfigService.updateTeleport(Number(id), dto);
  }

  @Delete(":id")
  @AuditTarget("teleport")
  @ApiAdminDoc({
    operationId: "adminTeleport.delete",
    summary: "删除传送点模板",
    description:
      "只删模板行。**还被地图放置引用时 → 409（`50054`）**：先删那些放置再删模板。\n\n" +
      "`id` 不存在 → 404（`50052`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "传送点 id（自增主键）" })
  @ApiDataResponse(RemoveTeleportResultDto, { description: "删掉了几行" })
  remove(@Param("id") id: string): RemoveTeleportResultDto {
    return this.gameConfigService.removeTeleport(Number(id));
  }
}
