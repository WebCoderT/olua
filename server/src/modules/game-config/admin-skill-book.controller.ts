import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse, ApiVoidResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { SKILL_BOOK_SORT, sortFieldNames } from "../../database/sort-specs";
import {
  CreateSkillBookDto,
  SkillBookDto,
  SkillBookPageDto,
  SkillBookQueryDto,
  UpdateSkillBookDto,
} from "./dto/skill-book.dto";
import { SkillBookConfigService } from "./skill-book.service";

/**
 * 管理端 · 技能书（#2164）
 *
 * 一行 = 一本书：背包物品 id → 它教会玩家哪个技能。数据全由运营在这里添加，
 * 代码不预置任何书；新角色只会被基础攻击技能，其他技能必须靠技能书学会后才能升级。
 */
@ApiAudience("admin")
@Controller("admin/skill-books")
export class AdminSkillBookController {
  constructor(private readonly service: SkillBookConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminSkillBook.list",
    summary: "技能书列表",
    description:
      "`keyword` 模糊匹配 id / 名称 / 描述 / 教会技能 id。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(SKILL_BOOK_SORT)}，\`order\` 取 asc / desc（默认按 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(SkillBookQueryDto)
  @ApiDataResponse(SkillBookPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: SkillBookQueryDto): PageResult<SkillBookDto> {
    return this.service.list(query);
  }

  @Post()
  @AuditTarget("skillBook")
  @ApiAdminDoc({
    operationId: "adminSkillBook.create",
    summary: "新建技能书",
    description:
      "手填物品 id（小写字母开头）+ 名称 + 要教会的技能 id。技能 id 必须真实存在且不能是基础攻击，否则 400。\n\n" +
      "id 已存在或被其它物品表占用 → 409（`50176`）。**不预置任何书**，全由运营添加。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SkillBookDto, { description: "新建的技能书" })
  create(@Body() dto: CreateSkillBookDto): SkillBookDto {
    return this.service.create(dto);
  }

  @Patch(":id")
  @AuditTarget("skillBook")
  @ApiAdminDoc({
    operationId: "adminSkillBook.update",
    summary: "编辑技能书",
    description:
      "整份更新一本书的展示信息与教会技能。**id 不可改**（路径参数就是主键）。\n\n" +
      "改完下次使用按新配置生效；已经学会的技能不会因改书退回未学。目标技能不存在 → 400，书不存在 → 404（`50177`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "技能书物品 id" })
  @ApiDataResponse(SkillBookDto, { description: "更新后的技能书" })
  update(@Param("id") id: string, @Body() dto: UpdateSkillBookDto): SkillBookDto {
    return this.service.update(id, dto);
  }

  @Delete(":id")
  @AuditTarget("skillBook")
  @ApiAdminDoc({
    operationId: "adminSkillBook.delete",
    summary: "删除技能书",
    description:
      "只删配置。背包里已经持有这本书的格子会变成「认不出的道具」（用不了，不吞不崩）；" +
      "已经通过它学会的技能不会退回。书不存在 → 404（`50177`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "技能书物品 id" })
  @ApiVoidResponse("删除成功（data 为 null）")
  remove(@Param("id") id: string): null {
    this.service.remove(id);
    return null;
  }
}
