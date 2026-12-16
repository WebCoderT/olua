import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { SAMSARA_PATH_SORT } from "../../database/sort-specs";
import { sortFieldNames } from "../../database/sort-specs";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { SamsaraConfigService } from "./samsara.service";
import {
  CreateSamsaraPathDto,
  RemoveSamsaraPathResultDto,
  ReorderSamsaraDto,
  SamsaraPathDto,
  SamsaraPathPageDto,
  SamsaraPathQueryDto,
  UpdateSamsaraPathDto,
} from "./dto/samsara.dto";

/**
 * 管理端 · 六道轮回配置（#2148）
 *
 * 两道一链：每行的加成只生效当前道（不叠低阶），晋升材料挂在「本道 → 下一道」上，
 * 顺序由整链重排维护（材料跟着行走，不跟着位置走）。客户端本批不消费这份配置。
 */
@ApiAudience("admin")
@Controller("admin/samsara-paths")
export class AdminSamsaraController {
  constructor(private readonly service: SamsaraConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminSamsara.list",
    summary: "六道列表",
    description:
      "`keyword` 模糊匹配 id / 名称。每行带 `bonuses` 与晋升下一道的 `costs`（材料不另开详情接口）。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(SAMSARA_PATH_SORT)}，\`order\` 取 asc / desc（默认按晋升顺序升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(SamsaraPathQueryDto)
  @ApiDataResponse(SamsaraPathPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: SamsaraPathQueryDto): PageResult<SamsaraPathDto> {
    return this.service.list(query);
  }

  @Put("order")
  @AuditTarget("samsaraPath")
  @ApiAdminDoc({
    operationId: "adminSamsara.reorder",
    summary: "六道整链重排",
    description:
      "**整链提交**：`ids` 按新顺序给出当前全部行（不多、不少、不重复），否则 400 —— " +
      "不提供「单独改某一行顺序」的口子，避免两个位置撞同一个序号。材料挂在行上，跟着行一起走。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SamsaraPathPageDto, { description: "重排后的列表（与列表接口同形状）" })
  reorder(@Body() dto: ReorderSamsaraDto): PageResult<SamsaraPathDto> {
    const list = this.service.reorder(dto);
    return { list, total: list.length, page: 1, size: list.length };
  }

  @Post()
  @AuditTarget("samsaraPath")
  @ApiAdminDoc({
    operationId: "adminSamsara.create",
    summary: "新建一道",
    description:
      "- `id` 由服务端 `max(id)+1` 分配（删后不复用），入参没有这个字段；顺序默认排在链尾；\n" +
      "- `bonuses` 只收白名单键，0 / 缺省 = 这一项不参与；\n" +
      "- `costs` 可空 = 先建行再配材料；`goodId` 必须是 items 表里的 MATERIAL / OTHER，重复 → 400。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SamsaraPathDto, { description: "新建的六道配置" })
  create(@Body() dto: CreateSamsaraPathDto): SamsaraPathDto {
    return this.service.create(dto);
  }

  @Patch(":id")
  @AuditTarget("samsaraPath")
  @ApiAdminDoc({
    operationId: "adminSamsara.update",
    summary: "编辑一道",
    description:
      "**部分更新**：只改请求体里出现的字段；`id` / `sortOrder` 不在这里改（排序走 `PUT order`）。\n\n" +
      "- 传 `bonuses` = **整份替换**（传空对象即清空加成）；\n" +
      "- 传 `costs` = **整份替换**（删一行 = 不再需要这种材料，空数组 = 清空）；\n" +
      "- `id` 不存在 → 404（`40400`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "六道行 id" })
  @ApiDataResponse(SamsaraPathDto, { description: "更新后的六道配置" })
  update(@Param("id") id: string, @Body() dto: UpdateSamsaraPathDto): SamsaraPathDto {
    return this.service.update(Number(id), dto);
  }

  @Delete(":id")
  @AuditTarget("samsaraPath")
  @ApiAdminDoc({
    operationId: "adminSamsara.remove",
    summary: "删除一道",
    description:
      "连删该道的全部晋升材料行。删中间道后链上会自动接到后继行（需要时再用整链重排整理顺序）。\n\n" +
      "玩家状态本批还没接 —— 后续接玩家晋升时补「有人停在这一道时拒删」校验。" +
      "`id` 不存在 → 404（`40400`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "六道行 id" })
  @ApiDataResponse(RemoveSamsaraPathResultDto, { description: "删掉的行数与材料行数" })
  remove(@Param("id") id: string): RemoveSamsaraPathResultDto {
    return this.service.remove(Number(id));
  }
}
