import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, MinLength } from "class-validator";
import {
  COLLISION_POLY_LIMITS,
  INSTANCE_LIMITS,
  MAP_ENTER_LIMITS,
  MAP_LABEL_MAX_LENGTH,
  MAP_TYPE_LABELS,
  MAP_TYPE_VALUES,
  MapTypeValue,
  SPAWN_AREA_LIMITS,
} from "../../../common/constants/map-config";
import { TELEPORT_LABEL_MAX } from "../../../common/constants/teleport";
import { MapTeleportRow } from "../../../database/rows";

/**
 * 地图管理的 DTO（#571 只读观测 / #573 玩法配置可改 / #676 碰撞盒归后台）
 *
 * 地图分两半，**边界就在这两个名字之间**：
 * - **资源本体**（TMX / 底图 / 预览图）在客户端资源包里 —— 服务端一个字段都改不了；
 * - **整理结果**（名称 / 类型 / 进入条件 / 尺寸 / 图层 / 刷怪区 / 碰撞盒 / NPC 点位 / 场上怪物）
 *   归服务端，管理端可视化地改。
 *
 * 所以这里能写的只有 `SaveMapConfigDto` 那五个字段 —— 没有「新建地图」的入参：
 * 一张图存不存在由客户端的 TMX 决定（行由启动 seed 按资源清单补出来）。
 *
 * 来源分两类，详情里的 `sources` 会把每一块标出来（页面上也是按这个分栏的）：
 * - `config`：客户端资源包（TMX / 底图 / 预览图）—— 服务端一个字段都改不了；
 * - `db`：服务端库表（`maps` 的名称 / 类型 / 进入条件 / 尺寸 / 图层 / 复活点、
 *   `map_spawn_areas` 刷怪区、`map_collisions` 碰撞盒、`map_npcs` 点位、`world_monsters` 场上实例）。
 *
 * #655 之前还有第三类 `snapshot`（尺寸 / 图层是仓库里的生成快照），那些列落库之后就没有
 * 「代码里的第二份」了。**#676 之后连「TMX 里的对象组」这一类回显也没了**：地图文件只剩
 * 瓦片与图层，`groups` 恒为空数组，点位 / 区域 / 碰撞盒全在各自的表里。
 */

/** 图层（只取结构；瓦片数据在客户端，管理端不需要） */
export class MapLayerDto {
  @ApiProperty({ description: "图层名（Tiled 里的图层名，如 ground / wall）" })
  name: string;

  @ApiProperty({
    description: "图层类型：`tile` 瓦片层（width/height 是格数）/ `image` 图像层（#1150 真彩底图分页，width/height 是像素）",
    enum: ["tile", "image"],
    required: false,
  })
  type?: "tile" | "image";

  @ApiProperty({ description: "横向尺寸（瓦片层 = 格数；图像层 = 像素）" })
  width: number;

  @ApiProperty({ description: "纵向尺寸（瓦片层 = 格数；图像层 = 像素）" })
  height: number;

  @ApiProperty({ description: "图像层在整图内的像素偏移（瓦片层恒为 0）", required: false })
  offsetX?: number;

  @ApiProperty({ description: "图像层在整图内的像素偏移（瓦片层恒为 0）", required: false })
  offsetY?: number;

  @ApiProperty({ description: "图像层的贴图文件名（瓦片层没有）", required: false })
  source?: string;
}

/**
 * 刷怪区越界量（#586）
 *
 * 四个数都是「越出多少」（图内的一侧为 0），不是坐标。分开给四边而不是给一个布尔：
 * 「越界了」只能让人去翻数据，而「右边多了 96」可以直接判断是贴错了图还是口径错了。
 */
export class MapSpawnAreaOverflowDto {
  @ApiProperty({ description: "矩形左边超出图左边界多少（0 = 在图内）" })
  left: number;

  @ApiProperty({ description: "矩形右边超出图右边界多少（0 = 在图内）" })
  right: number;

  @ApiProperty({ description: "矩形上边超出图顶边多少（0 = 在图内；y 轴向上，图的顶边是 y = 0）" })
  top: number;

  @ApiProperty({ description: "矩形下边超出图底边多少（0 = 在图内）" })
  bottom: number;
}

/**
 * 碰撞多边形（**服务端库表** `map_collisions` 的一行；#676 起由管理端绘制，#1190 起是多边形）
 *
 * 与刷怪区同一套世界坐标口径，但**没有 `inBounds`**：每张图四面围墙本来就画在图外
 * （`x = -64`），那是「把玩家关在图里」的手段，拿刷怪区那条「越界就拒」的判据套上来，
 * 第一张图就会被判 4 个错。
 *
 * 只有 `fullyOutside`：整块落在图外 = 画面上完全看不到这个多边形。那才是需要人看一眼的信号。
 */
export class MapCollisionDto {
  @ApiProperty({ description: "行 id（改 / 删用它定位；碰撞多边形没有名字）" })
  id: number;

  @ApiProperty({ description: "顶点序列 [[x,y],...]（世界坐标；原点 = 地图左上角，y 轴向上故 y 为负）", type: "array", items: { type: "array", items: { type: "number" } } })
  points: number[][];

  @ApiProperty({ description: "整块落在图外（画面上完全看不到；允许存在，四面围墙就是超出的）" })
  @IsBoolean()
  fullyOutside: boolean;
}

/**
 * 新建 / 修改一个碰撞多边形（#676；#1190 起从矩形升级为多边形）
 *
 * `points` 是顶点序列 `[[x, y], ...]`（≥3 点、按绘制顺序、首尾自动闭合，世界坐标）。
 * 画的、存的和下发客户端的是同一份顶点：客户端拿到直接建多边形碰撞体，不需要任何换算。
 *
 * 结构校验（数组 / 数字）在这里，**语义校验**（顶点数 / 边长 / 不自交）在
 * `map.service.requirePolygon` —— 那边的错误文案能带上第几个顶点，e2e 直接对文案断言。
 */
export class SaveMapCollisionDto {
  @ApiProperty({
    description: `顶点序列 [[x,y],...]（${COLLISION_POLY_LIMITS.minVertices}~${COLLISION_POLY_LIMITS.maxVertices} 点，世界坐标 y 轴向上故 y 为负；相邻顶点间距 ≥ ${COLLISION_POLY_LIMITS.minEdge}px；不自交）`,
    type: "array", items: { type: "array", items: { type: "number" } },
  })
  @IsArray({ message: "碰撞多边形的顶点必须是一个数组" })
  points: number[][];
}

/**
 * 批量新建碰撞多边形（#1560：一张 TMX 复用的多张图共用同一套碰撞）
 *
 * 管理端「碰撞盒」清单里的**粘贴**走它：把另一张图的一整批多边形一次写进来。
 * 语义上是「批量新建 + 可选的先清空」，与「复制」这个 UI 动作解耦 ——
 * 导入 / 迁移也能用同一条路，不必再对着几百块循环调单块接口。
 *
 * **每块的校验与单块新建完全相同**（`map.service.requirePolygon`：顶点数 / 边长 / 不自交 /
 * 两位小数），而且**整批在一个事务里**：第 k 块不合法就一块都不落库（贴一半比不贴更难收拾）。
 */
export class CreateMapCollisionsDto {
  @ApiProperty({
    description:
      `多边形列表，每项是一份顶点序列（${COLLISION_POLY_LIMITS.minVertices}~${COLLISION_POLY_LIMITS.maxVertices} 点、` +
      `边长 ≥ ${COLLISION_POLY_LIMITS.minEdge}px、不自交；一次最多 ${COLLISION_POLY_LIMITS.batchMax} 块）`,
    type: "array",
    items: { type: "array", items: { type: "array", items: { type: "number" } } },
  })
  @IsArray({ message: "polygons 必须是多边形数组" })
  @ArrayMaxSize(COLLISION_POLY_LIMITS.batchMax, { message: `一次最多粘贴 ${COLLISION_POLY_LIMITS.batchMax} 块碰撞多边形` })
  polygons: number[][][];

  @ApiPropertyOptional({
    description:
      "写入模式：`append` = 追加到本图现有碰撞之后（默认）；`replace` = 先清空本图的碰撞再写入（重贴同一批不产生重复块）",
    enum: ["append", "replace"],
    default: "append",
  })
  @IsOptional()
  @IsIn(["append", "replace"], { message: "写入模式只能是 append（追加）或 replace（先清空本图再贴）" })
  mode?: "append" | "replace";
}

/**
 * 批量新建碰撞多边形的结果（#1560）
 *
 * `created` 带 id 回显（前端拿到就能立刻按行定位，不用再拉一次详情）；
 * `replaced` 只在 `mode=replace` 时非 0 —— 它回答「这次粘贴替换掉了本图原有的几块」。
 */
export class CreateMapCollisionsResultDto {
  @ApiProperty({ description: "新建的行（按提交顺序）", type: [MapCollisionDto] })
  created: MapCollisionDto[];

  @ApiProperty({ description: "被清掉的旧行数（mode=append 时恒为 0）" })
  replaced: number;
}

/** 删除碰撞盒的结果（要回 id：前端靠它从本地列表里摘掉那一行） */
export class MapCollisionDeletedDto {
  @ApiProperty({ description: "恒为 true（失败会抛 404，不会有 false）" })
  @IsBoolean()
  deleted: boolean;

  @ApiProperty({ description: "被删掉的碰撞盒行 id" })
  id: number;
}

/**
 * 碰撞多边形（**下发客户端用**）
 *
 * `points` 与客户端的 `MapCollisionPolygon.points` 一一对应（`[[x,y],...]`，世界坐标）：
 * 客户端直接拿去建多边形碰撞体（点取相对质心坐标）。少发字段不会漂，多发字段迟早有人当判据。
 */
export class MapCollisionPolygonDto {
  @ApiProperty({ description: "顶点序列 [[x,y],...]（世界坐标，y 为负）", type: "array", items: { type: "array", items: { type: "number" } } })
  points: number[][];
}

/**
 * 刷怪区（**服务端库表** `map_spawn_areas` 的一行）
 *
 * #667 起这张表由**管理端绘制**写入，TMX 的 `monster` 对象组不再是它的来源
 * （导入工具也不写它了）。所以这里只剩一套坐标：世界坐标。
 *
 * `inBounds` / `overflow` **由服务端按地图尺寸判**（`spawn-area-bounds.util.ts`），
 * 页面只显示结论：运行时刷怪读的是这张表，越界判定必须落在跑得起来的链路上 ——
 * 新建 / 修改时同样是这个判据，越界直接拒（不是告警）。
 */
export class MapSpawnAreaDto {
  @ApiProperty({ description: "行 id（导入顺序，发牌可复现）" })
  id: number;

  @ApiProperty({ description: "区域名（Tiled 对象名）" })
  name: string;

  @ApiProperty({ description: "怪物 key（configs/monster 的关联键）" })
  monsterKey: string;

  @ApiProperty({ description: "怪物名（查不到配置时回落成 key）" })
  monsterLabel: string;

  @ApiProperty({ description: "区域允许的最少怪物数（#1559：检查点发现存活数低于它就补足）" })
  min: number;

  @ApiProperty({ description: "区域允许的最多怪物数（补足时随机取 min~max；超过它就裁）" })
  max: number;

  @ApiProperty({
    description:
      "刷新间隔（秒；#1559）。按自然时间对齐：30 = 每分钟 :00/:30，60 = 每分钟 :00，3600 = 每个整点。到点检查一次：存活数在 min~max 之间跳过，低于 min 随机补到区间内；死亡实例等下一检查点清掉重刷",
  })
  refreshSec: number;

  @ApiProperty({ description: "区域中心 x（世界坐标；原点 = 地图左上角）" })
  cx: number;

  @ApiProperty({ description: "区域中心 y（世界坐标；y 轴向上，故为负）" })
  cy: number;

  @ApiProperty({ description: "区域宽" })
  w: number;

  @ApiProperty({ description: "区域高" })
  h: number;

  @ApiProperty({
    description: "是否整体落在图内（世界坐标 `[0, W] × [-H, 0]`，容差 1px）；false = 坐标口径错了或区域摆到了图外",
  })
  @IsBoolean()
  inBounds: boolean;

  @ApiProperty({ description: "四边越界量（inBounds 时全 0）", type: MapSpawnAreaOverflowDto })
  overflow: MapSpawnAreaOverflowDto;
}

/**
 * NPC 点位（**服务端库表** `map_npcs` 的一行；#672 起由管理端放置）
 *
 * 与刷怪区同口径：坐标是世界坐标（原点 = 地图左上角、y 轴向上，`cy` 为负），
 * 由服务端按地图尺寸判 `inBounds` —— 管理端只显示结论，不自己再算一遍。
 *
 * `npcId` 关联 `npcs` 表（外观 / 名字 / 点击行为都在那边或客户端），
 * 这张表只管「谁站在哪」。
 */
export class MapNpcDto {
  @ApiProperty({ description: "点位行 id（改 / 删用它定位；换 NPC 时 id 不变）" })
  id: number;

  @ApiProperty({ description: "NPC id（npcs 表主键；客户端据此查外观与点击行为）" })
  npcId: string;

  @ApiProperty({ description: "NPC 名（查不到 npcs 行时回落成 id）" })
  npcLabel: string;

  @ApiProperty({ description: "世界坐标 x（原点 = 地图左上角）" })
  cx: number;

  @ApiProperty({ description: "世界坐标 y（y 轴向上，故为负）" })
  cy: number;

  @ApiProperty({ description: "是否落在图内（`[0, W] × [-H, 0]`，容差 1px）" })
  @IsBoolean()
  inBounds: boolean;
}

/** 一个世界坐标点（下发客户端用；字段名就是 `Vec3` 的 x/y） */
export class MapPositionDto {
  @ApiProperty({ description: "世界坐标 x（原点 = 地图左上角）" })
  x: number;

  @ApiProperty({ description: "世界坐标 y（y 轴向上，故为负）" })
  y: number;
}

/**
 * 复活点（**服务端库表** `maps.revive_cx/cy`；#672 起由管理端点选）
 *
 * 管理端这一份用 `cx/cy`（与刷怪区、NPC 点位同一套字段名）；下发客户端那一份是
 * `MapPositionDto`（`x/y`，直接塞 `Vec3`）—— 两份字段名不同是刻意的：改名字的那次提交
 * 会同时改到两端，而「谁在哪一边」不用猜。
 */
export class MapRevivePointDto {
  @ApiProperty({ description: "世界坐标 x（原点 = 地图左上角）" })
  cx: number;

  @ApiProperty({ description: "世界坐标 y（y 轴向上，故为负）" })
  cy: number;

  @ApiProperty({ description: "是否落在图内（`[0, W] × [-H, 0]`，容差 1px）" })
  @IsBoolean()
  inBounds: boolean;
}

/**
 * 新建 / 修改一个 NPC 点位
 *
 * 整份提交（`npcId` + 坐标）：换 NPC 与挪位置在页面上是同一次动作，分字段更新只会留下
 * 「NPC 换了、坐标还是旧的」这种半成品。`npcId` 可以不等于原来的 —— 那就是换人，
 * service 会按「同图同 NPC 唯一」重新查重。
 */
export class SaveMapNpcDto {
  @ApiProperty({ description: "NPC id（必须在 npcs 表里存在）", example: "0002" })
  @IsString({ message: "NPC id 必须是字符串" })
  @Length(1, 64, { message: "NPC id 不能为空" })
  npcId: string;

  @ApiProperty({ description: "世界坐标 x（原点 = 地图左上角）" })
  @Type(() => Number)
  @IsNumber({}, { message: "cx 必须是数字" })
  cx: number;

  @ApiProperty({ description: "世界坐标 y（y 轴向上，故为负）" })
  @Type(() => Number)
  @IsNumber({}, { message: "cy 必须是数字" })
  cy: number;
}

/** 设 / 挪复活点（每张图只有一个，`PUT` 即覆盖） */
export class SaveRevivePointDto {
  @ApiProperty({ description: "世界坐标 x（原点 = 地图左上角）" })
  @Type(() => Number)
  @IsNumber({}, { message: "cx 必须是数字" })
  cx: number;

  @ApiProperty({ description: "世界坐标 y（y 轴向上，故为负）" })
  @Type(() => Number)
  @IsNumber({}, { message: "cy 必须是数字" })
  cy: number;
}

/** 删除 NPC 点位的结果（不留 204 空响应：前端要拿到 id 才能从本地列表里摘掉那一行） */
export class MapNpcDeletedDto {
  @ApiProperty({ description: "恒为 true（失败会抛 404，不会有 false）" })
  @IsBoolean()
  deleted: boolean;

  @ApiProperty({ description: "被删掉的点位行 id" })
  id: number;
}

/** 清掉复活点的结果 */
export class MapRevivePointClearedDto {
  @ApiProperty({ description: "恒为 true（本来就没有复活点时也返回 true —— 清空是幂等的）" })
  @IsBoolean()
  cleared: boolean;
}

/**
 * 刷怪区（**下发客户端用**）
 *
 * #1778 起客户端不只标一个名字了：地图弹窗要画出**这块地的四个角**、中心两行字
 * （区域名 + 该区怪物的等级），所以名字与宽高必须跟着下发 —— 客户端没有也不该有
 * `map_spawn_areas` 的第二份数据。
 *
 * 仍然**不发**数量（`min` / `max`）与刷新间隔：那是服务端的发牌参数，客户端拿去只会变成
 * 第二套判据。等级也不在这里发 —— 客户端从快照的 `monsters` 段按 `monsterKey` 查
 * `monsterRuntime`（与怪物头顶同一个来源），少一份会漂的副本。
 */
export class MapSpawnAreaPointDto {
  @ApiProperty({ description: "怪物 key（客户端据此查名字、等级与动画）" })
  monsterKey: string;

  @ApiProperty({ description: "区域名（`map_spawn_areas.name`，地图上第一行文字）" })
  name: string;

  @ApiProperty({ description: "区域中心 x（世界坐标；原点 = 地图左上角）" })
  cx: number;

  @ApiProperty({ description: "区域中心 y（世界坐标；y 轴向上，故为负）" })
  cy: number;

  @ApiProperty({ description: "区域宽（世界坐标；客户端画四角框用它）" })
  w: number;

  @ApiProperty({ description: "区域高（世界坐标）" })
  h: number;
}

/** NPC 点位（下发客户端用：只有「谁」和「在哪」） */
export class MapNpcPointDto {
  @ApiProperty({ description: "NPC id（npcs 表主键）" })
  npcId: string;

  @ApiProperty({ description: "世界坐标 x" })
  x: number;

  @ApiProperty({ description: "世界坐标 y（为负）" })
  y: number;
}

/**
 * 地图上的传送点（下发客户端用，#1502）
 *
 * 与 `MapTeleportDto`（管理端详情）的区别：**外观摊平了**。客户端不读「传送点管理」的
 * 模板表（`teleports` 只在管理端出现），所以素材 / 光效 / 缩放偏移跟着放置行一起下发 ——
 * 少一次查询、少一份「模板表也要跟着进快照」的负担；运营改模板下次进游戏即生效。
 *
 * 坐标是世界坐标（原点左上、y 轴向上，y 为负），与 NPC 点位同一口径；
 * `posX / posY` 只是外观微调，不改变「门开在哪个点」这个事实（那个点由 `x / y` 决定）。
 */
export class MapConfigTeleportDto {
  @ApiProperty({ description: "放置 id（同一张图内唯一，客户端可拿它做 key）" })
  id: number;

  @ApiProperty({ description: "引用的传送点模板 id（排查用：这条外观来自哪个模板）" })
  teleportId: number;

  @ApiProperty({ description: "显示名（运营填，模板名的覆盖值）" })
  label: string;

  @ApiProperty({ description: "传送点世界坐标 x" })
  x: number;

  @ApiProperty({ description: "传送点世界坐标 y（为负）" })
  y: number;

  @ApiProperty({ description: "目标图 id（踩上去要去的那张图）" })
  toMapId: string;

  @ApiProperty({ description: "落点世界坐标 x（= 目标图那扇回程门的进门站位，服务端派生）" })
  toX: number;

  @ApiProperty({ description: "落点世界坐标 y（同上；没有回程门时退目标图复活点 / 图心）" })
  toY: number;

  @ApiProperty({ description: "素材图集目录（resources 相对路径，如 teleport/00003；空串 = 不显示）" })
  src: string;

  @ApiProperty({ description: "附加光效图集路径（空串 = 不播）" })
  effect: string;

  @ApiProperty({ description: "横向缩放（1 = 原尺寸）" })
  scaleX: number;

  @ApiProperty({ description: "纵向缩放" })
  scaleY: number;

  @ApiProperty({ description: "相对点位的横向偏移（像素）" })
  posX: number;

  @ApiProperty({ description: "相对点位的纵向偏移（像素）" })
  posY: number;
}

/** 场上怪物汇总（按区；**服务端库表** `world_monsters`） */
export class MapWorldMonsterDto {
  @ApiProperty({ description: "区服 id" })
  zoneId: number;

  @ApiProperty({ description: "该区这张图的实例总数" })
  total: number;

  @ApiProperty({ description: "其中存活只数" })
  alive: number;
}

/**
 * 一块数据的来源
 *
 * 页面按它渲染徽标 —— 「这个数字是谁的」不能只写在文档里，接口自己要说清楚，
 * 否则下一页界面又会把客户端资源当成服务端数据。
 */
export class MapSourceDto {
  @ApiProperty({ description: "对应的字段块（layers / groups / spawnAreas / worldMonsters / config / size）" })
  section: string;

  @ApiProperty({ description: "给人看的名字" })
  label: string;

  @ApiProperty({ description: "来源类别：config 客户端资源 / db 服务端库表" })
  origin: "config" | "db";

  @ApiProperty({ description: "具体文件路径（config）或表名（db）" })
  ref: string;

  @ApiProperty({ description: "一句话说明这块能不能改、改了怎么生效" })
  note: string;
}

/** 列表里的一行 */
export class MapSummaryDto {
  @ApiProperty({ description: "地图 id（= resources/map 下的目录名，也是角色 onMap 存的值）" })
  id: string;

  @ApiProperty({ description: "地图名" })
  label: string;

  @ApiProperty({ description: "类型码（0 安全 / 1 野外 / 2 Boss）" })
  type: string;

  @ApiProperty({ description: "类型名（安全地图 / 野外地图 / Boss地图）" })
  typeLabel: string;

  @ApiProperty({ description: "进入所需等级（0 = 不限）" })
  level: number;

  @ApiProperty({ description: "是否出现在传送 NPC 的地图传送弹窗里（false = 运营已隐藏）" })
  allowTeleport: boolean;

  @ApiProperty({ description: "客户端资源路径（如 map/0/0）" })
  src: string;

  @ApiProperty({ description: "横向格数" })
  cols: number;

  @ApiProperty({ description: "纵向格数" })
  rows: number;

  @ApiProperty({ description: "单格宽（像素）" })
  tileWidth: number;

  @ApiProperty({ description: "单格高（像素）" })
  tileHeight: number;

  @ApiProperty({ description: "地图像素宽" })
  width: number;

  @ApiProperty({ description: "地图像素高" })
  height: number;

  @ApiProperty({ description: "图层数" })
  layerCount: number;

  @ApiProperty({ description: "服务端 NPC 点位数（map_npcs；#672 起点位归后台）" })
  npcPointCount: number;

  @ApiProperty({ description: "服务端是否设了复活点（maps.revive_cx/cy 非空）" })
  @IsBoolean()
  hasRevivePoint: boolean;

  @ApiProperty({ description: "服务端碰撞盒行数（map_collisions；#676 起碰撞归后台）" })
  collisionCount: number;

  @ApiProperty({ description: "服务端刷怪区行数（map_spawn_areas）" })
  spawnAreaCount: number;

  @ApiProperty({ description: "服务端场上怪物实例数（world_monsters，全部区合计）" })
  worldMonsterCount: number;

  @ApiProperty({
    description:
      "是不是「新角色落地地图」（#1449）：新角色建号落在这张图，服务端对「还没有位置记录的号」也只准进它。全表最多一条 true；全 false = 回退 0 号图",
  })
  @IsBoolean()
  isInitial: boolean;
}

/**
 * 地图玩法配置的精简行（**下发客户端的那一份**）
 *
 * 与 `MapSummaryDto` 的区别只有「不带计数与尺寸」：客户端进游戏需要的是「这张图叫什么、
 * 属于哪一类、进去要什么条件」，TMX 里的对象数它自己就能数。少发的字段不会漂，
 * 多发的字段迟早有人拿去当判据。
 *
 * #672 起多带三样**点位**（NPC / 复活点 / 刷怪区中心）：这三样以前客户端是从 TMX 的
 * 对象组里读的，现在归后台了 —— 客户端不再有任何「问你 TMX 在哪」的路径。
 */
export class MapConfigDto {
  @ApiProperty({ description: "地图 id（= 角色 onMap 存的值）" })
  id: string;

  @ApiProperty({
    description:
      "客户端资源路径（#1401）：出厂图 = map/<id>/<id>；派生图的 id 没有同名 TMX 目录，此字段指向来源图的目录。客户端按它加载地图。",
  })
  src: string;

  @ApiProperty({ description: "地图名" })
  label: string;

  @ApiProperty({ description: "类型码（0 安全 / 1 野外）" })
  type: string;

  @ApiProperty({ description: "类型名" })
  typeLabel: string;

  @ApiProperty({ description: "进入所需等级（0 = 不限）" })
  level: number;

  @ApiProperty({
    description: "NPC 点位（#672 起由后台放置；坐标已是世界坐标，客户端直接摆节点）",
    type: [MapNpcPointDto],
  })
  npcs: MapNpcPointDto[];

  @ApiProperty({
    description: "复活点（null = 这张图没有复活点：客户端不进图定位、不回点复活）",
    type: MapPositionDto,
    nullable: true,
  })
  revive: MapPositionDto | null;

  @ApiProperty({
    description: "刷怪区中心点（只给「在哪画怪物区域名标签」，尺寸与数量不下发）",
    type: [MapSpawnAreaPointDto],
  })
  spawnAreas: MapSpawnAreaPointDto[];

  @ApiProperty({
    description:
      "碰撞盒（#676 起归后台；客户端直接建静态碰撞体 + 当自动战斗的静态障碍）。空数组 = 这张图没有阻挡",
    type: [MapCollisionPolygonDto],
  })
  collisions: MapCollisionPolygonDto[];

  @ApiProperty({
    description:
      "地图上的传送点（#1502；外观已摊平，客户端直接摆节点）。空数组 = 这张图没有传送点",
    type: [MapConfigTeleportDto],
  })
  teleports: MapConfigTeleportDto[];

  @ApiProperty({
    description:
      "单房间人数上限（#812；0 = 不限）。客户端传送弹窗显示 `23/30` 的分母；**人数**那一半要等分线（#1000）",
  })
  maxPlayersPerRoom: number;

  @ApiProperty({
    description:
      "分线数量（#812；1 = 不分线）。客户端据此决定要不要显示「换线」入口，真正的开线逻辑在 #1000",
  })
  maxChannels: number;

  @ApiProperty({
    description: "传送花费（#812；0 = 免费）。**只进快照供客户端预判**，扣款仍以服务端为准（#1001）",
  })
  transferCostMoney: number;

  @ApiProperty({
    description:
      "是否出现在传送 NPC 的地图传送弹窗里（运营在管理端「玩法配置」勾选；false = 弹窗不显示这张图）。" +
      "只影响弹窗陈列，不影响世界传送点 / 直接换图",
  })
  allowTeleport: boolean;
}

/** 地图类型分组（顺序 = 传送弹窗的分组顺序；文案的唯一来源在服务端） */
export class MapTypeGroupDto {
  @ApiProperty({ description: "类型码" })
  type: string;

  @ApiProperty({ description: "类型名（安全地图 / 野外地图）" })
  label: string;
}

/**
 * 「新角色落地地图」当前值（#1449）
 *
 * 管理端地图列表顶部那一行下拉的回读：id 是**当前生效**的那张（可能是运营选的，
 * 也可能是没选过时的兜底 0 号图）—— 所以 `configured` 标明它是不是真的配过。
 */
export class MapInitialDto {
  @ApiProperty({ description: "地图 id（新角色建号落在这张图，也决定「还没有位置记录只准进这张」的准入闸）" })
  id: string;

  @ApiProperty({ description: "地图名" })
  label: string;

  @ApiProperty({
    description: "是否由运营显式指定过（false = 没指定，走兜底 0 号图；下拉据此显示「未设置」态）",
  })
  @IsBoolean()
  configured: boolean;
}

/** 改「新角色落地地图」（#1449） */
export class SaveMapInitialDto {
  @ApiProperty({ description: "地图 id：必须是安全地图且进入等级 ≤ 1（新角色恒 1 级）" })
  @IsString({ message: "地图 id 必须是字符串" })
  @Length(1, 32, { message: "地图 id 不能为空" })
  mapId: string;
}

/** 地图列表（全部图，不分页） */
export class MapListDto {
  @ApiProperty({ description: "地图总数" })
  total: number;

  @ApiProperty({ description: "地图列表（按 id 数字升序）", type: [MapSummaryDto] })
  list: MapSummaryDto[];

  @ApiProperty({
    description: "全部地图类型（管理端编辑下拉用；含当前没有地图使用的类型，顺序即传送弹窗分组顺序）",
    type: [MapTypeGroupDto],
  })
  types: MapTypeGroupDto[];
}

/** 地图详情：列表字段 + 图层 / 刷怪区 / 点位 / 碰撞盒 / 场上怪物 / 来源说明 */
export class MapDetailDto extends MapSummaryDto {
  @ApiProperty({ description: "图层（服务端生成快照，源自 TMX）", type: [MapLayerDto] })
  layers: MapLayerDto[];

  @ApiProperty({ description: "刷怪区（服务端库表，世界坐标）", type: [MapSpawnAreaDto] })
  spawnAreas: MapSpawnAreaDto[];

  @ApiProperty({ description: "NPC 点位（服务端库表，世界坐标）", type: [MapNpcDto] })
  npcPoints: MapNpcDto[];

  @ApiProperty({
    description: "复活点（服务端库表；null = 这张图没有复活点）",
    type: MapRevivePointDto,
    nullable: true,
  })
  revivePoint: MapRevivePointDto | null;

  @ApiProperty({ description: "碰撞盒（服务端库表，世界坐标；可能超出地图边界）", type: [MapCollisionDto] })
  collisions: MapCollisionDto[];

  @ApiProperty({
    description: "传送点（本图的放置；外观在模板里，见 /admin/teleports）",
    type: () => [MapTeleportDto],
  })
  teleports: MapTeleportDto[];

  @ApiProperty({ description: "场上怪物（按区分组；进程未启动过世界时为空）", type: [MapWorldMonsterDto] })
  worldMonsters: MapWorldMonsterDto[];

  @ApiProperty({ description: "每一块数据的来源（页面按它渲染徽标）", type: [MapSourceDto] })
  sources: MapSourceDto[];
}

/**
 * 保存一张图的玩法配置（**整份覆盖**这三个字段，#1177 后）
 *
 * 为什么是整份而不是部分更新：这几项在页面上是一张表单、一次提交，
 * 分字段更新只会让「两个管理员同时开两个标签页」变成互相覆盖一半 —— 整份提交至少是
 * 最后一次写入说了算，页面刷新就能看出来。
 *
 * 进入门槛只剩等级一项：**0 = 不限制**（安全地图就是「等级 0」，而不是「等级 1」——
 * 后者会把 1 级新号挡在新手村外面）。战斗力 / 战魂阶两个门槛已随 #1177 删掉。
 */
export class SaveMapConfigDto {
  @ApiProperty({ description: "地图名称（显示在传送弹窗 / 小地图 / 公告里）", maxLength: MAP_LABEL_MAX_LENGTH })
  @IsString({ message: "地图名称必须是字符串" })
  @Length(1, MAP_LABEL_MAX_LENGTH, { message: `地图名称不能为空且不超过 ${MAP_LABEL_MAX_LENGTH} 个字` })
  label: string;

  @ApiProperty({
    description: `地图类型（${MAP_TYPE_VALUES.map((type) => `${type} ${MAP_TYPE_LABELS[type as MapTypeValue]}`).join(" / ")}）`,
    enum: MAP_TYPE_VALUES,
  })
  @IsIn(MAP_TYPE_VALUES, { message: `地图类型只能是 ${MAP_TYPE_VALUES.join(" / ")}` })
  type: string;

  @ApiProperty({
    description: "进入所需等级（0 = 不限）",
    minimum: MAP_ENTER_LIMITS.level.min,
    maximum: MAP_ENTER_LIMITS.level.max,
  })
  @IsInt({ message: "进入等级必须是整数" })
  @Min(MAP_ENTER_LIMITS.level.min, { message: `进入等级不能小于 ${MAP_ENTER_LIMITS.level.min}` })
  @Max(MAP_ENTER_LIMITS.level.max, { message: `进入等级不能大于 ${MAP_ENTER_LIMITS.level.max}` })
  level: number;

  @ApiPropertyOptional({
    description: "是否出现在传送 NPC 的地图传送弹窗里（不传 = 保持原值；新建默认 true）",
  })
  @IsOptional()
  @IsBoolean({ message: "传送可见必须是布尔值" })
  allowTeleport?: boolean;

}

/**
 * 新建 / 修改一个刷怪区（#667：后台直接画）
 *
 * ## 为什么入参是世界坐标，不是 Tiled 矩形
 *
 * 写进来的东西和读出去的东西必须同构：`MapSpawnAreaDto` 给的是 `cx/cy/w/h`（世界坐标），
 * 表里存的也是这四列。如果入参换一套口径（Tiled 左上角），那服务里就要多一次换算，
 * 而管理端读回来还得再换一次 —— 两处换算、两处可能错，而且 e2e 无法直接对照「写了什么、读到什么」。
 *
 * 管理端画布本来就是 Tiled 口径（底图坐标），它负责换算：
 * `cx = x + w/2`、`cy = -(y + h/2)`（#566 后的口径，没有半图偏移）。
 *
 * ## 数量与间隔（#1559）
 *
 * `min` / `count`（落库 `max`）/ `refreshSec` 三个数就是定时刷新口径：每 `refreshSec` 秒
 * （按自然时间对齐）检查一次，存活数在 `min~max` 之间跳过，低于 `min` 随机补到区间内。
 * #1559 起不再有峰谷 / 人数系数（用户 2026-11-30 拍板去掉），`min` / `max` 就是绝对值。
 * 老客户端不传 `min` / `refreshSec` 时沿用库里的旧值（新建缺省 0 / 30）。
 */
export class SaveSpawnAreaDto {
  @ApiProperty({
    description: `区域名（同一张图内唯一，运营自己起，如「1号刷怪区」）`,
    minLength: SPAWN_AREA_LIMITS.name.min,
    maxLength: SPAWN_AREA_LIMITS.name.max,
  })
  @IsString({ message: "区域名必须是字符串" })
  @Length(SPAWN_AREA_LIMITS.name.min, SPAWN_AREA_LIMITS.name.max, {
    message: `区域名不能为空且不超过 ${SPAWN_AREA_LIMITS.name.max} 个字`,
  })
  name: string;

  @ApiProperty({ description: "怪物 key（monsters 表的 id，必须存在）", example: "1" })
  @IsString({ message: "怪物 key 必须是字符串" })
  @Length(1, 64, { message: "怪物 key 不能为空" })
  monsterKey: string;

  @ApiProperty({
    description: `这一区最少维持几只（0~${SPAWN_AREA_LIMITS.minCount.max}，不能大于「最多」；留空 = 0，不保底）`,
    required: false,
    minimum: SPAWN_AREA_LIMITS.minCount.min,
    maximum: SPAWN_AREA_LIMITS.minCount.max,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "最少只数必须是整数" })
  @Min(SPAWN_AREA_LIMITS.minCount.min, { message: `最少只数不能小于 ${SPAWN_AREA_LIMITS.minCount.min}` })
  @Max(SPAWN_AREA_LIMITS.minCount.max, { message: `最少只数不能大于 ${SPAWN_AREA_LIMITS.minCount.max}` })
  min?: number;

  @ApiProperty({
    description: "这一区最多维持多少只（1~200，落库为 max；补足时随机取 min~max）",
    minimum: SPAWN_AREA_LIMITS.count.min,
    maximum: SPAWN_AREA_LIMITS.count.max,
  })
  @Type(() => Number)
  @IsInt({ message: "数量必须是整数" })
  @Min(SPAWN_AREA_LIMITS.count.min, { message: `数量不能小于 ${SPAWN_AREA_LIMITS.count.min}` })
  @Max(SPAWN_AREA_LIMITS.count.max, { message: `数量不能大于 ${SPAWN_AREA_LIMITS.count.max}` })
  count: number;

  @ApiProperty({
    description: `刷新间隔（秒，${SPAWN_AREA_LIMITS.refreshSec.min}~${SPAWN_AREA_LIMITS.refreshSec.max}；留空 = 30）。按自然时间对齐：30 = 每分钟 :00/:30，3600 = 每个整点`,
    required: false,
    minimum: SPAWN_AREA_LIMITS.refreshSec.min,
    maximum: SPAWN_AREA_LIMITS.refreshSec.max,
    example: 30,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "刷新间隔必须是整数（秒）" })
  @Min(SPAWN_AREA_LIMITS.refreshSec.min, { message: `刷新间隔不能小于 ${SPAWN_AREA_LIMITS.refreshSec.min} 秒` })
  @Max(SPAWN_AREA_LIMITS.refreshSec.max, { message: `刷新间隔不能大于 ${SPAWN_AREA_LIMITS.refreshSec.max} 秒` })
  refreshSec?: number;

  @ApiProperty({ description: "区域中心 x（世界坐标；原点 = 地图左上角）" })
  @Type(() => Number)
  @IsNumber({}, { message: "cx 必须是数字" })
  cx: number;

  @ApiProperty({ description: "区域中心 y（世界坐标；y 轴向上，故为负）" })
  @Type(() => Number)
  @IsNumber({}, { message: "cy 必须是数字" })
  cy: number;

  @ApiProperty({ description: `区域宽（像素，至少 ${SPAWN_AREA_LIMITS.minSize}）` })
  @Type(() => Number)
  @IsNumber({}, { message: "区域宽必须是数字" })
  w: number;

  @ApiProperty({ description: `区域高（像素，至少 ${SPAWN_AREA_LIMITS.minSize}）` })
  @Type(() => Number)
  @IsNumber({}, { message: "区域高必须是数字" })
  h: number;
}

/** 删除刷怪区的结果（不留 204 空响应：前端要拿到 id 才能从本地列表里摘掉那一行） */
export class MapSpawnAreaDeletedDto {
  @ApiProperty({ description: "恒为 true（失败会抛 404，不会有 false）" })
  @IsBoolean()
  deleted: boolean;

  @ApiProperty({ description: "被删掉的行 id" })
  id: number;
}

//#region 单图热重载（#809 / 收 #669）

/**
 * 触发一次单图重载（`POST /admin/maps/:id/reload-world`）
 *
 * 三个选项对应管理端保存刷怪区后的 action bar：
 * - `mode=reload`：**立刻**执行，连 AI 运行时一起重载（在场玩家会看到怪整体重刷一次）；
 * - `mode=respawn` + `forceAfterMs` 不传：**等无人时**自动重载，最多等 5 分钟（出厂）；
 * - 不调这个接口 = 不重载（下次有人进图才按新区域播种）。
 *
 * `forceAfterMs` 是「等空窗的上限」而不是「延迟多久执行」：房里没人就**立刻**执行，
 * 有人才排队，到点强制。传 `0` 等于「立刻强制」。
 */
export class ReloadWorldDto {
  @ApiProperty({
    description: "重载模式：`respawn` = 只重播刷怪区（可等空窗）/ `reload` = 连 AI 运行时一起重载（立刻）",
    enum: ["respawn", "reload"],
    example: "respawn",
  })
  @IsIn(["respawn", "reload"], { message: "mode 只能是 respawn 或 reload" })
  mode: "respawn" | "reload";

  @ApiProperty({
    description: "线（#809 本刀只支持 `0` 公共线；分线 / 副本是第④刀）",
    required: false,
    default: "0",
  })
  @IsOptional()
  @IsString({ message: "线必须是字符串" })
  @Length(1, 16, { message: "线最多 16 个字符" })
  slot?: string;

  @ApiProperty({
    description: "等空窗的上限（毫秒）。不传 = 出厂 5 分钟；`0` = 立刻强制（房里有人也马上重刷）",
    required: false,
    minimum: 0,
    maximum: 24 * 60 * 60 * 1000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "forceAfterMs 必须是整数" })
  @Min(0, { message: "forceAfterMs 不能为负" })
  @Max(24 * 60 * 60 * 1000, { message: "forceAfterMs 上限 24 小时" })
  forceAfterMs?: number;
}

/** 一次重载请求的回执（管理端据此显示「已排队 / 已执行」与「有多少人在里面」） */
export class MapReloadResultDto {
  @ApiProperty({ description: "请求行 id（重复请求合并时是**同一条**的 id）" })
  requestId: number;

  @ApiProperty({ description: "与已有的 pending 请求合并了（运营连点两下只重播一次）" })
  @IsBoolean()
  merged: boolean;

  @ApiProperty({ description: "房号 `<zone>:<map>:<slot>`" })
  roomId: string;

  @ApiProperty({ description: "线", example: "0" })
  slot: string;

  @ApiProperty({ description: "重载模式", enum: ["respawn", "reload"] })
  mode: string;

  @ApiProperty({ description: "排队截止时刻（毫秒时间戳）；到点强制执行" })
  forceAt: number;

  @ApiProperty({
    description:
      "预计行为：`immediate` = 实时进程下一轮就执行（房里没人 / mode=reload / forceAfterMs=0）；" +
      "`queued` = 房里有人时先排队，等无人或到 `forceAt` 强制。" +
      "**到底有没有人只有实时进程知道**（管理端进程读不到世界内存），所以这里给的是「会不会排队」而不是「现在几个人」",
    enum: ["immediate", "queued"],
  })
  plan: string;
}

//#endregion

/**
 * 一次「重载这张图」的回执（#809）
 *
 * 为什么是**一组**而不是一条：一次重载请求要发给**每一个存活的区**（每个区各有一份这张图的
 * 世界，只重载区 1 会让其它区继续拿着改之前的刷怪区 —— 那正是 #669 要收掉的那类不一致）。
 * 管理端弹一句「已在 2 个区分线 0 排队」就够了，不该逼页面自己拼。
 */
export class MapReloadBatchDto {
  @ApiProperty({ description: "提交时刻（毫秒时间戳，全组共用）" })
  requestedAt: number;

  @ApiProperty({
    description: "每个存活区一条（房里没人时下个 tick 就执行；有人在则按 plan 排队）",
    type: [MapReloadResultDto],
  })
  items: MapReloadResultDto[];
}

//#region 地图玩法规则（#809 / docs/20 §2.2）

/**
 * 一张图的规则（`map_rules`）
 *
 * `inherited=true` 表示**库里没有这一行**、返回的是出厂默认值（管理端要把控件显示成
 * 「未覆盖」的灰态 —— 否则运营会以为「这张图配了 30 人上限」，其实是全局默认）。
 */
export class MapRulesDto {
  @ApiProperty({ description: "地图 id" })
  mapId: string;

  @ApiProperty({ description: "库里有没有这一行（false = 下面全是出厂默认值）" })
  @IsBoolean()
  inherited: boolean;

  @ApiProperty({ description: "经验倍率（服务端结算时乘，不下发客户端）" })
  expRate: number;

  @ApiProperty({ description: "掉落倍率" })
  dropRate: number;

  @ApiProperty({ description: "金钱倍率" })
  moneyRate: number;

  @ApiProperty({ description: "允许同图玩家互相攻击（PK）" })
  @IsBoolean()
  allowPk: boolean;

  @ApiProperty({ description: "允许自动挂机" })
  @IsBoolean()
  allowAutoBattle: boolean;

  @ApiProperty({ description: "允许被拉人 / 回城" })
  @IsBoolean()
  allowRecall: boolean;

  @ApiProperty({ description: "这张图掉不掉东西（false = 活动图）" })
  @IsBoolean()
  allowDrop: boolean;

  @ApiProperty({ description: "单房间人数上限（0 = 不限；出厂 30）" })
  maxPlayersPerRoom: number;

  @ApiProperty({ description: "分线数量上限（1 = 不分线；出厂 1）" })
  maxChannels: number;

  @ApiProperty({ description: "传送花费（铜钱，0 = 免费）" })
  transferCostMoney: number;

  @ApiProperty({ description: "传送冷却（毫秒）" })
  transferCooldownMs: number;

  @ApiProperty({ description: "战斗中禁止传送" })
  @IsBoolean()
  denyTransferInCombat: boolean;

  @ApiProperty({ description: "中间级重生时长（毫秒；null = 继承全局）", nullable: true })
  respawnMsOverride: number | null;

  @ApiProperty({ description: "无人时继续跑世界（false = 冻结，现状）" })
  @IsBoolean()
  simulateWhenEmpty: boolean;

  @ApiProperty({ description: "最后修改人（空串 = 没改过 / 出厂）" })
  updatedBy: string;

  @ApiProperty({ description: "最后修改时刻（毫秒；0 = 没改过）" })
  updatedAt: number;
}

/**
 * 保存一张图的规则（**整份覆盖**，与 `SaveMapConfigDto` 同一取向）
 *
 * 管理端先 `GET /admin/maps/:id/rules` 拿到当前值（含默认），改完整份提交 ——
 * 不做部分更新：15 个字段里有 4 个是开关，部分更新的「没传」与「传了 false」在
 * JSON 里长得一样，静默把开关关掉是最难查的一类。
 */
export class SaveMapRulesDto {
  @ApiProperty({ description: "经验倍率（0 ~ 100）", minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsNumber({}, { message: "经验倍率必须是数字" })
  @Min(0, { message: "经验倍率不能为负" })
  @Max(100, { message: "经验倍率上限 100（再高就不是倍率了，是数值配错）" })
  expRate: number;

  @ApiProperty({ description: "掉落倍率（0 ~ 100）", minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsNumber({}, { message: "掉落倍率必须是数字" })
  @Min(0, { message: "掉落倍率不能为负" })
  @Max(100, { message: "掉落倍率上限 100" })
  dropRate: number;

  @ApiProperty({ description: "金钱倍率（0 ~ 100）", minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsNumber({}, { message: "金钱倍率必须是数字" })
  @Min(0, { message: "金钱倍率不能为负" })
  @Max(100, { message: "金钱倍率上限 100" })
  moneyRate: number;

  @ApiProperty({ description: "允许 PK" })
  @IsBoolean({ message: "allowPk 必须是布尔值" })
  allowPk: boolean;

  @ApiProperty({ description: "允许自动挂机" })
  @IsBoolean({ message: "allowAutoBattle 必须是布尔值" })
  allowAutoBattle: boolean;

  @ApiProperty({ description: "允许被拉人 / 回城" })
  @IsBoolean({ message: "allowRecall 必须是布尔值" })
  allowRecall: boolean;

  @ApiProperty({ description: "这张图掉不掉东西" })
  @IsBoolean({ message: "allowDrop 必须是布尔值" })
  allowDrop: boolean;

  @ApiProperty({ description: "单房间人数上限（0 = 不限，上限 1000）", minimum: 0, maximum: 1000 })
  @Type(() => Number)
  @IsInt({ message: "人数上限必须是整数" })
  @Min(0, { message: "人数上限不能为负" })
  @Max(1000, { message: "人数上限 1000 已经远超单进程能承载的量" })
  maxPlayersPerRoom: number;

  @ApiProperty({ description: "分线数量上限（1 ~ 20；1 = 不分线）", minimum: 1, maximum: 20 })
  @Type(() => Number)
  @IsInt({ message: "分线数量必须是整数" })
  @Min(1, { message: "分线数量至少 1（= 只有公共线）" })
  @Max(20, { message: "分线数量上限 20" })
  maxChannels: number;

  @ApiProperty({ description: "传送花费（铜钱，0 ~ 1000000）", minimum: 0, maximum: 1000000 })
  @Type(() => Number)
  @IsInt({ message: "传送花费必须是整数" })
  @Min(0, { message: "传送花费不能为负" })
  @Max(1000000, { message: "传送花费上限 1000000" })
  transferCostMoney: number;

  @ApiProperty({ description: "传送冷却（毫秒，0 ~ 1 小时）", minimum: 0, maximum: 3600000 })
  @Type(() => Number)
  @IsInt({ message: "传送冷却必须是整数" })
  @Min(0, { message: "传送冷却不能为负" })
  @Max(3600000, { message: "传送冷却上限 1 小时" })
  transferCooldownMs: number;

  @ApiProperty({ description: "战斗中禁止传送" })
  @IsBoolean({ message: "denyTransferInCombat 必须是布尔值" })
  denyTransferInCombat: boolean;

  @ApiProperty({
    description: "中间级重生时长（毫秒；传 null = 继承全局 worldRespawnMs）",
    required: false,
    nullable: true,
    minimum: 0,
    maximum: 86400000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "重生时长必须是整数" })
  @Min(0, { message: "重生时长不能为负" })
  @Max(86400000, { message: "重生时长上限 24 小时" })
  respawnMsOverride?: number | null;

  @ApiProperty({ description: "无人时继续跑世界（false = 冻结）" })
  @IsBoolean({ message: "simulateWhenEmpty 必须是布尔值" })
  simulateWhenEmpty: boolean;
}

//#endregion

//#region 副本（#1001 第二刀）

/**
 * 开一场副本的入参（`POST /admin/maps/:id/instances`）
 *
 * 全都可以不填：出厂 30 分钟 / 6 人 / 谁都能进 / 散场回这张图的公共线。
 * 填了就按填的来，**不做「继承默认再覆盖」**那一套 —— 副本是一次性的，值当场定死更清楚。
 */
export class CreateInstanceDto {
  @ApiPropertyOptional({
    description: "时限（毫秒；不填 = 出厂 30 分钟，上限 24 小时）",
    minimum: INSTANCE_LIMITS.ttlMs.min,
    maximum: INSTANCE_LIMITS.ttlMs.max,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "时限必须是整数（毫秒）" })
  @Min(INSTANCE_LIMITS.ttlMs.min, { message: "时限至少 1 秒" })
  @Max(INSTANCE_LIMITS.ttlMs.max, { message: "时限上限 24 小时" })
  ttlMs?: number;

  @ApiPropertyOptional({
    description: "人数上限（不填 = 出厂 6；0 = 不限，上限 100）",
    minimum: INSTANCE_LIMITS.maxPlayers.min,
    maximum: INSTANCE_LIMITS.maxPlayers.max,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "人数上限必须是整数" })
  @Min(INSTANCE_LIMITS.maxPlayers.min, { message: "人数上限不能为负" })
  @Max(INSTANCE_LIMITS.maxPlayers.max, { message: "人数上限最多 100" })
  maxPlayers?: number;

  @ApiPropertyOptional({
    description: "散场之后把人送回哪张图（不填 = 这张副本的底图的公共线）",
  })
  @IsOptional()
  @IsString({ message: "散场图必须是地图 id" })
  @Length(1, 32, { message: "散场图 id 长度不合法" })
  originMapId?: string;

  @ApiPropertyOptional({
    description: "允许进场的角色 id 名单（不填 = 谁都能进；填了就只认名单）",
    type: [String],
  })
  @IsOptional()
  @IsArray({ message: "名单必须是数组" })
  @ArrayMaxSize(INSTANCE_LIMITS.ownersMax, { message: "名单最多 100 个角色" })
  @IsString({ each: true, message: "名单里每项都得是角色 id" })
  ownerRoleIds?: string[];
}

/** 一场副本（管理端列表 / 开场回执共用；`instanceId` 就是客户端 `instanceEnter` 要带的那个） */
export class MapInstanceDto {
  @ApiProperty({ description: "副本 id（= 房间键 `<区>:<图>:i<序号>`，客户端 instanceEnter 带它）" })
  instanceId: string;

  @ApiProperty({ description: "槽位（`i<序号>`；日志 / 监控里看到的就是它）" })
  slot: string;

  @ApiProperty({ description: "所属区" })
  zoneId: number;

  @ApiProperty({ description: "底图 id" })
  mapId: string;

  @ApiProperty({ description: "散场之后送回哪张图" })
  originMapId: string;

  @ApiProperty({ description: "人数上限（0 = 不限）" })
  maxPlayers: number;

  @ApiProperty({ description: "时限（毫秒）" })
  ttlMs: number;

  @ApiProperty({ description: "开场时刻（毫秒）" })
  createdAt: number;

  @ApiProperty({ description: "到点收场的时刻（毫秒）" })
  expiresAt: number;

  @ApiProperty({ description: "距收场还剩多少毫秒（已收场为 0）" })
  remainMs: number;

  @ApiProperty({ description: "第一次有人进去的时刻（null = 还没人进过）", type: Number, nullable: true })
  startedAt: number | null;

  @ApiProperty({ description: "收场时刻（null = 还开着）", type: Number, nullable: true })
  closedAt: number | null;

  @ApiProperty({
    description: "收场原因（emptied / expired / cleared / forced / world_lost；还开着为 null）",
    type: String,
    nullable: true,
  })
  closeReason: string | null;

  @ApiProperty({ description: "允许进场的角色 id 名单（空 = 谁都能进）", type: [String] })
  ownerRoleIds: string[];

  @ApiProperty({ description: "此刻在场人数（来自实时进程的开场登记；没人进过就是 0）" })
  players: number;
}

/** 一张图的副本列表（还开着的 + 最近收场的几场） */
export class MapInstanceListDto {
  @ApiProperty({ description: "地图 id" })
  mapId: string;

  @ApiProperty({ description: "区 id" })
  zoneId: number;

  @ApiProperty({ description: "还开着的场数" })
  total: number;

  @ApiProperty({ type: [MapInstanceDto], description: "还开着的副本（按开场先后）" })
  open: MapInstanceDto[];

  @ApiProperty({ type: [MapInstanceDto], description: "最近收场的（最多 10 场；原因比行本身有用）" })
  recent: MapInstanceDto[];
}

/** 收场原因（管理端手点只有两种：通关 / 强制） */
export class CloseInstanceDto {
  @ApiPropertyOptional({
    description: "收场原因：cleared = 通关（任务系统标记）/ forced = 强制散场（运营把人赶出来）",
    enum: ["cleared", "forced"],
  })
  @IsOptional()
  @IsIn(["cleared", "forced"], { message: "收场原因只能是 cleared 或 forced" })
  reason?: "cleared" | "forced";
}

//#endregion

//#region 新增 / 删除地图（#1401）

/**
 * 新增一张地图配置（选一张已有地图作资源来源）
 *
 * id 手填不能自动生成：派生图的 id 是运营约定（比如 0 的变体叫 0-2），自动生成的数字
 * 既没法与资源目录对应，也没法在任务/传送配置里提前写死。
 */
export class CreateMapDto {
  @ApiProperty({ description: "新地图 id（数字串或带后缀的短名，如 0-2；不能与已有地图重复）", maxLength: 32 })
  @IsString({ message: "地图 id 必须是字符串" })
  @Length(1, 32, { message: "地图 id 不能为空且不超过 32 个字符" })
  @Matches(/^[0-9A-Za-z_-]+$/, { message: "地图 id 只能包含数字、字母、下划线和短横线" })
  id: string;

  @ApiProperty({ description: "地图名称（显示在传送弹窗 / 小地图 / 公告里）", maxLength: MAP_LABEL_MAX_LENGTH })
  @IsString({ message: "地图名称必须是字符串" })
  @Length(1, MAP_LABEL_MAX_LENGTH, { message: `地图名称不能为空且不超过 ${MAP_LABEL_MAX_LENGTH} 个字` })
  label: string;

  @ApiProperty({
    description: `地图类型（${MAP_TYPE_VALUES.map((type) => `${type} ${MAP_TYPE_LABELS[type as MapTypeValue]}`).join(" / ")}）`,
    enum: MAP_TYPE_VALUES,
  })
  @IsIn(MAP_TYPE_VALUES, { message: `地图类型只能是 ${MAP_TYPE_VALUES.join(" / ")}` })
  type: string;

  @ApiProperty({ description: "进入所需等级（0 = 不限）", minimum: MAP_ENTER_LIMITS.level.min, maximum: MAP_ENTER_LIMITS.level.max })
  @IsInt({ message: "进入等级必须是整数" })
  @Min(MAP_ENTER_LIMITS.level.min, { message: `进入等级不能小于 ${MAP_ENTER_LIMITS.level.min}` })
  @Max(MAP_ENTER_LIMITS.level.max, { message: `进入等级不能大于 ${MAP_ENTER_LIMITS.level.max}` })
  level: number;

  @ApiProperty({ description: "客户端资源 TMX 目录 id（map/ 目录下的纯数字目录，如 135；几何与图层从该目录的 TMX 即时解析，#1446）" })
  @IsString({ message: "TMX 目录 id 必须是字符串" })
  @Length(1, 32, { message: "TMX 目录 id 不能为空且不超过 32 个字符" })
  tmxId: string;

  @ApiPropertyOptional({
    description: "预览图来源目录 id（可选；默认跟随 tmxId 用同目录的 preview.jpg，另选则把那一份复制过来覆盖，#1446）",
  })
  @IsOptional()
  @IsString({ message: "预览图来源目录 id 必须是字符串" })
  @Length(1, 32, { message: "预览图来源目录 id 不能为空且不超过 32 个字符" })
  previewFrom?: string;
}

/** map 目录可选资源清单（GET /admin/maps/resources，#1446） */
export class MapResourceItemDto {
  @ApiProperty({ description: "map/ 目录下的 TMX 目录 id（纯数字）", example: "135" })
  id: string;

  @ApiProperty({ description: "该目录是否带 preview.jpg（预览图下拉只列 true 的）" })
  @IsBoolean()
  hasPreview: boolean;

  @ApiProperty({ description: "地图像素宽（TMX 头解析）" })
  @IsInt()
  width: number;

  @ApiProperty({ description: "地图像素高（TMX 头解析）" })
  @IsInt()
  height: number;
}

export class MapResourcesDto {
  @ApiProperty({ description: "实际扫描的 map 目录（排查「为什么扫不到」用，与外观 / 传送动画扫盘同口径）", example: "/app/game-resources/map" })
  root: string;

  @ApiProperty({ type: [MapResourceItemDto], description: "可选 TMX 清单（按目录 id 数值升序）" })
  list: MapResourceItemDto[];
}

/** 换资源入参（PATCH /admin/maps/{id}/resources，#1446）：两选一或都传 */
export class ChangeMapResourcesDto {
  @ApiPropertyOptional({ description: "换成的 TMX 目录 id（传了就重算几何 / 图层并把资源目录指过去；越界的刷怪区 / 碰撞盒不删除，管理端标红）" })
  @IsOptional()
  @IsString({ message: "TMX 目录 id 必须是字符串" })
  @Length(1, 32, { message: "TMX 目录 id 不能为空且不超过 32 个字符" })
  tmxId?: string;

  @ApiPropertyOptional({ description: "预览图来源目录 id（把 map/<id>/preview.jpg 复制覆盖到本图资源目录；影响共用目录的派生图）" })
  @IsOptional()
  @IsString({ message: "预览图来源目录 id 必须是字符串" })
  @Length(1, 32, { message: "预览图来源目录 id 不能为空且不超过 32 个字符" })
  previewFrom?: string;
}

/** 换资源结果（#1446） */
export class MapResourcesChangedDto {
  @ApiProperty({ description: "操作成功恒为 true" })
  @IsBoolean()
  changed: boolean;

  @ApiProperty({ description: "操作后的资源目录（map/<id>/<id> 形状）" })
  @IsString()
  src: string;

  @ApiProperty({ description: "本次换过的项（tmx / preview）", type: [String] })
  @IsArray()
  applied: string[];
}

/** 新增结果 = 新行的列表摘要（直接铺回管理端列表，不再多拉一次） */
export class MapCreatedDto extends MapSummaryDto {}

/** 删除结果（呼应其它域的 *DeletedDto：deleted 恒 true） */
export class MapDeletedDto {
  @ApiProperty({ description: "删除成功恒为 true" })
  @IsBoolean()
  deleted: boolean;

  @ApiProperty({ description: "被删掉的地图 id" })
  id: string;
}

//#endregion

//#region 传送点放置（#1472：模板是「外观」，这里才是「哪张图的哪一点通向哪里」）

/**
 * 地图上的一处传送点（放置）
 *
 * 是「模板 + 放置」两层里的第二层：`teleportId` 指向 `teleports` 模板（素材 / 光效 /
 * 缩放都在模板上），本行只描述**位置与去向** —— 本图坐标、目标图、进门站位。
 *
 * ## 落点是派生的（#1587）
 *
 * `toX / toY` **不是这一行存的字段**，而是「目标图里通向本图的那扇门」的 `landX / landY`。
 * 所以：
 * - 改对面那扇门的位置或它的进门站位，这里的 `toX / toY` 立刻跟着变；
 * - 没有回程门（单边先建）时退到目标图复活点（`landingFrom = "revive"`），再退图心（`"center"`）；
 * - 页面上要把 `landingFrom` 讲出来，否则运营会以为落点是随手填的。
 */
export class MapTeleportDto {
  @ApiProperty({ description: "放置 id（自增主键）" })
  id: number;

  @ApiProperty({ description: "所在图的 mapId" })
  mapId: string;

  @ApiProperty({ description: "引用的传送点模板 id" })
  teleportId: number;

  @ApiProperty({ description: "该放置的显示名（默认取模板名，可改）" })
  label: string;

  @ApiProperty({ description: "传送点世界坐标 x（原点左上、y 轴向上，与地图页画布同一口径）" })
  x: number;

  @ApiProperty({ description: "传送点世界坐标 y" })
  y: number;

  @ApiProperty({ description: "目标图的 mapId" })
  toMapId: string;

  @ApiProperty({ description: "进门站位世界坐标 x（从别处传到这扇门时玩家站这里）" })
  landX: number;

  @ApiProperty({ description: "进门站位世界坐标 y" })
  landY: number;

  @ApiProperty({ description: "本图去目标图的落点世界坐标 x（= 目标图回程门的 landX，派生值）" })
  toX: number;

  @ApiProperty({ description: "落点世界坐标 y（= 目标图回程门的 landY，派生值）" })
  toY: number;

  @ApiProperty({
    description: "落点从哪来：pair = 目标图回程门的进门站位；revive = 没有回程门，暂用目标图复活点；center = 连复活点都没有，用图心",
    enum: ["pair", "revive", "center"],
  })
  landingFrom: "pair" | "revive" | "center";

  @ApiProperty({ description: "目标图那扇回程门的放置 id（没有回程门时为 null）", type: Number, nullable: true })
  backTeleportId: number | null;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  @ApiProperty({
    description: "入口是否在本图内（服务端按这张图的像素尺寸判；写入时越界会被拒，这里只兜「图后来改小了」的存量行）",
  })
  inBounds: boolean;

  @ApiProperty({ description: "进门站位是否在本图内（同上：兜换小图之后的存量行）" })
  standInBounds: boolean;

  static from(row: MapTeleportRow): MapTeleportDto {
    const dto = new MapTeleportDto();
    dto.id = row.id;
    dto.mapId = row.map_id;
    dto.teleportId = row.teleport_id;
    dto.label = row.label;
    dto.x = row.x;
    dto.y = row.y;
    dto.toMapId = row.to_map_id;
    dto.landX = row.land_x;
    dto.landY = row.land_y;
    dto.updatedAt = row.updated_at;
    // 下面四项都要读别的行 / 这张图的几何，静态方法拿不到 —— 由 service 的 teleportDtoOf 覆写。
    // 占位值取「没有回程门、落点从图心来」，避免任何调用方拿到 undefined 后静默算错
    dto.toX = 0;
    dto.toY = 0;
    dto.landingFrom = "center";
    dto.backTeleportId = null;
    dto.inBounds = true;
    dto.standInBounds = true;
    return dto;
  }
}

/**
 * 在地图上新增一处传送点
 *
 * `teleportId` 必须是存在的模板（不存在 → 404 `50052`）；`toMapId` 必须是存在的图
 * （不存在 → 404 `50032`）；本图坐标由服务端按图尺寸判越界（400，与 NPC 点位同口径）。
 */
export class CreateMapTeleportDto {
  @ApiProperty({ description: "引用的传送点模板 id" })
  @IsInt({ message: "传送点模板必须是整数 id" })
  @Min(1, { message: "传送点模板 id 必须大于 0" })
  teleportId: number;

  @ApiPropertyOptional({
    description: "显示名（缺省取模板名；想同一套素材叫「东门」「西门」时填它）",
    maxLength: TELEPORT_LABEL_MAX,
  })
  @IsOptional()
  @IsString({ message: "显示名必须是字符串" })
  @MaxLength(TELEPORT_LABEL_MAX, { message: `显示名最长 ${TELEPORT_LABEL_MAX} 个字` })
  label?: string;

  @ApiProperty({ description: "传送点世界坐标 x" })
  @IsNumber({}, { message: "坐标 x 必须是数字" })
  x: number;

  @ApiProperty({ description: "传送点世界坐标 y" })
  @IsNumber({}, { message: "坐标 y 必须是数字" })
  y: number;

  @ApiProperty({ description: "目标图的 mapId" })
  @IsString({ message: "目标图必须是字符串" })
  @MinLength(1, { message: "目标图不能为空" })
  @MaxLength(64, { message: "目标图最长 64 个字符" })
  toMapId: string;

  @ApiPropertyOptional({
    description:
      "进门站位世界坐标 x（从别处传到这扇门时玩家站这里；不传 = 门下方、贴底边时翻到门后）。" +
      "别的图那扇「通向本图」的门，落地用的就是这个点（#1587）",
  })
  @IsOptional()
  @IsNumber({}, { message: "进门站位 x 必须是数字" })
  landX?: number;

  @ApiPropertyOptional({ description: "进门站位世界坐标 y（不传 = 服务端按门位置给默认值）" })
  @IsOptional()
  @IsNumber({}, { message: "进门站位 y 必须是数字" })
  landY?: number;
}

/** 编辑地图上的一处传送点（部分更新；换模板与挪位置是同一次动作） */
export class UpdateMapTeleportDto {
  @ApiPropertyOptional({ description: "引用的传送点模板 id（不传则不改）" })
  @IsOptional()
  @IsInt({ message: "传送点模板必须是整数 id" })
  @Min(1, { message: "传送点模板 id 必须大于 0" })
  teleportId?: number;

  @ApiPropertyOptional({ description: "显示名（不传则不改）", maxLength: TELEPORT_LABEL_MAX })
  @IsOptional()
  @IsString({ message: "显示名必须是字符串" })
  @MaxLength(TELEPORT_LABEL_MAX, { message: `显示名最长 ${TELEPORT_LABEL_MAX} 个字` })
  label?: string;

  @ApiPropertyOptional({ description: "传送点世界坐标 x（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "坐标 x 必须是数字" })
  x?: number;

  @ApiPropertyOptional({ description: "传送点世界坐标 y（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "坐标 y 必须是数字" })
  y?: number;

  @ApiPropertyOptional({ description: "目标图的 mapId（不传则不改）" })
  @IsOptional()
  @IsString({ message: "目标图必须是字符串" })
  @MinLength(1, { message: "目标图不能为空" })
  @MaxLength(64, { message: "目标图最长 64 个字符" })
  toMapId?: string;

  @ApiPropertyOptional({ description: "进门站位世界坐标 x（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "进门站位 x 必须是数字" })
  landX?: number;

  @ApiPropertyOptional({ description: "进门站位世界坐标 y（不传则不改）" })
  @IsOptional()
  @IsNumber({}, { message: "进门站位 y 必须是数字" })
  landY?: number;
}

/** 删除地图上的一处传送点 */
export class RemoveMapTeleportResultDto {
  @ApiProperty({ description: "被删除的放置 id" })
  id: number;

  @ApiProperty({ description: "实际删除的行数（正常为 1；0 说明刚被别人删掉了）" })
  removed: number;
}

//#endregion
