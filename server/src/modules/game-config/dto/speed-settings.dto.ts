import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsNumber, Max, Min, ValidateNested } from "class-validator";
import { ROLE_ACTION_LABELS } from "../../../common/constants/role-actions";
import { MONSTER_ACTION_LABELS } from "../../../common/constants/monster-actions";
import {
  ACTION_SPEED_MAX,
  ACTION_SPEED_MIN,
  RUN_SPEED_MAX,
  RUN_SPEED_MIN,
  WALK_SPEED_MAX,
  WALK_SPEED_MIN,
} from "../../../common/constants/speed-settings";

/**
 * 角色动作速度表（每个动作一个「每秒循环次数」）
 *
 * 键集与中文名唯一权威在 `common/constants/role-actions.ts`，与怪物表（`MonsterSpeedRateDto`）
 * 独立：角色 11 段、各自资源顺序不同。字段逐个列出而不是 `Record<string, number>`：
 * 管理端表单 / 客户端契约要按这 11 个键逐一校验，写成自由对象等于让「少配一个动作」静默退回 1 轮/秒。
 */
export class RoleSpeedRateDto {
  @ApiProperty({ description: `${ROLE_ACTION_LABELS.stand}（每秒循环次数）`, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.stand}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  stand: number;

  @ApiProperty({ description: `${ROLE_ACTION_LABELS.walk}（每秒循环次数）`, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.walk}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  walk: number;

  @ApiProperty({ description: `${ROLE_ACTION_LABELS.run}（每秒循环次数）`, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.run}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  run: number;

  @ApiProperty({ description: `${ROLE_ACTION_LABELS.other}（每秒循环次数）`, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.other}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  other: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.attack_crit, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 4 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.attack_crit}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_crit: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.attack_normal, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 4 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.attack_normal}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_normal: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.attack_jump, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.attack_jump}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_jump: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.attack_remote, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.attack_remote}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_remote: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.crouch, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.crouch}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  crouch: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.injured, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.injured}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  injured: number;

  @ApiProperty({ description: ROLE_ACTION_LABELS.die, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${ROLE_ACTION_LABELS.die}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  die: number;
}

/**
 * 怪物动作速度表（5 段，键集 / 中文名 / 帧段顺序见 `common/constants/monster-actions.ts`）
 *
 * 与角色完全分开：怪物素材没有角色的 11 段，只有这 5 段有帧；#1251 起普攻与技能施法
 * 统一播 `attack` 段。
 */
export class MonsterSpeedRateDto {
  @ApiProperty({ description: MONSTER_ACTION_LABELS.stand, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${MONSTER_ACTION_LABELS.stand}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  stand: number;

  @ApiProperty({ description: MONSTER_ACTION_LABELS.walk, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${MONSTER_ACTION_LABELS.walk}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  walk: number;

  @ApiProperty({ description: MONSTER_ACTION_LABELS.attack, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 2 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${MONSTER_ACTION_LABELS.attack}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack: number;

  @ApiProperty({ description: MONSTER_ACTION_LABELS.injured, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 2 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${MONSTER_ACTION_LABELS.injured}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  injured: number;

  @ApiProperty({ description: MONSTER_ACTION_LABELS.die, minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: `${MONSTER_ACTION_LABELS.die}速度必须是数字` })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  die: number;
}

/** 动作速度与移动速度（GET / PUT 的响应；快照 `speedSettings` 段同形） */
export class SpeedSettingsDto {
  @ApiProperty({
    description:
      "角色各动作的基础倍率（每秒循环次数，11 段）。技能配置了按等级的 `actionSpeeds` 时技能速度优先，" +
      "未配置 / 0 的动作继承这里的值；所有玩家共用这一份（不再按角色存档下发）",
    type: RoleSpeedRateDto,
  })
  @ValidateNested()
  @Type(() => RoleSpeedRateDto)
  roleSpeedRate: RoleSpeedRateDto;

  @ApiProperty({
    description: "怪物各动作的默认倍率（每秒循环次数，5 段）。怪物表现行的 `speed_rate` 逐怪覆盖，缺键继承这里的值",
    type: MonsterSpeedRateDto,
  })
  @ValidateNested()
  @Type(() => MonsterSpeedRateDto)
  monsterSpeedRate: MonsterSpeedRateDto;

  @ApiProperty({
    description: "角色动作键 → 中文名（唯一权威 `common/constants/role-actions.ts`，随快照下发客户端）",
    additionalProperties: { type: "string" },
    example: { stand: "站立", attack_remote: "远程攻击" },
  })
  roleActionLabels: Record<string, string>;

  @ApiProperty({
    description: "怪物动作键 → 中文名（唯一权威 `common/constants/monster-actions.ts`，随快照下发客户端）",
    additionalProperties: { type: "string" },
    example: { stand: "待机", attack: "攻击" },
  })
  monsterActionLabels: Record<string, string>;

  @ApiProperty({
    description: "走路速度（像素/秒）：鼠标左键、键盘 WASD、摇杆轻推、自动寻路的走路档共用；技能移速加成在此之上叠加",
    minimum: WALK_SPEED_MIN,
    maximum: WALK_SPEED_MAX,
    example: 64,
  })
  @IsInt({ message: "走路速度必须是整数" })
  @Min(WALK_SPEED_MIN, { message: `走路速度不能小于 ${WALK_SPEED_MIN} 像素/秒` })
  @Max(WALK_SPEED_MAX, { message: `走路速度不能超过 ${WALK_SPEED_MAX} 像素/秒（与服务端移动校验同尺）` })
  walkSpeed: number;

  @ApiProperty({
    description: "跑步速度（像素/秒）：鼠标右键、Shift、摇杆推满、自动寻路的跑步档共用；技能移速加成在此之上叠加",
    minimum: RUN_SPEED_MIN,
    maximum: RUN_SPEED_MAX,
    example: 128,
  })
  @IsInt({ message: "跑步速度必须是整数" })
  @Min(RUN_SPEED_MIN, { message: `跑步速度不能小于 ${RUN_SPEED_MIN} 像素/秒` })
  @Max(RUN_SPEED_MAX, { message: `跑步速度不能超过 ${RUN_SPEED_MAX} 像素/秒（与服务端移动校验同尺）` })
  runSpeed: number;

  @ApiProperty({ description: "最后修改时间（毫秒，0 = 从未改过）", example: 1762000000000 })
  updatedAt: number;
}

/**
 * 整份提交速度配置（PUT 全量替换）
 *
 * 不走部分更新：角色 11 段、怪物 5 段各自整表提交 + 整份校验，
 * 任何一项不合法都不落库（少配一个键等于让它悄悄退回 1 轮/秒）。
 */
export class UpdateSpeedSettingsDto {
  @ApiProperty({ description: "角色各动作的基础倍率（整份，11 段）", type: RoleSpeedRateDto })
  @ValidateNested()
  @Type(() => RoleSpeedRateDto)
  roleSpeedRate: RoleSpeedRateDto;

  @ApiProperty({ description: "怪物各动作的默认倍率（整份，5 段）", type: MonsterSpeedRateDto })
  @ValidateNested()
  @Type(() => MonsterSpeedRateDto)
  monsterSpeedRate: MonsterSpeedRateDto;

  @ApiProperty({ description: "走路速度（像素/秒）", minimum: WALK_SPEED_MIN, maximum: WALK_SPEED_MAX, example: 64 })
  @IsInt({ message: "走路速度必须是整数" })
  @Min(WALK_SPEED_MIN, { message: `走路速度不能小于 ${WALK_SPEED_MIN} 像素/秒` })
  @Max(WALK_SPEED_MAX, { message: `走路速度不能超过 ${WALK_SPEED_MAX} 像素/秒（与服务端移动校验同尺）` })
  walkSpeed: number;

  @ApiProperty({ description: "跑步速度（像素/秒）", minimum: RUN_SPEED_MIN, maximum: RUN_SPEED_MAX, example: 128 })
  @IsInt({ message: "跑步速度必须是整数" })
  @Min(RUN_SPEED_MIN, { message: `跑步速度不能小于 ${RUN_SPEED_MIN} 像素/秒` })
  @Max(RUN_SPEED_MAX, { message: `跑步速度不能超过 ${RUN_SPEED_MAX} 像素/秒（与服务端移动校验同尺）` })
  runSpeed: number;
}
