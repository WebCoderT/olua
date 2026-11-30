import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { SOUL_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import { CreateSoulDto, SoulDto, SoulPageDto, SoulQueryDto, UpdateSoulDto } from "./dto/soul.dto";
import { GrowthAnimationsDto } from "./dto/growth-animation.dto";
import { UpgradeOrderDto } from "./dto/title.dto";

/**
 * 管理端 · 战魂配置
 *
 * 与称号同构（`list` / `create` / `update` / `remove` + `upgrade-list` / `upgrade-order` / `animations`）：
 * #1643 起阶数由运营手填、可增可删。战魂没有「获得渠道」—— 逐阶购买，渠道语义就是升级本身；
 * 成长列表（#234）与称号同构但**全量行都在列表里**（没有渠道进出），新建直接追加到链尾。
 */
@ApiAudience("admin")
@Controller("admin/souls")
export class AdminSoulController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminSoul.list",
    summary: "战魂配置列表",
    description:
      "阶数由运营手填，**可新建 / 删除**。`keyword` 模糊匹配名称与描述。\n\n" +
      "`bindGold` 是「升到该阶」消耗的绑定元宝。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(SOUL_SORT)}，\`order\` 取 asc / desc（默认 level 升序）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(SoulQueryDto)
  @ApiDataResponse(SoulPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: SoulQueryDto): PageResult<SoulDto> {
    return this.gameConfigService.listSouls(query);
  }

  /** 具名路由必须声明在 @Patch(":level") 之前，否则 upgrade-list / animations / upgrade-order 会被参数路由吞掉 */
  @Get("upgrade-list")
  @ApiAdminDoc({
    operationId: "adminSoul.upgradeList",
    summary: "战魂成长列表",
    description:
      "独立于主列表的「升级链」视图：37 阶**全量**返回（战魂没有渠道语义，全部行都在升级链里），" +
      "按**成长顺序**升序（顺序由 `upgradeOrder` 决定，与阶数解耦 —— 运营拖动排序改的就是它）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(SoulDto, { description: "按成长顺序排列的战魂配置数组", isArray: true })
  upgradeList(): SoulDto[] {
    return this.gameConfigService.listUpgradeSouls();
  }

  @Get("animations")
  @ApiAdminDoc({
    operationId: "adminSoul.animations",
    summary: "可选动画清单（战魂动画下拉的数据源）",
    description:
      "递归扫资源根 **`soul/`** 目录下全部「`<名>.plist` + 同名 `.png`」图集对，返回相对 resources 的路径" +
      "（去扩展名，如 `soul/13001`），已按路径排序。\n\n" +
      "与地图 `GET /admin/maps/resources`、怪物 `GET /admin/monsters/resources` 同一范式：素材由部署侧放进" +
      "客户端资源目录（compose 把 `game/resources` 挂进 server 容器），后台只选、不上传。\n\n" +
      "`animation` 存的就是这里的某个 key。**只校验格式不校验素材存在** —— 填错的 key 客户端跳过不播。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(GrowthAnimationsDto, { description: "资源目录 + 可选动画 key 清单" })
  animations(): GrowthAnimationsDto {
    return this.gameConfigService.listSoulAnimations();
  }

  @Patch("upgrade-order")
  @AuditTarget("soul")
  @ApiAdminDoc({
    operationId: "adminSoul.reorderUpgradeList",
    summary: "战魂成长列表重排（拖动排序）",
    description:
      "**整串提交**：`levels` 是拖完后的完整阶数顺序。要求**恰好等于当前全部阶数** —— 缺、多、重复都整单拒收" +
      "（`400` / `40000`），不做增量合并，保证运营看到的顺序就是落库的顺序。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SoulDto, { description: "重排后的成长列表（按新顺序）", isArray: true })
  reorderUpgradeList(@Body() dto: UpgradeOrderDto): SoulDto[] {
    return this.gameConfigService.reorderUpgradeSouls(dto);
  }

  @Post()
  @AuditTarget("soul")
  @ApiAdminDoc({
    operationId: "adminSoul.create",
    summary: "新建战魂",
    description:
      "**阶数手填**（`level`，≥1）：唯一约束是不许撞已有阶数（撞了 → 409 `50058`）。\n\n" +
      "- `label` / `animation` 必填；`animation` 从 `GET /admin/souls/animations` 的清单里选。\n" +
      "- 战魂没有渠道：新建的行**自动追加到成长列表尾**（`maxUpgradeOrder + 1`）——" +
      "每一行都必须在链上，否则玩家升到这一阶会因为「不在链上」卡住。\n" +
      "- `attributes` 缺省全 0（不继承上一阶）；区间型要求 0 ≤ min ≤ max。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SoulDto, { description: "新建的战魂配置" })
  create(@Body() dto: CreateSoulDto): SoulDto {
    return this.gameConfigService.createSoul(dto);
  }

  @Delete(":level")
  @AuditTarget("soul")
  @ApiAdminDoc({
    operationId: "adminSoul.remove",
    summary: "删除战魂",
    description:
      "只删 `souls` 表里这一行，**不碰玩家存档**（与货币物品 / 地图同口径）。\n\n" +
      "战魂全量在成长链上，删掉后链少一阶 —— 已经升到这一阶的玩家会停在空档" +
      "（属性按查不到跳过、续升报「不在成长链上」`20010`）。善后：先在角色详情页把档位改到相邻阶，再删。\n\n" +
      "返回被删的那一行。阶数不存在 → 404（`50011`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "level", description: "战魂阶数（手填的阶数）" })
  @ApiDataResponse(SoulDto, { description: "被删除的战魂配置" })
  remove(@Param("level", ParseIntPipe) level: number): SoulDto {
    return this.gameConfigService.removeSoul(level);
  }

  @Patch(":level")
  @AuditTarget("soul")
  @ApiAdminDoc({
    operationId: "adminSoul.update",
    summary: "编辑战魂配置",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `bindGold`：升到该阶的消耗（绑定元宝）。\n" +
      "- `attributes`：八项属性，**整份提交、整份替换**；区间型要求 0 ≤ min ≤ max。\n" +
      "- `level` 不存在 → 404（`50011`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "level", description: "战魂阶数（手填的阶数）" })
  @ApiDataResponse(SoulDto, { description: "更新后的战魂配置" })
  update(@Param("level", ParseIntPipe) level: number, @Body() dto: UpdateSoulDto): SoulDto {
    return this.gameConfigService.updateSoul(level, dto);
  }
}
