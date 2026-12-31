import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import { BizCode } from "../../common/constants/biz-code";
import {
  ROLE_SPEED_RATE_ACTIONS,
  MONSTER_SPEED_RATE_ACTIONS,
  ROLE_ACTION_LABELS,
  MONSTER_ACTION_LABELS,
  RoleSpeedRateMap,
  MonsterSpeedRateMap,
  speedSettingsProblems,
} from "../../common/constants/speed-settings";
import { BizException } from "../../common/errors/biz.exception";
import { SpeedSettingsRepository } from "../../database/repositories/speed-settings.repository";
import { SpeedSettingsRow } from "../../database/rows";
import {
  RoleSpeedRateDto,
  MonsterSpeedRateDto,
  SpeedSettingsDto,
  UpdateSpeedSettingsDto,
} from "./dto/speed-settings.dto";

/**
 * 动作速度与移动速度（#2391）
 *
 * 管理端「动作速度」页读写这一份全服兜底默认（`speed_settings` 单行表）：
 * - 角色动作倍率：技能按等级的 `actionSpeeds` 优先，未配 / 0 的动作继承这里；
 * - 怪物默认动作倍率：逐怪 `monster_presentation.speed_rate` 在其上覆盖；
 * - 走 / 跑移动速度：后续技能移速加成在它之上叠加。
 *
 * ## 读法
 * 每次现读库（与 `RuntimeParamsService` / `GuideSettingsService` 同一取向）：调用方只有
 * 快照（进游戏一次）与管理端（改完回读），频率极低，缓存反而要处理失效。
 *
 * ## 空值 / 坏数据
 * 缺行或字段不合法时读出来就是 0（客户端 `resolveActionRate` / `loopRateOf` 对非正数
 * 退回 1 轮/秒，不会让动画片段算出 0 帧率），并在启动自检里点名报错 —— 不在这里补一份
 * 代码里的出厂值（#655：值只在配置快照里）。
 */
@Injectable()
export class SpeedSettingsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SpeedSettingsService.name);

  constructor(private readonly repository: SpeedSettingsRepository) {}

  /** 启动自检：行必须在、JSON 必须能解析、角色 11 段 / 怪物 5 段动作键与走跑速度必须齐全合法 */
  onApplicationBootstrap(): void {
    const row = this.repository.get();
    if (!row) {
      this.logger.error("speed_settings 没有行（id = 1）—— 动作速度与走跑速度全部无值。到管理端导入配置快照");
      return;
    }
    const problems = this.rowProblems(row);
    if (problems.length > 0) {
      this.logger.error(`speed_settings 配置不完整：${problems.join("；")}（客户端会按 1 轮/秒 / 0 像素每秒处理，到管理端「动作速度」页修正）`);
    }
  }

  /** 当前生效值（管理端读 + 快照下发用；含 updatedAt） */
  get(): SpeedSettingsDto {
    const row = this.repository.get();
    const dto = new SpeedSettingsDto();
    dto.roleSpeedRate = toRoleRateDto(row?.role_speed_rate);
    dto.monsterSpeedRate = toMonsterRateDto(row?.monster_speed_rate);
    dto.roleActionLabels = { ...ROLE_ACTION_LABELS };
    dto.monsterActionLabels = { ...MONSTER_ACTION_LABELS };
    dto.walkSpeed = positiveInt(row?.walk_speed);
    dto.runSpeed = positiveInt(row?.run_speed);
    dto.updatedAt = Number(row?.updated_at) || 0;
    return dto;
  }

  /** 整份替换（校验不过 → 40000，且不落库） */
  update(dto: UpdateSpeedSettingsDto): SpeedSettingsDto {
    const roleSpeedRate = toRoleRateMap(dto.roleSpeedRate);
    const monsterSpeedRate = toMonsterRateMap(dto.monsterSpeedRate);
    const walkSpeed = Number(dto.walkSpeed);
    const runSpeed = Number(dto.runSpeed);
    const problems = speedSettingsProblems({ roleSpeedRate, monsterSpeedRate, walkSpeed, runSpeed });
    if (problems.length > 0) {
      throw new BizException(BizCode.PARAM_INVALID, problems.join("；"));
    }
    const row: SpeedSettingsRow = {
      id: 1,
      role_speed_rate: JSON.stringify(roleSpeedRate),
      monster_speed_rate: JSON.stringify(monsterSpeedRate),
      walk_speed: walkSpeed,
      run_speed: runSpeed,
      updated_at: Date.now(),
    };
    this.repository.update(row);
    return this.get();
  }

  /** 行内容的可读问题清单（启动自检用） */
  private rowProblems(row: SpeedSettingsRow): string[] {
    const parsed = (text: string | undefined): unknown => {
      if (!text) return {};
      try {
        return JSON.parse(text);
      } catch {
        return { __parseError: true };
      }
    };
    const role = parsed(row.role_speed_rate);
    const monster = parsed(row.monster_speed_rate);
    if (role && typeof role === "object" && "__parseError" in (role as Record<string, unknown>)) {
      this.logger.error("speed_settings.role_speed_rate 不是合法 JSON");
    }
    if (monster && typeof monster === "object" && "__parseError" in (monster as Record<string, unknown>)) {
      this.logger.error("speed_settings.monster_speed_rate 不是合法 JSON");
    }
    return speedSettingsProblems({
      roleSpeedRate: role,
      monsterSpeedRate: monster,
      walkSpeed: row.walk_speed,
      runSpeed: row.run_speed,
    });
  }
}

/** 解析一列 JSON 对象（坏 JSON / 空列 → 空对象） */
function parseRateMap(text: string | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 列 JSON → DTO（角色 11 / 怪物 5 个动作键恒齐全；坏值 / 缺键写 0，管理端表单据此提示未配） */
function toRateDto<T extends object>(text: string | undefined, actions: readonly string[], ctor: new () => T): T {
  const source = parseRateMap(text);
  const dto = new ctor();
  const target = dto as unknown as Record<string, number>;
  for (const action of actions) {
    const value = Number(source[action]);
    target[action] = Number.isFinite(value) && value > 0 ? value : 0;
  }
  return dto;
}

function toRoleRateDto(text: string | undefined): RoleSpeedRateDto {
  return toRateDto(text, ROLE_SPEED_RATE_ACTIONS, RoleSpeedRateDto);
}

function toMonsterRateDto(text: string | undefined): MonsterSpeedRateDto {
  return toRateDto(text, MONSTER_SPEED_RATE_ACTIONS, MonsterSpeedRateDto);
}

/** 入参 DTO → 纯对象（角色 11 / 怪物 5 个动作键；顺带挡掉 undefined / 非数） */
function toRateMap<T extends object>(rate: T | undefined, actions: readonly string[]): Record<string, number> {
  const source = (rate ?? {}) as unknown as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const action of actions) {
    out[action] = Number(source[action]);
  }
  return out;
}

function toRoleRateMap(rate: RoleSpeedRateDto | undefined): RoleSpeedRateMap {
  return toRateMap(rate, ROLE_SPEED_RATE_ACTIONS) as RoleSpeedRateMap;
}

function toMonsterRateMap(rate: MonsterSpeedRateDto | undefined): MonsterSpeedRateMap {
  return toRateMap(rate, MONSTER_SPEED_RATE_ACTIONS) as MonsterSpeedRateMap;
}

/** 非负整数（列值坏 → 0） */
function positiveInt(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}
