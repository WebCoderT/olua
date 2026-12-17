import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse, ApiVoidResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { GameConfigService } from "./game-config.service";
import {
  CreateQuestChainDto,
  QuestChainDto,
  ReorderQuestChainDto,
  SaveQuestChainDto,
} from "./dto/quest-chain.dto";

/**
 * 管理端 · 任务链（#2183）
 *
 * 一条链 = 一组有序任务。玩家进游戏自动接链首、交完自动接下一环（见 QuestService）。
 * 整链重排是「传完整顺序」的一次性操作：服务端删旧节点后按数组重建，并把每个任务的
 * prev_quest_id 回写成上一节点（链首清空），让客户端的可接判定与链顺序同源。
 */
@ApiAudience("admin")
@Controller("admin/quest-chains")
export class AdminQuestChainController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminQuestChain.list",
    summary: "任务链列表",
    description: "全部链（按 sort_order 升序），每条带完整节点顺序。管理端据此画「一个连着一个」。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(QuestChainDto, { isArray: true, description: "链列表（含节点）" })
  list(): QuestChainDto[] {
    return this.gameConfigService.listQuestChains();
  }

  @Post()
  @AuditTarget("questChain")
  @ApiAdminDoc({
    operationId: "adminQuestChain.create",
    summary: "新建任务链",
    description: "id 唯一（重复 → 40000）。新建后是空链，用 `PUT :id/nodes` 往里加任务。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(QuestChainDto, { description: "新建的链（空节点）" })
  create(@Body() dto: CreateQuestChainDto): QuestChainDto {
    return this.gameConfigService.createQuestChain(dto);
  }

  @Patch(":id")
  @AuditTarget("questChain")
  @ApiAdminDoc({
    operationId: "adminQuestChain.update",
    summary: "编辑任务链属性",
    description: "部分更新：名称 / 类型 / 启用 / 排序。节点顺序走 `PUT :id/nodes`。id 不存在 → 40000。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "链 id" })
  @ApiDataResponse(QuestChainDto, { description: "更新后的链" })
  update(@Param("id") id: string, @Body() dto: SaveQuestChainDto): QuestChainDto {
    return this.gameConfigService.updateQuestChain(id, dto);
  }

  @Put(":id/nodes")
  @AuditTarget("questChain")
  @ApiAdminDoc({
    operationId: "adminQuestChain.reorder",
    summary: "整链重排（增删节点 / 一个连一个）",
    description:
      "`questIds` 是**完整顺序**：服务端删旧节点后按数组重建，并把每个任务的 `prev_quest_id` 回写成上一节点" +
      "（链首清空）。任务必须存在、数组内无重复、任务不能同时挂两条链（40000）。空数组 = 清空链节点。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "链 id" })
  @ApiDataResponse(QuestChainDto, { description: "重排后的链" })
  reorder(@Param("id") id: string, @Body() dto: ReorderQuestChainDto): QuestChainDto {
    return this.gameConfigService.reorderQuestChain(id, dto);
  }

  @Delete(":id")
  @AuditTarget("questChain")
  @ApiAdminDoc({
    operationId: "adminQuestChain.remove",
    summary: "删除任务链",
    description:
      "删链 + 清节点，并把链上任务的 `prev_quest_id` 清空（否则它们还挂着旧前置）。" +
      "链上仍有玩家进度时拒删（40000）—— 先让玩家清进度或停用链。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "链 id" })
  @ApiVoidResponse("删除成功（data 为 null）")
  remove(@Param("id") id: string): null {
    this.gameConfigService.deleteQuestChain(id);
    return null;
  }
}
