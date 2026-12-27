import { Body, Controller, Get, Param, Put } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse, ApiVoidResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { CardLevelService } from "./card-level.service";
import { CardLevelThresholdBodyDto, CardLevelThresholdDto, RoleCardCountBodyDto } from "./dto/card-level.dto";

/** 管理端 · 卡片数量升级门槛（全服统一配置） */
@ApiAudience("admin")
@Controller("admin/card-levels")
export class AdminCardLevelController {
  constructor(private readonly service: CardLevelService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminCardLevel.list",
    summary: "卡片升级门槛列表",
    description: "按星级升序返回 1~10 星所需持有张数；这是全服统一口径。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(CardLevelThresholdDto, { description: "门槛列表", isArray: true })
  list(): CardLevelThresholdDto[] {
    return this.service.listThresholds();
  }

  @Put()
  @AuditTarget("cardLevel")
  @ApiAdminDoc({
    operationId: "adminCardLevel.update",
    summary: "保存卡片升级门槛（整表替换）",
    description: "一次提交 1~10 星全部门槛，数量必须严格递增；保存后玩家星级立即按新门槛现算。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(CardLevelThresholdDto, { description: "保存后的门槛列表", isArray: true })
  update(@Body() body: CardLevelThresholdBodyDto): CardLevelThresholdDto[] {
    return this.service.updateThresholds(body.rows);
  }

  @Put("role/:roleId/card/:cardId")
  @AuditTarget("role")
  @ApiAdminDoc({
    operationId: "adminCardLevel.setCount",
    summary: "设定角色持有卡片数量（验收 / 补发）",
    description: "只写数量，不写星级；星级和下一级进度由全服门槛现算。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "roleId", description: "角色 id" })
  @ApiParam({ name: "cardId", description: "卡片 id（monster_cards.id，UUID）" })
  @ApiVoidResponse("设置成功")
  setCount(
    @Param("roleId") roleId: string,
    @Param("cardId") cardId: string,
    @Body() body: RoleCardCountBodyDto,
  ): void {
    this.service.setCount(roleId, cardId, body.count);
  }
}
