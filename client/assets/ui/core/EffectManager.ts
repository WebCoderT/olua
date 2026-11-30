import { isValid, Node, Vec2, Vec3 } from "cc";
import { skillEffect } from "../../configs/game-config";
import type { Role } from "../../entities/Role";

/**
 * 特效播放需要的宿主能力：只用到动作速度倍率
 *
 * #372 起怪物也会播技能特效 —— 怪物不是 Role（没有技能 / 背包），但同样有 speedRate，
 * 所以这里只要求这一项，角色传 Role 仍然成立。
 */
export type SkillEffectActor = Pick<Role, "speedRate">;

/**
 * 特效播放需要的技能侧配置：只要这三项
 *
 * 收窄到 `SkillData` 也能传（#372：怪物技能的配置来自数值表 + 快照，没有本地 release 实现，
 * 所以没有 `onClick`）；角色侧传完整 `SkillConfig` 仍然成立。
 */
export type SkillEffectConfig = Pick<
  SkillConfig,
  "effect" | "effectIsOnSelf" | "action" | "effectOffsetX" | "effectOffsetY" | "effectScale"
>;
import type { SkillConfig } from "../../types/skill";
import AnimationHelper from "../helpers/AnimationHelper";
import GameUiHelper from "../helpers/GameUiHelper";
import LayerManager from "./LayerManager";

/**
 * 技能特效管理器（静态类）
 * 按技能配置（configs/skill 的 effect / effectIsOnSelf）在特效层播放一次性图集帧动画：
 * - effectIsOnSelf = true 挂在释放者身上；false 挂在目标身上
 *   （没有有效目标时退回释放者，覆盖群体技能与无目标技能）
 * - 挂点 = 全局基准偏移（configs/effect 的 skillEffect）+ **技能行自己的偏移**
 *   （`effectOffsetX/Y`，管理端拖出来的值；#1652），缩放 = 技能行的 `effectScale`
 * - 播放速度与技能动作动画一致：总时长取 1 / 角色动作速度倍率，
 *   与角色动作动画的总时长是同一算法（见 AnimationHelper 的片段切割），因此特效与动作同时开始、同时结束
 * - 图集帧由 AnimationHelper 按资源路径缓存，播完自动销毁节点；未配特效或加载失败时静默跳过
 * 特效资源命名约定：resources 下 TexturePacker 图集（plist + png 同名），路径不含扩展名，
 * 形如 "effect/skill/1002"；同一个特效被切成多页（@0/@1）时由 AnimationHelper 自动合并
 */
export default class EffectManager {
  /**
   * 播放一次技能特效
   * @param config 技能配置（effect 为特效图集路径，effectIsOnSelf 决定作用对象）
   * @param caster 释放者节点（角色）
   * @param target 本次技能的目标节点（群体/无目标技能为 null）
   * @param role 释放时读取的角色数据（动作速度倍率的来源）
   */
  static play(config: SkillEffectConfig, caster: Node, target: Node | null, role: SkillEffectActor) {
    if (!config.effect || !isValid(caster)) return;
    // 目标无效（无选中目标/目标已死亡）时退回释放者身上，避免特效出现在无效位置
    const onSelf = config.effectIsOnSelf || !target || !isValid(target);
    const owner = onSelf ? caster : (target as Node);
    const offset = onSelf ? skillEffect.selfOffset : skillEffect.targetOffset;
    // 特效节点与角色外观同一挂点口径（锚点居中），位置取作用对象的世界坐标 + 配置偏移
    const position = owner.getWorldPosition();
    this.playAt(config, position, role, offset);
  }

  /**
   * 在任意世界坐标播放一次技能特效（特效位置由技能实现决定的场景：
   * 位移技能的落点特效等，见 skills/warrior 的十步一杀）
   * @param config 技能配置（effect 为特效图集路径）
   * @param position 特效中心的世界坐标
   * @param role 释放时读取的角色数据（动作速度倍率的来源）
   * @param offset 全局基准偏移（缺省取释放者挂点偏移）；技能行自己的偏移在此基础上叠加
   */
  static playAt(config: SkillEffectConfig, position: Vec3, role: SkillEffectActor, offset: Vec2 = skillEffect.selfOffset) {
    if (!config.effect) return;
    const name = `skill_effect_${this.effectName(config.effect)}`;
    const node = GameUiHelper.createSkillEffect(name);
    LayerManager.addToEffectLayer(node);
    // 行配置（#1652）与全局基准偏移叠加：存量行是 0 / 0 / 1，与改动前完全一致
    const x = position.x + offset.x + (Number(config.effectOffsetX) || 0);
    const y = position.y + offset.y + (Number(config.effectOffsetY) || 0);
    node.setWorldPosition(x, y, position.z);
    const scale = this.scaleOf(config);
    node.setScale(scale, scale, 1);
    AnimationHelper.loadFramesFromAtlas(config.effect).then((frames) => {
      // 场景可能已切换：节点失效就不再装载
      if (!isValid(node)) return;
      if (!frames.length) {
        node.destroy();
        return;
      }
      AnimationHelper.playOnceWithFrames(name, node, frames, this.actionDuration(role, config));
    });
  }

  /** 行配置的缩放（缺省 / 非法值按 1，避免坏配置把特效缩成 0 或撑爆） */
  private static scaleOf(config: SkillEffectConfig): number {
    const scale = Number(config.effectScale);
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  /** 技能动作动画的总时长（秒）：与 AnimationHelper 的片段切割同一口径（速度倍率 = 每秒循环数） */
  private static actionDuration(role: SkillEffectActor, config: SkillEffectConfig) {
    const rate = role.speedRate[config.action] ?? 1;
    return 1 / (rate > 0 ? rate : 1);
  }

  /** 特效节点名（取图集文件名，便于在场景树里辨认是哪个特效） */
  private static effectName(effect: string) {
    return effect.slice(effect.lastIndexOf("/") + 1);
  }
}
