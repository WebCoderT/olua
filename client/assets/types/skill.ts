import type { AppearanceEffect } from "./appearance";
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

/**
 * 施法者能力（由 RoleDisplay 实现）
 *
 * #2174：不再 extends Node —— RoleDisplay 改成 Component 挂在 BasicRole.prefab 根上，
 * 施法者只暴露技能真正用到的 Node 能力（getWorldPosition），其余逻辑方法与位置无关。
 */
export interface SkillCaster {
  /** 是否正在攻击/施法（动作动画未播放完成期间为 true，期间释放技能无反应） */
  isAttacking(): boolean;
  /**
   * 是否处于死亡状态（#2127）
   *
   * 躺尸期间任何入口都不出手：`SkillManager.tryCast` 拿它当第一道闸。
   * 服务端的 `dead` 闸拒得掉伤害，拒不掉客户端已经播出去的动画与音效 ——
   * 这道要在播之前就断（挂机每帧一发的元凶就是这里缺判据）。
   */
  isDead(): boolean;
  /**
   * 面向指定方向播放技能配置的动作动画（技能表现），动画播放完成前锁定移动与再次攻击
   * 动作锁一律跟随动画（#1749 起技能不再配硬直毫秒数）
   * @param action 技能配置的动作（config.action）
   * @param actionSpeed 本次出手的动作速度（每秒循环次数，#2389；0 / 不传 = 继承角色该动作的基础倍率）
   */
  playSkillAttack(action: ACTION, direction: DIRECTION, actionSpeed?: number): boolean;
  /** 设置角色世界坐标（瞬移/传送，相机同步跟随，见 RoleDisplay.setWorldPositionByTransfer） */
  setWorldPositionByTransfer(worldPosition: Vec3): void;
  /**
   * 当前面向（#1656）
   *
   * 技能特效的 8 方向偏移按它取值。读的时机是「技能实现跑完之后」——
   * 那时 `playSkillAttack` 已经把朝向改成出手方向，与画面上的动作一致。
   */
  readonly facing: DIRECTION;
  /** 施法者世界坐标（代理到 RoleDisplay.node，技能特效/寻敌按它取原点） */
  getWorldPosition(): Vec3;
  /** 施法者节点（#2174 RoleDisplay 变 Component 后，按节点取包围盒/播特效的地方走它） */
  readonly node: Node;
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
  /**
   * 节点 → 远端玩家账号（#2119 PVP）
   *
   * 单体技能的目标可能是**人**：技能实现要靠它把「被选中的节点」翻译成 `cast.pk` 需要的
   * 账号 id。做成注入的回调而不是在 `skills/*.ts` 里直接引 `OtherPlayerManager` ——
   * 那边已经引了 `configs/skill`，技能实现再引回去就是一条循环依赖（#1917 踩过）。
   *
   * 不是玩家节点（怪物 / 空地 / 已离场）返回 null。
   */
  playerAccountIdOf: (node: Node | null) => string | null;
  /**
   * 本次释放的落点（#1752，世界坐标）
   *
   * 由 `skillAttack` 的区域 / 群体分支写回，消费方只有两个：上报服务端（`cast.x/y`）
   * 和播「目标伴随特效」—— 落点必须**只算一次**，否则特效演在 A、伤害打在 B。
   * 单体 / 自身 / 突进不写它（没有「一块地」的概念）。
   */
  groundPoint?: Vec3;
  /**
   * 区域技能落点超出施法距离（#2216）：由 `skillArea` 算完落点后标记，
   * `SkillManager` 据此给「距离太远」提示并中止本次释放（不播动作 / 音效 / 特效、不上报 cast）。
   *
   * 落点计算依赖鼠标位置、只能在技能实现里算，所以不能提前到 `SkillManager` 的距离校验段；
   * 用一个信号回传而不是让 `onClick` 返回值，保持三种行为的签名一致。
   */
  groundOutOfRange?: boolean;
}

/** 技能触发输入（由 RoleDisplay 组装，config/level 由 SkillManager 补全） */
export type SkillContextInput = Omit<SkillContext, "config" | "level">;

//#region 技能特效库（#1656）

/** 播放形态（与服务端 `SKILL_EFFECT_PLAY_MODE_VALUES` 逐值一致） */
export type SkillEffectPlayMode = "once" | "loop" | "hold_last";

/** 层级：人物上方 / 人物下方（与服务端 `SKILL_EFFECT_LAYER_VALUES` 逐值一致；地面圈必须在下） */
export type SkillEffectLayer = "over" | "under";

/**
 * 动作伴随特效（#1742）：释放技能时在施法者身上播的那一条记录
 *
 * 快照里嵌在技能行上（`effect`），**只有一个**：不分攻击 / 技能 / 目标 / 区域，不管
 * 技能是什么动作、有没有目标、是不是突进，都只播这一条、只贴在施法者身上。
 * 记 `undefined` 就表示这次释放只播动作、不播特效。
 *
 * 状态技能的**身上持续特效不在这里**（#1670）：那是 `statuses.effect`，
 * 由 `StatusManager` 播。
 */
export interface SkillEffectConfig {
  /** 特效图集路径（resources 下 plist，不含扩展名；多页 @0/@1 由 AnimationHelper 拼） */
  resource: string;
  /**
   * 动作分组（#1726）：图集里一套动作的分组名（帧名 `2004/casting/00000.png` 里的 `casting`）
   *
   * 空串 = 整包（把图集所有帧按帧号串成一条序列，多动作图集会串）；取不到该组时也回落整包。
   */
  action: string;
  /** 播放形态 */
  playMode: SkillEffectPlayMode;
  /** 驻留时长（秒；0 = 跟施法动作，即一拍动作的时长） */
  duration: number;
  /** 层级 */
  layer: SkillEffectLayer;
  /**
   * 8 方向偏移（长度恒为 8，缺项由 toSkillEffect 补 0）
   *
   * 下标顺序 = `configs/animation.directions`（上 / 右上 / 右 / 右下 / 下 / 左下 / 左 / 左上）；
   * 服务端「全 0 存空数组」省体积，读侧按定长补 0。
   */
  offsets: Array<{ x: number; y: number }>;
  /** 等比缩放（1 = 原始尺寸） */
  scale: number;
}

//#endregion

// 技能接口
export interface SkillConfig {
  /** 技能 id（数值表条目的 key；多个技能可共用同一份实现，结算必须知道真实 id） */
  id: SkillId;
  /** 服务端快照里的自带暴击率 / 暴击倍率 / 破防比例（仅用于 combat-parity 区间对账，不参与客户端结算） */
  critRate?: number;
  critDamage?: number;
  defIgnore?: number;
  /** 技能名称 */
  label: string;
  /** 技能图标 */
  icon: string;
  /**
   * 按等级的冷却（秒，下标 = 技能等级 - 1；#1674）
   *
   * 空数组 = 0（不限制）—— #1684 起单值已下线，存量由服务端启动迁移搬进第 1 档。
   * 取档用 `configs/skill.cooldownSecondsOf`，与服务端 `common/constants/skill-cooldown`
   * 同一套规则：等级超出取最后一档。
   */
  cooldowns: number[];
  /**
   * 按等级的蓝耗（点法力，下标 = 技能等级 - 1；#1684）
   *
   * 空数组 = 0（不消耗）。取档用 `configs/skill.mpCostOf`，与服务端
   * `common/constants/skill-mp-cost` 同一套规则。
   */
  mpCosts: number[];
  /**
   * 按等级的动作速度（每秒循环次数，#2389；下标 = 技能等级 - 1）
   *
   * 与 `cooldowns` / `mpCosts` 同一套下标口径：空数组 = 全部继承角色基础倍率，
   * 0 = 该级继承（全局 `speed_settings.roleSpeedRate[action] ?? 1`，见 configs/speed），等级超出取最后一档。
   * 纯演出配置：只决定出手动作播多快与动作锁兜底时长，不参与冷却 / 伤害结算。
   */
  actionSpeeds: number[];
  /**
   * 按等级的升级等级条件（2026-12-26；下标 = 目标技能等级 - 1）
   *
   * 值 = 升到该级所需角色**累计等级**（含转生累计），0 / 空数组 = 不限，越档取最后一档。
   * 权威在服务端 `POST /roles/:id/skill-upgrade`（20050 角色累计等级不足）；
   * 这里随快照下发只用于展示 / 对账，客户端不据此预检。
   */
  upgradeLevelReqs: number[];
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
  /**
   * 是否为基础攻击技能（#1743）：每个职业的「普通攻击」（左键点怪放的那一发）
   *
   * 标上之后身份字段由服务端归一（分类主动 / 目标单体 / 行为单体攻击 / 等级需求 1 /
   * 不挂状态 / 无特殊效果），冷却 / 蓝耗 / 动作速度 / 升级等级条件 / 伤害系数按等级可配，
   * 与其余技能一样按档位升级；左键普通攻击按 `basicAttackSkillOf(职业)` 解析到它。
   * 缺省（老快照 / 怪物技能）按不是处理。
   */
  isBasicAttack?: boolean;
  /** 技能等级与伤害系数 */
  damageCoefficients: DamageCoefficient[];
  /** 施法距离：角色到落点的最大距离，超出无法释放（0 = 不限）。不是伤害半径 */
  distance: number;
  /** 伤害半径（区域/群体技能，0 = 沿用施法距离；#2216） */
  aoeRadius: number;
  /** 最大命中目标数（区域/群体技能，0 = 沿用默认 8；#2216） */
  maxTargets: number;
  /** 对应动画 */
  action: ACTION;
  /** 释放技能方法（入参为技能上下文） */
  onClick: (context: SkillContext) => void;
  /** 是否可自动释放 */
  canAuto: boolean;
  /**
   * 客户端右键允许自动释放后，快捷栏显示的边框 key（2026-12-26；如 `border-30135`）
   *
   * 只有服务端 `canAuto` 与客户端右键开关**同时为真**时显示；效果跟随边框清单。
   * 空串 / 缺省 = 不显示边框。
   */
  autoBorderKey?: string;
  /** 自动释放边框的显示效果（随快照按 autoBorderKey 从边框清单取；缺省用默认适配） */
  autoBorderEffect?: AppearanceEffect;
  /**
   * 动作伴随特效（#1742）：释放这个技能时在施法者身上播的那一条记录。
   *
   * 技能特效的**唯一**口径（见 core/EffectManager）：配了就播，`undefined` = 只播动作。
   * 旧版单特效（`effect` / `effectIsOnSelf` + 行上的偏移缩放）已随 #1680 整体下线，
   * #1656 的四个槽位也在 #1742 合并成这一个字段 —— 状态技能的持续特效走 `statuses.effect`。
   */
  effect?: SkillEffectConfig;
  /**
   * 目标伴随特效（#1752）：释放后在**目标那边**播的那一条记录。
   *
   * 与 `effect` 的分工只有「贴谁」—— `effect` 只贴施法者，这一条只贴目标：
   * 单体贴被打的那只怪，区域 / 群体贴落点（`SkillContext.groundPoint`）。
   * 服务端保证自身技能（targetType = 3）配不上这一栏，所以这里不用再判。
   */
  targetEffect?: SkillEffectConfig;
  /**
   * 释放音效（#1767）：`audio/` 下的资源相对路径、带扩展名（如 `audio/skill-1000.wav`）
   *
   * 空串 / 缺省 = 不播。与「音效配置」那 13 个固定 key 的分工：那边一项对应一段播放代码，
   * 这里是**跟着技能行**的数据 —— 运营在技能管理里给哪个技能选了文件，释放它就播哪一条。
   * 播放口径见 `SkillManager.tryCast`（角色技能）与 `MonsterManager.playServerCast`（怪物技能）。
   */
  castAudio?: string;
  /**
   * 释放成功后给**自己**挂的状态 id（#367：替代原来手写在 configs/status 的 skillStatusMap）
   * 状态型技能必填；普通伤害技能留空
   */
  statusId?: StatusId;
  /**
   * 归属（#372）：缺省 role
   * 怪物技能不在技能栏里，客户端只按它的 action / effect 演服务端广播的释放
   */
  owner?: SkillOwner;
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
