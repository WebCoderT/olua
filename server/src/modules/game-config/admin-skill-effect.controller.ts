import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import {
  SKILL_EFFECT_CATEGORY_LABELS,
  SKILL_EFFECT_CATEGORY_VALUES,
  SKILL_EFFECT_DIRECTION_LABELS,
  SKILL_EFFECT_PLAY_MODE_LABELS,
  SKILL_EFFECT_PLAY_MODE_VALUES,
  SKILL_EFFECT_RESOURCE_PREFIX,
} from "../../common/constants/skill-effect";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { SKILL_EFFECT_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import {
  CreateSkillEffectDto,
  SkillEffectDeletedDto,
  SkillEffectDto,
  SkillEffectPageDto,
  SkillEffectQueryDto,
  UpdateSkillEffectDto,
} from "./dto/skill-effect.dto";

/** 类别 / 播放形态的中文对照（写进接口文档） */
const LABEL_HINT =
  `category：${SKILL_EFFECT_CATEGORY_VALUES.map((value) => `${value}（${SKILL_EFFECT_CATEGORY_LABELS[value]}）`).join(" / ")}；` +
  `playMode：${SKILL_EFFECT_PLAY_MODE_VALUES.map((value) => `${value}（${SKILL_EFFECT_PLAY_MODE_LABELS[value]}）`).join(" / ")}。`;

/**
 * 管理端 · 技能特效库（#1656）
 *
 * 一条记录 = 一套特效图集 + 类别 + 播放形态 + 8 方向偏移 + 缩放；技能页按五个槽位引用它。
 * 这是**允许增删**的表（记录不被存档引用），唯一保护是「仍被技能引用时拒删」。
 *
 * 资源目录固定 `effect/skill/`（管理端选择器只列这一个目录）；服务端校验放宽到 `effect/`，
 * 是为了让 #1656 之前写在 `effect/status/` 下的存量行也能编辑（见常量里的说明）。
 *
 * 写操作带 `@AuditTarget("skillEffect")`。
 */
@ApiAudience("admin")
@Controller("admin/skill-effects")
export class AdminSkillEffectController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Get()
  @ApiAdminDoc({
    operationId: "adminSkillEffect.list",
    summary: "技能特效列表",
    description:
      `${LABEL_HINT}\n\n` +
      "`keyword` 模糊匹配名称 / 资源路径。列表带 `refCount`（被几个技能槽位引用），" +
      "删除前运营可以先看它是不是公共特效。\n\n" +
      `\`offsets\` 是定长 8 项（下标：${SKILL_EFFECT_DIRECTION_LABELS.join(" / ")}），全 0 落库为 \`[]\`。\n\n` +
      `**排序**：\`sort\` 取 ${sortFieldNames(SKILL_EFFECT_SORT)}，\`order\` 取 asc / desc（默认最近更新在前）。`,
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(SkillEffectQueryDto)
  @ApiDataResponse(SkillEffectPageDto, { description: "分页结果（list/total/page/size）" })
  list(@Query() query: SkillEffectQueryDto): PageResult<SkillEffectDto> {
    return this.gameConfigService.listSkillEffects(query);
  }

  @Post()
  @AuditTarget("skillEffect")
  @ApiAdminDoc({
    operationId: "adminSkillEffect.create",
    summary: "新建技能特效",
    description:
      "`name` / `resource` / `category` 必填，其余取默认：`playMode = once`、`duration = 0`（跟施法动作）、" +
      `\`layer\` 按类别（区域 = under，其余 over）、\`offsets\` 全 0、\`scale = 1\`。\n\n` +
      `- \`resource\` 是 resources 相对路径（不带扩展名），管理端只从 ${SKILL_EFFECT_RESOURCE_PREFIX} 选；\n` +
      "- `offsets` 最多 8 项，缺项按 0；每项 x / y 都在 ±2000 内。\n\n" +
      "建完在技能页的对应类别下拉里就能选到。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(SkillEffectDto, { description: "新建的特效记录" })
  create(@Body() dto: CreateSkillEffectDto): SkillEffectDto {
    return this.gameConfigService.createSkillEffect(dto);
  }

  @Patch(":id")
  @AuditTarget("skillEffect")
  @ApiAdminDoc({
    operationId: "adminSkillEffect.update",
    summary: "编辑技能特效",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "- `offsets`：**整份替换**；不传则不改。可以只传改动过的那几个方向（缺项按 0），" +
      "但传了就必须是完整意图 —— 客户端按 8 项取用。\n" +
      "- `category`：改了类别不会动技能槽位；若某技能把它放在不匹配的槽位，保存技能时会报 400。\n" +
      "- id 不存在 → 404（`50154`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "特效记录 id（自增整数）" })
  @ApiDataResponse(SkillEffectDto, { description: "更新后的特效记录" })
  update(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdateSkillEffectDto): SkillEffectDto {
    return this.gameConfigService.updateSkillEffect(id, dto);
  }

  @Delete(":id")
  @AuditTarget("skillEffect")
  @ApiAdminDoc({
    operationId: "adminSkillEffect.delete",
    summary: "删除技能特效",
    description:
      "仍被技能槽位引用 → 409（`50155`），消息里列出是哪些技能；先到技能页把槽位清空再删。\n\n" +
      "删除不可恢复（配置版本链里还能找回上一层）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "特效记录 id（自增整数）" })
  @ApiDataResponse(SkillEffectDeletedDto, { description: "删除结果" })
  remove(@Param("id", ParseIntPipe) id: number): SkillEffectDeletedDto {
    return this.gameConfigService.deleteSkillEffect(id);
  }
}
