import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDefined, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested } from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { MonsterDropRow, MonsterRow } from "../../../database/rows";
import type { MonsterPresentationRow } from "../../../database/rows";
import { MonsterDropSummaryDto } from "./drop.dto";

/** 怪物定位取值清单（configs/monster 的 tier：normal / elite / boss；**手写结构常量**，与客户端枚举逐值一致） */
export const MONSTER_TIER_KEYS = ["normal", "elite", "boss"];

/** 等级上下限（防御性校验，与装备同一量级；正常配置远够不着上限） */
export const MONSTER_LEVEL_MIN = 1;
export const MONSTER_LEVEL_MAX = 1000;

/** 生命上限的防御性校验上限 */
export const MONSTER_MAX_HP_MAX = 2_000_000_000;

/** 检测范围的防御性上限（像素；出厂值在 150~320 之间，留足放大余地） */
export const MONSTER_DETECT_RANGE_MAX = 5000;

/**
 * 移动速度的防御性上限（**像素 / 秒**，服务端 AI `stepToward` 直接按此速度模拟）
 *
 * 注意与玩家速度不同尺：玩家走 Box2D 刚体物理单位（`ROLE_WALK_SPEED = 2` ≈ 64 px/s、
 * `ROLE_RUN_SPEED = 4` ≈ 128 px/s，PTM_RATIO = 32），怪物这里没有物理放大。
 * 出厂 80：落在玩家步行与跑步之间 —— 走着不跑会被追上，跑起来能脱身。
 */
export const MONSTER_MOVE_SPEED_MAX = 100;

/** 动作速度覆盖的倍率区间（1 = 原速；0.1 / 10 已经远超肉眼可辨的两端） */
export const MONSTER_SPEED_RATE_MIN = 0.1;
export const MONSTER_SPEED_RATE_MAX = 10;

/**
 * 新建怪物的行为参数默认值（#1522）
 *
 * 取的是出厂怪的中位口径：移动速度 80（DTO 注释：落在玩家步行 64 / 跑步 128 px/s 之间）、
 * 检测范围 150（出厂主动怪的最小档）。建完在编辑弹窗里按这只怪的玩法调。
 */
export const MONSTER_DEFAULT_MOVE_SPEED = 80;
export const MONSTER_DEFAULT_DETECT_RANGE = 150;

/**
 * 素材目录名的长度上限（`monster/out/<目录>` 的最后一段，#1542）
 *
 * 只是防御性上限（64 已远超美术命名习惯）。`/`、`\` 这类路径分隔符在 DTO 层就挡掉，
 * 真正的把关是 service 里「必须逐字命中扫盘清单」—— 清单是从磁盘现扫出来的一级目录名，
 * 命中不了就 400，所以路径穿越（`../` / 绝对路径）在两道防线上都过不去。
 */
export const MONSTER_RESOURCE_DIR_MAX = 64;

/** 可选中节点尺寸 / 8 向偏移的防御性上限（像素） */
export const MONSTER_SELECT_SIZE_MAX = 2000;
export const MONSTER_OFFSET_LIMIT = 2000;

/** 动画缩放区间（与人物外观同口径；0.1 / 10 已远超肉眼可辨两端） */
export const MONSTER_SCALE_MIN = 0.1;
export const MONSTER_SCALE_MAX = 10;

/** 怪物 8 向偏移固定长度（与人物外观 / 装备 outPositions 同口径） */
export const MONSTER_DIRECTIONS = 8;

/** 素材目录 / 图标名只填名字，不带路径分隔符（是否真实存在由 service 对照清单校验） */
const RESOURCE_NAME_PATTERN = /^[^/\\]+$/;

/**
 * 允许覆盖速度的动作键（唯一权威 `common/constants/monster-actions.ts`）
 *
 * 与客户端 `monsterActionSpecs` 里有帧的五个动作逐字一致（stand / walk / attack / injured / die）。
 * 角色动作（attack_crit 等）在怪物素材里没有帧、播放时回退待机 —— 填了也不会播，
 * 所以写进来直接 400，而不是存进库装作生效。
 */
import { MONSTER_ACTION_KEYS } from "../../../common/constants/monster-actions";
export { MONSTER_ACTION_KEYS };

/** 闭区间属性段（区间值非负整数在这里挡；「min ≤ max」是跨字段约束，由 service 校验）。
 * **必须声明在使用它的 MonsterAttributesDto 之前** —— emitDecoratorMetadata 会在装饰器里
 * 引用这个类，声明顺序倒了运行时就是 TDZ（Cannot access before initialization）。 */
export class AttributeRange {
  @ApiProperty({ description: "下限（含）" })
  @IsInt({ message: "属性下限必须是整数" })
  @Min(0, { message: "属性下限不能为负" })
  min: number;
  @ApiProperty({ description: "上限（含）" })
  @IsInt({ message: "属性上限必须是整数" })
  @Min(0, { message: "属性上限不能为负" })
  max: number;
}

/** 怪物的六项攻防区间（与 ConfigAttributesDto 同构但**没有 maxHp / hpRecover** —— maxHp 是独立列，怪物没有回复属性）。
 * 每项都要 @ValidateNested + @Type：whitelist 只认**校验装饰器**，只挂 @ApiProperty 的键会被 ValidationPipe 整个剥掉。 */
export class MonsterAttributesDto {
  @ApiProperty({ description: "物理攻击区间", type: AttributeRange })
  @ValidateNested()
  @Type(() => AttributeRange)
  physicalAttack: AttributeRange;
  @ApiProperty({ description: "魔法攻击区间", type: AttributeRange })
  @ValidateNested()
  @Type(() => AttributeRange)
  magicAttack: AttributeRange;
  @ApiProperty({ description: "道术攻击区间", type: AttributeRange })
  @ValidateNested()
  @Type(() => AttributeRange)
  taoistAttack: AttributeRange;
  @ApiProperty({ description: "物理防御区间", type: AttributeRange })
  @ValidateNested()
  @Type(() => AttributeRange)
  physicalDefense: AttributeRange;
  @ApiProperty({ description: "魔法防御区间", type: AttributeRange })
  @ValidateNested()
  @Type(() => AttributeRange)
  magicDefense: AttributeRange;
  @ApiProperty({ description: "道术防御区间", type: AttributeRange })
  @ValidateNested()
  @Type(() => AttributeRange)
  taoistDefense: AttributeRange;
}

/** 怪物行 → 六项区间（行里是拍平的 *_min/*_max 列） */
export function monsterAttributesFromRow(row: MonsterRow): MonsterAttributesDto {
  const dto = new MonsterAttributesDto();
  const range = (min: number, max: number): AttributeRange => ({ min, max });
  dto.physicalAttack = range(row.physical_attack_min, row.physical_attack_max);
  dto.magicAttack = range(row.magic_attack_min, row.magic_attack_max);
  dto.taoistAttack = range(row.taoist_attack_min, row.taoist_attack_max);
  dto.physicalDefense = range(row.physical_defense_min, row.physical_defense_max);
  dto.magicDefense = range(row.magic_defense_min, row.magic_defense_max);
  dto.taoistDefense = range(row.taoist_defense_min, row.taoist_defense_max);
  return dto;
}

/** 外观摆放偏移（二维；y 向上为正，与地图世界坐标同口径） */
export class OutOffsetDto {
  @ApiProperty({ description: "x（向右为正）" })
  x: number;
  @ApiProperty({ description: "y（向上为正）" })
  y: number;
}

/** 8 向动画偏移单点（顺序同客户端 configs/animation.directions） */
export class MonsterPointDto {
  @ApiProperty({ description: "x（向右为正）", minimum: -MONSTER_OFFSET_LIMIT, maximum: MONSTER_OFFSET_LIMIT })
  @IsNumber({}, { message: "x 必须是数字" })
  @Min(-MONSTER_OFFSET_LIMIT)
  @Max(MONSTER_OFFSET_LIMIT)
  x: number;

  @ApiProperty({ description: "y（向上为正）", minimum: -MONSTER_OFFSET_LIMIT, maximum: MONSTER_OFFSET_LIMIT })
  @IsNumber({}, { message: "y 必须是数字" })
  @Min(-MONSTER_OFFSET_LIMIT)
  @Max(MONSTER_OFFSET_LIMIT)
  y: number;
}

/** 可见身体尺寸（像素；碰撞盒 / 点击选中 / 头顶血条位置都由它决定） */
export class ContentSizeDto {
  @ApiProperty({ description: "宽（像素）", minimum: 0, maximum: MONSTER_SELECT_SIZE_MAX })
  @IsNumber({}, { message: "尺寸必须是数字" })
  @Min(0)
  @Max(MONSTER_SELECT_SIZE_MAX)
  width: number;
  @ApiProperty({ description: "高（像素）", minimum: 0, maximum: MONSTER_SELECT_SIZE_MAX })
  @IsNumber({}, { message: "尺寸必须是数字" })
  @Min(0)
  @Max(MONSTER_SELECT_SIZE_MAX)
  height: number;
}

/**
 * 怪物资源与表现（#588：随快照下发，客户端不再持有怪物数据文件）
 *
 * 来源是 `monster_presentation` 表（几何由服务端在提交素材目录时解析图集基准帧算出，#1556）——
 * `icon` / `out` / 偏移 / 身体尺寸是**素材事实**（运营选目录，服务端量尺寸，都不手填）；
 * `moveSpeed` / `aggressive` / `detectRange` / `speedRate` 是**运营旋钮**，
 * PATCH /admin/monsters/:id 的 `presentation` 段可写。
 * 数值在 `MonsterDto`（monsters 表），两段在客户端运行时合体成一只怪。
 *
 * **声明位置必须在 `AdminMonsterDto` 之前**：`@ApiProperty({ type: MonsterPresentationDto })`
 * 装饰器执行期就要求值，声明倒了运行时就是 TDZ（Cannot access before initialization）。
 */
export class MonsterPresentationDto {
  @ApiProperty({ description: "怪物 key（与 MonsterDto.id 一一对应）" })
  id: string;
  @ApiProperty({ description: "图标路径（`monster/icon/<图标名>` 单图；图标名由管理端选素材时定）" })
  icon: string;
  @ApiProperty({ description: "外观图集目录（`monster/out/<目录名>`，帧动画按动作约定拼；目录名不必等于 key，#1542）" })
  out: string;
  @ApiProperty({ description: "外观节点摆放偏移（把可见身体中心对准节点原点）", type: OutOffsetDto })
  outOffset: OutOffsetDto;
  @ApiProperty({ description: "可见身体尺寸（碰撞盒 / 点击选中 / 头顶血条位置都由它决定）", type: ContentSizeDto })
  contentSize: ContentSizeDto;
  @ApiProperty({ description: "可选中节点尺寸（prefab 根节点，动画 / 头部都挂在它内部）", type: ContentSizeDto })
  selectSize: ContentSizeDto;
  @ApiProperty({ description: "每方向独立的选中尺寸（定长 8 项，顺序 up → left_up；老数据回落到 selectSize）", type: [ContentSizeDto] })
  selectSizes: ContentSizeDto[];
  @ApiProperty({ description: "动画横/纵缩放（与人物外观同口径）" })
  scaleX: number;
  @ApiProperty({ description: "动画纵缩放（与人物外观同口径）" })
  scaleY: number;
  @ApiProperty({ description: "8 向动画偏移（顺序 up → left_up）", type: [MonsterPointDto] })
  positions: MonsterPointDto[];
  @ApiProperty({ description: "移动速度（刚体线速度单位）" })
  moveSpeed: number;
  @ApiProperty({ description: "是否主动攻击玩家（服务端权威 AI 读它决定要不要扑人；关掉后只游走、被打才记恨）" })
  @IsBoolean()
  aggressive: boolean;
  @ApiProperty({ description: "检测范围（像素半径）：主动怪在这个距离内发现玩家" })
  detectRange: number;
  @ApiProperty({
    description: "动作速度覆盖（只写要改的动作，值 = 每帧秒数；缺省走全局怪物默认动作速度 `speed_settings.monsterSpeedRate`）",
    nullable: true,
    additionalProperties: { type: "number" },
  })
  speedRate?: Record<string, number>;

  /**
   * `monster_presentation` 的一行 → DTO
   *
   * 表里是扁平列（`out_offset_x` / `content_width`）与 0-1 整数（`aggressive`），
   * 快照要的是嵌套对象与布尔 —— 转换只在这里做一次。
   */
  static from(row: MonsterPresentationRow): MonsterPresentationDto {
    const dto = new MonsterPresentationDto();
    dto.id = row.id;
    dto.icon = row.icon;
    dto.out = row.out;
    dto.outOffset = { x: Number(row.out_offset_x) || 0, y: Number(row.out_offset_y) || 0 };
    dto.contentSize = { width: Number(row.content_width) || 0, height: Number(row.content_height) || 0 };
    dto.selectSize = { width: Number(row.select_width) || 0, height: Number(row.select_height) || 0 };
    dto.selectSizes = parseSelectSizes(row.select_sizes, dto.selectSize);
    dto.scaleX = Number(row.scale_x) || 1;
    dto.scaleY = Number(row.scale_y) || 1;
    dto.positions = parseMonsterPositions(row.positions);
    dto.moveSpeed = Number(row.move_speed) || 0;
    dto.aggressive = Number(row.aggressive) === 1;
    dto.detectRange = Number(row.detect_range) || 0;
    dto.speedRate = parseSpeedRate(row.speed_rate);
    return dto;
  }
}

/** `speed_rate` 列（JSON：动作名 → 每帧秒数）；空对象表示全用全局默认（`speed_settings.monsterSpeedRate`） */
function parseSpeedRate(text: string | undefined): Record<string, number> | undefined {
  if (!text) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const numeric = Number(value);
      if (Number.isFinite(numeric)) out[key] = numeric;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

/** 落库的 8 向偏移 JSON → 定长 8 项，缺项按 0（与装备 outPositions 同口径） */
export function parseMonsterPositions(text: string | undefined): MonsterPointDto[] {
  let parsed: unknown = [];
  try { parsed = text ? JSON.parse(text) : []; } catch { parsed = []; }
  const list = Array.isArray(parsed) ? parsed : [];
  return Array.from({ length: MONSTER_DIRECTIONS }, (_, index) => {
    const item = list[index] as { x?: unknown; y?: unknown } | undefined;
    const x = Number(item?.x);
    const y = Number(item?.y);
    return { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 };
  });
}

/** 8 向偏移 → 落库 JSON（定长 8 项） */
export function serializeMonsterPositions(points: MonsterPointDto[]): string {
  return JSON.stringify(parseMonsterPositions(JSON.stringify(points)));
}

/** 8 向偏移全 0 的落库值 */
export function zeroMonsterPositions(): string {
  return JSON.stringify(Array.from({ length: MONSTER_DIRECTIONS }, () => ({ x: 0, y: 0 })));
}

/**
 * 落库的每向选中尺寸 JSON → 定长 8 项。
 * 空数组 / 缺项 / 非数字 → 用 fallback（单一 selectSize）填满，兼容老数据（没配过每向尺寸）。
 */
export function parseSelectSizes(text: string | undefined, fallback: ContentSizeDto): ContentSizeDto[] {
  let parsed: unknown = [];
  try { parsed = text ? JSON.parse(text) : []; } catch { parsed = []; }
  const list = Array.isArray(parsed) ? parsed : [];
  return Array.from({ length: MONSTER_DIRECTIONS }, (_, index) => {
    const item = list[index] as { width?: unknown; height?: unknown } | undefined;
    const width = Number(item?.width);
    const height = Number(item?.height);
    return {
      width: Number.isFinite(width) ? width : fallback.width,
      height: Number.isFinite(height) ? height : fallback.height,
    };
  });
}

/** 每向选中尺寸 → 落库 JSON（定长 8 项） */
export function serializeSelectSizes(sizes: ContentSizeDto[]): string {
  const filled = Array.from({ length: MONSTER_DIRECTIONS }, (_, index) => {
    const item = sizes[index];
    return { width: Number(item?.width) || 0, height: Number(item?.height) || 0 };
  });
  return JSON.stringify(filled);
}

/** 一条怪物基础数据（玩家侧快照下发这一个） */
export class MonsterDto {
  @ApiProperty({ description: "怪物 key（configs/monster 的关联键，如 \"1\"）" })
  id: string;

  @ApiProperty({ description: "名称（头顶名牌，后台可改）" })
  label: string;

  @ApiProperty({
    description: "定位（normal / elite / boss）。改它**不会**重算已展开的血量 / 攻防，但会改变 BOSS 判定（击杀 BOSS 才发的邮件）",
  })
  tier: string;

  @ApiProperty({ description: "等级（显示用元数据；战斗数值以 maxHp / 六项区间为准）" })
  level: number;

  @ApiProperty({ description: "最大生命" })
  maxHp: number;

  @ApiProperty({ description: "六项攻防区间（0 ≤ min ≤ max）", type: MonsterAttributesDto })
  attributes: MonsterAttributesDto;

  @ApiProperty({
    description:
      "训练假人（伤害测试桩）：true = 无限血 / 不还手 / 不位移 / 防御按 0 结算 / 不产出奖励。" +
      "只改变服务端规则，刷怪区与外观照常配置",
  })
  trainingDummy: boolean;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: MonsterRow): MonsterDto {
    const dto = new MonsterDto();
    dto.id = row.id;
    dto.label = row.label;
    dto.tier = row.tier;
    dto.level = row.level;
    dto.maxHp = row.max_hp;
    dto.attributes = monsterAttributesFromRow(row);
    dto.trainingDummy = Number(row.training_dummy) === 1;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/**
 * 管理端怪物行（= 基础数据 + 掉落摘要 + 表现参数）
 *
 * 后两段**只在管理端**：玩家侧快照（`GET /game-config`）仍下发 `MonsterDto` ——
 * 客户端不参与掉落结算，多给它一份配置只会造成「客户端也有权威」的错觉；
 * 表现参数走快照的 `monsterPresentations` 段（同一个 DTO，另一条路）。
 */
export class AdminMonsterDto extends MonsterDto {
  @ApiProperty({ description: "掉落摘要（与怪物一一对应；null 表示这一行还没 seed 出来）", nullable: true, type: MonsterDropSummaryDto })
  drop: MonsterDropSummaryDto | null;

  @ApiProperty({
    description: "资源与行为参数（几何只读、行为可改；null 表示这行表现数据还没生成）",
    nullable: true,
    type: MonsterPresentationDto,
  })
  presentation: MonsterPresentationDto | null;

  /**
   * 基础数据 + 掉落行 + 表现行 → 管理端行
   *
   * 两段都可能缺（掉落没 seed / 表现没生成）—— 缺了就是 null，页面按「未生成」展示。
   * 不要在这里补默认值：管理端数据只有一个来源（库表 / 快照），兜底会掩盖数据缺失。
   */
  static withDrop(
    base: MonsterDto,
    row: MonsterDropRow | undefined,
    presentation: MonsterPresentationRow | undefined,
  ): AdminMonsterDto {
    const dto = Object.assign(new AdminMonsterDto(), base);
    dto.drop = row ? MonsterDropSummaryDto.from(row) : null;
    dto.presentation = presentation ? MonsterPresentationDto.from(presentation) : null;
    return dto;
  }
}

/** 怪物列表查询入参 */
export class MonsterQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: "关键字：模糊匹配 id 与名称" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({
    description: "按定位筛（取值：" + MONSTER_TIER_KEYS.join(" / ") + "；不落 schema 以免枚举键进两端生成物）",
  })
  @IsOptional()
  @IsString({ message: "定位必须是字符串" })
  @IsIn(MONSTER_TIER_KEYS, { message: "定位取值不合法" })
  tier?: string;
}

/** 怪物分页结果（管理端列表带掉落摘要与表现参数） */
export class MonsterPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的怪物基础数据（含掉落摘要与表现参数）", type: [AdminMonsterDto] })
  list: AdminMonsterDto[];
}

/**
 * 怪物表现参数（`monster_presentation` 的可写部分）
 *
 * 这一组决定「这只怪怎么动、会不会主动扑人」。读它的是两处、同一张表：
 * 服务端权威 AI（`MonsterAiService.refreshSkillCache`，1 秒 TTL —— 保存后最多 1 秒生效）
 * 与客户端表现（快照 `monsterPresentations` 段 —— **要重进地图才拿到新值**）。
 *
 * **这里能改两类东西**（#1542）：
 * - **行为**：aggressive / detectRange / moveSpeed / speedRate；
 * - **素材目录**：`resourceDir`（`monster/out/<目录>`）与 `icon`（`monster/icon/<名>`）。
 *   目录名**不必等于 key** —— 从 `GET /admin/monsters/resources` 的扫盘清单里选。
 *
 * **几何跟着目录走**（#1556）：提交 `resourceDir` 时服务端解析该目录的 `stand/stand.plist`
 * 基准帧，把偏移与身体尺寸一起算好写好 —— 运营不需要填、也不需要另跑脚本。
 * 目录没变而想重量（素材返工）时，把同一个 `resourceDir` 再提交一次即可。
 *
 * **对齐也跟着目录走**（#2400）：`selectSize` / `selectSizes` / `scaleX` / `scaleY` / `positions`
 * 是模型目录的属性，不同名称的怪可以共用同一个 `out`；保存时服务端会把同目录全部怪一起更新，
 * 新建 / 换目录时继承目标目录已有的对齐。
 */
export class UpdateMonsterPresentationDto {
  @ApiPropertyOptional({ description: "是否主动攻击玩家（不传则不改）" })
  @IsOptional()
  @IsBoolean({ message: "是否主动攻击必须是布尔值" })
  aggressive?: boolean;

  @ApiPropertyOptional({
    description: "检测范围（像素半径；主动怪在这个距离内发现玩家）。不传则不改",
    minimum: 0,
    maximum: MONSTER_DETECT_RANGE_MAX,
  })
  @IsOptional()
  @IsInt({ message: "检测范围必须是整数" })
  @Min(0, { message: "检测范围不能为负" })
  @Max(MONSTER_DETECT_RANGE_MAX, { message: "检测范围超出防御性上限" })
  detectRange?: number;

  @ApiPropertyOptional({
    description: "移动速度（像素/秒；出厂 80，落在玩家步行约 64 / 跑步约 128 px/s 之间）。不传则不改",
    minimum: 0,
    maximum: MONSTER_MOVE_SPEED_MAX,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "移动速度必须是数字（最多两位小数）" })
  @Min(0, { message: "移动速度不能为负" })
  @Max(MONSTER_MOVE_SPEED_MAX, { message: "移动速度超出防御性上限" })
  moveSpeed?: number;

  @ApiPropertyOptional({
    description:
      "动作速度覆盖（动作键 → 每帧秒数）。**传 `{}` = 清空回全局默认（管理端「动作速度」页的怪物默认倍率），不传 = 不改**；" +
      `动作键只认 ${MONSTER_ACTION_KEYS.join(" / ")}（其余动作没有帧）`,
    additionalProperties: { type: "number" },
  })
  @IsOptional()
  @IsObject({ message: "动作速度覆盖必须是对象" })
  speedRate?: Record<string, number>;

  @ApiPropertyOptional({
    description:
      "外观素材目录名（`monster/out/<目录>` 的最后一段，从 `GET /admin/monsters/resources` 的 outDirs 里选）。" +
      "**目录名不必等于 key**；提交时服务端会解析该目录 `stand` 图集的基准帧，把几何四列一起量好写好（#1556）。" +
      "把同一个目录再提交一次 = 素材返工后重量几何。不传则不改",
    maxLength: MONSTER_RESOURCE_DIR_MAX,
  })
  @IsOptional()
  @IsString({ message: "素材目录必须是字符串" })
  @Length(1, MONSTER_RESOURCE_DIR_MAX, { message: `素材目录名不能超过 ${MONSTER_RESOURCE_DIR_MAX} 个字符` })
  @Matches(RESOURCE_NAME_PATTERN, { message: "素材目录只填目录名，不要带路径分隔符" })
  resourceDir?: string;

  @ApiPropertyOptional({
    description:
      "图标名（`monster/icon/<名>` 单图去扩展名，从清单 icons 里选）。不传 = 跟随 `resourceDir` 同名图标；" +
      "只传它不改目录时，几何不受影响",
    maxLength: MONSTER_RESOURCE_DIR_MAX,
  })
  @IsOptional()
  @IsString({ message: "图标必须是字符串" })
  @Length(1, MONSTER_RESOURCE_DIR_MAX, { message: `图标名不能超过 ${MONSTER_RESOURCE_DIR_MAX} 个字符` })
  @Matches(RESOURCE_NAME_PATTERN, { message: "图标只填名字，不要带路径分隔符" })
  icon?: string;

  @ApiPropertyOptional({ description: "可选中节点尺寸（不传则不改）", type: ContentSizeDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ContentSizeDto)
  selectSize?: ContentSizeDto;

  @ApiPropertyOptional({
    description: "每方向独立的选中尺寸（整份替换，必须正好 8 项，顺序 up → left_up）",
    type: [ContentSizeDto],
  })
  @IsOptional()
  @IsArray({ message: "每向选中尺寸必须是数组" })
  @ArrayMinSize(MONSTER_DIRECTIONS, { message: `每向选中尺寸必须正好 ${MONSTER_DIRECTIONS} 项` })
  @ArrayMaxSize(MONSTER_DIRECTIONS, { message: `每向选中尺寸必须正好 ${MONSTER_DIRECTIONS} 项` })
  @ValidateNested({ each: true })
  @Type(() => ContentSizeDto)
  selectSizes?: ContentSizeDto[];

  @ApiPropertyOptional({ description: "动画横向缩放（不传则不改）", minimum: MONSTER_SCALE_MIN, maximum: MONSTER_SCALE_MAX })
  @IsOptional()
  @IsNumber({}, { message: "缩放必须是数字" })
  @Min(MONSTER_SCALE_MIN)
  @Max(MONSTER_SCALE_MAX)
  scaleX?: number;

  @ApiPropertyOptional({ description: "动画纵向缩放（不传则不改）", minimum: MONSTER_SCALE_MIN, maximum: MONSTER_SCALE_MAX })
  @IsOptional()
  @IsNumber({}, { message: "缩放必须是数字" })
  @Min(MONSTER_SCALE_MIN)
  @Max(MONSTER_SCALE_MAX)
  scaleY?: number;

  @ApiPropertyOptional({
    description: "8 向动画偏移（整份替换，必须正好 8 项，顺序 up → left_up）",
    type: [MonsterPointDto],
  })
  @IsOptional()
  @IsArray({ message: "8 向偏移必须是数组" })
  @ArrayMinSize(MONSTER_DIRECTIONS, { message: `8 向偏移必须正好 ${MONSTER_DIRECTIONS} 项` })
  @ArrayMaxSize(MONSTER_DIRECTIONS, { message: `8 向偏移必须正好 ${MONSTER_DIRECTIONS} 项` })
  @ValidateNested({ each: true })
  @Type(() => MonsterPointDto)
  positions?: MonsterPointDto[];
}

/**
 * 新建怪物入参（#1522 / #1542）
 *
 * **没有 `id`**：key 由服务端续号分配（当前最大数字 key + 1）—— 怪物 key 会被刷怪区 /
 * 击杀任务 / 掉落引用，让运营手填容易写出空格、大小写混用的 key，之后在各处下拉里对不上。
 *
 * **`resourceDir` 必填**（#1542）：外观素材目录由运营从 `GET /admin/monsters/resources`
 * 的清单里选，**目录名不必等于 key**（素材是美术给的目录，key 是服务端续的号）。
 * 建行时同时补一条 `monster_presentation`（路径按选中的目录拼、几何 0 待生成器实测、
 * 行为参数给出厂默认），所以这里不接受 `presentation` 段 —— 建完在编辑弹窗里调。
 */
export class CreateMonsterDto {
  @ApiProperty({ description: "名称（头顶名牌）", maxLength: 50 })
  @IsString({ message: "名称必须是字符串" })
  @MaxLength(50, { message: "名称不能超过 50 字" })
  label: string;

  @ApiPropertyOptional({
    description: `定位（${MONSTER_TIER_KEYS.join(" / ")}，缺省 normal）。只影响 BOSS 判定，不参与数值展开`,
  })
  @IsOptional()
  @IsString({ message: "定位必须是字符串" })
  @IsIn(MONSTER_TIER_KEYS, { message: "定位取值不合法" })
  tier?: string;

  @ApiPropertyOptional({ description: "等级（显示用元数据，缺省 1）", minimum: MONSTER_LEVEL_MIN, maximum: MONSTER_LEVEL_MAX })
  @IsOptional()
  @IsInt({ message: "等级必须是整数" })
  @Min(MONSTER_LEVEL_MIN, { message: `等级不能小于 ${MONSTER_LEVEL_MIN}` })
  @Max(MONSTER_LEVEL_MAX, { message: `等级不能大于 ${MONSTER_LEVEL_MAX}` })
  level?: number;

  @ApiProperty({ description: "最大生命（≥1）", minimum: 1, maximum: MONSTER_MAX_HP_MAX })
  @IsInt({ message: "最大生命必须是整数" })
  @Min(1, { message: "最大生命必须为正" })
  @Max(MONSTER_MAX_HP_MAX, { message: "最大生命超出防御性上限" })
  maxHp: number;

  @ApiProperty({ description: "六项攻防区间（要求 0 ≤ min ≤ max）", type: MonsterAttributesDto })
  // `@ValidateNested` 对 undefined 是直接跳过（class-validator 的默认行为），只挂它会让缺字段
  // 的请求漏进 service → 拿 undefined 解属性崩成 500。`@IsDefined` 才是「必填」那条守点。
  @IsDefined({ message: "六项攻防区间必填" })
  @ValidateNested()
  @Type(() => MonsterAttributesDto)
  attributes: MonsterAttributesDto;

  @ApiProperty({
    description:
      "外观素材目录名（`monster/out/<目录>` 的最后一段，必填）：从 `GET /admin/monsters/resources` 的 outDirs 里选。" +
      "**目录名不必等于 key**（#1542）—— 素材目录是美术给的，key 是服务端续号分配的",
    maxLength: MONSTER_RESOURCE_DIR_MAX,
  })
  @IsString({ message: "素材目录必须是字符串" })
  @Length(1, MONSTER_RESOURCE_DIR_MAX, { message: `素材目录必填，且不超过 ${MONSTER_RESOURCE_DIR_MAX} 个字符` })
  @Matches(RESOURCE_NAME_PATTERN, { message: "素材目录只填目录名，不要带路径分隔符" })
  resourceDir: string;

  @ApiPropertyOptional({
    description: "图标名（`monster/icon/<名>` 单图去扩展名）。不传 = 用 `resourceDir` 同名图标",
    maxLength: MONSTER_RESOURCE_DIR_MAX,
  })
  @IsOptional()
  @IsString({ message: "图标必须是字符串" })
  @Length(1, MONSTER_RESOURCE_DIR_MAX, { message: `图标名不能超过 ${MONSTER_RESOURCE_DIR_MAX} 个字符` })
  @Matches(RESOURCE_NAME_PATTERN, { message: "图标只填名字，不要带路径分隔符" })
  icon?: string;

  @ApiPropertyOptional({
    description: "训练假人（伤害测试桩）：无限血 / 不还手 / 不位移 / 防御按 0 结算 / 无奖励，缺省 false",
  })
  @IsOptional()
  @IsBoolean({ message: "训练假人必须是布尔值" })
  trainingDummy?: boolean;
}

/**
 * 编辑怪物入参（**部分更新**）
 *
 * 新建 / 删除见 `CreateMonsterDto` 与 `DELETE /admin/monsters/:id`（#1522 起才有；
 * 之前刻意不提供，怪物清单固定为出厂 220 只）。基础数值（label / level / maxHp /
 * attributes / tier）改完**即时生效**：世界播种与伤害结算直读 monsters 表，不经缓存；
 * 行为参数（presentation）见 `UpdateMonsterPresentationDto` 的生效口径。
 */
export class UpdateMonsterDto {
  @ApiPropertyOptional({ description: "名称（不传则不改）", maxLength: 50 })
  @IsOptional()
  @IsString({ message: "名称必须是字符串" })
  label?: string;

  @ApiPropertyOptional({
    description: "定位（normal / elite / boss，不传则不改）。不重算已展开数值，但会改变 BOSS 判定（击杀 BOSS 邮件）",
  })
  @IsOptional()
  @IsString({ message: "定位必须是字符串" })
  @IsIn(MONSTER_TIER_KEYS, { message: "定位取值不合法" })
  tier?: string;

  @ApiPropertyOptional({ description: "等级（显示用元数据，不传则不改）", minimum: MONSTER_LEVEL_MIN, maximum: MONSTER_LEVEL_MAX })
  @IsOptional()
  @IsInt({ message: "等级必须是整数" })
  @Min(MONSTER_LEVEL_MIN, { message: `等级不能小于 ${MONSTER_LEVEL_MIN}` })
  @Max(MONSTER_LEVEL_MAX, { message: `等级不能大于 ${MONSTER_LEVEL_MAX}` })
  level?: number;

  @ApiPropertyOptional({ description: "最大生命（不传则不改）", minimum: 1, maximum: MONSTER_MAX_HP_MAX })
  @IsOptional()
  @IsInt({ message: "最大生命必须是整数" })
  @Min(1, { message: "最大生命必须为正" })
  @Max(MONSTER_MAX_HP_MAX, { message: "最大生命超出防御性上限" })
  maxHp?: number;

  @ApiPropertyOptional({
    description: "六项攻防区间（**整份提交、整份替换**，不传则不改；要求 0 ≤ min ≤ max）",
    type: MonsterAttributesDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MonsterAttributesDto)
  attributes?: MonsterAttributesDto;

  @ApiPropertyOptional({
    description: "训练假人（伤害测试桩）：无限血 / 不还手 / 不位移 / 防御按 0 结算 / 无奖励（不传则不改）",
  })
  @IsOptional()
  @IsBoolean({ message: "训练假人必须是布尔值" })
  trainingDummy?: boolean;

  @ApiPropertyOptional({
    description: "行为参数（主动攻击 / 检测范围 / 移动速度 / 动作速度；不传则整段不改）",
    type: UpdateMonsterPresentationDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateMonsterPresentationDto)
  presentation?: UpdateMonsterPresentationDto;
}

/** 一只怪量到的表现几何（#1556：素材决定，不是运营填的） */
export class MonsterGeometryDto {
  @ApiProperty({ description: "可见身体宽（像素，= 基准帧 spriteSize[0]）" })
  width: number;

  @ApiProperty({ description: "可见身体高（像素，= 基准帧 spriteSize[1]）" })
  height: number;

  @ApiProperty({ description: "外观偏移 X（= -spriteOffset[0]），外观节点按它回摆" })
  offsetX: number;

  @ApiProperty({ description: "外观偏移 Y（= -spriteOffset[1]）" })
  offsetY: number;
}

/**
 * 一个候选外观素材目录（`monster/out/` 下的一级目录，#1542）
 *
 * 与地图 `MapResourceItemDto`（#1446）同一范式：清单由服务端**现扫磁盘**得到，
 * 管理端的「外观素材目录」下拉只吃这份数据 —— 目录名不必等于怪物 key。
 */
export class MonsterResourceDirDto {
  @ApiProperty({ description: "目录名（`monster/out/<目录>` 的最后一段；填给 resourceDir）" })
  dir: string;

  @ApiProperty({ description: "这套素材里有几个动作子目录，分别是哪些（stand / walk / attack / injured / die）", type: [String] })
  actions: string[];

  @ApiProperty({
    description: "有没有 `stand/stand.plist` —— 没有就一定量不出几何（几何由服务端解析它的基准帧算出，#1556）",
  })
  standReady: boolean;

  @ApiProperty({
    description:
      "这套素材量到的可见身体尺寸（`stand` 基准帧的 spriteSize；#1556 起服务端在选目录时自动量并落库）。" +
      "量不出来时为 null，原因见 geometryNote",
    type: MonsterGeometryDto,
    nullable: true,
  })
  geometry: MonsterGeometryDto | null;

  @ApiProperty({
    description: "量不出几何的原因（几何正常时为空串）。常见：缺 stand/stand.plist、图集里没有基准帧 d4_00.png",
  })
  geometryNote: string;

  @ApiProperty({
    description: "库里哪些怪物 key 的 `out` 正指向这个目录（换皮怪共用同一目录是允许的，这里如实列出）",
    type: [String],
  })
  usedBy: string[];
}

/** 一张候选图标（`monster/icon/` 下的 png 去扩展名） */
export class MonsterIconItemDto {
  @ApiProperty({ description: "图标名（`monster/icon/<名>.png` 去扩展名；填给 icon）" })
  name: string;

  @ApiProperty({ description: "库里哪些怪物 key 的 `icon` 正指向它", type: [String] })
  usedBy: string[];
}

/**
 * 怪物素材清单（#1542）
 *
 * 新建 / 编辑怪物时选「外观素材目录」与「图标」的数据源。扫描根与地图 / 传送动画 / 外观
 * 同一口径：`MONSTER_RESOURCES_DIR` > `EQUIPMENT_APPEARANCE_RES_DIR` >
 * 本地 `../client/assets/resources`，再拼 `monster/`。
 *
 * 每次现扫现读：部署侧新放进 `monster/out/` 的目录立刻可选，不用重启服务。
 */
export class MonsterResourcesDto {
  @ApiProperty({ description: "实际扫描的 monster 目录（排查「为什么扫不到」用）", example: "/app/game-resources/monster" })
  root: string;

  @ApiProperty({ type: [MonsterResourceDirDto], description: "可选外观素材目录（按目录名升序）" })
  outDirs: MonsterResourceDirDto[];

  @ApiProperty({ type: [MonsterIconItemDto], description: "可选图标（按名字升序，只列 .png）" })
  icons: MonsterIconItemDto[];
}
