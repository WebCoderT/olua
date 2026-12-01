import type { Node, Vec3 } from "cc";
import type { Role } from "../entities/Role";
import type { ACTION, DIRECTION } from "./animation";
import type { Monster } from "./monster";
import type { BattleAttributes } from "./common";
import type { OECCUPATION } from "./role";
import type { StatusId } from "./status";

// 技能类型
export enum SkillType {
  /** 主动技能 */
  PROACTIVE = "0",
  /** 被动技能 */
  PASSIVE = "1",
  /** 状态技能 */
  STATUS = "2",
  /** 回复技能 */
  REPLY = "3",
}

// 技能目标类型
export enum SkillTargetType {
  /** 区域 */
  PLACE = "0",
  /** 单体 */
  SINGLE = "1",
  /** 群体 */
  MUTIPLE = "2",
  /** 自身 */
  SELF = "3",
}

/** 技能伤害计算系数 */
export interface DamageCoefficient {
  /** 基础伤害类型来源 */
  baseType: keyof BattleAttributes;
  /** 基础伤害倍数 */
  baseTypeRate: number;
}

/**
 * 技能击退配置（#670 起客户端不再有这个东西）
 *
 * 击退的距离来源是服务端 `skills.push_distance`，**模拟也在服务端**：结算成功后
 * `MonsterAiService.applyPush` 按「施法者 → 目标」方向位移并随位置广播下发。
 * 客户端只做趋近演出（见 core/MonsterAI 的 stepServer）—— 本地推一下只在本机生效，
 * 同图其他人看到的怪还在原地，那正是 #670 要消灭的不一致。
 */

/** 施法者能力（由 RoleDisplay 实现） */
export interface SkillCaster extends Node {
  /** 是否正在攻击/施法（动作动画未播放完成期间为 true，期间释放技能无反应） */
  isAttacking(): boolean;
  /**
   * 面向指定方向播放技能配置的动作动画（技能表现），动画播放完成前锁定移动与再次攻击
   * @param action 技能配置的动作（config.action）
   * @param lockMs 动作锁时长（毫秒；缺省 / 0 = 跟动画时长走，见 config.castLockMs）
   */
  playSkillAttack(action: ACTION, direction: DIRECTION, lockMs?: number): boolean;
  /** 设置角色世界坐标（瞬移/传送，相机同步跟随，见 RoleDisplay.setWorldPositionByTransfer） */
  setWorldPositionByTransfer(worldPosition: Vec3): void;
  /**
   * 当前面向（#1656）
   *
   * 技能特效的 8 方向偏移按它取值。读的时机是「技能实现跑完之后」——
   * 那时 `playSkillAttack` 已经把朝向改成出手方向，与画面上的动作一致。
   */
  readonly facing: DIRECTION;
}

/** 怪物管理器为技能提供的能力（由 MonsterManager 实现；#670 起只剩「查目标」两件，没有位移） */
export interface SkillMonsterProvider {
  /** 获取以 position 为中心、distance 范围内最近的存活怪物节点（distance <= 0 不限距离） */
  getNearestMonster(position: Vec3, distance: number): Node | null;
  /** 获取目标节点的怪物数据 */
  getMonsterData(target: Node): Monster | null;
}

/** 技能释放上下文（技能实现只依赖此对象，不反查全局） */
export interface SkillContext {
  /** 施法者角色数据 */
  role: Role;
  /** 施法者节点 */
  caster: SkillCaster;
  /** 目标怪物节点（单体技能由 SkillManager 补全/校验） */
  target: Node | null;
  /** 技能等级（从 1 开始） */
  level: number;
  /** 技能配置 */
  config: SkillConfig;
  /** 怪物容器能力 */
  monsters: SkillMonsterProvider;
}

/** 技能触发输入（由 RoleDisplay 组装，config/level 由 SkillManager 补全） */
export type SkillContextInput = Omit<SkillContext, "config" | "level">;

//#region 技能特效库（#1656）

/**
 * 特效类别 = 技能的四个槽位（与服务端 `SKILL_EFFECT_CATEGORY_VALUES` 逐值一致）
 *
 * 类别决定**贴谁**：attack / skill 挂施法者，target 挂目标（无目标退回施法者），
 * area 落地面点。类别同时决定管理端预览用哪个参考物对齐 —— 客户端不参与那份口径。
 *
 * 状态技能的**身上持续特效不在这里**（#1670）：那是 `statuses.effect`，
 * 由 `StatusManager` 播；技能侧原先的 `status` 槽位与它重复，已下线。
 */
export type SkillEffectCategory = "attack" | "skill" | "target" | "area";

/** 播放形态（与服务端 `SKILL_EFFECT_PLAY_MODE_VALUES` 逐值一致） */
export type SkillEffectPlayMode = "once" | "loop" | "hold_last";

/** 层级：人物上方 / 人物下方（与服务端 `SKILL_EFFECT_LAYER_VALUES` 逐值一致；地面圈必须在下） */
export type SkillEffectLayer = "over" | "under";

/**
 * 一条特效记录（快照里嵌在技能的槽位上，客户端只取「怎么演」这几项）
 *
 * `offsets` 是 8 方向偏移，下标顺序 = `configs/animation.directions`（上 / 右上 / 右 / 右下 /
 * 下 / 左下 / 左 / 左上）；服务端「全 0 存空数组」省体积，所以读侧必须按定长补 0。
 */
export interface SkillEffectConfig {
  /** 特效图集路径（resources 下 plist，不含扩展名；多页 @0/@1 由 AnimationHelper 拼） */
  resource: string;
  /** 播放形态 */
  playMode: SkillEffectPlayMode;
  /** 驻留时长（秒；0 = 跟施法动作，即一拍动作的时长） */
  duration: number;
  /** 层级 */
  layer: SkillEffectLayer;
  /** 8 方向偏移（长度恒为 8，缺项由 toSkillEffect 补 0） */
  offsets: Array<{ x: number; y: number }>;
  /** 等比缩放（1 = 原始尺寸） */
  scale: number;
}

/** 技能挂的四个特效槽位（哪一类没配就没有这个键） */
export type SkillEffectSlots = Partial<Record<SkillEffectCategory, SkillEffectConfig>>;

//#endregion

// 技能接口
export interface SkillConfig {
  /** 技能 id（数值表条目的 key；多个技能可共用同一份实现，结算必须知道真实 id） */
  id: SkillId;
  /** 技能名称 */
  label: string;
  /** 技能图标 */
  icon: string;
  /** 技能冷却时间:秒 —— 全等级同值时用它（权威冷却在服务端，这里只给悬停提示展示） */
  cooldown: number;
  /**
   * 按等级的冷却（秒，下标 = 技能等级 - 1；#1674 第二步）
   *
   * 空数组 = 全等级用 `cooldown` 单值（旧快照没有这个键时也是空数组）。
   * 取档用 `configs/skill.cooldownSecondsOf`，与服务端 `common/constants/skill-cooldown`
   * 同一套规则：非空以数组为准，等级超出取最后一档。
   */
  cooldowns: number[];
  /** 释放一次消耗的魔法值（角色当前魔法值不足时无法释放，见 SkillManager） */
  mpCost: number;
  /** 技能目标类型 */
  targetType: SkillTargetType;
  /** 技能职业 */
  oeccupation: OECCUPATION;
  /** 技能开启等级 */
  level: number;
  /** 技能描述 */
  description: string;
  /** 技能类型 */
  type: SkillType;
  /** 技能等级与伤害系数 */
  damageCoefficients: DamageCoefficient[];
  /** 使用距离 */
  distance: number;
  /** 对应动画 */
  action: ACTION;
  /** 释放技能方法（入参为技能上下文） */
  onClick: (context: SkillContext) => void;
  /** 是否可自动释放 */
  canAuto: boolean;
  /** 技能特效 */
  effect?: string;
  /** 特效是否在自己身上 */
  effectIsOnSelf?: boolean;
  /**
   * 技能特效相对宿主的水平偏移（像素，右为正；#1652）
   *
   * 与 `configs/effect` 的 `skillEffect.selfOffset/targetOffset` 是**叠加**关系：
   * 全局那份是基准口径，这里是这一条技能自己的微调（管理端「特效挂点工作台」拖出来的值）。
   * 缺省 0 = 与 #1652 之前完全一致。
   */
  effectOffsetX?: number;
  /** 技能特效相对宿主的垂直偏移（像素，上为正；#1652） */
  effectOffsetY?: number;
  /** 技能特效的等比缩放（1 = 原始尺寸；#1652） */
  effectScale?: number;
  /**
   * 四个特效槽位（#1656）：攻击 / 技能 / 目标 / 区域，各自引用一条特效记录。
   *
   * 有槽位就按槽位演（见 core/EffectManager）；**一条都没有时**才回落到上面的旧版单特效
   * （`effect` / `effectIsOnSelf` / `effectOffsetX` / `effectOffsetY` / `effectScale`）——
   * 那五项是 #1652 的单特效口径，和槽位里的记录各存一份偏移，不会叠加。
   */
  effectSlots?: SkillEffectSlots;
  /**
   * 释放成功后给**自己**挂的状态 id（#367：替代原来手写在 configs/status 的 skillStatusMap）
   * 状态型技能必填；普通伤害技能留空
   */
  statusId?: StatusId;
  /**
   * 归属（#372）：缺省 role
   * 怪物技能不在技能栏里，客户端只按它的 action / effect / castLockMs 演服务端广播的释放
   */
  owner?: SkillOwner;
  /**
   * 释放动作锁时长（毫秒；#367，0 / 缺省 = 跟动画时长走）
   * 调大 = 出手后硬直更久，客户端在锁内不接受移动与再次出手
   */
  castLockMs?: number;
  /**
   * 是否要求有合法目标（#367，缺省 true）
   * 自身 / 状态型技能配 false：没有敌人时也能给自己上状态
   */
  requireTarget?: boolean;
  /**
   * 释放行为（#1166，缺省 attack）：客户端「释放后做什么」的唯一分发依据 ——
   * configs/skill 按**行为**接实现，不再按技能 id 硬编码，运营在管理端改行为不用动客户端代码。
   * - attack 单体攻击：面向目标播动作、出手上报服务端掷伤害；
   * - status 自身状态：只上报一次出手，状态由服务端挂给自己；
   * - dash 自身突进：朝鼠标悬停位置瞬移（距离上限 = distance），不掷伤害。
   */
  behavior: SkillBehavior;
}

/** 技能释放行为（与服务端 `SKILL_BEHAVIOR_VALUES` 逐值一致；#1166） */
export type SkillBehavior = "attack" | "status" | "dash";

/**
 * 技能数值数据（= SkillConfig 去掉 onClick）
 * configs/skill-data.ts 的技能表用它：纯数值 + 文案、零引擎依赖，可被 Node 沙箱直接 require 跑断言；
 * 释放实现不进来 —— 由 configs/skill.ts 按 behavior（#1166 起不再是按 id）接回（见 SkillConfig.onClick）
 */
export type SkillData = Omit<SkillConfig, "onClick">;

/**
 * 角色技能 ID（技能栏 / 快捷键 / 角色存档都按它引用，所以清单是固定的）
 *
 * #1166 起新增角色技能**不用**再改客户端：释放实现按 `behavior` 分发，
 * 管理端把行为 / 动作 / 数值配好，快照下发即生效。这份联合类型只剩「角色 id 段」的语义。
 */
export type RoleSkillId = "1000" | "1001" | "1002" | "1003" | "1004" | "1005" | "1006" | "1007" | "1008" | "1009" | "1010" | "1011";

/**
 * 技能 ID
 *
 * 角色技能是固定枚举（`RoleSkillId`），怪物技能（9000 段）由管理端增删、走快照下发，
 * id 不可能在编译期枚举死 —— 所以这里是「枚举 + 任意字符串」的并集。
 * 客户端不为怪物技能提供释放实现（它们由服务端 AI 执行，客户端只按配置演出）。
 */
export type SkillId = RoleSkillId | (string & {});

/** 技能归属：角色技能进技能栏可释放，怪物技能由服务端 AI 释放、客户端只演 */
export type SkillOwner = "role" | "monster";
