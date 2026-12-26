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
  AOE_TARGETS_HARD_CAP,
  DAMAGE_BASE_TYPES,
  SKILL_BEHAVIOR_VALUES,
  SKILL_CATEGORY_VALUES,
  SKILL_OWNER_VALUES,
  SKILL_TARGET_TYPE_VALUES,
} from "../../../common/constants/game-config";
import { OCCUPATION_HINT, ROLE_OCCUPATION_CODES } from "../../../common/constants/game-enums";
import { SKILL_ID_PATTERN, idRuleText } from "../../../common/constants/config-id";
import {
  parseCooldownsJson,
  SKILL_COOLDOWN_LIMIT,
  SKILL_COOLDOWN_MAX_LEVELS,
} from "../../../common/constants/skill-cooldown";
import {
  parseMpCostsJson,
  SKILL_MP_COST_LIMIT,
  SKILL_MP_COST_MAX_LEVELS,
} from "../../../common/constants/skill-mp-cost";
import {
  parseActionSpeedsJson,
  SKILL_ACTION_SPEED_LIMIT,
  SKILL_ACTION_SPEED_MAX_LEVELS,
} from "../../../common/constants/skill-action-speed";
import {
  parseUpgradeLevelReqsJson,
  SKILL_UPGRADE_LEVEL_REQ_MAX,
  SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS,
} from "../../../common/constants/skill-upgrade-level-req";
import { SkillRow } from "../../../database/rows";
import { EffectDto } from "./effect.dto";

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

  @ApiProperty({
    description:
      "是否为基础攻击技能（#1743）：每个职业的「普通攻击」，客户端左键点怪放的就是它。\n\n" +
      "标上之后分类 / 目标类型 / 释放行为 / 等级需求 / 挂载状态 / 特殊效果**全部固定**，写入时由服务端归一；" +
      "冷却、蓝耗、动作速度与伤害系数按等级可配（未配冷却 / 蓝耗默认 1 秒 / 0 点），" +
      "可以升级（与其余技能共用同一套档位上限），也能绑快捷键。",
  })
  @IsBoolean()
  isBasicAttack: boolean;

  @ApiProperty({
    description:
      "目标类型：0 区域 / 1 单体 / 2 群体 / 3 自身（与客户端 SkillTargetType 同值）。\n\n" +
      "区域(0)恒跟随鼠标位置释放：服务端自动归一 canAuto = false、requireTarget = false、autoBorderKey 为空，不可自动释放",
    enum: SKILL_TARGET_TYPE_VALUES,
  })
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

  @ApiPropertyOptional({
    description:
      "动作伴随特效（#1742）：释放这个技能时在施法者身上播的那一条记录（null = 不播，只播动作）。" +
      "资源 / 8 方向偏移 / 播放形态 / 层级 / 缩放 / 时长全部取记录自己的配置",
    type: () => EffectDto,
    nullable: true,
  })
  effect: EffectDto | null;

  @ApiPropertyOptional({
    description:
      "目标伴随特效（#1752）：释放后在**目标那边**播的那一条记录（null = 不播）。" +
      "与 effect 的分工只有「贴谁」—— effect 只贴施法者，这一条只贴目标：" +
      "单体贴被打的那只怪，区域 / 群体贴落点。自身技能没有目标，配了会被校验拒掉。",
    type: () => EffectDto,
    nullable: true,
  })
  targetEffect: EffectDto | null;

  @ApiProperty({
    description:
      "释放音效（#1767）：resources 相对路径、带扩展名（如 `audio/skill-1000.wav`），空串 = 不播。\n\n" +
      "与「音效配置」的分工：那边是客户端有播放代码的固定 key；技能是数据行，音效跟着行走。" +
      "只能 `audio/` 下、英文文件名（服务端按 `audioPathProblem` 判，配错 400）。",
  })
  castAudio: string;

  @ApiProperty({
    description:
      "按等级的冷却（秒，数组下标 = 技能等级 - 1；空数组 = 0，不限制）\n\n" +
      "等级超出长度取最后一档。与 `damage_coefficients` / `statuses.levels` 同一套下标口径。#1684 起没有单值。",
    type: [Number],
  })
  cooldowns: number[];

  @ApiProperty({
    description:
      "按等级的蓝耗（点法力，数组下标 = 技能等级 - 1；空数组 = 0，不消耗）\n\n" +
      "等级超出长度取最后一档。与 `cooldowns` 同一套下标口径（#1684）。",
    type: [Number],
  })
  mpCosts: number[];

  @ApiProperty({
    description:
      "按等级的动作速度（#2389）：每秒循环几次（与角色动作速度同语义，4 = 整段动作 0.25 秒），" +
      "数组下标 = 技能等级 - 1；0 = 该级继承角色该动作的基础倍率（「动作速度」页的角色倍率，兜底 1），" +
      "空数组 = 全部继承。\n\n" +
      "纯演出配置：只决定出手动作播多快与动作锁兜底时长，不参与冷却 / 伤害结算；" +
      "等级超出长度取最后一档。与 `cooldowns` / `mpCosts` 同一套下标口径。",
    type: [Number],
  })
  actionSpeeds: number[];

  @ApiProperty({
    description:
      "按等级的升级等级条件（2026-12-26）：数组下标 + 1 = **目标技能等级**，值 = 升到该级所需角色**累计等级**" +
      "（含转生累计）。0 / 空数组 = 不限；等级超出数组长度取最后一档。\n\n" +
      "只影响 `POST /roles/:id/skill-upgrade`，不影响学习 / 施法（那两处仍看 `levelReq`）。",
    type: [Number],
  })
  upgradeLevelReqs: number[];

  @ApiProperty({ description: "施法距离：施法者到落点的最大距离，超出无法释放（0 = 不限距离）。注意不是伤害半径" })
  distance: number;

  @ApiProperty({
    description:
      "区域 / 群体技能的伤害半径（以落点为中心，0 = 沿用施法距离 distance —— 存量技能的旧口径）。" +
      "与 distance 分开：distance 管能不能放，aoeRadius 管落点周围打多大一圈。",
  })
  aoeRadius: number;

  @ApiProperty({
    description:
      "区域 / 群体技能一次最多命中几个目标（0 = 沿用默认上限 8 —— 存量技能的旧口径）。" +
      "命中集合按距落点由近及远取，怪物与玩家共用同一份名额。",
  })
  maxTargets: number;

  @ApiProperty({ description: "学习 / 开启等级" })
  levelReq: number;

  @ApiProperty({ description: "描述文案" })
  description: string;

  @ApiProperty({ description: "伤害系数（下标 = 技能等级 - 1；状态型技能可为空数组）", type: [DamageCoefficientDto] })
  @Type(() => DamageCoefficientDto)
  damageCoefficients: DamageCoefficientDto[];

  @ApiProperty({ description: "释放成功后给自身挂的状态 id（空串 = 不挂）" })
  statusId: string;

  @ApiProperty({ description: "是否要求有合法目标（自身 / 状态型技能可关；区域技能固定为 false，恒跟随鼠标位置释放）" })
  @IsBoolean()
  requireTarget: boolean;

  @ApiProperty({ description: "是否可被自动战斗 / 挂机释放（区域技能固定为 false，不允许自动释放）" })
  @IsBoolean()
  canAuto: boolean;

  @ApiProperty({
    description:
      "客户端右键允许自动释放后快捷栏显示的边框 key（如 border-30135；空串 = 不显示）。" +
      "只有服务端 canAuto = true 且客户端也允许自动释放时才显示；效果跟随边框清单里该 key 自己的配置。区域技能固定为空串",
  })
  @IsString()
  autoBorderKey: string;

  @ApiProperty({
    description: "自动释放边框显示效果（由快照按 autoBorderKey 取边框清单自己的配置；空 = 无边框或清单没有该项）",
  })
  autoBorderEffect: { x: number; y: number; scale: number } | null;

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

  static from(row: SkillRow, effectsById?: Map<number, EffectDto>): SkillDto {
    const dto = new SkillDto();
    dto.id = row.id;
    dto.owner = row.owner;
    dto.label = row.label;
    dto.icon = row.icon;
    dto.category = row.category;
    dto.isBasicAttack = row.is_basic_attack === 1;
    dto.targetType = row.target_type;
    dto.behavior = row.behavior;
    dto.action = row.action;
    // 动作伴随特效（#1742）：id 展开成完整记录，客户端拿到就能播（不用再查一遍）。
    // 记录被删 / 没配 → null；这是技能特效的**唯一**口径（#1680 起旧版单特效已下线）。
    // 状态特效不在这里（#1670）：身上那一层由 `statuses.effect` 下发
    const effectOf = (id: number): EffectDto | null => (id ? (effectsById?.get(id) ?? null) : null);
    dto.effect = effectOf(row.effect_id);
    // 目标伴随特效（#1752）：与 effect 同一套展开口径（id → 完整记录，0 → null）。
    // 两条各自独立：可以只配动作、只配目标，也可以两条都配
    dto.targetEffect = effectOf(row.target_effect_id);
    // 释放音效（#1767）：原样下发路径（客户端按 resources 相对路径加载），空串 = 不播
    dto.castAudio = row.cast_audio;
    dto.cooldowns = parseCooldownsJson(row.cooldowns);
    dto.mpCosts = parseMpCostsJson(row.mp_costs);
    // 按等级动作速度（#2389）：0 = 继承角色基础倍率；空数组 = 全部继承
    dto.actionSpeeds = parseActionSpeedsJson(row.action_speeds);
    // 按等级升级等级条件（2026-12-26）：0 = 不限；空数组 = 全部不限
    dto.upgradeLevelReqs = parseUpgradeLevelReqsJson(row.upgrade_level_reqs);
    dto.distance = row.distance;
    dto.aoeRadius = row.aoe_radius;
    dto.maxTargets = row.max_targets;
    dto.levelReq = row.level_req;
    dto.description = row.description;
    dto.damageCoefficients = parseDamageCoefficients(row.damage_coefficients);
    dto.statusId = row.status_id;
    dto.requireTarget = row.require_target === 1;
    dto.canAuto = row.can_auto === 1;
    dto.autoBorderKey = row.auto_border_key ?? "";
    dto.autoBorderEffect = null;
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

  @ApiPropertyOptional({ description: "关键字：模糊匹配 id、技能名、动作、描述" })
  @IsOptional()
  @IsString({ message: "关键字必须是字符串" })
  declare keyword?: string;

  @ApiPropertyOptional({ description: `分类筛选：${SKILL_CATEGORY_VALUES.join(" / ")}`, enum: SKILL_CATEGORY_VALUES })
  @IsOptional()
  @IsIn(SKILL_CATEGORY_VALUES, { message: `category 必须是 ${SKILL_CATEGORY_VALUES.join(" / ")} 之一` })
  category?: string;

  @ApiPropertyOptional({ description: `职业筛选：${ROLE_OCCUPATION_CODES.join(" / ")}`, enum: ROLE_OCCUPATION_CODES })
  @IsOptional()
  @IsIn(ROLE_OCCUPATION_CODES, { message: `occupation 必须是 ${ROLE_OCCUPATION_CODES.join(" / ")} 之一` })
  occupation?: string;

  @ApiPropertyOptional({ description: `释放行为筛选：${SKILL_BEHAVIOR_VALUES.join(" / ")}`, enum: SKILL_BEHAVIOR_VALUES })
  @IsOptional()
  @IsIn(SKILL_BEHAVIOR_VALUES, { message: `behavior 必须是 ${SKILL_BEHAVIOR_VALUES.join(" / ")} 之一` })
  behavior?: string;

  @ApiPropertyOptional({ description: `目标类型筛选：${SKILL_TARGET_TYPE_VALUES.join(" / ")}`, enum: SKILL_TARGET_TYPE_VALUES })
  @IsOptional()
  @IsIn(SKILL_TARGET_TYPE_VALUES, { message: `targetType 必须是 ${SKILL_TARGET_TYPE_VALUES.join(" / ")} 之一` })
  targetType?: string;

  @ApiPropertyOptional({ description: "是否可自动释放：0 否 / 1 是（不传 = 不限）", enum: ["0", "1"] })
  @IsOptional()
  @IsIn(["0", "1"], { message: "canAuto 只能是 0 或 1" })
  canAuto?: string;

  @ApiPropertyOptional({ description: "是否基础攻击：0 否 / 1 是（不传 = 不限）", enum: ["0", "1"] })
  @IsOptional()
  @IsIn(["0", "1"], { message: "basic 只能是 0 或 1" })
  basic?: string;

  @ApiPropertyOptional({ description: "是否挂载状态：0 否 / 1 是（不传 = 不限）", enum: ["0", "1"] })
  @IsOptional()
  @IsIn(["0", "1"], { message: "hasStatus 只能是 0 或 1" })
  hasStatus?: string;

  @ApiPropertyOptional({ description: "是否配置任一特效：0 否 / 1 是（不传 = 不限）", enum: ["0", "1"] })
  @IsOptional()
  @IsIn(["0", "1"], { message: "hasEffect 只能是 0 或 1" })
  hasEffect?: string;

  @ApiPropertyOptional({ description: "最低学习等级（含）", minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "minLevelReq 必须是整数" })
  @Min(0, { message: "minLevelReq 不能为负" })
  minLevelReq?: number;

  @ApiPropertyOptional({ description: "最高学习等级（含）", minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "maxLevelReq 必须是整数" })
  @Min(0, { message: "maxLevelReq 不能为负" })
  maxLevelReq?: number;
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

  @ApiPropertyOptional({
    description:
      "是否为基础攻击技能（#1743）：每个职业的「普通攻击」。\n\n" +
      "打开后分类 / 目标类型 / 释放行为 / 等级需求 / 挂载状态（不挂）/ 特殊效果全部固定 —— " +
      "传了别的值也不认，服务端落库前一律归一。冷却、蓝耗、动作速度与伤害系数按等级可配，" +
      "未配冷却 / 蓝耗默认 1 秒 / 0 点，伤害系数不能为空（其余与普通技能同一套上限与升级口径）。",
  })
  @IsOptional()
  @IsBoolean({ message: "isBasicAttack 必须是布尔值" })
  isBasicAttack?: boolean;

  @ApiPropertyOptional({ description: "分类：0 主动 / 1 被动 / 2 状态 / 3 回复", enum: SKILL_CATEGORY_VALUES })
  @IsOptional()
  @IsIn(SKILL_CATEGORY_VALUES, { message: `category 必须是 ${SKILL_CATEGORY_VALUES.join(" / ")} 之一` })
  category?: string;

  @ApiPropertyOptional({
    description:
      "目标类型：0 区域 / 1 单体 / 2 群体 / 3 自身。\n\n" +
      "区域(0)恒跟随鼠标位置释放，写入时服务端自动归一 canAuto = false、requireTarget = false、autoBorderKey 为空",
    enum: SKILL_TARGET_TYPE_VALUES,
  })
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

  @ApiPropertyOptional({
    description:
      "动作伴随特效：引用一条特效记录的 id（#1742）。0 = 取消配置（只播动作）；不传则不改",
    minimum: 0,
  })
  @IsOptional()
  @IsInt({ message: "effectId 必须是整数" })
  @Min(0, { message: "effectId 不能小于 0" })
  effectId?: number;

  @ApiPropertyOptional({
    description:
      "目标伴随特效：引用一条特效记录的 id（#1752）。0 = 取消配置；不传则不改。\n\n" +
      "与 effectId 的分工只有「贴谁」：effectId 贴施法者，这条贴目标 —— " +
      "单体贴被打的那只怪，区域 / 群体贴落点。自身技能（targetType=3）配非 0 会被 400 拒掉。",
    minimum: 0,
  })
  @IsOptional()
  @IsInt({ message: "targetEffectId 必须是整数" })
  @Min(0, { message: "targetEffectId 不能小于 0" })
  targetEffectId?: number;

  @ApiPropertyOptional({
    description:
      "释放音效（#1767）：`audio/` 下的资源相对路径、带扩展名（如 `audio/skill-1000.wav`）；" +
      "空串 = 不播。只能英文文件名，扩展名限 wav / mp3 / ogg / m4a",
    maxLength: 200,
  })
  @IsOptional()
  @IsString({ message: "castAudio 必须是字符串" })
  @MaxLength(200, { message: "释放音效路径不能超过 200 字" })
  castAudio?: string;

  @ApiPropertyOptional({
    description:
      "按等级的冷却（秒；**整份替换**，不传则不改）。空数组 = 0（不限制）。\n\n" +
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

  @ApiPropertyOptional({
    description:
      "按等级的蓝耗（点法力；**整份替换**，不传则不改）。空数组 = 0（不消耗）。\n\n" +
      `最多 ${SKILL_MP_COST_MAX_LEVELS} 档，单档 0~${SKILL_MP_COST_LIMIT} 点（0 = 该级不耗蓝）。`,
    type: [Number],
  })
  @IsOptional()
  @IsArray({ message: "mpCosts 必须是数组" })
  @ArrayMaxSize(SKILL_MP_COST_MAX_LEVELS, { message: `mpCosts 最多 ${SKILL_MP_COST_MAX_LEVELS} 档` })
  @IsInt({ each: true, message: "mpCosts 的每一档都必须是整数" })
  @Min(0, { each: true, message: "mpCosts 不能有负数" })
  @Max(SKILL_MP_COST_LIMIT, { each: true, message: `mpCosts 单档不能大于 ${SKILL_MP_COST_LIMIT}` })
  mpCosts?: number[];

  @ApiPropertyOptional({
    description:
      "按等级的动作速度（#2389；每秒循环几次，**整份替换**，不传则不改）。空数组 = 全部继承角色基础倍率。\n\n" +
      `0 = 该级继承角色该动作的基础倍率；最多 ${SKILL_ACTION_SPEED_MAX_LEVELS} 档，单档 0~${SKILL_ACTION_SPEED_LIMIT} 轮/秒。`,
    type: [Number],
  })
  @IsOptional()
  @IsArray({ message: "actionSpeeds 必须是数组" })
  @ArrayMaxSize(SKILL_ACTION_SPEED_MAX_LEVELS, { message: `actionSpeeds 最多 ${SKILL_ACTION_SPEED_MAX_LEVELS} 档` })
  @IsNumber({}, { each: true, message: "actionSpeeds 的每一档都必须是数字" })
  @Min(0, { each: true, message: "actionSpeeds 不能有负数" })
  @Max(SKILL_ACTION_SPEED_LIMIT, { each: true, message: `actionSpeeds 单档不能大于 ${SKILL_ACTION_SPEED_LIMIT}` })
  actionSpeeds?: number[];

  @ApiPropertyOptional({
    description:
      "按等级的升级等级条件（2026-12-26，**整份替换**，不传则不改）：下标 + 1 = 目标技能等级，" +
      "值 = 升到该级所需角色累计等级；0 / 留空 = 不限，超出数组长度取最后一档。\n\n" +
      `最多 ${SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS} 档，单档 0~${SKILL_UPGRADE_LEVEL_REQ_MAX} 的整数。`,
    type: [Number],
  })
  @IsOptional()
  @IsArray({ message: "upgradeLevelReqs 必须是数组" })
  @ArrayMaxSize(SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS, {
    message: `upgradeLevelReqs 最多 ${SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS} 档`,
  })
  @IsInt({ each: true, message: "upgradeLevelReqs 的每一档都必须是整数" })
  @Min(0, { each: true, message: "upgradeLevelReqs 不能有负数" })
  @Max(SKILL_UPGRADE_LEVEL_REQ_MAX, { each: true, message: `upgradeLevelReqs 单档不能大于 ${SKILL_UPGRADE_LEVEL_REQ_MAX}` })
  upgradeLevelReqs?: number[];

  @ApiPropertyOptional({
    description: "施法距离：施法者到落点的最大距离，超出无法释放（0 = 不限距离）。不是伤害半径",
    minimum: 0,
    maximum: 100000,
  })
  @IsOptional()
  @IsNumber({}, { message: "distance 必须是数字" })
  @Min(0, { message: "distance 不能小于 0" })
  @Max(100000, { message: "distance 不能大于 100000" })
  distance?: number;

  @ApiPropertyOptional({
    description: "伤害半径（区域 / 群体技能，以落点为中心；0 = 沿用施法距离 distance）",
    minimum: 0,
    maximum: 100000,
  })
  @IsOptional()
  @IsNumber({}, { message: "aoeRadius 必须是数字" })
  @Min(0, { message: "aoeRadius 不能小于 0" })
  @Max(100000, { message: "aoeRadius 不能大于 100000" })
  aoeRadius?: number;

  @ApiPropertyOptional({
    description: `最大命中目标数（区域 / 群体技能；0 = 沿用默认 8，上限 ${AOE_TARGETS_HARD_CAP}）`,
    minimum: 0,
    maximum: AOE_TARGETS_HARD_CAP,
  })
  @IsOptional()
  @IsInt({ message: "maxTargets 必须是整数" })
  @Min(0, { message: "maxTargets 不能小于 0" })
  @Max(AOE_TARGETS_HARD_CAP, { message: `maxTargets 不能大于 ${AOE_TARGETS_HARD_CAP}` })
  maxTargets?: number;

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

  @ApiPropertyOptional({ description: "是否要求有合法目标（区域技能固定为 false，跟随鼠标位置释放）" })
  @IsOptional()
  @IsBoolean({ message: "requireTarget 必须是布尔值" })
  requireTarget?: boolean;

  @ApiPropertyOptional({ description: "是否可被自动战斗 / 挂机释放（区域技能不允许自动释放，传 true 也会被归一成 false）" })
  @IsOptional()
  @IsBoolean({ message: "canAuto 必须是布尔值" })
  canAuto?: boolean;

  @ApiPropertyOptional({
    description: "客户端右键允许自动释放后的快捷栏边框 key（border-<编号> 或空串；区域技能固定为空串）",
  })
  @IsOptional()
  @IsString({ message: "autoBorderKey 必须是字符串" })
  @Matches(/^(|border-\d+)$/, { message: "autoBorderKey 必须是 border-<编号> 或留空" })
  @MaxLength(32, { message: "autoBorderKey 不能超过 32 个字符" })
  autoBorderKey?: string;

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
 * 新增技能的入参（#372 怪物技能 / #1696 起角色技能也开）
 *
 * 角色技能曾经不许从后台造，理由是「id 被技能栏 / 快捷键 / 存档引用，清单固定在生成物里」。
 * 这半句**已经过期**：客户端 `oeccupationSkills` 现在按配置快照的 `occupation` 重建，
 * 新建一个 `owner=role` 的技能会直接出现在对应职业的技能列表里（升级走
 * `POST /roles/:id/skill-upgrade`，不再需要改客户端代码）。
 *
 * id 仍然分段（见 `common/constants/config-id`）：角色 1000–8999 / 怪物 9000–9999，
 * 归属与段位不一致由 service 拒掉 —— 段位就是归属的另一种写法。
 *
 * 其余字段继承 `UpdateSkillDto`（可选）：没传的走建行默认值（见 service 的 `createSkill`）。
 */
export class CreateSkillDto extends UpdateSkillDto {
  @ApiProperty({ description: "技能 id（角色 1000~8999 / 怪物 9000~9999），如 \"9012\" / \"1012\"" })
  @IsString({ message: "技能 id 必须是字符串" })
  @Matches(SKILL_ID_PATTERN, { message: `技能 id 必须是${idRuleText("skill")}` })
  id!: string;

  @ApiPropertyOptional({ description: "归属：role / monster（缺省按 id 段推断）", enum: SKILL_OWNER_VALUES })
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
