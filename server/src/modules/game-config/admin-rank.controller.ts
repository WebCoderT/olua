import { Body, Controller, Get, Param, ParseIntPipe, Patch, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { RANK_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import { RankDto, RankPageDto, RankQueryDto, UpdateRankDto } from "./dto/rank.dto";
import { RANK_TIERS } from "../../common/constants/game-enums";

/**
 * 管理端 · 军衔配置（#250）
 *
 * 与称号 / 战魂同一取向：**只有 list / update，没有 create / remove**（阶数序列固定 1..100，
 * e2e 会固化「POST/DELETE 404」）。军衔 100 阶全量就是成长链、顺序天然按阶，
 * **没有成长列表重排接口**；管理端也没有单独的军衔成长列表 —— 晋升消耗（绑定元宝）与晋升所需
 * 物品道具都在军衔编辑弹窗里直接配（#2375 / #2377，与转生配置的「费用 + 所需道具」同口径）。
 * 写操作带 `@AuditTarget("rank")`：改的是全服玩家的数值，必须可追溯。
 */
@ApiAudience("admin")
@Controller("admin/ranks")
export class AdminRankController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminRank.list",
    summary: "军衔配置列表",
    description:
      "阶数序列固定（1..100），**没有创建 / 删除**。`keyword` 模糊匹配衔名 / 大段名 / 描述，" +
      "`tier` 按大段筛（" +
      RANK_TIERS.join(" / ") +
      "，seed 自客户端配置的 10 大段）。\n\n" +
      "`bindGold` 是「晋到该阶」消耗的绑定元宝（seed 自晋升价格曲线），`costs` 是同阶额外的物品道具清单" +
      "（只认后台「物品配置」items 表；与转生 costs 同形），两者都在管理端军衔编辑弹窗里直接配置。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(RANK_SORT)}，\`order\` 取 asc / desc（默认 level 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(RankQueryDto)
  @ApiDataResponse(RankPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: RankQueryDto): PageResult<RankDto> {
    return this.gameConfigService.listRanks(query);
  }

  @Patch(":level")
  @AuditTarget("rank")
  @ApiAdminDoc({
    operationId: "adminRank.update",
    summary: "编辑军衔配置",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `attributes`：八项属性，**整份提交、整份替换**；区间型要求 0 ≤ min ≤ max（跨字段校验在服务端）。\n" +
      "- `bindGold`：晋升消耗（绑定元宝，0 = 不消耗，上限 999999999）；管理端编辑弹窗里直接配置。\n" +
      "- `costs`：晋升所需物品道具清单（传了整份替换，空数组 = 清空；只收后台「物品配置」里的物品；" +
      "与 `bindGold` 一起不足任一 → 整单拒绝 20009 / 20049，都不扣）。\n" +
      "- **改属性会影响军衔等效强度**（军衔按阶映射角色等级再打折，#256 的曲线是它的基准）。\n" +
      "- `level` 不存在 → 404（`50015`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "level", description: "军衔阶数（1..100）" })
  @ApiDataResponse(RankDto, { description: "更新后的军衔配置" })
  update(@Param("level", ParseIntPipe) level: number, @Body() dto: UpdateRankDto): RankDto {
    return this.gameConfigService.updateRank(level, dto);
  }
}
