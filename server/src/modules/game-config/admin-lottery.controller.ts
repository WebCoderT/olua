import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { LOTTERY_POOL_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateLotteryPoolDto,
  LotteryPoolDetailDto,
  LotteryPoolPageDto,
  LotteryPoolQueryDto,
  RemoveLotteryPoolResultDto,
  SaveLotteryItemsDto,
  UpdateLotteryPoolDto,
} from "./dto/lottery.dto";

/**
 * 管理端 · 抽奖奖池（#1818）
 *
 * 池子由运营自己开（服务端不补出厂行，#1798 红包同口径）；物品从**已有物品**里挑，
 * 只配权重不配概率 —— 概率 = weight / 池内 Σweight，由服务端算、服务端 roll。
 *
 * 抽奖结算的权威在服务端（`RolesService.drawLottery`）：每次现读库，
 * 运营刚改的消耗 / 权重 / 限抽，玩家下一抽就按新值算。
 */
@ApiAudience("admin")
@Controller("admin/lottery/pools")
export class AdminLotteryController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminLottery.listPools",
    summary: "奖池列表",
    description:
      "`keyword` 模糊匹配 id / 名称。回包带 `itemCount`（物品数），物品清单本身走详情接口。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(LOTTERY_POOL_SORT)}，\`order\` 取 asc / desc（默认按展示顺序升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(LotteryPoolQueryDto)
  @ApiDataResponse(LotteryPoolPageDto, { description: "分页结果（list/total/page/size）" })
  listPools(@Query() query: LotteryPoolQueryDto): LotteryPoolPageDto {
    return this.gameConfigService.listLotteryPools(query);
  }

  @Get(":id")
  @ApiAdminDoc({
    operationId: "adminLottery.getPool",
    summary: "奖池详情（含物品清单）",
    description:
      "物品清单按**展示顺序**返回（`sort_order`，就是管理端拖出来的顺序；未配过顺序的老数据回落权重降序），" +
      "`chancePct` 是服务端按当前清单算好的概率展示值，`isGrand` 标出该池大奖（最多一条）。\n\n`id` 不存在 → 404（`50165`）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiParam({ name: "id", description: "奖池 id" })
  @ApiDataResponse(LotteryPoolDetailDto, { description: "奖池 + 物品清单" })
  getPool(@Param("id") id: string): LotteryPoolDetailDto {
    return this.gameConfigService.getLotteryPool(Number(id));
  }

  @Post()
  @AuditTarget("lotteryPool")
  @ApiAdminDoc({
    operationId: "adminLottery.createPool",
    summary: "新建奖池",
    description:
      "- `id` 由服务端按 `max(id)+1` 分配、**删后不复用**（称号 #1727 同口径），入参里没有这个字段；\n" +
      "- **同时最多启用 5 个奖池**（#2161）：勾 `enabled=true`（缺省即启用）时已满 → 409（`50174`）；停用池不占名额；\n" +
      "- `items` 可空 = 建一个还没配奖品的池（玩家侧不下发空池）；\n" +
      "- 物品 `goodId` 必须是已有物品（物品总表口径；装备可配基础件，抽奖结算时按掉落权重抽变体），重复 → 409（`50166`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(LotteryPoolDetailDto, { description: "新建的奖池" })
  createPool(@Body() dto: CreateLotteryPoolDto): LotteryPoolDetailDto {
    return this.gameConfigService.createLotteryPool(dto);
  }

  @Patch(":id")
  @AuditTarget("lotteryPool")
  @ApiAdminDoc({
    operationId: "adminLottery.updatePool",
    summary: "编辑奖池",
    description:
      "**部分更新**：只改请求体里出现的字段。消耗 / 限抽改完立刻生效（抽奖结算现读库）。\n\n" +
      "- **`id` 不可改**（路径参数就是主键）；\n" +
      "- 只有「停用 → 启用」才占名额；同时最多 5 个启用池，满了改启用 → 409（`50174`）；本就启用 / 改成停用不受限（#2161）；\n" +
      "- 物品清单不在这里改 —— 走 `PUT /admin/lottery/pools/:id/items` 整份替换；\n" +
      "- `id` 不存在 → 404（`50165`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "奖池 id" })
  @ApiDataResponse(LotteryPoolDetailDto, { description: "更新后的奖池" })
  updatePool(@Param("id") id: string, @Body() dto: UpdateLotteryPoolDto): LotteryPoolDetailDto {
    return this.gameConfigService.updateLotteryPool(Number(id), dto);
  }

  @Delete(":id")
  @AuditTarget("lotteryPool")
  @ApiAdminDoc({
    operationId: "adminLottery.deletePool",
    summary: "删除奖池",
    description:
      "连删该池全部物品行；限抽计数（运行时表）保留但没人读，随天号自然作废。\n\n" +
      "`id` 不存在 → 404（`50165`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "奖池 id" })
  @ApiDataResponse(RemoveLotteryPoolResultDto, { description: "删掉的池行与物品行数" })
  deletePool(@Param("id") id: string): RemoveLotteryPoolResultDto {
    return this.gameConfigService.removeLotteryPool(Number(id));
  }

  @Put(":id/items")
  @AuditTarget("lotteryPool")
  @ApiAdminDoc({
    operationId: "adminLottery.savePoolItems",
    summary: "奖池物品整份替换",
    description:
      "**整份替换**：请求体里的清单就是该池全部奖品（删掉一行 = 从池子里拿走这件奖品）。全对才落库：\n\n" +
      "- **数组顺序 = 展示顺序**（`sortOrder` 按下标落库，玩家端抽奖弹窗就按这个顺序摆格子）；\n" +
      "- `isGrand` = 该池「大奖」，**每池最多一条**（多标 → 409 `50166`）；\n" +
      "- `goodId` 必须是已有物品（物品总表口径），查不到 → 409（`50166`）；\n" +
      "- 同一池内 `goodId` 重复 → 409（`50166`）；\n" +
      "- `weight` / `count` 越界 → 400（DTO 校验）；重复或查不到 → 409（`50166`）；\n" +
      "- 空数组合法 = 清空该池奖品（玩家侧不再下发这个池）。\n\n" +
      "`id` 不存在 → 404（`50165`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "奖池 id" })
  @ApiDataResponse(LotteryPoolDetailDto, { description: "替换后的奖池（含新清单与概率）" })
  savePoolItems(@Param("id") id: string, @Body() dto: SaveLotteryItemsDto): LotteryPoolDetailDto {
    return this.gameConfigService.saveLotteryPoolItems(Number(id), dto);
  }
}
