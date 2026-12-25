import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsInt, IsNumber, Max, Min, ValidateNested } from "class-validator";
import {
  ACTION_SPEED_MAX,
  ACTION_SPEED_MIN,
  RUN_SPEED_MAX,
  RUN_SPEED_MIN,
  WALK_SPEED_MAX,
  WALK_SPEED_MIN,
} from "../../../common/constants/speed-settings";

/**
 * 角色 / 怪物的一张动作速度表（每个动作一个「每秒循环次数」）
 *
 * 键名与客户端 `types/animation.ACTION` 逐字一致（动作枚举值）；字段逐个列出而不是
 * `Record<string, number>`：管理端表单 / 客户端契约都要按这 12 个键逐一校验，写成自由
 * 对象等于让「少配一个动作」静默退回 1 轮/秒。
 */
export class SpeedRateDto {
  @ApiProperty({ description: "站立（每秒循环次数，4 帧/轮）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "站立速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  stand: number;

  @ApiProperty({ description: "走路（每秒循环次数）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "走路速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  walk: number;

  @ApiProperty({ description: "跑动（每秒循环次数）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "跑动速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  run: number;

  @ApiProperty({ description: "攻击（怪物专用动作）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "攻击速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack: number;

  @ApiProperty({ description: "近战攻击", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 4 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "近战攻击速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_near: number;

  @ApiProperty({ description: "技能攻击（动作 1）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "技能攻击速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_skill_1: number;

  @ApiProperty({ description: "攻击 2（test3）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "攻击 2 速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  test3: number;

  @ApiProperty({ description: "释放技能 / 法师攻击 / 道士攻击", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 4 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "施法速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  attack_far: number;

  @ApiProperty({ description: "受伤", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "受伤速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  injured: number;

  @ApiProperty({ description: "动作 A1", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "A1 速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  a1: number;

  @ApiProperty({ description: "死亡", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "死亡速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  die: number;

  @ApiProperty({ description: "测试动作（test1）", minimum: ACTION_SPEED_MIN, maximum: ACTION_SPEED_MAX, example: 1 })
  @IsNumber({ allowNaN: false, allowInfinity: false }, { message: "测试动作速度必须是数字" })
  @Min(ACTION_SPEED_MIN, { message: `动作速度不能小于 ${ACTION_SPEED_MIN} 轮/秒` })
  @Max(ACTION_SPEED_MAX, { message: `动作速度不能超过 ${ACTION_SPEED_MAX} 轮/秒` })
  test1: number;
}

/** 动作速度与移动速度（GET / PUT 的响应；快照 `speedSettings` 段同形） */
export class SpeedSettingsDto {
  @ApiProperty({
    description:
      "角色各动作的基础倍率（每秒循环次数）。技能配置了按等级的 `actionSpeeds` 时技能速度优先，" +
      "未配置 / 0 的动作继承这里的值；所有玩家共用这一份（不再按角色存档下发）",
    type: SpeedRateDto,
  })
  @ValidateNested()
  @Type(() => SpeedRateDto)
  roleSpeedRate: SpeedRateDto;

  @ApiProperty({
    description:
      "怪物各动作的默认倍率（每秒循环次数）。怪物表现行的 `speed_rate` 逐怪覆盖，缺键继承这里的值",
    type: SpeedRateDto,
  })
  @ValidateNested()
  @Type(() => SpeedRateDto)
  monsterSpeedRate: SpeedRateDto;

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
 * 不走部分更新：角色 / 怪物动作表是「12 个键一份」的整表，只改一半键等于让另一半
 * 悄悄退回 1 轮/秒；整份提交 + 整份校验，任何一项不合法都不落库。
 */
export class UpdateSpeedSettingsDto {
  @ApiProperty({ description: "角色各动作的基础倍率（整份）", type: SpeedRateDto })
  @ValidateNested()
  @Type(() => SpeedRateDto)
  roleSpeedRate: SpeedRateDto;

  @ApiProperty({ description: "怪物各动作的默认倍率（整份）", type: SpeedRateDto })
  @ValidateNested()
  @Type(() => SpeedRateDto)
  monsterSpeedRate: SpeedRateDto;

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
