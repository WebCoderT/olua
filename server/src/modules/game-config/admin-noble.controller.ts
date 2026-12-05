import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { NOBLE_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateNobleDto,
  NobleDto,
  NoblePageDto,
  NobleQueryDto,
  RemoveNobleResultDto,
  UpdateNobleDto,
} from "./dto/noble.dto";

/**
 * 管理端 · 贵族等级（#1798）
 *
 * 一行 = 一档，`threshold` 是累计充值额度阈值（元），`statusIds` 是该档生效的状态清单。
 * `discount` 是商城折扣倍率（0.9 = 9 折，#1957 真实参与结算）；`titleId` / `effectId` 是
 * 该档自动获得的称号 / 特效真关联（0 = 不配）—— `titleId` 指向的称号获取方式必须是
 * 「贵族等级赠送」（#1974，否则 409 `50169`）。读时现算：取「threshold <= 角色充值额度」
 * 里阈值最高的一档，只让这一档的状态生效；低档不叠加，删档 / 改阈值 / 改额度后下一次读自动换档。
 *
 * 状态本体复用 `statuses` 表（贵族状态作为永久虚拟状态并入 `RoleStatusService`），
 * 不写 `role_status` —— 死亡 / 下线清 buff 不会误伤贵族特权。
 */
@ApiAudience("admin")
@Controller("admin/nobles")
export class AdminNobleController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminNoble.list",
    summary: "贵族等级列表",
    description:
      "`keyword` 模糊匹配名称 / 描述。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(NOBLE_SORT)}，\`order\` 取 asc / desc（默认按阈值升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(NobleQueryDto)
  @ApiDataResponse(NoblePageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: NobleQueryDto): PageResult<NobleDto> {
    return this.gameConfigService.listNobles(query);
  }

  @Post()
  @AuditTarget("noble")
  @ApiAdminDoc({
    operationId: "adminNoble.create",
    summary: "新建贵族等级",
    description:
      "`id` 由服务端按 `max(id)+1` 分配，运营不填也改不了。\n\n" +
      "- `threshold` 是累计充值额度阈值（元）；档位高低只看它，与 id 无关；\n" +
      "- `statusIds` 至少 1 个，每个都必须是**已存在的角色状态**（不存在 / 是怪物状态 → 409 `50163`）；\n" +
      "- 同一状态可以被多个档引用，但任一时刻只有**最高档**那一份生效。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(NobleDto, { description: "新建的贵族等级" })
  create(@Body() dto: CreateNobleDto): NobleDto {
    return this.gameConfigService.createNoble(dto);
  }

  @Patch(":id")
  @AuditTarget("noble")
  @ApiAdminDoc({
    operationId: "adminNoble.update",
    summary: "编辑贵族等级",
    description:
      "**部分更新**：`statusIds` 传了就是整份替换（不传不改）。改阈值 / 改状态清单后" +
      "下一次读状态就换档，不需要重新激活。\n\n" +
      "- **`id` 不可改**；`id` 不存在 → 404（`50162`）；\n" +
      "- 状态 id 不存在 / 不是角色状态 → 409（`50163`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "贵族档位 id（整数）", type: Number })
  @ApiDataResponse(NobleDto, { description: "更新后的贵族等级" })
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdateNobleDto): NobleDto {
    return this.gameConfigService.updateNoble(id, dto);
  }

  @Delete(":id")
  @AuditTarget("noble")
  @ApiAdminDoc({
    operationId: "adminNoble.delete",
    summary: "删除贵族等级",
    description:
      "只删配置行：没有「激活记录」要清理，玩家下一次读状态会自动落到剩余的最高档。\n\n" +
      "`id` 不存在 → 404（`50162`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "贵族档位 id（整数）", type: Number })
  @ApiDataResponse(RemoveNobleResultDto, { description: "删掉了几行" })
  remove(@Param("id", ParseIntPipe) id: number): RemoveNobleResultDto {
    return this.gameConfigService.removeNoble(id);
  }
}
