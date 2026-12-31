/**
 * **怪物**动作键与中文名的唯一权威（#2428）
 *
 * 与角色动作（`common/constants/role-actions.ts`）是两套独立资源：怪物素材只有这 5 段有帧，
 * 键集、中文名、帧段顺序都独立定义，不复用角色表，也不假设两者顺序一致。
 *
 * 帧段与客户端 `configs/animation.monsterActionSpecs`、`client/tools/stage-action-frames.py`
 * 的 `MONSTER_ACTION_SPECS` 逐段一致（按帧号核对过）。
 * `attack` 是 #1247 由 `run` 改名的怪物攻击段（怪物没有奔跑）；#1251 起普攻与技能施法
 * 统一播这一段，技能配置的 `action` 字段不参与怪物演出。
 *
 * 消费方（**不许另写一份中文名或键集**）：
 * - 服务端 `common/constants/speed-settings.ts`：`MONSTER_ACTION_KEYS` / `MONSTER_ACTION_LABELS` 由此派生；
 * - 服务端 `modules/game-config/dto/monster.dto.ts`：`MONSTER_ACTION_KEYS` 与校验文案由此派生；
 * - 配置快照 `speedSettings.monsterActionLabels` 下发客户端；管理端怪物页 / 动作速度页同源读取。
 */
export const MONSTER_ACTIONS = [
  { key: "stand", label: "待机", frames: "0-79" },
  { key: "walk", label: "行走", frames: "80-155" },
  { key: "attack", label: "攻击", frames: "160-235" },
  { key: "injured", label: "受击", frames: "240-255" },
  { key: "die", label: "死亡", frames: "260-339" },
] as const;

export type MonsterAction = (typeof MONSTER_ACTIONS)[number]["key"];

/** 全部怪物动作键（5 项，顺序 = 资源帧段顺序） */
export const MONSTER_ACTION_KEYS: readonly MonsterAction[] = MONSTER_ACTIONS.map((item) => item.key);

/** 键 → 中文名（怪物） */
export const MONSTER_ACTION_LABELS: Record<MonsterAction, string> = MONSTER_ACTIONS.reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<MonsterAction, string>,
);
