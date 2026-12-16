import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { CARD_STAR_MAX, CARD_STAR_MIN } from "../../common/constants/monster-cards";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { GameConfigService } from "./game-config.service";
import {
  MonsterCardStarBodyDto,
  MonsterCardStarDto,
  MonsterCardStarPageDto,
  MonsterCardStarQueryDto,
  RemoveMonsterCardStarResultDto,
} from "./dto/monster-card.dto";

/**
 * 管理端 · 卡片星级合成规则（#2147）
 *
 * 一行 = 某张卡升到某一星的规则。`(cardId, targetStar)` 联合主键；`targetStar` 从 2 起，
 * 1 星是卡片初始态。材料清单是后台可配的 JSON，`attrValue` 是这一星给角色属性的加成数
 * （属性键由卡片定义 `attrKey` 统一指定）—— 服务端只校验形状，**加成不参与任何战斗结算**，本期只做配置 + 管理端。
 */
@ApiAudience("admin")
@Controller("admin/monster-card-stars")
export class AdminMonsterCardStarController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminMonsterCardStar.list",
    summary: "星级规则列表",
    description:
      "传 `cardId` 只看一张卡的合成链（按目标星升序），不传则列全部。规则是小表，一次返回全量不分页。\n\n" +
      "**缺行 = 那一星无法合成**（不回落出厂配方）。建卡后要给 2~maxStar 每星各配一条。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(MonsterCardStarQueryDto)
  @ApiDataResponse(MonsterCardStarPageDto, { description: "规则列表（list 为全量）" })
  list(@Query() query: MonsterCardStarQueryDto): PageResult<MonsterCardStarDto> {
    return this.gameConfigService.listMonsterCardStars(query);
  }

  @Post(":cardId/:targetStar")
  @AuditTarget("monsterCardStar")
  @ApiAdminDoc({
    operationId: "adminMonsterCardStar.create",
    summary: "新建一条星级规则",
    description:
      "`targetStar` 由路径给出，必须落在 2 ~ 该卡 maxStar；1 星是初始态没有规则。\n\n" +
      "- 材料清单非空，每项 `{star, count}`：star 在 1~10、count ≥1，任意组合 —— " +
      "例如 `5×1星→2星`、`1×2星 + 20×1星→3星`。\n" +
      "- `attrValue` 是这一星的加成数（整数，缺省 1）：升到 N 星时按这张卡的 `attrKey` 属性 +N 份。" +
      "本期只是配置留档，**不参与任何结算**。\n" +
      "- 目标星规则已存在 → 400（`50173` 语境的提示），请用编辑。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "cardId", description: "卡片 id" })
  @ApiParam({ name: "targetStar", description: `目标星级（${CARD_STAR_MIN + 1}~${CARD_STAR_MAX}）`, type: Number })
  @ApiDataResponse(MonsterCardStarDto, { description: "新建的星级规则" })
  create(
    @Param("cardId") cardId: string,
    @Param("targetStar") targetStar: number,
    @Body() dto: MonsterCardStarBodyDto,
  ): MonsterCardStarDto {
    return this.gameConfigService.createMonsterCardStar(cardId, Number(targetStar), dto);
  }

  @Patch(":cardId/:targetStar")
  @AuditTarget("monsterCardStar")
  @ApiAdminDoc({
    operationId: "adminMonsterCardStar.update",
    summary: "编辑一条星级规则（部分更新）",
    description:
      "按 `(cardId, targetStar)` 定位，整份替换 `materials` / `attrValue`。\n\n" +
      "规则不存在 → 404（`50172`）。卡片不存在 → 404（`50170`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "cardId", description: "卡片 id" })
  @ApiParam({ name: "targetStar", description: "目标星级", type: Number })
  @ApiDataResponse(MonsterCardStarDto, { description: "更新后的星级规则" })
  update(
    @Param("cardId") cardId: string,
    @Param("targetStar") targetStar: number,
    @Body() dto: MonsterCardStarBodyDto,
  ): MonsterCardStarDto {
    return this.gameConfigService.updateMonsterCardStar(cardId, Number(targetStar), dto);
  }

  @Delete(":cardId/:targetStar")
  @AuditTarget("monsterCardStar")
  @ApiAdminDoc({
    operationId: "adminMonsterCardStar.delete",
    summary: "删除一条星级规则",
    description: "删掉后那一星无法合成（空表不回落出厂配方）。规则不存在 → 404（`50172`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "cardId", description: "卡片 id" })
  @ApiParam({ name: "targetStar", description: "目标星级", type: Number })
  @ApiDataResponse(RemoveMonsterCardStarResultDto, { description: "删除结果" })
  remove(
    @Param("cardId") cardId: string,
    @Param("targetStar") targetStar: number,
  ): RemoveMonsterCardStarResultDto {
    return this.gameConfigService.removeMonsterCardStar(cardId, Number(targetStar));
  }
}
