/**
 * **角色**动作键与中文名的唯一权威（#2428）
 *
 * 与怪物动作（`common/constants/monster-actions.ts`）是两套独立资源：键集、中文名、帧段顺序
 * 都各自定义，不假设两者顺序或段数一致。
 *
 * 键按语义化命名，与中文名一一对应；中文名与 `整理后的所有数据/装备预览.html`
 * 中 `ITEMS[].atlas.acts[].label` 显示的名称（去掉后面的帧号区间）同源，并按实际帧段语义校正：
 * 帧 200-261 = 暴击（`attack_crit`）、帧 264-325 = 普通攻击（`attack_normal`）。
 * 帧段与客户端 `configs/animation.roleWholeAtlasSpecs` 逐段一致（按帧号核对过）。
 *
 * 消费方（**不许另写一份中文名或键集**）：
 * - 服务端 `common/constants/speed-settings.ts`：`ROLE_SPEED_RATE_ACTIONS` / `ROLE_ACTION_LABELS` 由此派生；
 * - 服务端 `modules/game-config/dto/speed-settings.dto.ts`：`RoleSpeedRateDto` 描述由此取；
 * - 配置快照 `speedSettings.roleActionLabels` 下发客户端；管理端下拉 / 列表 / 动作速度页同源读取；
 * - 客户端 `types/animation.ts` 的 `ACTION` 枚举保持逐值一致（由 `audit-shared-data.cjs` 盯住）。
 */
export const ROLE_ACTIONS = [
  { key: "stand", label: "站立", frames: "000-059" },
  { key: "walk", label: "行走", frames: "064-125" },
  { key: "run", label: "奔跑", frames: "128-189" },
  { key: "other", label: "其他", frames: "192-199" },
  { key: "attack_crit", label: "暴击", frames: "200-261" },
  { key: "attack_normal", label: "普通攻击", frames: "264-325" },
  { key: "attack_jump", label: "跳跃攻击", frames: "328-391" },
  { key: "attack_remote", label: "远程攻击", frames: "392-453" },
  { key: "crouch", label: "蹲下", frames: "456-471" },
  { key: "injured", label: "受击 / 后仰", frames: "472-530" },
  { key: "die", label: "倒地", frames: "536-595" },
] as const;

export type RoleAction = (typeof ROLE_ACTIONS)[number]["key"];

/** 全部角色动作键（11 项，顺序 = 资源帧段顺序） */
export const ROLE_ACTION_KEYS: readonly RoleAction[] = ROLE_ACTIONS.map((item) => item.key);

/** 键 → 中文名（角色） */
export const ROLE_ACTION_LABELS: Record<RoleAction, string> = ROLE_ACTIONS.reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<RoleAction, string>,
);

/** 角色技能一次性演出动作（硬切重播 + 按技能等级动作速度 + FINISHED 解攻击锁） */
export const ROLE_SKILL_PLAY_ACTIONS: readonly RoleAction[] = ROLE_ACTIONS
  .filter((item) => item.key.startsWith("attack") || item.key === "other" || item.key === "crouch")
  .map((item) => item.key);
