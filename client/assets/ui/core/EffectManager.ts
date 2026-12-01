import { isValid, Node, Vec2, Vec3 } from "cc";
import { getDirectionIndex } from "../../configs/animation";
import { skillEffect } from "../../configs/game-config";
import { DIRECTION } from "../../types/animation";
import type { Role } from "../../entities/Role";
import type { SkillConfig, SkillEffectCategory, SkillEffectConfig, SkillEffectSlots } from "../../types/skill";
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
export type EffectPlayableConfig = Pick<
  SkillConfig,
  "effect" | "effectIsOnSelf" | "action" | "effectOffsetX" | "effectOffsetY" | "effectScale" | "effectSlots" | "behavior"
>;

/** 「贴人物」的三个槽位（区域槽位单独处理：落点要等技能实现算完）。
 *  状态技能的持续特效不在这里 —— 那是 `statuses.effect`（#1670） */
const HOST_CATEGORIES: SkillEffectCategory[] = ["attack", "skill", "target"];

/** 零偏移（全局挂点缺省值 / 区域类不加挂点偏移，避免每次播放都 new） */
const ZERO_OFFSET = new Vec2(0, 0);
const ZERO_OFFSET_OBJ = { x: 0, y: 0 };

/**
 * 技能特效管理器（静态类）
 *
 * 两套配置口径，**槽位优先**：
 * 1. 四槽位（#1656）：技能行引用「技能特效」页维护的记录 —— 攻击 / 技能 / 目标 / 区域
 *    各一条，每条自带图集、8 方向偏移、播放形态（once / loop / hold_last）、持续时长、层级与缩放。
 *    这一类把「特效长什么样、往哪偏、播多久」全部收进配置，客户端只负责照演。
 * 2. 旧版单特效（#1652）：`effect` / `effectIsOnSelf` + 行上的偏移与缩放。
 *    只在**四槽位一条都没配**时回落（存量行已由服务端启动迁移搬进槽位，这里只是兜底）。
 *
 * 两套口径的偏移**不叠加**：迁移把行上的旧偏移原样抄进了记录，再叠一次就是双倍位移。
 *
 * 播放时长口径：`duration = 0` 表示「跟施法动作」—— 一拍动作的时长 = 1 / 动作速度倍率
 * （speedRate 是「每秒循环几次」，见 configs/role 的 defaultRoleSpeedRate），
 * 与角色动作动画的总时长是同一算法，因此特效与动作同时开始、同时结束。
 */
export default class EffectManager {
  /**
   * 播放一次施法特效（槽位优先，回落旧版单特效）
   * @param config 技能配置（effectSlots 四槽位 / effect 旧版单特效）
   * @param caster 施法者节点
   * @param target 本次技能的目标节点（群体 / 无目标技能为 null）
   * @param role 释放时读取的角色数据（动作速度倍率的来源）
   * @param direction 施法时施法者面向的方向（决定取哪个方向的偏移；缺省向下 = 待机默认朝向）
   */
  static play(config: EffectPlayableConfig, caster: Node, target: Node | null, role: SkillEffectActor, direction: DIRECTION = DIRECTION.DOWN) {
    if (!isValid(caster)) return;
    const slots = config.effectSlots;
    // 目标无效（无选中目标 / 目标已死亡）时退回施法者身上，避免特效出现在无效位置
    const targetNode = target && isValid(target) ? target : null;
    if (slots) {
      this.playSlots(slots, config, caster, targetNode, role, direction);
      return;
    }
    // ── 旧版单特效（#1652）──────────────────────────────────────────────
    if (!config.effect) return;
    const onSelf = config.effectIsOnSelf || !targetNode;
    const owner = targetNode ?? caster;
    this.playLegacy(config, owner.getWorldPosition(), role, onSelf ? skillEffect.selfOffset : skillEffect.targetOffset);
  }

  /**
   * 在指定世界坐标播放这次施法的**落地表现**（区域槽位）
   *
   * 位置由技能实现决定的场景用它（位移技能的落点特效等，见 skills/warrior 的十步一杀）；
   * 没有配区域槽位时回落旧版单特效，两套都没有就什么都不播。
   * @param config 技能配置
   * @param position 特效中心的世界坐标
   * @param role 释放时读取的角色数据（动作速度倍率的来源）
   * @param direction 施法时施法者面向的方向
   */
  static playAt(config: EffectPlayableConfig, position: Vec3, role: SkillEffectActor, direction: DIRECTION = DIRECTION.DOWN) {
    const area = config.effectSlots?.area;
    if (area) {
      // 区域类落在「地面点」：不加全局挂点偏移（那是给「贴人物」用的），
      // 位置完全由记录的 8 方向偏移微调
      this.spawn(area, position, ZERO_OFFSET, role, config, direction);
      return;
    }
    if (config.effectSlots) return; // 有槽位但没配区域：不回落旧特效（槽位是唯一口径）
    if (config.effect) this.playLegacy(config, position, role, skillEffect.selfOffset);
  }

  //#region 槽位

  /** 四个「贴人物」的槽位（区域槽位不在这里：落点由技能实现或目标位置决定） */
  private static playSlots(
    slots: SkillEffectSlots,
    config: EffectPlayableConfig,
    caster: Node,
    targetNode: Node | null,
    role: SkillEffectActor,
    direction: DIRECTION,
  ) {
    for (const category of HOST_CATEGORIES) {
      const record = slots[category];
      if (!record) continue;
      // 目标槽位贴目标；没有有效目标时退回施法者身上（覆盖群体技能与无目标技能）
      const onTarget = category === "target" && !!targetNode;
      const owner = onTarget ? targetNode! : caster;
      this.spawn(record, owner.getWorldPosition(), onTarget ? skillEffect.targetOffset : skillEffect.selfOffset, role, config, direction);
    }
    // 区域槽位：突进类（dash）的落点由技能实现自己播（见 skills/warrior 的十步一杀 ——
    // 落点要等鼠标方向算完、还要吸附到可行走格），这里代播只会播在施法起点。
    // 其余技能（含目标类型 = 区域的群体技能）落在目标位置，无目标时落施法者脚下。
    if (slots.area && config.behavior !== "dash") {
      const anchor = targetNode ?? caster;
      this.spawn(slots.area, anchor.getWorldPosition(), ZERO_OFFSET, role, config, direction);
    }
  }

  /**
   * 播一条特效记录
   * @param record 特效记录（图集 / 播放形态 / 8 方向偏移 / 层级 / 缩放）
   * @param position 宿主（或落点）的世界坐标
   * @param baseOffset 全局基准挂点偏移（`configs/effect` 的 skillEffect；区域类传 0）
   * @param direction 取哪个方向的偏移（下标口径同 `configs/animation.directions`）
   */
  private static spawn(
    record: SkillEffectConfig,
    position: Vec3,
    baseOffset: Vec2,
    role: SkillEffectActor,
    config: EffectPlayableConfig,
    direction: DIRECTION,
  ) {
    // 记录自带的 8 方向偏移（下标 = configs/animation.directions 的顺序）
    const directional = record.offsets[getDirectionIndex(direction)] ?? ZERO_OFFSET_OBJ;
    const name = `skill_effect_${this.effectName(record.resource)}`;
    const node = GameUiHelper.createSkillEffect(name);
    // 地面圈必须压在脚下：under 走「人物下方」那层（在角色层之前绘制）
    if (record.layer === "under") LayerManager.addToEffectUnderLayer(node);
    else LayerManager.addToEffectLayer(node);
    node.setWorldPosition(position.x + baseOffset.x + directional.x, position.y + baseOffset.y + directional.y, position.z);
    node.setScale(record.scale, record.scale, 1);
    // 存在时长：配了按配的，没配 = 一拍动作（= 旧版单特效的时长，行为与 #1652 一致）
    const actionSeconds = this.actionDuration(role, config);
    const lifeSeconds = record.duration > 0 ? record.duration : actionSeconds;
    // 这一遍动画的时长：once 拉伸到整个驻留期（老行为）；loop / hold_last 走动作节奏
    const clipSeconds = record.playMode === "once" ? lifeSeconds : actionSeconds;
    AnimationHelper.loadFramesFromAtlas(record.resource).then((frames) => {
      // 场景可能已切换：节点失效就不再装载
      if (!isValid(node)) return;
      if (!frames.length) {
        node.destroy();
        return;
      }
      AnimationHelper.playFramesWithMode(name, node, frames, record.playMode, clipSeconds, lifeSeconds);
    });
  }

  //#endregion

  //#region 旧版单特效（#1652）

  /** 旧版单特效：位置 = 宿主坐标 + 全局偏移 + 行配置偏移，时长 = 一拍动作 */
  private static playLegacy(config: EffectPlayableConfig, position: Vec3, role: SkillEffectActor, offset: Vec2) {
    const effect = config.effect;
    if (!effect) return;
    const name = `skill_effect_${this.effectName(effect)}`;
    const node = GameUiHelper.createSkillEffect(name);
    LayerManager.addToEffectLayer(node);
    const x = position.x + offset.x + (Number(config.effectOffsetX) || 0);
    const y = position.y + offset.y + (Number(config.effectOffsetY) || 0);
    node.setWorldPosition(x, y, position.z);
    const scale = this.legacyScaleOf(config);
    node.setScale(scale, scale, 1);
    const lifeSeconds = this.actionDuration(role, config);
    AnimationHelper.loadFramesFromAtlas(effect).then((frames) => {
      if (!isValid(node)) return;
      if (!frames.length) {
        node.destroy();
        return;
      }
      AnimationHelper.playFramesWithMode(name, node, frames, "once", lifeSeconds, lifeSeconds);
    });
  }

  /** 行配置的缩放（缺省 / 非法值按 1，避免坏配置把特效缩成 0 或撑爆） */
  private static legacyScaleOf(config: EffectPlayableConfig): number {
    const scale = Number(config.effectScale);
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  //#endregion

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
