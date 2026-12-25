import { Body, Controller, Get, Put } from "@nestjs/common";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { GameMailWelcomeService } from "./game-mail-welcome.service";
import { RoleCreateMailDto, SaveRoleCreateMailDto } from "./dto/role-create-mail.dto";

/**
 * 管理端 · 建号欢迎邮件（单行配置）
 *
 * 与群发 / 单发同属游戏内消息域，但**不带 `ZoneContextGuard`** —— 这是全服统一模板，
 * 不该让运营为改一封欢迎信先选区。落库的信走 `GameMailService.send`，
 * 附件在玩家点领取时才入包；`items` 里可填 `gift_packs` 的礼包道具 id。
 */
@ApiAudience("admin")
@Controller("admin/role-create-mail")
export class AdminRoleCreateMailController {
  constructor(private readonly welcome: GameMailWelcomeService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminRoleCreateMail.get",
    summary: "建号欢迎邮件配置",
    description: "读取全服单行配置；未配置过时返回一份默认关闭的空白配置（不会为了读取而建库行）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(RoleCreateMailDto)
  get(): RoleCreateMailDto {
    return this.welcome.getConfig();
  }

  @Put()
  @AuditTarget("gameMail")
  @ApiAdminDoc({
    operationId: "adminRoleCreateMail.save",
    summary: "保存建号欢迎邮件配置",
    description:
      "整份覆盖全服单行配置。启用时标题必填，附件物品（含礼包道具 id）必须存在于配置表中。" +
      "\n\n保存后只影响**之后新建的角色**；已发出的邮件不会跟着改，也不会给历史角色补发。" +
      "附件走领取制：玩家在消息中心点「领取」才入包，礼包道具再在背包里点「使用」展开。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(RoleCreateMailDto)
  save(@Body() dto: SaveRoleCreateMailDto): RoleCreateMailDto {
    return this.welcome.saveConfig(dto);
  }
}
