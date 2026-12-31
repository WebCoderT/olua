import { Body, Controller, Get, Param, Put, UseGuards } from "@nestjs/common";
import { GAIN_BROADCAST_PATHS, isGainBroadcastPath } from "../../common/constants/announcement-template";
import { BizCode } from "../../common/constants/biz-code";
import { Permission } from "../../common/constants/permission";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ZoneContextGuard } from "../../common/guards/zone-context.guard";
import { BizException } from "../../common/errors/biz.exception";
import { AnnouncementTemplateRepository } from "../../database/repositories/announcement-template.repository";
import { AnnouncementTemplateDto, UpdateAnnouncementTemplateDto } from "./dto/announcement-template.dto";

/**
 * 管理端 · 物品获取播报模板（公告模块的一部分）
 *
 * 与 `admin/announcements` 的手动 / 定时公告**互不影响**：那张表管「运营自己发一条公告」，
 * 这里管「玩家拿到勾选了播报的物品时，系统按途径套哪条模板」。
 *
 * 八类途径恒全返回：库里没配过的按默认模板 + 启用兜底，运营改了才落库。
 * 写操作要 `announcement:write`，带 `@AuditTarget("announcement")` 留痕。
 */
@ApiAudience("admin")
@UseGuards(ZoneContextGuard)
@Controller("admin/announcement-templates")
export class AdminAnnouncementTemplateController {
  constructor(private readonly templates: AnnouncementTemplateRepository) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminAnnouncementTemplate.list",
    summary: "物品获取播报模板列表",
    description: "按八类获取途径返回模板（未配置的给默认模板）；供管理端公告模块的「播报模板」区使用。",
    permissions: [Permission.ANNOUNCEMENT_READ],
  })
  @ApiDataResponse(AnnouncementTemplateDto, { isArray: true })
  list(): AnnouncementTemplateDto[] {
    const rows = new Map(this.templates.list().map((row) => [row.path, row]));
    return GAIN_BROADCAST_PATHS.map((p) => AnnouncementTemplateDto.of(rows.get(p.key), p.key));
  }

  @Put(":path")
  @ApiAdminDoc({
    operationId: "adminAnnouncementTemplate.update",
    summary: "保存一条获取途径的播报模板",
    description:
      "`path` 必须是八类途径之一；`content` 支持 `{role}` / `{way}` / `{item}` / `{count}` 四个占位符，" +
      "`enabled=false` 可单独停掉某一类播报而不影响其他途径与后台手动公告。",
    permissions: [Permission.ANNOUNCEMENT_WRITE],
  })
  @AuditTarget("announcement")
  @ApiDataResponse(AnnouncementTemplateDto)
  update(@Param("path") path: string, @Body() dto: UpdateAnnouncementTemplateDto): AnnouncementTemplateDto {
    if (!isGainBroadcastPath(path)) {
      throw new BizException(BizCode.PARAM_INVALID, `未知的播报途径：${path}`);
    }
    const now = Date.now();
    this.templates.upsert({
      path,
      content: dto.content.trim(),
      enabled: dto.enabled ? 1 : 0,
      updated_at: now,
    });
    return AnnouncementTemplateDto.of(this.templates.findByPath(path), path);
  }
}
