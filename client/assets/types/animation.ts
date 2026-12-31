// 8方向：地图或角色朝向的八个离散方向编码
export enum DIRECTION {
  // 上
  UP = "up",
  // 右上
  RIGHT_UP = "right_up",
  // 右
  RIGHT = "right",
  // 右下
  RIGHT_DOWN = "right_down",
  // 下
  DOWN = "down",
  // 左下
  LEFT_DOWN = "left_down",
  // 左
  LEFT = "left",
  // 左上
  LEFT_UP = "left_up",
}

/**
 * 动作：角色与怪物是**两套独立资源**，键名 / 中文名 / 帧段顺序各自不同
 *
 * 唯一权威在服务端：
 * - 角色 11 段：`server/src/common/constants/role-actions.ts`，中文名随 `speedSettings.roleActionLabels` 下发；
 * - 怪物 5 段：`server/src/common/constants/monster-actions.ts`，中文名随 `speedSettings.monsterActionLabels` 下发。
 * 本枚举是 Cocos 编译期的镜像声明，由 `tools/audit-shared-data.cjs` 逐值比对，不许另写中文名。
 */
export enum ACTION {
  // —— 角色 11 段（按资源帧段顺序）——
  STAND = "stand",
  WALK = "walk",
  RUN = "run",
  OTHER = "other",
  ATTACK_CRIT = "attack_crit",
  ATTACK_NORMAL = "attack_normal",
  ATTACK_JUMP = "attack_jump",
  ATTACK_REMOTE = "attack_remote",
  CROUCH = "crouch",
  INJURED = "injured",
  DIE = "die",
  // —— 怪物 5 段（attack 由 run 改名，怪物没有奔跑）——
  ATTACK = "attack",
}

/** 速度倍率接口 */
export type SpeedRate = Record<ACTION, number>;

/** 动画长度 */
export type AnimationLength = Record<ACTION, number>;

/** 动画对应帧名称列表 */
export type AnimationSpritesName = Record<`${ACTION}_${DIRECTION}`, number>;

/**
 * 动画种类：决定按哪张动画表切割整包帧动画
 * role = 角色（衣服/武器，见 configs/animation 的 roleAnimationMap）
 * monster = 怪物（见 configs/animation 的 monsterAnimation）
 * frames = 不切割，只需要帧序列（整包循环播放的动画，如 NPC 外观）
 */
export type AnimationKind = "role" | "monster" | "frames";
