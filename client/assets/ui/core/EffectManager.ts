import { isValid, Node, Vec3 } from "cc";
import { getDirectionIndex, resolveActionRate } from "../../configs/animation";
import { skillEffect } from "../../configs/game-config";
import { DIRECTION } from "../../types/animation";
import type { Role } from "../../entities/Role";
import type { SkillConfig, SkillEffectConfig, SkillContext } from "../../types/skill";
import { SkillTargetType } from "../../types/skill";
import AnimationHelper from "../helpers/AnimationHelper";
import GameUiHelper from "../helpers/GameUiHelper";
import LayerManager from "./LayerManager";

/**
 * 特效播放需要的宿主能力：只用到动作速度倍率
 *
 * #372 起怪物也会播技能特效 —— 怪物不是 Role（没有技能 / 背包），但同样有 speedRate，
 * 所以这里只要求这一项，角色传 Role 仍然成立。
 */
export type SkillEffectActor = Pick<Role, "speedRate">;

/**
 * 特效播放需要的技能侧配置
 *
 * 收窄到 `SkillData` 也能传（#372：怪物技能的配置来自数值表 + 快照，没有本地 release 实现，
 * 所以没有 `onClick`）；角色侧传完整 `SkillConfig` 仍然成立。
 */
export type EffectPlayableConfig = Pick<SkillConfig, "action" | "effect" | "targetEffect" | "targetType">;

/**
 * 技能特效管理器（静态类）
 *
 * **两条口径，按「贴谁」分工**：
 * - 动作伴随特效（`skills.effect_id`，#1742）：释放时在**施法者身上**播，与技能动作同时开始；
 * - 目标伴随特效（`skills.target_effect_id`，#1752）：在**目标那边**播 —— 单体贴被打的怪、
 *   区域 / 群体贴落点。
 *
 * 两条各自独立：可以只配一条，也可以两条都配（施法者身上一个、目标身上一个）。
 * 都没有 = 只播动作。记录自带图集、动作分组、8 方向偏移、播放形态（once / loop / hold_last）、
 * 持续时长、层级与缩放，客户端只负责照演。
 *
 * #1652 的旧版单特效（`effect` / `effectIsOnSelf` + 行上的偏移与缩放）已整体下线；
 * #1656 起的四槽位也在 #1742 合并成「动作伴随」这一条 —— 两套口径并存的代价是
 * 「管理端配了 A、游戏里播的是 B」。
 *
 * 播放时长口径：`duration = 0` 表示「跟施法动作」—— 一拍动作的时长 = 1 / 动作速度倍率
 * （speedRate 是「每秒循环几次」：角色 = `configs/speed.speedSettings.roleSpeedRate`，#2391 前
 * 在 configs/role 的 defaultRoleSpeedRate；怪物 = 快照合成后的 `monster.speedRate`），
 * 与角色动作动画的总时长是同一算法，因此特效与动作同时开始、同时结束。
 */
export default class EffectManager {
  /**
   * 播放一次技能的动作伴随特效（没配就不播）
   * @param config 技能配置（`effect` 那一条记录）
   * @param caster 施法者节点（特效永远贴它）
   * @param role 释放时读取的角色数据（动作速度倍率的来源）
   * @param direction 施法时施法者面向的方向（决定取哪个方向的偏移；缺省向下 = 待机默认朝向）
   */
  static play(
    config: EffectPlayableConfig,
    caster: Node,
    role: SkillEffectActor,
    direction: DIRECTION = DIRECTION.DOWN,
    actionSpeed = 0,
  ) {
    if (!isValid(caster)) return;
    const record = config.effect;
    if (!record) return;
    this.spawn(record, caster.getWorldPosition(), role, config, direction, actionSpeed);
  }

  /**
   * 播放一次技能的目标伴随特效（#1752；没配就不播）
   *
   * 位置只有两种来源，**调用方不许自己算**：
   * - 单体（targetType = 1）：目标怪物节点的世界坐标 —— 打谁演谁；
   * - 区域 / 群体（0 / 2）：`context.groundPoint` —— 就是 `skillAttack` 上报服务端的
   *   同一个落点。这里再算一遍的话，特效与伤害圈迟早会漂到两个地方。
   *
   * 自身 / 突进没有「目标」：服务端配不上这一栏（`assertSkillTargetEffect`），这里也不播。
   *
   * @param config 技能配置（取 `targetEffect` 与 `targetType`）
   * @param context 释放上下文（取目标节点与落点）
   */
  static playTarget(config: EffectPlayableConfig, context: SkillContext, actionSpeed = 0) {
    const record = config.targetEffect;
    if (!record) return;
    const position = this.targetPositionOf(config, context);
    if (!position) return;
    this.playTargetAt(config, position, context.role, actionSpeed);
  }

  /**
   * 在指定世界坐标播一次目标伴随特效（#2117：远端玩家观看别人施法）
   *
   * 与 `playTarget` 共用同一个 `spawn`：本地出手与「别人屏幕上」的装配只有这一份，
   * 两侧的偏移 / 层级 / 时长口径才不会漂。
   *
   * 落点由调用方决定（**这里不许自己算**）：本地出手读 `SkillContext`（见 `playTarget`），
   * 远端观看读服务端广播的坐标或自己场上的目标节点（见 `OtherPlayerManager.playActionNow`）。
   *
   * @param config 技能配置（只取 `targetEffect`；没配就什么都不播）
   * @param position 落点的世界坐标
   */
  static playTargetAt(config: EffectPlayableConfig, position: Vec3, role: SkillEffectActor, actionSpeed = 0) {
    const record = config.targetEffect;
    if (!record) return;
    // 方向固定 down：8 方向偏移在「贴目标」这个语义下没有「朝哪」可讲 ——
    // 取第一条偏移组，与施法者朝向无关（运营在记录里配的偏移量照样生效）
    // 落点 = 传入的世界坐标（鼠标点 / 目标节点）+ 配置偏移，不再叠帧几何补偿（prefab 已 RAW）
    this.spawn(record, position, role, config, DIRECTION.DOWN, actionSpeed);
  }

  /** 目标特效的落点（单体取目标节点、区域 / 群体取 groundPoint；都没有 → null） */
  private static targetPositionOf(config: EffectPlayableConfig, context: SkillContext): Vec3 | null {
    if (config.targetType === SkillTargetType.SINGLE) {
      const target = context.target;
      return target && isValid(target) ? target.getWorldPosition() : null;
    }
    return context.groundPoint ?? null;
  }

  /**
   * 播一条特效记录
   * @param record 特效记录（图集 / 播放形态 / 8 方向偏移 / 层级 / 缩放）
   * @param position 施法者的世界坐标
   * @param direction 取哪个方向的偏移（下标口径同 `configs/animation.directions`）
   */
  private static spawn(
    record: SkillEffectConfig,
    position: Vec3,
    role: SkillEffectActor,
    config: EffectPlayableConfig,
    direction: DIRECTION,
    actionSpeed = 0,
  ) {
    // 记录自带的 8 方向偏移（下标 = configs/animation.directions 的顺序）
    const directional = record.offsets[getDirectionIndex(direction)] ?? { x: 0, y: 0 };
    const name = `skill_effect_${this.effectName(record.resource)}`;
    const node = GameUiHelper.createSkillEffect(name);
    // 地面圈必须压在脚下：under 走「人物下方」那层（在角色层之前绘制）
    if (record["layer"] === "under") LayerManager.addToEffectUnderLayer(node);
    else LayerManager.addToEffectLayer(node);
    // 落点 = 传入的世界坐标（鼠标点 / 目标节点 / 施法者）+ 全局基准 + 记录里的配置偏移。
    // 管理端工作台同口径：特效节点中心 = 落点 + 配置偏移；内容按帧 offset 摆进 RAW 画布由引擎负责。
    node.setWorldPosition(
      position.x + skillEffect.selfOffset.x + directional.x,
      position.y + skillEffect.selfOffset.y + directional.y,
      position.z,
    );
    node["setScale"](record.scale, record.scale, 1);
    // 存在时长：配了按配的，没配 = 一拍动作（= 旧版单特效的时长，行为与 #1652 一致）
    const actionSeconds = this.actionDuration(role, config, actionSpeed);
    const lifeSeconds = record.duration > 0 ? record.duration : actionSeconds;
    // 这一遍动画的时长：once 拉伸到整个驻留期（老行为）；loop / hold_last 走动作节奏
    const clipSeconds = record.playMode === "once" ? lifeSeconds : actionSeconds;
    AnimationHelper.loadFramesForEffect(record.resource, record.action, direction).then((frames) => {
      // 场景可能已切换：节点失效就不再装载
      if (!isValid(node)) return;
      if (!frames.length) {
        node.destroy();
        return;
      }
      // prefab 已是 sizeMode=RAW + trim=false：节点 contentSize = 原画布，图集帧的 offset
      // 由引擎按帧摆进画布，内容中心自然落在「节点中心 + frame.cx × scale」——与管理端
      // 「原画布几何」工作台同口径。因此这里不再手动补 frameOffset（否则偏移翻倍）。
      AnimationHelper.playFramesWithMode(name, node, frames, record.playMode, clipSeconds, lifeSeconds);
    });
  }

  /**
   * 技能动作动画的总时长（秒）：与 AnimationHelper 的片段切割同一口径（速度倍率 = 每秒循环数）
   *
   * #2389：技能按等级配了动作速度就按它算（与 RoleDisplay / RoleAppearance 实际播放的速率同一个判据），
   * 0 / 不传 = 继承角色该动作的基础倍率（旧行为）。
   */
  private static actionDuration(role: SkillEffectActor, config: EffectPlayableConfig, actionSpeed = 0) {
    return 1 / resolveActionRate(actionSpeed, role.speedRate[config.action]);
  }

  /** 特效节点名（取图集文件名，便于在场景树里辨认是哪个特效） */
  private static effectName(effect: string) {
    return effect.slice(effect.lastIndexOf("/") + 1);
  }
}
