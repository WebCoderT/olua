import { isValid, Node, Vec3 } from "cc";
import { getDirectionIndex } from "../../configs/animation";
import { skillEffect } from "../../configs/game-config";
import { DIRECTION } from "../../types/animation";
import type { Role } from "../../entities/Role";
import type { SkillConfig, SkillEffectConfig } from "../../types/skill";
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
export type EffectPlayableConfig = Pick<SkillConfig, "action" | "effect">;

/**
 * 技能特效管理器（静态类）
 *
 * **只有一条口径**（#1742 收口）：技能行只引用一条「动作伴随特效」（`skills.effect_id`）——
 * 释放时**在施法者身上**播，与技能动作同时开始。没有「攻击 / 技能 / 目标 / 区域」的分槽：
 * 不管这次是什么动作、有没有目标、是不是突进，都只播这一条、只贴自己。
 * 没配 = 只播动作，不播特效。
 *
 * 记录自带图集、动作分组、8 方向偏移、播放形态（once / loop / hold_last）、持续时长、
 * 层级与缩放，客户端只负责照演。
 *
 * #1652 的旧版单特效（`effect` / `effectIsOnSelf` + 行上的偏移与缩放）已整体下线；
 * #1656 起的四槽位也在 #1742 合并成这一条 —— 两套口径并存的代价是「管理端配了 A、
 * 游戏里播的是 B」。
 *
 * 播放时长口径：`duration = 0` 表示「跟施法动作」—— 一拍动作的时长 = 1 / 动作速度倍率
 * （speedRate 是「每秒循环几次」，见 configs/role 的 defaultRoleSpeedRate），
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
  ) {
    if (!isValid(caster)) return;
    const record = config.effect;
    if (!record) return;
    this.spawn(record, caster.getWorldPosition(), role, config, direction);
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
  ) {
    // 记录自带的 8 方向偏移（下标 = configs/animation.directions 的顺序）
    const directional = record.offsets[getDirectionIndex(direction)] ?? { x: 0, y: 0 };
    const name = `skill_effect_${this.effectName(record.resource)}`;
    const node = GameUiHelper.createSkillEffect(name);
    // 地面圈必须压在脚下：under 走「人物下方」那层（在角色层之前绘制）
    if (record.layer === "under") LayerManager.addToEffectUnderLayer(node);
    else LayerManager.addToEffectLayer(node);
    // 全局挂点基准（configs/effect 的 skillEffect）+ 记录自己的方向偏移
    node.setWorldPosition(
      position.x + skillEffect.selfOffset.x + directional.x,
      position.y + skillEffect.selfOffset.y + directional.y,
      position.z,
    );
    node.setScale(record.scale, record.scale, 1);
    // 存在时长：配了按配的，没配 = 一拍动作（= 旧版单特效的时长，行为与 #1652 一致）
    const actionSeconds = this.actionDuration(role, config);
    const lifeSeconds = record.duration > 0 ? record.duration : actionSeconds;
    // 这一遍动画的时长：once 拉伸到整个驻留期（老行为）；loop / hold_last 走动作节奏
    const clipSeconds = record.playMode === "once" ? lifeSeconds : actionSeconds;
    AnimationHelper.loadFramesForEffect(record.resource, record.action).then((frames) => {
      // 场景可能已切换：节点失效就不再装载
      if (!isValid(node)) return;
      if (!frames.length) {
        node.destroy();
        return;
      }
      AnimationHelper.playFramesWithMode(name, node, frames, record.playMode, clipSeconds, lifeSeconds);
    });
  }

  /** 技能动作动画的总时长（秒）：与 AnimationHelper 的片段切割同一口径（速度倍率 = 每秒循环数） */
  private static actionDuration(role: SkillEffectActor, config: EffectPlayableConfig) {
    const rate = role.speedRate[config.action] ?? 1;
    return 1 / (rate > 0 ? rate : 1);
  }

  /** 特效节点名（取图集文件名，便于在场景树里辨认是哪个特效） */
  private static effectName(effect: string) {
    return effect.slice(effect.lastIndexOf("/") + 1);
  }
}
