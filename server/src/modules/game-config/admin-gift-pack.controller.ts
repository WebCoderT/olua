import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { GIFT_PACK_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateGiftPackDto,
  GiftPackDto,
  GiftPackPageDto,
  GiftPackQueryDto,
  RemoveGiftPackResultDto,
  UpdateGiftPackDto,
} from "./dto/gift-pack.dto";

/**
 * 管理端 · 礼包管理（#2170）
 *
 * 一行 = 一个礼包，id 就是背包里的物品 id（gift 类型）。内容清单是「物品 id × 数量」，
 * 可放任意系统的物品（装备 / 药品 / 材料 / 货币道具 / 卷轴 / 卡片 …）。
 *
 * 使用行为的权威在服务端（`RolesService.useGift`）：客户端只说「用背包哪一格」，
 * 礼包内容一律读本表 —— 运营改了内容，玩家下次使用就按新清单发。
 *
 * 写操作带 `@AuditTarget("giftPack")`；资源路径（icon）由运营手填。
 */
@ApiAudience("admin")
@Controller("admin/gift-packs")
export class AdminGiftPackController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminGiftPack.list",
    summary: "礼包列表",
    description:
      "礼包配置表（一行 = 一个礼包）。`keyword` 模糊匹配 id / 名称 / 描述。\n\n" +
      "`items` 是内容清单（物品 id × 数量），可放任意系统物品。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(GIFT_PACK_SORT)}，\`order\` 取 asc / desc（默认 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(GiftPackQueryDto)
  @ApiDataResponse(GiftPackPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: GiftPackQueryDto): PageResult<GiftPackDto> {
    return this.gameConfigService.listGiftPacks(query);
  }

  @Post()
  @AuditTarget("giftPack")
  @ApiAdminDoc({
    operationId: "adminGiftPack.create",
    summary: "新建礼包",
    description:
      "填礼包 id（小写字母开头）/ 名称 / 内容清单即可建。\n\n" +
      "- `id` 撞已有行 → 409（`50179`）—— 背包里同一个 id 指到哪个礼包就说不清了。\n" +
      "- `items` 每条的 `goodId` 必须是真实存在的物品（任意系统），否则 400（`50180`）。\n" +
      "- `icon` 是 resources 相对路径（不带扩展名）。\n\n" +
      "建完客户端下次拉快照就能在背包里看到并使用了。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(GiftPackDto, { description: "新建的礼包" })
  create(@Body() dto: CreateGiftPackDto): GiftPackDto {
    return this.gameConfigService.createGiftPack(dto);
  }

  @Patch(":id")
  @AuditTarget("giftPack")
  @ApiAdminDoc({
    operationId: "adminGiftPack.update",
    summary: "编辑礼包",
    description:
      "**部分更新**：只改请求体里出现的字段。`label` / `description` / `icon` 是文案与图标，\n" +
      "`items` 是内容清单（改完立刻生效，使用结算读库），`maxStack` / `sellPrice` 是堆叠 / 售卖价。\n\n" +
      "- **`id` 不可改**（路径参数就是主键）：改 id 等于换一个礼包，玩家背包里的旧 id 会全变成认不出的格子。\n" +
      "- `id` 不存在 → 404（`50178`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "礼包 id" })
  @ApiDataResponse(GiftPackDto, { description: "更新后的礼包" })
  update(@Param("id") id: string, @Body() dto: UpdateGiftPackDto): GiftPackDto {
    return this.gameConfigService.updateGiftPack(id, dto);
  }

  @Delete(":id")
  @AuditTarget("giftPack")
  @ApiAdminDoc({
    operationId: "adminGiftPack.delete",
    summary: "删除礼包",
    description:
      "只删配置行。**不碰玩家存档**：背包里还引用这个 id 的格子会变成「认不出的道具」——" +
      "客户端与结算都只是安静跳过（用不了，也不报错）。\n\n" +
      "`id` 不存在 → 404（`50178`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "礼包 id" })
  @ApiDataResponse(RemoveGiftPackResultDto, { description: "删掉了几行" })
  remove(@Param("id") id: string): RemoveGiftPackResultDto {
    return this.gameConfigService.removeGiftPack(id);
  }
}
