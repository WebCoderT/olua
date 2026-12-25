import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiParam } from "@nestjs/swagger";
import { ApiDataResponse } from "../../common/decorators/api-data-response.decorator";
import { ApiAdminDoc } from "../../common/decorators/api-doc.decorator";
import { ApiQueryModel } from "../../common/decorators/api-query-model.decorator";
import { ApiAudience } from "../../common/decorators/audience.decorator";
import { AuditTarget } from "../../common/decorators/audit-target.decorator";
import { Permission } from "../../common/constants/permission";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { MONSTER_SORT, sortFieldNames } from "../../database/sort-specs";
import { GameConfigService } from "./game-config.service";
import { AdminMonsterDto, CreateMonsterDto, MonsterPageDto, MonsterQueryDto, MonsterResourcesDto, UpdateMonsterDto } from "./dto/monster.dto";
import { MonsterSkillListDto, ReplaceMonsterSkillsDto } from "./dto/monster-skill.dto";

/**
 * 管理端 · 怪物基础数据（#258 / #751 / #1522 / #1542）
 *
 * 出厂 220 只由 seed 灌入；#1522 起运营也可以在管理端**新建 / 删除**：
 * - 新建时 key **自动续号**（当前最大数字 key + 1），同时补一条 `monster_presentation`
 *   （资源路径取运营选中的素材目录、几何 0 待生成器实测、行为参数给出厂默认）；
 * - **素材目录单独选**（#1542）：`GET /admin/monsters/resources` 现扫 `monster/out/` 与
 *   `monster/icon/`，目录名**不必等于 key**（美术给的目录名 vs 服务端续的号）；
 * - 删除前查**外部引用**（刷怪区 / 击杀任务），有就 409 `50056`；
 *   掉落行 / 技能挂载 / 表现行是附属数据，删除时连带清掉。
 *
 * 一张怪的数据分两张表：`monsters`（数值 + 定位 + 名称）与 `monster_presentation`
 * （资源路径 + 几何 + 行为参数）。前者整份可写；后者**资源路径与行为那几列可写**，
 * 几何是素材事实（只有生成器能写）。基础数值**改完即时生效**（世界播种与伤害结算直读库），
 * 行为参数走实时进程 AI 的 1 秒 TTL。
 * 怪物技能的**挂载**在本控制器（`/monsters/:id/skills`，#372，整份替换）；
 * 技能行本身在 `/admin/skills`（同表 owner=monster）；刷怪点位属世界层，不在这里。
 * 写操作带 `@AuditTarget("monster")`。
 */
@ApiAudience("admin")
@Controller("admin/monsters")
export class AdminMonsterController {
  constructor(private readonly gameConfigService: GameConfigService) {}

  @Post()
  @AuditTarget("monster")
  @ApiAdminDoc({
    operationId: "adminMonster.create",
    summary: "新建怪物（key 自动续号）",
    description:
      "运营手动加一只怪（#1522）。**`id` 不用传**：服务端取当前最大数字 key + 1 分配\n" +
      "（库为空时是 1），同一个事务里算号 + 插 `monsters` 行 + 插 `monster_presentation` 行。\n\n" +
      "**素材目录必填**（`resourceDir`，#1542）：从 `GET /admin/monsters/resources` 的 `outDirs`\n" +
      "里选一个目录名 —— **目录名不必等于 key**（素材目录是美术给的，key 是这里续号分配的）。\n" +
      "传了清单里没有的目录 → 400，消息里会列出可选目录。`icon` 不传 = 用 `resourceDir` 同名图标。\n\n" +
      "**表现行是自动建的**：\n" +
      "- `out` = `monster/out/<resourceDir>`、`icon` = `monster/icon/<icon 或 resourceDir>`。\n" +
      "- **几何列（偏移 / 身体尺寸）在同一个动作里量好**（#1556）：解析该目录 `stand` 图集的基准帧\n" +
      "  `d4_00.png`，`contentSize` = `spriteSize`、`offset` = `-spriteOffset` —— 建完就是能用的怪。\n" +
      "  素材缺 `stand/stand.plist` 或基准帧时四列写 0（**这种怪在地图上是 0 尺寸、点不中**），\n" +
      "  但建怪不会失败：素材可以先缺后补，补好后在编辑弹窗点「重算几何」。\n" +
      "- 行为参数给出厂默认：移动 80 / 检测 150 / `aggressive` 只对 boss 置真 / 动作速度不覆盖。\n" +
      "- 掉落行**不自动建**：没有行 = 走兜底掉落，与出厂语义一致。\n\n" +
      "建完在「地图管理」把它放进刷怪区，客户端下次进图由快照取到。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiDataResponse(AdminMonsterDto, { description: "新建后的怪物（含自动生成的表现行，与管理端列表同形）" })
  create(@Body() dto: CreateMonsterDto): AdminMonsterDto {
    return this.gameConfigService.createMonsterAdmin(dto);
  }
  @Get()
  @ApiAdminDoc({
    operationId: "adminMonster.list",
    summary: "怪物基础数据列表",
    description:
      "清单 = 出厂 seed 的 220 只 + 运营在管理端新建的行（#1522）。" +
      "`keyword` 模糊匹配 key / 名称，`tier` 按定位筛。\n\n" +
      "战斗数值是「monsterStats(level, tier) 打底 + 条目覆盖」的**展开结果**——" +
      "改这里的值即时生效（世界播种与伤害结算直读 monsters 表）；" +
      "`level` 是显示用元数据，改它**不会**重算数值。\n\n" +
      `**排序**：\`sort\` 取 ${sortFieldNames(MONSTER_SORT)}，\`order\` 取 asc / desc（默认等级升序）。\n\n` +
      "每行带 `drop` 掉落摘要（来源 / 具名表 id / 抽取次数 / 内联条目数）与 `presentation` 表现参数" +
      "（几何只读、行为可改，#751）—— 掉落就在这一页改，" +
      "完整条目池走 `GET /admin/monster-drops/:monsterKey`，写入仍只有 `PATCH /admin/monster-drops/:monsterKey` 一条路。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiQueryModel(MonsterQueryDto)
  @ApiDataResponse(MonsterPageDto, { description: "分页结果（list/total/page/size；每行含掉落摘要）" })
  list(@Query() query: MonsterQueryDto): PageResult<AdminMonsterDto> {
    return this.gameConfigService.listAdminMonsters(query);
  }

  @Get("resources")
  @ApiAdminDoc({
    operationId: "adminMonster.resources",
    summary: "怪物素材清单（monster/out 目录 + monster/icon 图标，#1542）",
    description:
      "扫资源根的 **`monster/`** 子目录（`MONSTER_RESOURCES_DIR` > `EQUIPMENT_APPEARANCE_RES_DIR` > 本地 `../client/assets/resources`），\n" +
      "给新建 / 编辑怪物的「外观素材目录」与「图标」下拉当数据源。\n\n" +
      "- `outDirs`：`monster/out/` 下的一级目录。每项 `actions` 是这套素材有哪些动作子目录、\n" +
      "  `standReady` 是 `stand/stand.plist` 在不在（不在就量不出几何），\n" +
      "  `usedBy` 是库里哪些怪物 key 正指向它（换皮怪共用同一目录是允许的，但要看得见）。\n" +
      "- `icons`：`monster/icon/` 下的 `.png` 去扩展名，`usedBy` 同上。\n" +
      "- 每次现扫现读 —— 起服后新放进 `monster/out/` 的目录也能立刻被选到。\n" +
      "- `monster/out/` 读不到 → 400（中文提示挂载口径，与地图 TMX 扫盘一致）；\n" +
      "  `monster/icon/` 读不到只返回空 `icons`（图标是后台识别图，缺了不影响建怪）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiDataResponse(MonsterResourcesDto, { description: "素材清单（root + outDirs + icons）" })
  resources(): MonsterResourcesDto {
    return this.gameConfigService.listMonsterResources();
  }

  @Patch(":id")
  @AuditTarget("monster")
  @ApiAdminDoc({
    operationId: "adminMonster.update",
    summary: "编辑怪物（数值 / 定位 / 行为参数）",
    description:
      "**部分更新**：只改请求体里出现的字段。\n\n" +
      "**基础数值与定位**（落在 `monsters` 表，改完即时生效 —— 世界播种与伤害结算直读它）：\n" +
      "- `label`：名称（头顶名牌）。\n" +
      "- `level`：显示用元数据，改它**不会**重算战斗数值。\n" +
      "- `maxHp`：生命上限（已展开值，≥1）。已活着的世界实例沿用出生时的值，重生后用新值。\n" +
      "- `attributes`：六项攻防区间，**整份提交、整份替换**（0 ≤ min ≤ max）。\n" +
      "- `tier`：定位 normal / elite / boss。**不**重算已展开的血量 / 攻防，但决定 BOSS 判定" +
      "（击杀 BOSS 才发的邮件读它）；掉落不随它变（看 `monster_drops` 那张表）。\n\n" +
      "**行为参数**（落在 `monster_presentation` 表，服务端 AI 有 1 秒缓存 → 最迟 1 秒生效）：\n" +
      "- `presentation.aggressive`：是否主动攻击玩家。关掉后只游走，被打才记恨。\n" +
      "- `presentation.detectRange`：检测范围（像素半径），主动怪在这个距离内发现玩家。\n" +
      "- `presentation.moveSpeed`：移动速度（像素/秒，出厂 80；玩家步行约 64 / 跑步约 128 px/s，追击速度落在两者之间——走着不跑会被追上、跑起来能脱身）。\n" +
      "- `presentation.speedRate`：动作速度覆盖（动作键 → 每帧秒数，优先于「动作速度」页的怪物默认倍率）。键只认 " +
      "stand / walk / attack / injured / die（怪物素材只有这五个动作有帧）；**传 `{}` = 清空回客户端默认，不传 = 不改**。\n\n" +
      "**素材目录**（`monster_presentation` 的 `icon` / `out`，#1542）：\n" +
      "- `presentation.resourceDir`：换成另一个 `monster/out/` 目录（必须逐字命中 `GET /admin/monsters/resources` 的清单）。\n" +
      "  **提交它就重算几何**（#1556）：服务端解析新目录的 `stand` 图集基准帧，把四列一起写好 ——\n" +
      "  素材返工（同一个目录再提交一次）也走这条路，不需要另跑脚本。\n" +
      "  量不出来（缺 stand 图集 / 基准帧）时四列写 0 并照常成功；原因看 `GET resources` 的 `geometryNote`。\n" +
      "- `presentation.icon`：只换后台图标（`monster/icon/` 下的 png 名），不动目录、不动几何。\n" +
      "- 两个都不传 = 不改；`resourceDir` 传了但 `icon` 没传 → 图标跟随新目录同名。\n" +
      "- 目录 / 图标不在清单里 → 400（`40000`，消息列出可选值）。\n\n" +
      "**生效时间三档**：基础数值即时；行为参数 ≤1 秒（实时进程 AI 缓存 TTL）；" +
      "**画面表现**（动作速度、外观）要客户端重进地图才会拿到新快照。\n\n" +
      "- `id` 不存在 → 404（`50019`）；传了 `presentation` 但这只怪没有资源表现行 → 404（`50038`，先去跑几何生成器）。" +
      "\n- 动作键不在白名单 / 数值越界 → 400（`40000`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "怪物 key（configs/monster 的关联键，如 \"1\"）" })
  @ApiDataResponse(AdminMonsterDto, { description: "更新后的怪物（含掉落摘要与表现参数，与列表同形）" })
  update(@Param("id") id: string, @Body() dto: UpdateMonsterDto): AdminMonsterDto {
    return this.gameConfigService.updateMonsterAdmin(id, dto);
  }

  @Get(":id/skills")
  @ApiAdminDoc({
    operationId: "adminMonster.listSkills",
    summary: "怪物技能挂载",
    description:
      "一只怪的技能清单（按 priority 升序，同优先级按技能 id）。\n\n" +
      "挂载与服务端 AI 的关系：AI 在**进入战斗后**先试状态型技能（自己身上的 buff 先上），" +
      "再试伤害型，同类型内按 priority 升序；冷却取技能自身的 `cooldown`，" +
      "条目里的 `cooldown` 可覆写。全部不可用才走普攻。\n\n" +
      "改完最多 1 秒在实时进程生效（AI 侧有 1 秒 TTL 缓存，两进程共享同一个 SQLite）。",
    permissions: [Permission.GAME_CONFIG_READ],
  })
  @ApiParam({ name: "id", description: "怪物 key（如 \"200\"）" })
  @ApiDataResponse(MonsterSkillListDto, { description: "挂载清单（list/total）" })
  listSkills(@Param("id") id: string): MonsterSkillListDto {
    return this.gameConfigService.listMonsterSkills(id);
  }

  @Put(":id/skills")
  @AuditTarget("monster")
  @ApiAdminDoc({
    operationId: "adminMonster.replaceSkills",
    summary: "整份替换怪物技能挂载",
    description:
      "**整份替换**：请求体里的清单就是这只怪的全部技能，没写到的等于删除（空数组 = 不再放技能）。\n" +
      "与每怪掉落表同一形态 —— 单条增删会把「删掉中间一条」拆成一串调用，更容易写出半份清单。\n\n" +
      "- `skillId` 必须在 `skills` 表里存在且 `owner=monster`（角色技能不能挂给怪：它们属于技能栏，不属任何怪物）。\n" +
      "- 同一只怪不能重复挂同一个技能（400 `40000`）。\n" +
      "- 一只怪最多 20 个技能。\n" +
      "- 怪物 key 不存在 → 404（`50019`）。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "怪物 key（如 \"200\"）" })
  @ApiDataResponse(MonsterSkillListDto, { description: "替换后的挂载清单" })
  replaceSkills(@Param("id") id: string, @Body() dto: ReplaceMonsterSkillsDto): MonsterSkillListDto {
    return this.gameConfigService.replaceMonsterSkills(id, dto);
  }

  @Delete(":id")
  @AuditTarget("monster")
  @ApiAdminDoc({
    operationId: "adminMonster.delete",
    summary: "删除怪物（有外部引用则拒绝）",
    description:
      "删一只怪（#1522），返回被删的那一行。\n\n" +
      "**外部引用在就 409（`50056`）**，消息点名是哪些地方在引用：\n" +
      "- `map_spawn_areas`：刷怪区还指着它；\n" +
      "- `quests`：有 `objective_type='kill'` 且目标是它的任务。\n\n" +
      "无外部引用时**连带清附属数据**：`monster_drops`（掉落配置行）、`monster_skills`\n" +
      "（技能挂载）、`monster_presentation`（表现行）。这三张表与怪物一一对应，留着就是孤儿行\n" +
      "（几何生成器的双向对账会报「有资源没数值」）。\n\n" +
      "**不查世界实例**（`world_monsters`）：那是分区运行时投影，配置域跨区读它违反区边界守点；\n" +
      "结算侧对「实例在、配置没了」是安全失败（`unknown_target`）。正确顺序是先清刷怪区\n" +
      "（上一条会拦），删完不再播种，场上残留实例随世界重载 / 重启消失。\n\n" +
      "不碰玩家存档：击杀记录 / 掉落历史里存的是当时的快照，与配置行无关。",
    permissions: [Permission.GAME_CONFIG_WRITE],
  })
  @ApiParam({ name: "id", description: "怪物 key（如 \"221\"）" })
  @ApiDataResponse(AdminMonsterDto, { description: "被删掉的怪物（含删除前的掉落摘要与表现参数）" })
  remove(@Param("id") id: string): AdminMonsterDto {
    return this.gameConfigService.removeMonsterAdmin(id);
  }
}
