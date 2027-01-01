import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { ACTIVITY_ENTRY_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  ActivityEntryDto,
  ActivityEntryPageDto,
  ActivityEntryQueryDto,
  CreateActivityEntryDto,
  RemoveActivityEntryResultDto,
  UpdateActivityEntryDto,
} from "./dto/activity.dto";

/**
 * 管理端 · 客户端活动入口
 *
 * 一行 = 一个「名称 + 固定 key」的活动（如「魔龙宝藏」/ `mo_long_bao_zang`）。
 * 客户端按钮脚本烘着同一个 key，读取开启活动列表后显示入口；抽奖奖池通过
 * `activityKey` 挂到活动上，弹窗按活动 key 取对应奖池。
 */
@ApiAudience("admin")
@Controller("admin/activities")
export class AdminActivityController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminActivity.list",
    summary: "活动入口列表",
    description:
      "`keyword` 模糊匹配 id / 名称 / 固定 key。回包带 `poolCount`（关联奖池数）。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(ACTIVITY_ENTRY_SORT)}，\`order\` 取 asc / desc（默认按展示顺序升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(ActivityEntryQueryDto)
  @ApiDataResponse(ActivityEntryPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: ActivityEntryQueryDto): ActivityEntryPageDto {
    return this.gameConfigService.listActivityEntries(query);
  }

  @Get(":id")
  @ApiAdminDoc({
    operationId: "adminActivity.get",
    summary: "活动入口详情",
    description: "`id` 不存在 → 404。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiParam({ name: "id", description: "活动 id" })
  @ApiDataResponse(ActivityEntryDto, { description: "活动入口" })
  get(@Param("id") id: string): ActivityEntryDto {
    return this.gameConfigService.getActivityEntry(id);
  }

  @Post()
  @AuditTarget("activityEntry")
  @ApiAdminDoc({
    operationId: "adminActivity.create",
    summary: "新建活动入口",
    description:
      "- `id` 由服务端分配 UUID；\n" +
      "- `key` 必须唯一，且与客户端按钮脚本上的 `activityKey` 完全一致（如 `mo_long_bao_zang`）；\n" +
      "- 固定 key 重复 → 409。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(ActivityEntryDto, { description: "新建的活动入口" })
  create(@Body() dto: CreateActivityEntryDto): ActivityEntryDto {
    return this.gameConfigService.createActivityEntry(dto);
  }

  @Patch(":id")
  @AuditTarget("activityEntry")
  @ApiAdminDoc({
    operationId: "adminActivity.update",
    summary: "编辑活动入口",
    description:
      "**部分更新**：只改请求体里出现的字段。改 `enabled` 立刻影响客户端入口显隐；\n" +
      "改 `key` 时关联的奖池 `activity_key` 同步迁移（客户端脚本上的 key 也要跟着改）；\n" +
      "key 与其它活动重复 → 409；`id` 不存在 → 404。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "活动 id" })
  @ApiDataResponse(ActivityEntryDto, { description: "更新后的活动入口" })
  update(@Param("id") id: string, @Body() dto: UpdateActivityEntryDto): ActivityEntryDto {
    return this.gameConfigService.updateActivityEntry(id, dto);
  }

  @Delete(":id")
  @AuditTarget("activityEntry")
  @ApiAdminDoc({
    operationId: "adminActivity.remove",
    summary: "删除活动入口",
    description:
      "还有奖池挂在这个活动的 key 上时拒绝删除（409），请先到抽奖奖池页把关联改掉。\n\n" +
      "`id` 不存在 → 404。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "活动 id" })
  @ApiDataResponse(RemoveActivityEntryResultDto, { description: "删除结果" })
  remove(@Param("id") id: string): RemoveActivityEntryResultDto {
    return this.gameConfigService.removeActivityEntry(id);
  }
}
