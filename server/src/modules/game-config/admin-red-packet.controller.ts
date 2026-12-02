import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { RED_PACKET_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateRedPacketDto,
  RedPacketDto,
  RedPacketPageDto,
  RedPacketQueryDto,
  RemoveRedPacketResultDto,
  UpdateRedPacketDto,
} from "./dto/red-packet.dto";

/**
 * 管理端 · 红包（#1798）
 *
 * 独立的道具品类：额度按人民币「元」填，使用后按全服兑换比例换成绑定元宝，
 * 并把额度累进角色充值额度（贵族等级按它判定）。行由运营自己开，服务端不补出厂行。
 *
 * 使用行为的权威在服务端（`RolesService.useRedPacket`）：客户端只说「用背包哪一格」，
 * 额度与比例一律现读库 —— 运营刚改的额度 / 比例，下一发红包就按新值算。
 */
@ApiAudience("admin")
@Controller("admin/red-packets")
export class AdminRedPacketController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminRedPacket.list",
    summary: "红包列表",
    description:
      "`keyword` 模糊匹配 id / 名称 / 描述。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(RED_PACKET_SORT)}，\`order\` 取 asc / desc（默认按额度升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(RedPacketQueryDto)
  @ApiDataResponse(RedPacketPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: RedPacketQueryDto): PageResult<RedPacketDto> {
    return this.gameConfigService.listRedPackets(query);
  }

  @Post()
  @AuditTarget("redPacket")
  @ApiAdminDoc({
    operationId: "adminRedPacket.create",
    summary: "新建红包",
    description:
      "**只填额度就能建**：`id` / 名称 / 描述缺省按额度派生（`red_packet_6` / 「红包（6 元）」）。\n\n" +
      "- `amountYuan` 是人民币「元」，不是绑定元宝；到手绑定元宝 = 额度 × 兑换比例；\n" +
      "- `icon` 是 resources 相对路径（不带扩展名）；\n" +
      "- `id` 撞已有行 → 409（`50161`）。\n\n" +
      "建完客户端下次拉快照就能在背包里看到并使用了。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(RedPacketDto, { description: "新建的红包" })
  create(@Body() dto: CreateRedPacketDto): RedPacketDto {
    return this.gameConfigService.createRedPacket(dto);
  }

  @Patch(":id")
  @AuditTarget("redPacket")
  @ApiAdminDoc({
    operationId: "adminRedPacket.update",
    summary: "编辑红包",
    description:
      "**部分更新**：只改请求体里出现的字段。`amountYuan` 改完立刻生效（使用结算读库，不读快照）。\n\n" +
      "- **`id` 不可改**（路径参数就是主键）：改 id 会让玩家背包里的旧 id 全变成认不出的格子；\n" +
      "- `id` 不存在 → 404（`50160`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "红包 id（如 red_packet_6）" })
  @ApiDataResponse(RedPacketDto, { description: "更新后的红包" })
  update(@Param("id") id: string, @Body() dto: UpdateRedPacketDto): RedPacketDto {
    return this.gameConfigService.updateRedPacket(id, dto);
  }

  @Delete(":id")
  @AuditTarget("redPacket")
  @ApiAdminDoc({
    operationId: "adminRedPacket.delete",
    summary: "删除红包",
    description:
      "只删配置行，**不碰玩家存档**：背包里还引用这个 id 的格子会变成「认不出的道具」，安静跳过。\n\n" +
      "`id` 不存在 → 404（`50160`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "红包 id（如 red_packet_6）" })
  @ApiDataResponse(RemoveRedPacketResultDto, { description: "删掉了几行" })
  remove(@Param("id") id: string): RemoveRedPacketResultDto {
    return this.gameConfigService.removeRedPacket(id);
  }
}
