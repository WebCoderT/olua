import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { TITLE_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import { CreateTitleDto, TitleDto, TitlePageDto, TitleQueryDto, UpdateTitleDto, UpgradeOrderDto } from "./dto/title.dto";
import { GrowthAnimationsDto } from "./dto/growth-animation.dto";
import { ACQUIRE_CHANNEL_LABELS, ACQUIRE_CHANNELS } from "../../common/constants/game-config";

/**
 * 管理端 · 称号配置
 *
 * #1643 起是**完整 CRUD**：`list` / `create` / `update` / `remove` + 两个只读视图
 * （成长列表 `upgrade-list`、动画资源清单 `animations`）。
 * 等级号由运营手填、可增可删；**升级顺序仍只由成长列表拖拽决定**（`upgrade_order`），
 * 与等级号大小无关。
 *
 * 写操作带 `@AuditTarget("title")`：改的是全服玩家看到的数值，必须可追溯。
 */
@ApiAudience("admin")
@Controller("admin/titles")
export class AdminTitleController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminTitle.list",
    summary: "称号配置列表",
    description:
      "等级号由运营手填，**可新建 / 删除**（`POST` / `DELETE` 各自的说明见下）。`keyword` 模糊匹配名称与描述，" +
      "`acquireChannel` 按获得渠道筛（" +
      ACQUIRE_CHANNELS.map((channel) => `${channel}=${ACQUIRE_CHANNEL_LABELS[channel]}`).join(" / ") +
      "；新库 seed 后全部为 unavailable）。\n\n" +
      "`bindGold` 是「升到该级」消耗的绑定元宝，仅 `upgrade` 渠道实际使用（升级价目表的语义）。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(TITLE_SORT)}，\`order\` 取 asc / desc（默认 level 升序——列表本身就是价目表）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(TitleQueryDto)
  @ApiDataResponse(TitlePageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: TitleQueryDto): PageResult<TitleDto> {
    return this.gameConfigService.listTitles(query);
  }

  @Get("upgrade-list")
  @ApiAdminDoc({
    operationId: "adminTitle.upgradeList",
    summary: "称号成长列表",
    description:
      "独立于主列表的「升级链」视图：只返回获得渠道为 `upgrade` 的称号，按**成长顺序**升序" +
      "（顺序由 `upgradeOrder` 决定，与等级号解耦 —— 运营拖动排序改的就是它）。\n\n" +
      "渠道在主列表 `PATCH /admin/titles/:level` 里改为 `upgrade` 时自动追加到列表尾；切走时移出列表（价格保留）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(TitleDto, { description: "按成长顺序排列的称号配置（数组，无分页）", isArray: true })
  upgradeList(): TitleDto[] {
    return this.gameConfigService.listUpgradeTitles();
  }

  @Get("animations")
  @ApiAdminDoc({
    operationId: "adminTitle.animations",
    summary: "可选动画清单（称号动画下拉的数据源）",
    description:
      "递归扫资源根 **`title/`** 目录下全部「`<名>.plist` + 同名 `.png`」图集对，返回相对 resources 的路径" +
      "（去扩展名，如 `title/13009`），已按路径排序。\n\n" +
      "与地图 `GET /admin/maps/resources`、怪物 `GET /admin/monsters/resources` 同一范式：素材由部署侧放进" +
      "客户端资源目录（compose 把 `game/resources` 挂进 server 容器），后台只选、不上传。\n\n" +
      "`animation` 存的就是这里的某个 key。**只校验格式不校验素材存在** —— 填错的 key 客户端跳过不播" +
      "（与传送点 / 装备背景 key 同口径）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(GrowthAnimationsDto, { description: "资源目录 + 可选动画 key 清单" })
  animations(): GrowthAnimationsDto {
    return this.gameConfigService.listTitleAnimations();
  }

  @Patch("upgrade-order")
  @AuditTarget("title")
  @ApiAdminDoc({
    operationId: "adminTitle.reorderUpgradeList",
    summary: "称号成长列表重排（拖动排序）",
    description:
      "**整串提交**：`levels` 就是拖完后的完整顺序（第 1 个是列表第 1 位）。\n\n" +
      "服务端要求它恰好等于当前 `upgrade` 渠道的等级集合 —— 缺失 / 多出 / 重复 / 混入非 upgrade 渠道 → 400（40000）。" +
      "响应返回重排后的成长列表。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(TitleDto, { description: "重排后的成长列表", isArray: true })
  reorderUpgradeList(@Body() dto: UpgradeOrderDto): TitleDto[] {
    return this.gameConfigService.reorderUpgradeTitles(dto);
  }

  @Post()
  @AuditTarget("title")
  @ApiAdminDoc({
    operationId: "adminTitle.create",
    summary: "新建称号",
    description:
      "**等级号手填**（`level`，≥1）：不再是「客户端配置定死的序列」，运营想加多少档就加多少档，" +
      "唯一约束是不许撞已有等级（撞了 → 409 `50057`）。\n\n" +
      "- `label` / `animation` 必填；`animation` 从 `GET /admin/titles/animations` 的清单里选。\n" +
      "- `acquireChannel` 缺省 `unavailable`（先建出来、再决定放不放）；选 `upgrade` 时" +
      "**自动追加到成长列表尾**（与「切到 upgrade」同一口径），顺序号与等级号无关。\n" +
      "- `attributes` 缺省全 0（不继承上一档 —— 那是猜）；区间型要求 0 ≤ min ≤ max。\n" +
      "- 动画资源只校验格式，不校验素材存在。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(TitleDto, { description: "新建的称号配置" })
  create(@Body() dto: CreateTitleDto): TitleDto {
    return this.gameConfigService.createTitle(dto);
  }

  @Delete(":level")
  @AuditTarget("title")
  @ApiAdminDoc({
    operationId: "adminTitle.remove",
    summary: "删除称号",
    description:
      "只删 `titles` 表里这一行，**不碰玩家存档**（与货币物品 / 地图同口径）。\n\n" +
      "已经升到这一档的玩家：进度会停在一个不在成长链上的档号 —— 属性侧查不到那一行" +
      "（等于没有这份加成），续升会被拒（`20010`）。要留住玩家的加成，先在角色详情页把档位改到相邻档，" +
      "再删这一行。\n\n" +
      "返回被删的那一行（删完就查不到了）。等级不存在 → 404（`50010`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "level", description: "称号等级（手填的等级号）" })
  @ApiDataResponse(TitleDto, { description: "被删除的称号配置" })
  remove(@Param("level", ParseIntPipe) level: number): TitleDto {
    return this.gameConfigService.removeTitle(level);
  }

  @Patch(":level")
  @AuditTarget("title")
  @ApiAdminDoc({
    operationId: "adminTitle.update",
    summary: "编辑称号配置",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `acquireChannel`：获得渠道（upgrade 称号升级 / grant 系统赠送 / unavailable 无法获取）。" +
      "**赠送逻辑暂未实现**，标成 grant 只是先把渠道记下来；默认 unavailable。\n" +
      "- `bindGold`：升级价格，仅渠道为 upgrade 时在玩家侧实际使用；其余渠道数值保留但不展示入口。\n" +
      "- `attributes`：八项属性，**整份提交、整份替换**；区间型要求 0 ≤ min ≤ max（跨字段校验在服务端）。\n" +
      "- `level` 不存在 → 404（`50010`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "level", description: "称号等级（手填的等级号）" })
  @ApiDataResponse(TitleDto, { description: "更新后的称号配置" })
  update(@Param("level", ParseIntPipe) level: number, @Body() dto: UpdateTitleDto): TitleDto {
    return this.gameConfigService.updateTitle(level, dto);
  }
}
