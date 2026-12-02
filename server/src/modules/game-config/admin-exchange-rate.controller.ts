import { Body, Controller, Get, Put } from "@nestjs/common";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { GameConfigService } from "./game-config.service";
import { ExchangeRateDto, UpdateExchangeRateDto } from "./dto/exchange-rate.dto";

/**
 * 管理端 · 兑换比例（#1798）
 *
 * 全服**单行**设置项：`1 元 = N 绑定元宝`。红包使用后按「额度（元）× N」给绑定元宝，
 * 并把额度累进角色充值额度 —— 三个数单位一致（元 / 元 / 绑定元宝）才不会串。
 *
 * 空表是合法状态（运营还没配）：读接口返回 `configured = false`，
 * 使用接口明确报错，不静默按 1:1 兜底。
 */
@ApiAudience("admin")
@Controller("admin/exchange-rate")
export class AdminExchangeRateController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminExchangeRate.get",
    summary: "读取人民币 → 绑定元宝兑换比例",
    description:
      "全服单行设置。`configured = false` 表示还没配过 —— 此时红包无法使用（20044），" +
      "请先在这里设一个正整数比例。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(ExchangeRateDto, { description: "当前兑换比例（未配置时 configured=false）" })
  get(): ExchangeRateDto {
    return this.gameConfigService.getExchangeRate();
  }

  @Put()
  @AuditTarget("exchangeRate")
  @ApiAdminDoc({
    operationId: "adminExchangeRate.update",
    summary: "设置兑换比例（1 元 = N 绑定元宝）",
    description:
      "单行表 upsert，改完**下一次使用红包立刻按新比例算**（使用路径现读库，不进运行时缓存）。\n\n" +
      "- `bindGoldPerYuan` 必须是正整数；\n" +
      "- 比例只影响「以后用的红包」，已经入账的绑定元宝与已累计的充值额度都不会回溯重算；\n" +
      "- 充值额度与贵族阈值记的都是**元**，改比例不会让已有角色跳贵族档。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(ExchangeRateDto, { description: "设置后的兑换比例" })
  update(@Body() dto: UpdateExchangeRateDto): ExchangeRateDto {
    return this.gameConfigService.updateExchangeRate(dto);
  }
}
