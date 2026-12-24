import { Body, Controller, Delete, Get, Param, Patch, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { DRUG_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import { DrugDto, DrugPageDto, DrugQueryDto, RemoveDrugResultDto, UpdateDrugDto } from "./dto/drug.dto";

/**
 * 管理端 · 药品配置（#253 / #2359）
 *
 * `list / update / remove`：#2359 起可删除药品配置行（只删配置、不碰玩家存档；
 * 启动不回落出厂数据，删掉的药重启后不会回来）。没有 create（药品 id 与效果字段形态特殊）。
 * `level` 自 #643 起可改（只影响展示与背包排序，服务端用药不拦等级）；
 * 四项回复量是 effects 数组按键**求和**的单值（客户端 resolveDrugRecovery 逐项累加，语义等价）；
 * **商城售价不在这里**（归商城定价管理）。写操作带 `@AuditTarget("drug")`。
 */
@ApiAudience("admin")
@Controller("admin/drugs")
export class AdminDrugController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminDrug.list",
    summary: "药品配置列表",
    description:
      "药品配置表从配置快照导入；#2359 起可通过 `DELETE /admin/drugs/{id}` 删除行（启动不回落出厂数据）。" +
      "`keyword` 模糊匹配 id / 名称 / 描述。\n\n" +
      "`sellPrice` 是客户端条目的售卖价（0 = 不可售卖），**商城售价归商城定价管理**，不在这里。\n\n" +
      "**回复量两种口径**：金创药走固定值（`effectHp`），魔法药走百分比（`effectMpPercent`）。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(DRUG_SORT)}，\`order\` 取 asc / desc（默认 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(DrugQueryDto)
  @ApiDataResponse(DrugPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: DrugQueryDto): PageResult<DrugDto> {
    return this.gameConfigService.listDrugs(query);
  }

  @Patch(":id")
  @AuditTarget("drug")
  @ApiAdminDoc({
    operationId: "adminDrug.update",
    summary: "编辑药品配置",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `label` / `description`：文案。\n" +
      "- `sellPrice`：售卖价（0 = 不可售卖）；**商城售价不在这里** —— 唯一写入口归商城定价管理。\n" +
      "- `maxStack` / `cooldown`：堆叠上限 / 使用冷却秒数（0 = 无冷却）。\n" +
      "- `effectHp` / `effectMp`：固定回复量；`effectHpPercent` / `effectMpPercent`：百分比回复（50 = 50%，≤100）。" +
      "四项都是 effects 数组按键求和后的单值，客户端按逐项累加结算，语义等价。\n" +
      "- `level`：使用等级需求（1 ~ 60）。只作用于展示与背包排序，**服务端用药不拦等级**。\n" +
      "- `id` 不存在 → 404（`50017`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "药品 id（如 drug_hp_1）" })
  @ApiDataResponse(DrugDto, { description: "更新后的药品配置" })
  update(@Param("id") id: string, @Body() dto: UpdateDrugDto): DrugDto {
    return this.gameConfigService.updateDrug(id, dto);
  }

  @Delete(":id")
  @AuditTarget("drug")
  @ApiAdminDoc({
    operationId: "adminDrug.remove",
    summary: "删除药品配置（#2359）",
    description:
      "只删 `drugs` 配置行，**不碰玩家存档**：背包 / 掉落表里仍引用该 id 的格子会变成认不出的药品，" +
      "客户端与结算安静跳过；刷新运行时缓存后，配置快照与商城目录同步移除。\n\n" +
      "启动不回落出厂数据，删掉的药重启后不会回来；若该 id 还挂在掉落表 / 商城等配置里，运营需先清理引用。\n\n" +
      "id 不存在 → 404（`50017`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "药品 id（如 drug_hp_1）" })
  @ApiDataResponse(RemoveDrugResultDto, { description: "被删除的药品 id 与实际删除行数" })
  remove(@Param("id") id: string): RemoveDrugResultDto {
    return this.gameConfigService.removeDrug(id);
  }
}
