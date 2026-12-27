import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { GameConfigService } from "./game-config.service";
import {
  CreateDungeonDto,
  DungeonDto,
  DungeonPageDto,
  DungeonQueryDto,
  RemoveDungeonResultDto,
  UpdateDungeonDto,
} from "./dto/dungeon.dto";

/**
 * 管理端 · 副本配置（dungeons）
 *
 * 一行 = 一个副本定义：底图、模式（单人 / 组队）、时限、进入等级、每日次数、
 * 通关要求与通关奖励。运营配好并上架后，客户端从配置快照读到入口列表；
 * 玩家点入口时由实时进程按这份定义**现开一场**（见 `dungeons` 常量与实时协议
 * `dungeonEnter` / `dungeonResult`）。
 *
 * 本页只做配置读写；「谁在打、还剩多久、强制收场」仍在地图详情页的副本弹窗
 * （`/admin/maps/:id/instances`）。
 */
@ApiAudience("admin")
@Controller("admin/dungeons")
export class AdminDungeonController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminDungeon.list",
    summary: "副本配置列表",
    description:
      "按排序值升序、同值按 id 返回。`keyword` 模糊匹配 id / 名称 / 描述 / 底图 id；`mode` 只看单人 / 组队。\n\n" +
      "列表包含**下架**的副本（`enabled = false`），客户端快照里也会带上 —— 由客户端按 `enabled` 决定是否显示入口。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(DungeonQueryDto)
  @ApiDataResponse(DungeonPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: DungeonQueryDto): PageResult<DungeonDto> {
    return this.gameConfigService.listDungeons(query);
  }

  @Post()
  @AuditTarget("dungeon")
  @ApiAdminDoc({
    operationId: "adminDungeon.create",
    summary: "新建副本配置",
    description:
      "必填：`label`、`mapId`（必须是已存在且类型为「副本地图」的地图）。**`id` 不用填** —— 由服务端分配 UUID（入参里的 id 会被忽略），建后不可改。\n\n" +
      "- `mode`：`solo` 单人副本（每人各开一场，人数强制 1/1）/ `party` 组队副本（一队共享一场，校验 `minPlayers ≤ maxPlayers`）；\n" +
      "- `ttlMs`：时限（缺省 30 分钟；到期未通关 = 失败收场）；\n" +
      "- `dailyLimit`：每人每日次数（0 = 不限；进本即扣）；\n" +
      "- `clearConditions`：通关要求（1~4 条，全部满足才算通关）；当前只支持 `{ type: \"clear_all\" }`（清光全场）；\n" +
      "- `clearRewards`：通关奖励（绑定元宝 / 经验 / 物品清单，物品必须存在）。\n\n" +
      "副本的怪物 / 刷怪区 / 碰撞 / 地形全部读这副本地图自己的配置，副本配置里不再单独配怪。\n" +
      "底图不是副本地图 / 回图不对 / 奖励物品对不上 → 409（`50184`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(DungeonDto, { description: "新建的副本配置" })
  create(@Body() dto: CreateDungeonDto): DungeonDto {
    return this.gameConfigService.createDungeon(dto);
  }

  @Patch(":id")
  @AuditTarget("dungeon")
  @ApiAdminDoc({
    operationId: "adminDungeon.update",
    summary: "编辑副本配置",
    description:
      "**部分更新**：只改请求体里出现的字段（`clearConditions` / `clearRewards` 传了就整份替换）。\n\n" +
      `- 下架（\`enabled: false\`）后客户端入口不再显示，**已经开出来的场次不受影响**（场次行里存的是开场那一刻的时限与人数）；\n` +
      `- 单人副本的人数会被强制回 1 / 1；组队副本校验 \`minPlayers ≤ maxPlayers\`；\n` +
      `- \`id\` 不可改（路径参数就是主键）。\n\n` +
      "`id` 不存在 → 404（`50182`）；校验不过 → 409（`50184`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "副本定义 id（UUID）" })
  @ApiDataResponse(DungeonDto, { description: "更新后的副本配置" })
  update(@Param("id") id: string, @Body() dto: UpdateDungeonDto): DungeonDto {
    return this.gameConfigService.updateDungeon(id, dto);
  }

  @Delete(":id")
  @AuditTarget("dungeon")
  @ApiAdminDoc({
    operationId: "adminDungeon.delete",
    summary: "删除副本配置",
    description:
      "还有没打完 / 没结束的场次时拒删（409 `50185`）：先把那些场次收场，或者只下架不删。\n\n" +
      `副本 id 不存在 → 404（\`50182\`）。`,
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "副本定义 id（UUID）" })
  @ApiDataResponse(RemoveDungeonResultDto, { description: "删掉了几行" })
  remove(@Param("id") id: string): RemoveDungeonResultDto {
    return this.gameConfigService.removeDungeon(id);
  }
}
