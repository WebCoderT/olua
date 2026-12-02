import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { RETURN_STONE_STACK_MAX } from "../../common/constants/return-stones";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { RETURN_STONE_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateReturnStoneDto,
  RemoveReturnStoneResultDto,
  ReturnStoneDto,
  ReturnStonePageDto,
  ReturnStoneQueryDto,
  UpdateReturnStoneDto,
} from "./dto/return-stone.dto";

/**
 * 管理端 · 回城石（#1780）
 *
 * 背包里「使用后送回某一张安全地图复活点」的消耗品。**一颗石头 = 一张目标图**，
 * 所以「回新手村」与「回主城」是两条独立的配置行，分别发放、分别配价。
 *
 * 与升级卷轴同一取向：**完整的增删改**。「开几颗石头、各回哪张城」是运营自己的事，
 * 石头也不被掉落表按 id 固定引用。
 *
 * 目标图只接受**安全地图**（`maps.type = 0`，即「安全地图」）：野外图有等级门槛与 PK，
 * 一张「回野外图」的石头等于绕过门槛的任意传送。保存时校验，使用时会再判一次
 * （改完立刻生效的数据不依赖保存那一刻的结论）。
 *
 * 使用行为的权威在服务端（`RolesService.useReturnStone`）：客户端只说「用背包哪一格」，
 * 目标图、扣减、`mapAt` 都由服务端决定 —— 改包跳过客户端预检也没用。
 *
 * 写操作带 `@AuditTarget("returnStone")`；图标由运营手填，
 * `audit-resource-refs` 会逐条核对磁盘上有没有那张图。
 */
@ApiAudience("admin")
@Controller("admin/return-stones")
export class AdminReturnStoneController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminReturnStone.list",
    summary: "回城石列表",
    description:
      "一颗石头 = 一张目标安全地图。`keyword` 模糊匹配 id / 名称 / 描述 / 目标图 id；" +
      "`targetMapId` 只看回某一张图的石头。\n\n" +
      "`targetMapId` 是**安全地图 id**（`maps` 里 type = 0 的图），使用后落到该图的**复活点** —— " +
      "落点不在这里配，运营在地图页点复活点即可。\n\n" +
      `叠加上限封顶 ${RETURN_STONE_STACK_MAX}（默认也是 ${RETURN_STONE_STACK_MAX}）；` +
      "`sellPrice` 是回收价（0 = 不可回收），**商城上架归商城定价管理**，不在这里。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(RETURN_STONE_SORT)}，\`order\` 取 asc / desc（默认 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(ReturnStoneQueryDto)
  @ApiDataResponse(ReturnStonePageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: ReturnStoneQueryDto): PageResult<ReturnStoneDto> {
    return this.gameConfigService.listReturnStones(query);
  }

  @Post()
  @AuditTarget("returnStone")
  @ApiAdminDoc({
    operationId: "adminReturnStone.create",
    summary: "新建回城石（一颗石头指向一张安全地图）",
    description:
      "**只填目标图就能建**：`id` / 名称 / 描述都可省 —— 缺省派生 `return_stone_<图 id>`、" +
      "「回城石·图名」、「使用后回到「图名」的复活点。」。\n\n" +
      "- `targetMapId` 必须是**存在的安全地图**（`maps.type = 0`，即「安全地图」），否则 409（`50158`）。\n" +
      "- `id` 撞已有行 → 409（`50157`）—— 同一张图默认只建一颗，要一图多颗请自己填 id。\n" +
      `- \`maxStack\` 缺省 ${RETURN_STONE_STACK_MAX}，上限也是 ${RETURN_STONE_STACK_MAX}。\n\n` +
      "建完客户端下次拉快照就能在背包里看到并使用了。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(ReturnStoneDto, { description: "新建的回城石" })
  create(@Body() dto: CreateReturnStoneDto): ReturnStoneDto {
    return this.gameConfigService.createReturnStone(dto);
  }

  @Patch(":id")
  @AuditTarget("returnStone")
  @ApiAdminDoc({
    operationId: "adminReturnStone.update",
    summary: "编辑回城石",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `targetMapId`：目标安全地图 —— **改完立刻生效**（使用结算读库，不读快照）。" +
      "改成一个不存在 / 非安全图的 id → 409（`50158`）。\n" +
      "- `label` / `description` / `icon`：文案与图标（图标留空 = 游戏里不显示图标）。\n" +
      "- `maxStack` / `sellPrice`：叠加上限 / 回收价（0 = 不可回收）。\n" +
      "- **`id` 不可改**（路径参数就是主键）：改 id 等于换一件物品，玩家背包里的旧 id 会全变成认不出的格子。\n" +
      "- `id` 不存在 → 404（`50156`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "回城石 id（如 return_stone_0）" })
  @ApiDataResponse(ReturnStoneDto, { description: "更新后的回城石" })
  update(@Param("id") id: string, @Body() dto: UpdateReturnStoneDto): ReturnStoneDto {
    return this.gameConfigService.updateReturnStone(id, dto);
  }

  @Delete(":id")
  @AuditTarget("returnStone")
  @ApiAdminDoc({
    operationId: "adminReturnStone.delete",
    summary: "删除回城石",
    description:
      "只删配置行。**不碰玩家存档**：背包里还引用这个 id 的格子会变成「认不出的道具」——" +
      "客户端与结算都只是安静跳过（用不了，也不报错）。\n\n" +
      "`id` 不存在 → 404（`50156`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "回城石 id（如 return_stone_9）" })
  @ApiDataResponse(RemoveReturnStoneResultDto, { description: "删掉了几行" })
  remove(@Param("id") id: string): RemoveReturnStoneResultDto {
    return this.gameConfigService.removeReturnStone(id);
  }
}
