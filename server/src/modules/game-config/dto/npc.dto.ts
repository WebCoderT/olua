import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { NpcRow } from "../../../database/rows";

/**
 * NPC 点击功能取值（#1454 起从「三页入口绑定」扩成「点击动作」）
 *
 * 空串 = 不配功能 → 客户端弹默认对话框；其余每个值对应客户端一个现成弹窗，
 * 点击该 NPC 只开那个窗、不再叠默认对话条（`talk` 型任务进度照旧上报）。
 *
 * **不互斥**（#1454）：同一功能可以挂在多个 NPC 上（东西南北各一个传送官是常态），
 * 写时不再清别的 NPC 的同名绑定。
 *
 * 权威映射在 `client/assets/configs/npcClicks.ts`（那边引 UI 链，进不了这里）；
 * 两端各有 `Record<NonNullable<Npc["feature"]>, ...>` 的类型守点 —— 这里加值后
 * `gen:api` 一跑，客户端 handler 表与管理端文案表漏补就编译不过。
 *
 * `warehouse`（仓库）：#1410 起进 feature 表 —— 仓库是固有行为（没有可配的参数），
 * 仓库管理员（出厂 9100）绑 `warehouse`，点击开仓库弹窗（再点一次 = 关闭）。
 *
 * `rebirth`（转生）：#1787 起进 feature 表 —— 转生原来只挂在角色信息弹窗的「转生」按钮上，
 * 玩家找不到入口。绑了它之后点 NPC 直接开转生弹窗（左侧各转 / 中间当前状态 / 右侧倍率与门槛），
 * 里面的「转生」按钮才弹确认框。
 */
export const NPC_FEATURES = [
  "",
  "teleport",
  "mall",
  "mail",
  "bag",
  "worldmap",
  "achievement",
  "leaderboard",
  "quest",
  "title",
  "soul",
  "rank",
  "rebirth",
  "party",
  "social",
  "settings",
  "fashion",
  "titleWardrobe",
  "soulWardrobe",
  "attr",
  "skill",
  "announcement",
  "autoRecycle",
  "autoUse",
  "warehouse",
  "openDungeon",
] as const;

/**
 * 管理端看到的一条 NPC 数据（#258 / #603 第七域）
 *
 * #603 起**客户端不再存 NPC 的任何显示数据**：名称、素材目录、缩放、偏移都在这一张表里，
 * 进游戏由 `GET /game-config` 的 `npcs` 段下发，客户端据此建节点。走快照而不是走管理端接口 ——
 * 玩家侧不该需要 `gameConfig:read` 权限。
 */
export class NpcDto {
  @ApiProperty({ description: "NPC id（UUID，服务端生成）" })
  id: string;

  @ApiProperty({ description: "名称（后台可改）" })
  label: string;

  @ApiProperty({ description: "对话文案（客户端暂无对话数据形态，seed 为空串；消费等 #248/#249）" })
  dialog: string;

  @ApiProperty({ description: "素材目录（resources 相对路径，图集动画；列表缩略图取首帧）" })
  src: string;

  @ApiProperty({ description: "精灵横向缩放（1 = 原尺寸）" })
  scaleX: number;

  @ApiProperty({ description: "精灵纵向缩放（1 = 原尺寸）" })
  scaleY: number;

  @ApiProperty({ description: "精灵横向偏移（像素，0 = 不偏移）" })
  posX: number;

  @ApiProperty({ description: "精灵纵向偏移（像素，0 = 不偏移）" })
  posY: number;

  @ApiProperty({
    description: "点击功能（#1454：'' = 默认对话；其余取值见 NPC_FEATURES，同一功能可挂多个 NPC）",
    enum: NPC_FEATURES,
  })
  feature: string;

  @ApiProperty({ description: "点击功能为 openDungeon 时关联的副本定义 id（其余功能为空串）" })
  dungeonId: string;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: NpcRow): NpcDto {
    const dto = new NpcDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.dialog = row.dialog;
    dto.src = row.src;
    dto.scaleX = row.scale_x;
    dto.scaleY = row.scale_y;
    dto.posX = row.pos_x;
    dto.posY = row.pos_y;
    dto.feature = row.feature;
    dto.dungeonId = row.dungeon_id ?? "";
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** NPC 列表查询入参 */
export class NpcQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id 与名称" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** NPC 分页结果 */
export class NpcPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的 NPC 数据", type: [NpcDto] })
  list: NpcDto[];
}

/** 缩放取值范围：0.1~10 倍（0 会让节点整个消失，负数是镜像 —— 都不给） */
const MIN_SCALE = 0.1;
const MAX_SCALE = 10;
/** 偏移取值范围（像素）：±4000 足够把精灵推到节点任一侧，再大必然是手滑 */
const MAX_OFFSET = 4000;

/**
 * 新建 NPC 入参
 *
 * 只有身份与外观必填项；id 由服务端生成 UUID（不用手填）；对话 / 入口功能绑定留空，建完走 PATCH 补。
 */
export class CreateNpcDto {
  @ApiProperty({ description: "名称", maxLength: 50 })
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  label: string;

  @ApiPropertyOptional({ description: "对话文案（缺省空串）", maxLength: 2000 })
  @IsOptional()
  @IsString({ message: "对话文案必须是字符串" })
  @MaxLength(2000, { message: "对话文案不能超过 2000 字" })
  dialog?: string;

  @ApiPropertyOptional({ description: "素材目录（resources 相对路径；缺省空串 = 不显示）" })
  @IsOptional()
  @IsString({ message: "素材目录必须是字符串" })
  @MaxLength(200, { message: "素材目录不能超过 200 字" })
  src?: string;

  @ApiPropertyOptional({ description: `横向缩放（${MIN_SCALE}~${MAX_SCALE}，缺省 1）` })
  @IsOptional()
  @IsNumber({}, { message: "横向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `横向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `横向缩放不能大于 ${MAX_SCALE}` })
  scaleX?: number;

  @ApiPropertyOptional({ description: `纵向缩放（${MIN_SCALE}~${MAX_SCALE}，缺省 1）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `纵向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `纵向缩放不能大于 ${MAX_SCALE}` })
  scaleY?: number;

  @ApiPropertyOptional({ description: `横向偏移（像素，±${MAX_OFFSET}，缺省 0）` })
  @IsOptional()
  @IsNumber({}, { message: "横向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `横向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `横向偏移不能大于 ${MAX_OFFSET}` })
  posX?: number;

  @ApiPropertyOptional({ description: `纵向偏移（像素，±${MAX_OFFSET}，缺省 0）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `纵向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `纵向偏移不能大于 ${MAX_OFFSET}` })
  posY?: number;

  @ApiPropertyOptional({
    description: "点击功能（#1454，缺省空串 = 默认对话；取值与编辑接口同一套）",
    enum: NPC_FEATURES,
  })
  @IsOptional()
  @IsIn(NPC_FEATURES as unknown as string[], {
    message: "点击功能取值不在可选范围内（空串 = 默认对话）",
  })
  feature?: string;

  @ApiPropertyOptional({ description: "openDungeon 要打开的副本定义 id（feature = openDungeon 时必填且须存在）", maxLength: 64 })
  @IsOptional()
  @IsString({ message: "副本 id 必须是字符串" })
  @MaxLength(64, { message: "副本 id 不能超过 64 字" })
  dungeonId?: string;
}

/**
 * 编辑 NPC 数据入参（**部分更新**）
 *
 * #1379 起支持手动新建 / 删除；删除有引用检查（地图点位 / 任务），不连带清引用。
 *
 * #603 第七域起外观（src / scale / position）也归这里：运营改完下次进游戏生效
 * （快照整表重建客户端 `npcs`）。要「还原成原尺寸」就传 1 / 0，不需要删列。
 */
export class UpdateNpcDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: 50 })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  label?: string;

  @ApiPropertyOptional({ description: "对话文案（不传则不改；空串 = 清空）", maxLength: 2000 })
  @IsOptional()
  @IsString({ message: "对话文案必须是字符串" })
  @MaxLength(2000, { message: "对话文案不能超过 2000 字" })
  dialog?: string;

  @ApiPropertyOptional({ description: "素材目录（resources 相对路径；不传则不改；空串 = 该 NPC 不显示）" })
  @IsOptional()
  @IsString({ message: "素材目录必须是字符串" })
  @MaxLength(200, { message: "素材目录不能超过 200 字" })
  src?: string;

  @ApiPropertyOptional({ description: `横向缩放（${MIN_SCALE}~${MAX_SCALE}，不传则不改；1 = 原尺寸）` })
  @IsOptional()
  @IsNumber({}, { message: "横向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `横向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `横向缩放不能大于 ${MAX_SCALE}` })
  scaleX?: number;

  @ApiPropertyOptional({ description: `纵向缩放（${MIN_SCALE}~${MAX_SCALE}，不传则不改；1 = 原尺寸）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向缩放必须是数字" })
  @Min(MIN_SCALE, { message: `纵向缩放不能小于 ${MIN_SCALE}` })
  @Max(MAX_SCALE, { message: `纵向缩放不能大于 ${MAX_SCALE}` })
  scaleY?: number;

  @ApiPropertyOptional({ description: `横向偏移（像素，±${MAX_OFFSET}，不传则不改；0 = 不偏移）` })
  @IsOptional()
  @IsNumber({}, { message: "横向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `横向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `横向偏移不能大于 ${MAX_OFFSET}` })
  posX?: number;

  @ApiPropertyOptional({ description: `纵向偏移（像素，±${MAX_OFFSET}，不传则不改；0 = 不偏移）` })
  @IsOptional()
  @IsNumber({}, { message: "纵向偏移必须是数字" })
  @Min(-MAX_OFFSET, { message: `纵向偏移不能小于 -${MAX_OFFSET}` })
  @Max(MAX_OFFSET, { message: `纵向偏移不能大于 ${MAX_OFFSET}` })
  posY?: number;

  @ApiPropertyOptional({
    description:
      "点击功能（不传则不改；空串 = 不配功能，玩家点击弹默认对话）。" +
      "同一功能可挂在多个 NPC 上 —— #1454 起不互斥，不再自动清别的 NPC 的同名绑定。",
    enum: NPC_FEATURES,
  })
  @IsOptional()
  @IsIn(NPC_FEATURES as unknown as string[], {
    message: "点击功能取值不在可选范围内（空串 = 默认对话）",
  })
  feature?: string;

  @ApiPropertyOptional({ description: "openDungeon 要打开的副本定义 id（feature = openDungeon 时必填且须存在）", maxLength: 64 })
  @IsOptional()
  @IsString({ message: "副本 id 必须是字符串" })
  @MaxLength(64, { message: "副本 id 不能超过 64 字" })
  dungeonId?: string;
}
