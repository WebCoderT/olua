import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { PageMetaDto, PageQueryDto } from "../../../common/dto/api-envelope.dto";
import { parseCoefficientsJson } from "../../../common/config-json";
import {
  DAMAGE_BASE_TYPES,
  SKILL_BEHAVIOR_VALUES,
  SKILL_CATEGORY_VALUES,
  SKILL_OWNER_VALUES,
  SKILL_TARGET_TYPE_VALUES,
} from "../../../common/constants/game-config";
import { OCCUPATION_HINT, ROLE_OCCUPATION_CODES } from "../../../common/constants/game-enums";
import { EFFECT_PLACEMENT_LIMITS } from "../../../common/constants/effect-placement";
import {
  parseCooldownsJson,
  SKILL_COOLDOWN_LIMIT,
  SKILL_COOLDOWN_MAX_LEVELS,
} from "../../../common/constants/skill-cooldown";
import { SkillRow } from "../../../database/rows";
import { SkillEffectDto } from "./skill-effect.dto";

/**
 * 技能配置（#367）
 *
 * 角色与怪物**同一张表**，`owner` 区分；管理端能改的是**玩法字段** ——
 * 冷却 / 耗蓝 / 距离 / 等级 / 伤害系数 / 动作 / 特效 / 释放限制 / 挂载状态。
 * `owner` 与 `id` 不可改（行身份），所以不出现在 PATCH 入参里。
 *
 * 结构校验分工与掉落表同一模式：DTO 做 whitelist 认键 + 单字段上下限，
 * 跨字段的约束（`statusId` 必须真实存在、`damageCoefficients` 至少一条、
 * 状态型技能必须配 `statusId`）下沉到 service，抛 40000。
 */

/** 一条伤害系数（下标即技能等级；baseType 决定「乘在哪个属性上」） */
export class DamageCoefficientDto {
  @ApiProperty({ description: `收益基数属性（${DAMAGE_BASE_TYPES.join(" / ")}）` })
  @IsIn(DAMAGE_BASE_TYPES, { message: `baseType 必须是 ${DAMAGE_BASE_TYPES.join(" / ")} 之一` })
  baseType: string;

  @ApiProperty({ description: "倍率（0 = 该级不造成伤害；上限 100 防止手滑多打两个零）", minimum: 0, maximum: 100 })
  @IsNumber({}, { message: "baseTypeRate 必须是数字" })
  @Min(0, { message: "baseTypeRate 不能小于 0" })
  @Max(100, { message: "baseTypeRate 不能大于 100" })
  baseTypeRate: number;
}

/** 管理端看到的一条技能配置 */
export class SkillDto {
  @ApiProperty({ description: "技能 id（角色技能被技能栏 / 快捷键 / 角色存档引用）" })
  id: string;

  @ApiProperty({ description: `归属：${SKILL_OWNER_VALUES.join(" / ")}`, enum: SKILL_OWNER_VALUES })
  owner: string;

  @ApiProperty({ description: "技能名" })
  label: string;

  @ApiProperty({ description: "技能图标资源路径（resources 相对路径，不含扩展名）" })
  icon: string;

  @ApiProperty({ description: "分类：0 主动 / 1 被动 / 2 状态 / 3 回复（与客户端 SkillType 同值）", enum: SKILL_CATEGORY_VALUES })
  category: string;

  @ApiProperty({ description: "目标类型：0 区域 / 1 单体 / 2 群体 / 3 自身（与客户端 SkillTargetType 同值）", enum: SKILL_TARGET_TYPE_VALUES })
  targetType: string;

  @ApiProperty({
    description:
      "释放行为（#1166）：attack 单体攻击 / status 自身状态 / dash 自身突进。" +
      "客户端按它分发释放实现 —— 运营改行为不用动客户端代码",
    enum: SKILL_BEHAVIOR_VALUES,
  })
  behavior: string;

  @ApiProperty({ description: "施法动作（客户端动画动作键，如 attack_near；空串 = 不播动作）" })
  action: string;

  @ApiProperty({ description: "技能特效图集路径（空串 = 无特效）" })
  effect: string;

  @ApiProperty({ description: "特效是否播在自己身上" })
  @IsBoolean()
  effectOnSelf: boolean;

  @ApiProperty({ description: "技能特效的水平偏移（像素，右为正；#1652 管理端「特效挂点工作台」拖出来的值）" })
  effectOffsetX: number;

  @ApiProperty({ description: "技能特效的垂直偏移（像素，上为正，与引擎世界坐标同口径）" })
  effectOffsetY: number;

  @ApiProperty({ description: "技能特效的等比缩放（1 = 原始尺寸；0.1 ~ 10）" })
  effectScale: number;

  @ApiPropertyOptional({
    description: "攻击槽位引用的特效记录（null = 未配；#1656）",
    type: () => SkillEffectDto,
    nullable: true,
  })
  effectAttack: SkillEffectDto | null;

  @ApiPropertyOptional({
    description: "技能槽位引用的特效记录（null = 未配；#1656）",
    type: () => SkillEffectDto,
    nullable: true,
  })
  effectSkill: SkillEffectDto | null;

  @ApiPropertyOptional({
    description: "目标槽位引用的特效记录（null = 未配；#1656）",
    type: () => SkillEffectDto,
    nullable: true,
  })
  effectTarget: SkillEffectDto | null;

  @ApiPropertyOptional({
    description: "区域槽位引用的特效记录（null = 未配；#1656）",
    type: () => SkillEffectDto,
    nullable: true,
  })
  effectArea: SkillEffectDto | null;

  @ApiProperty({ description: "冷却（秒）—— 全等级同值时用它" })
  cooldown: number;

  @ApiProperty({
    description:
      "按等级的冷却（秒，数组下标 = 技能等级 - 1；空数组 = 全等级用 `cooldown`）\n\n" +
      "非空时**以数组为准**，等级超出长度取最后一档。与 `damage_coefficients` / `statuses.levels` 同一套下标口径。",
    type: [Number],
  })
  cooldowns: number[];

  @ApiProperty({ description: "释放一次消耗的魔法值" })
  mpCost: number;

  @ApiProperty({ description: "施法距离（0 = 不限距离）" })
  distance: number;

  @ApiProperty({ description: "学习 / 开启等级" })
  levelReq: number;

  @ApiProperty({ description: "描述文案" })
  description: string;

  @ApiProperty({ description: "伤害系数（下标 = 技能等级 - 1；状态型技能可为空数组）", type: [DamageCoefficientDto] })
  @Type(() => DamageCoefficientDto)
  damageCoefficients: DamageCoefficientDto[];

  @ApiProperty({ description: "释放成功后给自身挂的状态 id（空串 = 不挂）" })
  statusId: string;

  @ApiProperty({ description: "释放动作锁时长（毫秒；0 = 跟动画时长走）" })
  castLockMs: number;

  @ApiProperty({ description: "是否要求有合法目标（自身 / 状态型技能可关）" })
  @IsBoolean()
  requireTarget: boolean;

  @ApiProperty({ description: "是否可被自动战斗 / 挂机释放" })
  @IsBoolean()
  canAuto: boolean;

  @ApiProperty({
    description:
      `职业归属：${OCCUPATION_HINT}（#603 第十一域）。` +
      "客户端技能栏按它重建「职业 → 技能」映射，所以这一列是「技能归谁」的唯一来源",
  })
  occupation: string;

  @ApiProperty({ description: "命中后的击退距离（像素；0 = 不击退。只对单体技能生效）" })
  pushDistance: number;

  @ApiProperty({
    description: "撞飞概率（0~1；0 = 从不撞飞，1 = 必撞。#826：撞飞还要求施法者等级 > 怪物等级）",
    minimum: 0,
    maximum: 1,
  })
  pushChance: number;

  @ApiProperty({
    description:
      "技能自带暴击率（0~1；与角色暴击率**相加**，不是替换）。#826：`desc` 里「附带 15% 暴击率」就配 0.15",
    minimum: 0,
    maximum: 1,
  })
  critRate: number;

  @ApiProperty({
    description: "技能自带暴击倍率（> 1 才生效；0 = 用角色那一份。它替换的是倍率而不是概率）",
    minimum: 0,
    maximum: 10,
  })
  critDamage: number;

  @ApiProperty({
    description: "无视防御比例（0~1；1 = 完全无视目标防御，0 = 正常吃防御。只影响这一发）",
    minimum: 0,
    maximum: 1,
  })
  defIgnore: number;

  @ApiProperty({
    description: "两段连击的第二段系数（0~1；0 = 没有第二段。第二段伤害 = 第一段 × 这个系数，不再单独掷攻击区间）",
    minimum: 0,
    maximum: 2,
  })
  secondHitRatio: number;

  @ApiProperty({
    description: "拉人距离（像素；0 = 不拉。方向 = 目标朝施法者，与 pushDistance 相反）",
    minimum: 0,
    maximum: 2000,
  })
  pullDistance: number;

  @ApiProperty({ description: "最近更新时间（毫秒）" })
  updatedAt: number;

  static from(row: SkillRow, effectsById?: Map<number, SkillEffectDto>): SkillDto {
    const dto = new SkillDto();
    dto.id = row.id;
    dto.owner = row.owner;
    dto.label = row.label;
    dto.icon = row.icon;
    dto.category = row.category;
    dto.targetType = row.target_type;
    dto.behavior = row.behavior;
    dto.action = row.action;
    dto.effect = row.effect;
    dto.effectOnSelf = row.effect_on_self === 1;
    // 特效挂点（#1652）：存量行是 0 / 0 / 1（DDL 默认值），与改动前逐像素一致
    dto.effectOffsetX = row.effect_offset_x;
    dto.effectOffsetY = row.effect_offset_y;
    dto.effectScale = row.effect_scale;
    // 技能特效槽位（#1656）：id 展开成完整记录，客户端拿到就能播（不用再查一遍）。
    // 记录被删 / 没配 → null；客户端在四槽位全空时回落旧 effect（#1652 的兜底）。
    // 状态特效不在这四个槽位里（#1670）：身上那一层由 `statuses.effect` 下发
    const effectOf = (id: number): SkillEffectDto | null => (id ? (effectsById?.get(id) ?? null) : null);
    dto.effectAttack = effectOf(row.effect_attack_id);
    dto.effectSkill = effectOf(row.effect_skill_id);
    dto.effectTarget = effectOf(row.effect_target_id);
    dto.effectArea = effectOf(row.effect_area_id);
    dto.cooldown = row.cooldown;
    dto.cooldowns = parseCooldownsJson(row.cooldowns);
    dto.mpCost = row.mp_cost;
    dto.distance = row.distance;
    dto.levelReq = row.level_req;
    dto.description = row.description;
    dto.damageCoefficients = parseDamageCoefficients(row.damage_coefficients);
    dto.statusId = row.status_id;
    dto.castLockMs = row.cast_lock_ms;
    dto.requireTarget = row.require_target === 1;
    dto.canAuto = row.can_auto === 1;
    dto.occupation = row.occupation;
    dto.pushDistance = row.push_distance;
    dto.pushChance = row.push_chance;
    dto.critRate = row.crit_rate;
    dto.critDamage = row.crit_damage;
    dto.defIgnore = row.def_ignore;
    dto.secondHitRatio = row.second_hit_ratio;
    dto.pullDistance = row.pull_distance;
    dto.updatedAt = row.updated_at;
    return dto;
  }
}

/** 技能列表查询入参 */
export class SkillQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: `归属筛选：${SKILL_OWNER_VALUES.join(" / ")}（不传 = 两边都要）`, enum: SKILL_OWNER_VALUES })
  @IsOptional()
  @IsIn(SKILL_OWNER_VALUES, { message: `owner 必须是 ${SKILL_OWNER_VALUES.join(" / ")} 之一` })
  declare owner?: string;

  @ApiPropertyOptional({ description: "关键字：模糊匹配 id 与技能名" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;
}

/** 技能分页结果 */
export class SkillPageDto extends PageMetaDto {
  @ApiProperty({ description: "当前页的技能配置", type: [SkillDto] })
  list: SkillDto[];
}

/**
 * 编辑技能入参（**部分更新**）
 *
 * 不改行身份（`id` / `owner`），也不提供创建 / 删除 —— 角色技能清单固定在生成物里；
 * 怪物技能的增删随 #12 主体那一刀开，不在这个入口放行。
 */
export class UpdateSkillDto {
  @ApiPropertyOptional({ description: "技能名（≤50 字）", maxLength: 50 })
  @IsOptional()
  @IsString({ message: "技能名必须是字符串" })
  @MaxLength(50, { message: "技能名不能超过 50 字" })
  label?: string;

  @ApiPropertyOptional({ description: "图标资源路径（≤200 字；空串 = 不显示图标）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "图标必须是字符串" })
  @MaxLength(200, { message: "图标路径不能超过 200 字" })
  icon?: string;

  @ApiPropertyOptional({ description: "分类：0 主动 / 1 被动 / 2 状态 / 3 回复", enum: SKILL_CATEGORY_VALUES })
  @IsOptional()
  @IsIn(SKILL_CATEGORY_VALUES, { message: `category 必须是 ${SKILL_CATEGORY_VALUES.join(" / ")} 之一` })
  category?: string;

  @ApiPropertyOptional({ description: "目标类型：0 区域 / 1 单体 / 2 群体 / 3 自身", enum: SKILL_TARGET_TYPE_VALUES })
  @IsOptional()
  @IsIn(SKILL_TARGET_TYPE_VALUES, { message: `targetType 必须是 ${SKILL_TARGET_TYPE_VALUES.join(" / ")} 之一` })
  targetType?: string;

  @ApiPropertyOptional({
    description:
      `释放行为（#1166）：attack 单体攻击 / status 自身状态 / dash 自身突进。` +
      "status ⇔ category 必须是状态(2)；dash ⇒ 目标类型必须是区域(0)。跨字段约束在 service 校验",
    enum: SKILL_BEHAVIOR_VALUES,
  })
  @IsOptional()
  @IsIn(SKILL_BEHAVIOR_VALUES, { message: `behavior 必须是 ${SKILL_BEHAVIOR_VALUES.join(" / ")} 之一` })
  behavior?: string;

  @ApiPropertyOptional({ description: "施法动作（≤50 字；空串 = 不播动作）", maxLength: 50 })
  @IsOptional()
  @IsString({ message: "动作必须是字符串" })
  @MaxLength(50, { message: "动作键不能超过 50 字" })
  action?: string;

  @ApiPropertyOptional({ description: "技能特效图集路径（≤200 字；空串 = 无特效）", maxLength: 200 })
  @IsOptional()
  @IsString({ message: "特效必须是字符串" })
  @MaxLength(200, { message: "特效路径不能超过 200 字" })
  effect?: string;

  @ApiPropertyOptional({ description: "特效是否播在自己身上" })
  @IsOptional()
  @IsBoolean({ message: "effectOnSelf 必须是布尔值" })
  effectOnSelf?: boolean;

  @ApiPropertyOptional({
    description: "技能特效水平偏移（像素，右为正；±2000）",
    minimum: -EFFECT_PLACEMENT_LIMITS.offsetMax,
    maximum: EFFECT_PLACEMENT_LIMITS.offsetMax,
  })
  @IsOptional()
  @IsNumber({}, { message: "effectOffsetX 必须是数字" })
  @Min(-EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `effectOffsetX 不能小于 -${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  @Max(EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `effectOffsetX 不能大于 ${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  effectOffsetX?: number;

  @ApiPropertyOptional({
    description: "技能特效垂直偏移（像素，上为正；±2000）",
    minimum: -EFFECT_PLACEMENT_LIMITS.offsetMax,
    maximum: EFFECT_PLACEMENT_LIMITS.offsetMax,
  })
  @IsOptional()
  @IsNumber({}, { message: "effectOffsetY 必须是数字" })
  @Min(-EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `effectOffsetY 不能小于 -${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  @Max(EFFECT_PLACEMENT_LIMITS.offsetMax, { message: `effectOffsetY 不能大于 ${EFFECT_PLACEMENT_LIMITS.offsetMax}` })
  effectOffsetY?: number;

  @ApiPropertyOptional({
    description: `技能特效等比缩放（${EFFECT_PLACEMENT_LIMITS.scaleMin} ~ ${EFFECT_PLACEMENT_LIMITS.scaleMax}；1 = 原始尺寸）`,
    minimum: EFFECT_PLACEMENT_LIMITS.scaleMin,
    maximum: EFFECT_PLACEMENT_LIMITS.scaleMax,
  })
  @IsOptional()
  @IsNumber({}, { message: "effectScale 必须是数字" })
  @Min(EFFECT_PLACEMENT_LIMITS.scaleMin, { message: `effectScale 不能小于 ${EFFECT_PLACEMENT_LIMITS.scaleMin}` })
  @Max(EFFECT_PLACEMENT_LIMITS.scaleMax, { message: `effectScale 不能大于 ${EFFECT_PLACEMENT_LIMITS.scaleMax}` })
  effectScale?: number;

  @ApiPropertyOptional({ description: "攻击槽位：引用一条特效记录的 id（0 = 取消配置；#1656）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "effectAttackId 必须是整数" })
  @Min(0, { message: "effectAttackId 不能小于 0" })
  effectAttackId?: number;

  @ApiPropertyOptional({ description: "技能槽位：引用一条特效记录的 id（0 = 取消配置；#1656）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "effectSkillId 必须是整数" })
  @Min(0, { message: "effectSkillId 不能小于 0" })
  effectSkillId?: number;

  @ApiPropertyOptional({ description: "目标槽位：引用一条特效记录的 id（0 = 取消配置；#1656）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "effectTargetId 必须是整数" })
  @Min(0, { message: "effectTargetId 不能小于 0" })
  effectTargetId?: number;

  @ApiPropertyOptional({ description: "区域槽位：引用一条特效记录的 id（0 = 取消配置；#1656）", minimum: 0 })
  @IsOptional()
  @IsInt({ message: "effectAreaId 必须是整数" })
  @Min(0, { message: "effectAreaId 不能小于 0" })
  effectAreaId?: number;

  @ApiPropertyOptional({ description: "冷却（秒，0 = 不限制）", minimum: 0, maximum: 3600 })
  @IsOptional()
  @IsNumber({}, { message: "cooldown 必须是数字" })
  @Min(0, { message: "cooldown 不能小于 0" })
  @Max(3600, { message: "cooldown 不能大于 3600 秒" })
  cooldown?: number;

  @ApiPropertyOptional({
    description:
      "按等级的冷却（秒；**整份替换**，不传则不改）。空数组 = 回到 `cooldown` 单值。\n\n" +
      `最多 ${SKILL_COOLDOWN_MAX_LEVELS} 档，单档 0~${SKILL_COOLDOWN_LIMIT} 秒（0 = 该级没有冷却）。`,
    type: [Number],
  })
  @IsOptional()
  @IsArray({ message: "cooldowns 必须是数组" })
  @ArrayMaxSize(SKILL_COOLDOWN_MAX_LEVELS, { message: `cooldowns 最多 ${SKILL_COOLDOWN_MAX_LEVELS} 档` })
  @IsNumber({}, { each: true, message: "cooldowns 的每一档都必须是数字" })
  @Min(0, { each: true, message: "cooldowns 不能有负数" })
  @Max(SKILL_COOLDOWN_LIMIT, { each: true, message: `cooldowns 单档不能大于 ${SKILL_COOLDOWN_LIMIT} 秒` })
  cooldowns?: number[];

  @ApiPropertyOptional({ description: "释放消耗魔法值（0 = 不消耗）", minimum: 0, maximum: 1000000 })
  @IsOptional()
  @IsInt({ message: "mpCost 必须是整数" })
  @Min(0, { message: "mpCost 不能小于 0" })
  @Max(1000000, { message: "mpCost 过大" })
  mpCost?: number;

  @ApiPropertyOptional({ description: "施法距离（0 = 不限距离）", minimum: 0, maximum: 100000 })
  @IsOptional()
  @IsNumber({}, { message: "distance 必须是数字" })
  @Min(0, { message: "distance 不能小于 0" })
  @Max(100000, { message: "distance 不能大于 100000" })
  distance?: number;

  @ApiPropertyOptional({ description: "学习 / 开启等级", minimum: 1, maximum: 200 })
  @IsOptional()
  @IsInt({ message: "levelReq 必须是整数" })
  @Min(1, { message: "levelReq 不能小于 1" })
  @Max(200, { message: "levelReq 不能大于 200" })
  levelReq?: number;

  @ApiPropertyOptional({ description: "描述文案（≤500 字）", maxLength: 500 })
  @IsOptional()
  @IsString({ message: "描述必须是字符串" })
  @MaxLength(500, { message: "描述不能超过 500 字" })
  description?: string;

  @ApiPropertyOptional({ description: "伤害系数（下标 = 技能等级 - 1，最多 20 级）", type: [DamageCoefficientDto] })
  @IsOptional()
  @IsArray({ message: "damageCoefficients 必须是数组" })
  @ArrayMaxSize(20, { message: "伤害系数最多 20 级" })
  @ValidateNested({ each: true })
  @Type(() => DamageCoefficientDto)
  damageCoefficients?: DamageCoefficientDto[];

  @ApiPropertyOptional({ description: "释放后挂载的状态 id（空串 = 不挂；状态型技能必填）" })
  @IsOptional()
  @IsString({ message: "statusId 必须是字符串" })
  statusId?: string;

  @ApiPropertyOptional({ description: "动作锁时长（毫秒；0 = 跟动画时长走）", minimum: 0, maximum: 10000 })
  @IsOptional()
  @IsInt({ message: "castLockMs 必须是整数" })
  @Min(0, { message: "castLockMs 不能小于 0" })
  @Max(10000, { message: "castLockMs 不能大于 10000 毫秒" })
  castLockMs?: number;

  @ApiPropertyOptional({ description: "是否要求有合法目标" })
  @IsOptional()
  @IsBoolean({ message: "requireTarget 必须是布尔值" })
  requireTarget?: boolean;

  @ApiPropertyOptional({ description: "是否可被自动战斗 / 挂机释放" })
  @IsOptional()
  @IsBoolean({ message: "canAuto 必须是布尔值" })
  canAuto?: boolean;

  @ApiPropertyOptional({
    description: `职业归属：${OCCUPATION_HINT}（#603 第十一域；客户端技能栏按它重建映射）`,
    enum: ROLE_OCCUPATION_CODES,
  })
  @IsOptional()
  @IsIn(ROLE_OCCUPATION_CODES, { message: `occupation 必须是 ${ROLE_OCCUPATION_CODES.join(" / ")} 之一` })
  occupation?: string;

  @ApiPropertyOptional({ description: "命中后的击退距离（像素；0 = 不击退；只对单体技能生效）", minimum: 0, maximum: 2000 })
  @IsOptional()
  @IsNumber({}, { message: "pushDistance 必须是数字" })
  @Min(0, { message: "pushDistance 不能小于 0" })
  @Max(2000, { message: "pushDistance 不能大于 2000" })
  pushDistance?: number;

  @ApiPropertyOptional({
    description: "撞飞概率（0~1；0 = 从不撞飞，1 = 必撞。撞飞还要求施法者等级 > 怪物等级）",
    minimum: 0,
    maximum: 1,
  })
  @IsOptional()
  @IsNumber({}, { message: "pushChance 必须是数字" })
  @Min(0, { message: "pushChance 不能小于 0" })
  @Max(1, { message: "pushChance 不能大于 1（100%）" })
  pushChance?: number;

  @ApiPropertyOptional({
    description: "技能自带暴击率（0~1；与角色暴击率相加。`desc` 写「附带 15% 暴击率」就配 0.15）",
    minimum: 0,
    maximum: 1,
  })
  @IsOptional()
  @IsNumber({}, { message: "critRate 必须是数字" })
  @Min(0, { message: "critRate 不能小于 0" })
  @Max(1, { message: "critRate 不能大于 1（100%）" })
  critRate?: number;

  @ApiPropertyOptional({
    description: "技能自带暴击倍率（> 1 才生效；0 = 用角色那一份。它替换的是倍率，不是概率）",
    minimum: 0,
    maximum: 10,
  })
  @IsOptional()
  @IsNumber({}, { message: "critDamage 必须是数字" })
  @Min(0, { message: "critDamage 不能小于 0" })
  @Max(10, { message: "critDamage 不能大于 10（十倍伤害）" })
  critDamage?: number;

  @ApiPropertyOptional({
    description: "无视防御比例（0~1；1 = 完全无视目标防御，0 = 正常吃防御）",
    minimum: 0,
    maximum: 1,
  })
  @IsOptional()
  @IsNumber({}, { message: "defIgnore 必须是数字" })
  @Min(0, { message: "defIgnore 不能小于 0" })
  @Max(1, { message: "defIgnore 不能大于 1（100% 无视）" })
  defIgnore?: number;

  @ApiPropertyOptional({
    description: "两段连击的第二段系数（0~1；0 = 没有第二段。第二段伤害 = 第一段 × 系数）",
    minimum: 0,
    maximum: 2,
  })
  @IsOptional()
  @IsNumber({}, { message: "secondHitRatio 必须是数字" })
  @Min(0, { message: "secondHitRatio 不能小于 0" })
  @Max(2, { message: "secondHitRatio 不能大于 2（第二段最多两倍第一段）" })
  secondHitRatio?: number;

  @ApiPropertyOptional({
    description: "拉人距离（像素；0 = 不拉。方向 = 目标朝施法者）",
    minimum: 0,
    maximum: 2000,
  })
  @IsOptional()
  @IsNumber({}, { message: "pullDistance 必须是数字" })
  @Min(0, { message: "pullDistance 不能小于 0" })
  @Max(2000, { message: "pullDistance 不能大于 2000 像素" })
  pullDistance?: number;
}

/**
 * 新增技能的入参（#372：**只给怪物技能开**）
 *
 * 角色技能不提供创建：id 被技能栏 / 快捷键 / 角色存档引用，清单固定在生成物里。
 * 所以这里把 id 限制在 **9000 段**（怪物技能段位）—— 运营不可能靠这个接口造出一个
 * 「客户端永远学不会」的 1xxx 技能行。
 *
 * 其余字段继承 `UpdateSkillDto`（可选）：没传的走建行默认值（见 service 的 `createSkill`）。
 */
export class CreateSkillDto extends UpdateSkillDto {
  @ApiProperty({ description: "技能 id（怪物技能段：9000~9999 的四位数字，如 \"9001\"）" })
  @IsString({ message: "技能 id 必须是字符串" })
  @Matches(/^9\d{3}$/, { message: "怪物技能 id 必须是 9000~9999 的四位数字（角色技能段 1xxx 不开放创建）" })
  id!: string;

  @ApiPropertyOptional({ description: "归属：只能 monster（缺省 monster）", enum: SKILL_OWNER_VALUES })
  @IsOptional()
  @IsIn(SKILL_OWNER_VALUES, { message: `owner 必须是 ${SKILL_OWNER_VALUES.join(" / ")} 之一` })
  owner?: string;
}

/** 把落库的 JSON 读成数组（脏数据不炸接口：解析失败按空数组兜底，配置本身还会被下一次写入纠正） */
export function parseDamageCoefficients(raw: string): DamageCoefficientDto[] {
  // 解析口径下沉在 common/config-json：实时进程的怪物 AI 也要读同一列（#372），
  // 这里只负责把值包成 DTO（序列化形状在 DTO 上）
  return parseCoefficientsJson(raw).map((entry) => {
    const dto = new DamageCoefficientDto();
    dto.baseType = entry.baseType;
    dto.baseTypeRate = entry.baseTypeRate;
    return dto;
  });
}
