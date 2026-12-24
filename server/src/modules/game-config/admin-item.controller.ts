import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { ITEM_SORT, sortFieldNames } from "../../database/sort-specs";
import { GOOD_TYPE_VALUES } from "../../common/constants/game-config";
import { GameConfigService } from "./game-config.service";
import { CreateItemDto, ItemDto, ItemPageDto, ItemQueryDto, RemoveItemResultDto, UpdateItemDto } from "./dto/item.dto";

/**
 * 管理端 · 物品与材料配置（#255 / #2352）
 *
 * #2352 起**支持 list / create / update / remove** —— 与货币物品 / 礼包同一取向：
 * 物品 id 由运营自建，删除只删配置行、不碰玩家存档（背包里的旧 id 变认不出的道具）。
 * **只收 MATERIAL / OTHER 大类**（装备 / 药品字段形态不同，各有自己的表与页面）；
 * `type` / `level` 不开放编辑（大类与等级属客户端结构约定，仅在新建时给初值）；
 * **商城售价不在这里**（归商城定价管理）。写操作带 `@AuditTarget("item")`。
 */
@ApiAudience("admin")
@Controller("admin/items")
export class AdminItemController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminItem.list",
    summary: "物品与材料配置列表",
    description:
      "只收 **MATERIAL / OTHER** 大类（装备 / 药品各有自己的表），运营可新建 / 编辑 / 删除条目。\n\n" +
      "`keyword` 模糊匹配 id / 名称 / 描述；`type` 按物品大类筛（取值：" +
      GOOD_TYPE_VALUES.join(" / ") +
      "）。\n\n" +
      "`sellPrice` 是客户端条目的售卖价（0 = 不可售卖），**商城售价归商城定价管理**，不在这里。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(ITEM_SORT)}，\`order\` 取 asc / desc（默认 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(ItemQueryDto)
  @ApiDataResponse(ItemPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: ItemQueryDto): PageResult<ItemDto> {
    return this.gameConfigService.listItems(query);
  }

  @Post()
  @AuditTarget("item")
  @ApiAdminDoc({
    operationId: "adminItem.create",
    summary: "新建物品与材料（#2352）",
    description:
      "id 由运营自填（小写字母数字下划线 2~64 字；撞已有行 → 409 `50059`），大类只收 `material` / `other`；" +
      "名称必填，描述 / 图标 / 等级 / 售卖价 / 堆叠上限 / 掉落绑定可省（缺省空串 / 0 / 99 / false）。\n\n" +
      "`type` / `level` 建完不可改；**商城售价不在这里**（归商城定价管理）。建完客户端下次拉快照即可看到。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(ItemDto, { description: "新建的物品配置" })
  create(@Body() dto: CreateItemDto): ItemDto {
    return this.gameConfigService.createItem(dto);
  }

  @Patch(":id")
  @AuditTarget("item")
  @ApiAdminDoc({
    operationId: "adminItem.update",
    summary: "编辑物品与材料配置",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `label` / `description`：文案。\n" +
      "- `sellPrice`：售卖价（0 = 不可售卖）；**商城售价不在这里** —— 唯一写入口归商城定价管理。\n" +
      "- `maxStack`：堆叠上限。\n" +
      "- `type` / `level` 不开放编辑（大类与等级属客户端结构约定）。\n" +
      "- `id` 不存在 → 404（`50018`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "物品 id（如 material_hide）" })
  @ApiDataResponse(ItemDto, { description: "更新后的物品配置" })
  update(@Param("id") id: string, @Body() dto: UpdateItemDto): ItemDto {
    return this.gameConfigService.updateItem(id, dto);
  }

  @Delete(":id")
  @AuditTarget("item")
  @ApiAdminDoc({
    operationId: "adminItem.remove",
    summary: "删除物品与材料（#2352）",
    description:
      "只删配置行，**不碰玩家存档**：背包 / 掉落表里仍引用该 id 的格子会变成认不出的道具，" +
      "客户端与结算安静跳过；若该 id 还挂在掉落表 / 礼包等内容里，运营需先清理对应引用。\n\n" +
      "id 不存在 → 404（`50018`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "物品 id（如 material_hide）" })
  @ApiDataResponse(RemoveItemResultDto, { description: "被删除的物品 id 与实际删除行数" })
  remove(@Param("id") id: string): RemoveItemResultDto {
    return this.gameConfigService.removeItem(id);
  }
}
