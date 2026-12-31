/**
 * 动作速度 / 移动速度配置（#2391，`speed_settings` 单行表）
 *
 * 所有「速度类」数值的唯一配置处（管理端「动作速度」页）：
 * - `roleSpeedRate`：角色 11 段动作的基础倍率（每秒循环几次，4 = 0.25s 一轮）；
 * - `monsterSpeedRate`：怪物 5 段动作的默认倍率（逐怪 `monster_presentation.speed_rate` 可覆盖）；
 * - `walkSpeed` / `runSpeed`：走 / 跑移动速度（像素/秒；后续技能移速加成在此之上叠加）。
 *
 * ## 角色与怪物是两套独立资源（#2428）
 * 键集、中文名、帧段顺序分别由 `common/constants/role-actions.ts` 与
 * `common/constants/monster-actions.ts` 定义，不共用一张表、不假设顺序一致。
 *
 * ## 合并口径（本页是兜底默认，别处配置优先）
 * - 角色动作速度：技能按等级的 `skills.action_speeds` 优先，否则用这里的角色动作倍率；
 * - 怪物动作速度：`monster_presentation.speed_rate` 逐怪覆盖，缺键用这里的怪物默认倍率；
 * - 移动速度：走 / 跑基础值只在这里配，技能加速在客户端乘在它之上。
 *
 * ## 值不在这里（#655）
 * 出厂值住在配置快照（`server/data/config-sync.sql` 的 `speed_settings` 行），由管理端导入；
 * 代码里只保留**键集与上下限**（DTO 校验、客户端契约、管理端输入框提示共用同一把尺）。
 * 缺行 / 坏数据由 service 启动自检点名报错，不静默补一份代码里的默认值。
 */

import { ROLE_ACTION_KEYS, ROLE_ACTION_LABELS, type RoleAction } from "./role-actions.ts";
import { MONSTER_ACTION_KEYS, MONSTER_ACTION_LABELS, type MonsterAction } from "./monster-actions.ts";

export { ROLE_ACTION_LABELS, MONSTER_ACTION_LABELS };

/** 角色动作键（11 项，唯一权威 `role-actions.ts`） */
export const ROLE_SPEED_RATE_ACTIONS = ROLE_ACTION_KEYS;
/** 怪物动作键（5 项，唯一权威 `monster-actions.ts`） */
export const MONSTER_SPEED_RATE_ACTIONS = MONSTER_ACTION_KEYS;

export type RoleSpeedRateAction = RoleAction;
export type MonsterSpeedRateAction = MonsterAction;

/** 角色动作速度表：每个角色动作一个「每秒循环次数」 */
export type RoleSpeedRateMap = Record<RoleSpeedRateAction, number>;
/** 怪物动作速度表：每个怪物动作一个「每秒循环次数」 */
export type MonsterSpeedRateMap = Record<MonsterSpeedRateAction, number>;

/** 动作速度（每秒循环次数）上下限：0.1 轮/秒 ~ 20 轮/秒（再快低于一帧，只剩闪烁） */
export const ACTION_SPEED_MIN = 0.1;
export const ACTION_SPEED_MAX = 20;

/** 走 / 跑移动速度（像素/秒）上下限：下限保证迈得动，上限与服务端移动校验 `movement.maxSpeed` 同尺（400） */
export const WALK_SPEED_MIN = 20;
export const WALK_SPEED_MAX = 400;
export const RUN_SPEED_MIN = 20;
export const RUN_SPEED_MAX = 400;

/** 生效中的速度配置（快照 `speedSettings` 段 / 管理端接口的形状，不含 updatedAt） */
export interface SpeedSettingsData {
  /** 角色各动作的基础倍率（技能未配动作速度时用它） */
  roleSpeedRate: RoleSpeedRateMap;
  /** 怪物各动作的默认倍率（逐怪未覆盖的动作键用它） */
  monsterSpeedRate: MonsterSpeedRateMap;
  /** 角色动作键 → 中文名（随快照下发，客户端和管理端读同一份） */
  roleActionLabels: Record<RoleSpeedRateAction, string>;
  /** 怪物动作键 → 中文名（随快照下发，客户端和管理端读同一份） */
  monsterActionLabels: Record<MonsterSpeedRateAction, string>;
  /** 走路速度（像素/秒）：左键 / WASD / 摇杆轻推 / 自动寻路走路档共用 */
  walkSpeed: number;
  /** 跑步速度（像素/秒）：右键 / Shift / 摇杆推满 / 自动寻路跑步档共用 */
  runSpeed: number;
}

/** 校验一张动作速度表（返回问题清单；空数组 = 合法） */
export function speedRateProblems(label: string, raw: unknown, actions: readonly string[]): string[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [`${label}必须是对象（动作 → 每秒循环次数）`];
  const source = raw as Record<string, unknown>;
  const problems: string[] = [];
  for (const action of actions) {
    const value = Number(source[action]);
    if (!Number.isFinite(value) || value < ACTION_SPEED_MIN || value > ACTION_SPEED_MAX) {
      problems.push(`${label}.${action} 必须在 ${ACTION_SPEED_MIN} ~ ${ACTION_SPEED_MAX} 之间（当前 ${JSON.stringify(source[action])}）`);
    }
  }
  return problems;
}

/** 校验整份速度配置（返回问题清单；空数组 = 合法） */
export function speedSettingsProblems(raw: unknown): string[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["速度配置必须是对象"];
  const source = raw as Record<string, unknown>;
  const problems = [
    ...speedRateProblems("角色动作速度", source.roleSpeedRate, ROLE_SPEED_RATE_ACTIONS),
    ...speedRateProblems("怪物默认动作速度", source.monsterSpeedRate, MONSTER_SPEED_RATE_ACTIONS),
  ];
  const walk = Number(source.walkSpeed);
  if (!Number.isFinite(walk) || walk < WALK_SPEED_MIN || walk > WALK_SPEED_MAX) {
    problems.push(`走路速度必须在 ${WALK_SPEED_MIN} ~ ${WALK_SPEED_MAX} 像素/秒之间（当前 ${JSON.stringify(source.walkSpeed)}）`);
  }
  const run = Number(source.runSpeed);
  if (!Number.isFinite(run) || run < RUN_SPEED_MIN || run > RUN_SPEED_MAX) {
    problems.push(`跑步速度必须在 ${RUN_SPEED_MIN} ~ ${RUN_SPEED_MAX} 像素/秒之间（当前 ${JSON.stringify(source.runSpeed)}）`);
  }
  return problems;
}
