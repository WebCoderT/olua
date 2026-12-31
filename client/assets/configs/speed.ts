import { ACTION } from "../types/animation";
import type { SpeedRate } from "../types/animation";

/**
 * 动作速度与走 / 跑移动速度（#2391 / #2428）
 *
 * **唯一写入处 = 服务端 `speed_settings` 单行表**（管理端「动作速度」页可改），
 * 随 `GET /game-config` 配置快照的 `speedSettings` 段下发，进游戏前契约必到
 * （`configs/game-config.ts` 的 `SNAPSHOT_SECTIONS` 列了这一段）。
 * 客户端**没有**第二份出厂值（#724 / #2391）：初始全 0 = 快照没到 ——
 * 动作倍率 0 经 `resolveActionRate` 兜 1，走 / 跑速度 0 只在加载期存在。
 *
 * ## 角色与怪物是两套独立资源
 * 键集、中文名、帧段顺序分别由服务端 `role-actions.ts` / `monster-actions.ts` 定义，
 * 随快照的 `roleActionLabels` / `monsterActionLabels` 下发；客户端**不写中文名**，
 * 只按各自键集收速率（由 `tools/audit-shared-data.cjs` 逐值比对两端键集）。
 *
 * ## 本段是「兜底默认」，更具体的覆盖优先
 * - 角色动作：技能按等级配的 `actionSpeeds` 优先（#2389，`resolveActionRate`），
 *   未配 / 0 的动作继承这里的 `roleSpeedRate[action]`；
 * - 怪物动作：逐怪的 `speed_rate` 覆盖优先（合成在 `game-config.applyMonsterPresentation`，
 *   兜底是这里的 `monsterSpeedRate`）；
 * - 走 / 跑速度（像素/秒）：只有这里配，后续技能移速加成在它之上叠加。
 *
 * ## 对象引用恒定、原地改字段
 * 消费方（`RoleDisplay` / `AutoBattle` / `RoleAppearance` / `EffectManager` / `PreloadManager`）
 * 在模块加载时就拿到 `speedSettings` 的引用，覆写必须是「改字段」而不是「换对象」。
 */
export interface SpeedSettingsRuntime {
  /** 角色 11 段动作基础倍率（每秒循环几次；技能等级未配时的兜底） */
  roleSpeedRate: SpeedRate;
  /** 怪物 5 段动作默认倍率（逐怪 `speed_rate` 缺键时的兜底） */
  monsterSpeedRate: SpeedRate;
  /** 角色动作键 → 中文名（服务端快照下发，客户端不写死） */
  roleActionLabels: Record<string, string>;
  /** 怪物动作键 → 中文名（服务端快照下发，客户端不写死） */
  monsterActionLabels: Record<string, string>;
  /** 走路速度（像素/秒）：左键 / WASD / 摇杆轻推 / 自动寻路走路档共用 */
  walkSpeed: number;
  /** 跑步速度（像素/秒）：右键 / Shift / 摇杆推满 / 自动寻路跑步档共用 */
  runSpeed: number;
}

/** 角色动作键（11 项，与服务端 `ROLE_ACTION_KEYS` 逐值一致，按帧段顺序） */
export const ROLE_ACTION_KEYS: ACTION[] = [
  ACTION.STAND,
  ACTION.WALK,
  ACTION.RUN,
  ACTION.OTHER,
  ACTION.ATTACK_CRIT,
  ACTION.ATTACK_NORMAL,
  ACTION.ATTACK_JUMP,
  ACTION.ATTACK_REMOTE,
  ACTION.CROUCH,
  ACTION.INJURED,
  ACTION.DIE,
];

/** 怪物动作键（5 项，与服务端 `MONSTER_ACTION_KEYS` 逐值一致，按帧段顺序） */
export const MONSTER_ACTION_KEYS: ACTION[] = [
  ACTION.STAND,
  ACTION.WALK,
  ACTION.ATTACK,
  ACTION.INJURED,
  ACTION.DIE,
];

/**
 * 数值边界（与服务端 `common/constants/speed-settings.ts` 同值，客户端不能跨端 import）
 * 供快照契约校验用；`client/tools/test-speed-settings.cjs` 钉着两端同值。
 */
export const ACTION_SPEED_MIN = 0.1;
export const ACTION_SPEED_MAX = 20;
export const WALK_SPEED_MIN = 20;
export const WALK_SPEED_MAX = 400;
export const RUN_SPEED_MIN = 20;
export const RUN_SPEED_MAX = 400;

function emptyRate(keys: readonly ACTION[]): SpeedRate {
  const rate = {} as SpeedRate;
  for (const action of keys) rate[action] = 0;
  return rate;
}

/** 生效中的动作速度与走跑速度（初始全 0 = 快照没到；进游戏后就是服务端给的值） */
export const speedSettings: SpeedSettingsRuntime = {
  roleSpeedRate: emptyRate(ROLE_ACTION_KEYS),
  monsterSpeedRate: emptyRate(MONSTER_ACTION_KEYS),
  roleActionLabels: {},
  monsterActionLabels: {},
  walkSpeed: 0,
  runSpeed: 0,
};

function applySpeedRate(target: SpeedRate, raw: unknown, keys: readonly ACTION[]): void {
  if (!raw || typeof raw !== "object") return;
  const source = raw as Record<string, unknown>;
  for (const action of keys) {
    const value = Number(source[action]);
    // 只认有限正数：服务端漏键 / 坏值保持当前值，不把倍率覆写成 0 / NaN
    if (Number.isFinite(value) && value > 0) target[action] = value;
  }
}

function applyLabels(target: Record<string, string>, raw: unknown): void {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    const value = source[key];
    if (typeof value === "string" && value) target[key] = value;
  }
}

/** 快照下发形状：角色 11 键 / 怪物 5 键各自独立，与生成类型 `SpeedSettings` 对齐 */
export interface SpeedSettingsSnapshot {
  roleSpeedRate?: Record<string, number>;
  monsterSpeedRate?: Record<string, number>;
  roleActionLabels?: Record<string, string>;
  monsterActionLabels?: Record<string, string>;
  walkSpeed?: number;
  runSpeed?: number;
}

/**
 * 覆写动作速度、动作中文名与走跑速度（快照 `speedSettings` 段到达时调一次）
 *
 * 与 `configs/drop.applyDropRuntime` 同口径：按字段类型分派，坏字段保留当前值。
 */
export function applySpeedSettings(raw: SpeedSettingsSnapshot | undefined | null): void {
  if (!raw || typeof raw !== "object") return;
  applySpeedRate(speedSettings.roleSpeedRate, raw.roleSpeedRate, ROLE_ACTION_KEYS);
  applySpeedRate(speedSettings.monsterSpeedRate, raw.monsterSpeedRate, MONSTER_ACTION_KEYS);
  applyLabels(speedSettings.roleActionLabels, raw.roleActionLabels);
  applyLabels(speedSettings.monsterActionLabels, raw.monsterActionLabels);
  const walk = Number(raw.walkSpeed);
  if (Number.isFinite(walk) && walk > 0) speedSettings.walkSpeed = walk;
  const run = Number(raw.runSpeed);
  if (Number.isFinite(run) && run > 0) speedSettings.runSpeed = run;
}

/**
 * 快照 `speedSettings` 段的形状校验（由 `game-config.checkSnapshotContract` 调用）
 *
 * 角色 11 键 / 怪物 5 键各自齐全、值在服务端同尺上下限内；走 / 跑速度必须是
 * 上下限内的有限数 —— 丢了动作键的角色会没有动作倍率，丢速度会让角色原地不动，
 * 都属于「有值但玩不了」，必须在契约层拦住。
 */
export function collectSpeedSettingsProblems(raw: Record<string, unknown>, problems: Array<{ key: string; label: string; reason: string }>): void {
  const checkRate = (field: string, label: string, keys: readonly ACTION[]) => {
    const rate = raw[field];
    if (!rate || typeof rate !== "object" || Array.isArray(rate)) {
      problems.push({ key: "speedSettings", label: "动作速度与移动速度", reason: `${label}（${field}）不是对象` });
      return;
    }
    const source = rate as Record<string, unknown>;
    for (const action of keys) {
      const value = source[action];
      if (typeof value !== "number" || !Number.isFinite(value) || value < ACTION_SPEED_MIN || value > ACTION_SPEED_MAX) {
        problems.push({
          key: "speedSettings",
          label: "动作速度与移动速度",
          reason: `${label}（${field}）的 ${action} 需在 ${ACTION_SPEED_MIN} ~ ${ACTION_SPEED_MAX} 之间`,
        });
      }
    }
  };
  checkRate("roleSpeedRate", "角色动作倍率", ROLE_ACTION_KEYS);
  checkRate("monsterSpeedRate", "怪物默认动作倍率", MONSTER_ACTION_KEYS);
  const checkSpeed = (field: string, label: string, min: number, max: number) => {
    const value = raw[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      problems.push({
        key: "speedSettings",
        label: "动作速度与移动速度",
        reason: `${label}（${field}）需在 ${min} ~ ${max} 像素/秒之间`,
      });
    }
  };
  checkSpeed("walkSpeed", "走路速度", WALK_SPEED_MIN, WALK_SPEED_MAX);
  checkSpeed("runSpeed", "跑步速度", RUN_SPEED_MIN, RUN_SPEED_MAX);
}
