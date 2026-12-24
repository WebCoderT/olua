import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { REBIRTH_TIMES_MAX, REBIRTH_LEVEL_MAX, REBIRTH_LEVEL_MIN, REBIRTH_COSTS_MAX } from "../../common/constants/rebirth";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { REBIRTH_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateRebirthDto,
  RebirthDto,
  RebirthPageDto,
  RebirthQueryDto,
  RemoveRebirthResultDto,
  UpdateRebirthDto,
} from "./dto/rebirth.dto";

/**
 * 管理端 · 转生配置（#1781）
 *
 * 一行 = 一转。规则只有两条，都是为了防止「转生变成刷次数」：
 * - `times` 从 1 起**连续**，新建永远接在最后一转后面（不接受指定次数）；
 * - `levelNeed` **严格递增**（第 2 转至少比第 1 转高 1 级）。
 *
 * 每转还可以配一份独立的 `bindGoldCost`（转生费用，绑定元宝，角色账本扣）与一份 `costs`
 * （转生所需道具清单，只收后台「物品配置」`items` 表里的物品道具），由服务端在转生时权威校验并一次扣除；
 * 费用 0 且空数组 = 只按等级门槛转。改门槛与改消耗都只影响**还没转过去**的玩家：
 * 已经转过的号，存档里记着当时那次转生。
 *
 * 删除有两道闸（`GameConfigService.removeRebirth`）：只能从最后一转删；
 * 有玩家转到这个次数时拒删并点名。
 */
@ApiAudience("admin")
@Controller("admin/rebirths")
export class AdminRebirthController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminRebirth.list",
    summary: "转生配置列表",
    description:
      `一行 = 一转，按第几转升序。\`levelNeed\` 是这一转要求的**累计等级**（第 N 转 = 60 × N）：` +
      `转生后当前等级回到 1 级、属性按累计等级取等级曲线，没有单独的倍率。\n\n` +
      `\`bindGoldCost\` 是这一转独立收取的绑定元宝费用（角色账本扣，0 = 不收）；` +
      `\`costs\` 是这一转要消耗的道具清单（只含后台「物品配置」里的 \`item\` 物品道具），` +
      `转生时由服务端校验并扣除；空数组 = 只按等级门槛转。\n\n` +
      `**排序**：\`sort\` 取 ${sortFieldNames(REBIRTH_SORT)}，\`order\` 取 asc / desc（默认按第几转升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(RebirthQueryDto)
  @ApiDataResponse(RebirthPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: RebirthQueryDto): PageResult<RebirthDto> {
    return this.gameConfigService.listRebirths(query);
  }

  @Post()
  @AuditTarget("rebirth")
  @ApiAdminDoc({
    operationId: "adminRebirth.create",
    summary: "新建一转（永远接在最后一转后面）",
    description:
      `\`times\` 不接受入参，服务端按 \`max(times) + 1\` 分配 —— 跳号会让「已经转了 N 次」的号` +
      `永远找不到下一转。\n\n` +
      `- \`levelNeed\`：${REBIRTH_LEVEL_MIN} ~ ${REBIRTH_LEVEL_MAX}，**必须高于上一转**（否则转生变成刷次数）；\n` +
      `- \`label\`：缺省「第 N 转」；\n` +
      `- \`bindGoldCost\`：转生费用（绑定元宝，角色账本扣，缺省 0 = 不收）；\n` +
      `- \`costs\`：转生所需物品道具（只收后台「物品配置」里存在的物品），可空，最多 ${REBIRTH_COSTS_MAX} 条；\n` +
      `- 最多 ${REBIRTH_TIMES_MAX} 转。`,
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(RebirthDto, { description: "新建的转生配置" })
  create(@Body() dto: CreateRebirthDto): RebirthDto {
    return this.gameConfigService.createRebirth(dto);
  }

  @Patch(":times")
  @AuditTarget("rebirth")
  @ApiAdminDoc({
    operationId: "adminRebirth.update",
    summary: "编辑一转",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `levelNeed`：改完要同时满足前后两侧的单调（> 上一转、< 下一转）；只影响还没转过去的玩家；\n" +
      "- `label`：展示名；\n" +
      "- `bindGoldCost`：转生费用（绑定元宝，角色账本扣；0 = 不收；不传则不改）；\n" +
      "- `costs`：传了就**整份替换**（删一行 = 不再需要这种道具，空数组 = 清空）；只收后台「物品配置」里存在的物品，转生时由服务端校验并扣除；\n" +
      "- `times` 不可改（路径参数就是主键）；不存在 → 404（`50159`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "times", description: "第几转（1 起）", example: 1 })
  @ApiDataResponse(RebirthDto, { description: "更新后的转生配置" })
  update(@Param("times", ParseIntPipe) times: number, @Body() dto: UpdateRebirthDto): RebirthDto {
    return this.gameConfigService.updateRebirth(times, dto);
  }

  @Delete(":times")
  @AuditTarget("rebirth")
  @ApiAdminDoc({
    operationId: "adminRebirth.delete",
    summary: "删除一转",
    description:
      "**只能从最后一转开始删**（删中间会断号），且**不能有玩家已经转到这个次数** —— " +
      "两种情形都返回 409（`50158`）并说明原因。\n\n" +
      "已经转到这个次数的号，存档里那条历史会找不到配置：倍率回落、累计等级照旧但门槛没了。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "times", description: "第几转（1 起）", example: 3 })
  @ApiDataResponse(RemoveRebirthResultDto, { description: "删掉了几行" })
  remove(@Param("times", ParseIntPipe) times: number): RemoveRebirthResultDto {
    return this.gameConfigService.removeRebirth(times);
  }
}
