import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { MONSTER_CARD_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateMonsterCardDto,
  MonsterCardDto,
  MonsterCardPageDto,
  MonsterCardQueryDto,
  RemoveMonsterCardResultDto,
  UpdateMonsterCardDto,
} from "./dto/monster-card.dto";

/**
 * 管理端 · 怪物卡片定义（#2147）
 *
 * 一行 = 一种怪物卡片。品质 / 最高星级 / 来源怪物全在这里配；
 * 这张卡选定的属性 `attrKey` 也在这里配（缺省 maxHp，随星级成长的加成数在星级规则里）。
 * 每星的合成材料与加成数值在 `AdminMonsterCardStarController` 配。
 *
 * 卡片 id 一旦发出去就会被玩家的持有数据引用，**不可改**；删除卡片会级联删掉
 * 它的全部星级规则（返回值带删了几条）。本期客户端不接入，玩家持有数据不在本模块。
 */
@ApiAudience("admin")
@Controller("admin/monster-cards")
export class AdminMonsterCardController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminMonsterCard.list",
    summary: "怪物卡片列表",
    description:
      "`keyword` 模糊匹配 id / 名称 / 来源怪物 id，`quality` 只看某一品质。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(MONSTER_CARD_SORT)}，\`order\` 取 asc / desc（默认 id 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(MonsterCardQueryDto)
  @ApiDataResponse(MonsterCardPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: MonsterCardQueryDto): PageResult<MonsterCardDto> {
    return this.gameConfigService.listMonsterCards(query);
  }

  @Post()
  @AuditTarget("monsterCard")
  @ApiAdminDoc({
    operationId: "adminMonsterCard.create",
    summary: "新建怪物卡片",
    description:
      "只填来源怪物 id 就能建：`id` 缺省 `card_<怪物 id>`、名称缺省「卡片·<怪物 id>」、品质缺省 1、最高星缺省 10。\n\n" +
      "- `id` 撞已有行 → 409（`50171`）。\n" +
      "- `attrKey` 是这张卡选定的属性（缺省 maxHp，可选物攻/魔防/暴击等，白名单见 samsara.ts）。\n" +
      "- 建完记得到「星级规则」为它配 2~10 星的合成材料 —— 缺行 = 那一星无法合成。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(MonsterCardDto, { description: "新建的卡片" })
  create(@Body() dto: CreateMonsterCardDto): MonsterCardDto {
    return this.gameConfigService.createMonsterCard(dto);
  }

  @Patch(":id")
  @AuditTarget("monsterCard")
  @ApiAdminDoc({
    operationId: "adminMonsterCard.update",
    summary: "编辑怪物卡片（部分更新）",
    description:
      "只改请求体里出现的字段。**`id` 不可改**（路径参数就是主键）。\n\n" +
      "- `maxStar` 调小不会自动删掉更高的星级规则 —— 那些规则留着但用不到；要清就到星级规则页删。\n" +
      "- `id` 不存在 → 404（`50170`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "卡片 id" })
  @ApiDataResponse(MonsterCardDto, { description: "更新后的卡片" })
  update(@Param("id") id: string, @Body() dto: UpdateMonsterCardDto): MonsterCardDto {
    return this.gameConfigService.updateMonsterCard(id, dto);
  }

  @Delete(":id")
  @AuditTarget("monsterCard")
  @ApiAdminDoc({
    operationId: "adminMonsterCard.delete",
    summary: "删除怪物卡片（级联删星级规则）",
    description:
      "删掉这张卡片定义，并级联删掉它的全部星级规则（返回值 `starsRemoved` 是删掉的规则条数）。\n\n" +
      "本期客户端未接入，玩家持有数据不在这里处理。卡片 id 不存在 → 404（`50170`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "卡片 id" })
  @ApiDataResponse(RemoveMonsterCardResultDto, { description: "删除结果（含级联删掉的规则数）" })
  remove(@Param("id") id: string): RemoveMonsterCardResultDto {
    return this.gameConfigService.removeMonsterCard(id);
  }
}
