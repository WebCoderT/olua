import { Body, Controller, Get, Put } from "@nestjs/common";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { SpeedSettingsService } from "./speed-settings.service";
import { SpeedSettingsDto, UpdateSpeedSettingsDto } from "./dto/speed-settings.dto";

/**
 * 管理端 · 动作速度（#2391）
 *
 * 一张单行配置，管全服所有速度类数值：角色各动作的基础倍率、怪物默认动作倍率、
 * 走 / 跑移动速度。它是**兜底默认**：
 * - 技能按等级的 `actionSpeeds`（技能页）优先于这里的角色动作倍率；
 * - 逐怪 `speed_rate`（怪物表现）优先于这里的怪物默认倍率；
 * - 走 / 跑速度以这里为唯一基础值，后续技能移速加成在它之上叠加。
 *
 * 改完玩家下次进游戏拉配置快照生效。写操作带 `@AuditTarget("speedSettings")`：
 * 一次改动影响全服手感 / 移动 / 动作节奏，必须能追溯是谁在什么时候调的。
 */
@ApiAudience("admin")
@Controller("admin/speed-settings")
export class AdminSpeedSettingsController {
  constructor(private readonly speedSettingsService: SpeedSettingsService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminSpeedSettings.get",
    summary: "动作速度与移动速度",
    description:
      "整份速度配置（单行表，没有分页）：角色各动作基础倍率、怪物默认动作倍率、走 / 跑移动速度。\n\n" +
      "缺行 / 坏值读出 0（表示还没配置或导入配置快照），客户端按 1 轮/秒 / 0 像素每秒处理。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(SpeedSettingsDto, { description: "当前速度配置（含 updatedAt）" })
  get(): SpeedSettingsDto {
    return this.speedSettingsService.get();
  }

  @Put()
  @AuditTarget("speedSettings")
  @ApiAdminDoc({
    operationId: "adminSpeedSettings.update",
    summary: "编辑动作速度与移动速度",
    description:
      "**整份替换**：提交的就是新的速度配置（角色 12 个动作倍率 + 怪物 12 个动作倍率 + 走 / 跑速度）。\n\n" +
      "约束：动作速度 0.1 ~ 20 轮/秒；走 / 跑速度 20 ~ 400 像素/秒（与服务端移动校验同尺）。\n\n" +
      "任何一项不合法 → 40000 且整份不落库。\n\n" +
      "改完玩家下次进游戏拉配置快照后生效；技能等级动作速度与逐怪速度覆盖仍优先于这里的兜底值。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SpeedSettingsDto, { description: "更新后的速度配置" })
  update(@Body() dto: UpdateSpeedSettingsDto): SpeedSettingsDto {
    return this.speedSettingsService.update(dto);
  }
}
