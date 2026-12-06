/**
 * 自动战斗的技能轮转（#2049）—— 零依赖纯函数，只做「排序」与「挑一个」两件事
 *
 * 背景：挂机原先每一帧都问 `SkillManager.findAutoSkill()`，它按配置顺序返回**第一个**
 * 已学且 `canAuto` 的技能，然后一直用它。那个技能一进冷却（火雨 8 秒）挂机就干站着，
 * 其它已开自动释放的技能永远轮不到 —— 表现是「挂了半天只放一个技能」。
 *
 * 放进纯模块的理由：这是「哪个好了用哪个」的**唯一一把尺子**，排序与就绪判定都要能被
 * 单测真编译验证（沙箱里不 import cc / 不读角色缓存，只编这一个文件）。
 * 接线在 `ui/core/SkillManager.ts`（候选来源与蓝量），调用方是 `ui/core/AutoBattle.ts`。
 */

/** 排序用的最小形状：谁能被自动释放，以及它是不是基础攻击 */
export interface AutoSkillCandidateLike {
  /** 技能 id */
  id: string;
  /** 是否基础攻击（`skills.is_basic_attack`） */
  basic: boolean;
}

/** 就绪判定用的最小形状：候选 + 此刻能不能放 */
export interface AutoSkillReadyLike extends AutoSkillCandidateLike {
  /** 是否还在冷却（`SkillManager.inCooldown`） */
  cooling: boolean;
  /** 蓝量是否够这一发（`MpHelper.hasEnough` + `mpCostOf`） */
  affordable: boolean;
}

/**
 * 候选排序：**主动技能（含状态）在前，基础攻击在最后**
 *
 * 顺序不能只靠配置顺序：基础攻击的冷却通常只有 1 秒、且 `can_auto` 恒为 1（#1748），
 * 排在前面就是「永远就绪」—— 每帧都挑中它，其它技能一辈子轮不到（这正是 #2049）。
 * 主动技能先排，普攻只当填充：主动技能全在冷却 / 蓝不够时才由它兜底。
 *
 * 同组内保持传入顺序（= 配置顺序），运营调整技能行序时行为可预期，不做隐式重排。
 */
export function orderAutoSkillCandidates<T extends AutoSkillCandidateLike>(list: readonly T[]): T[] {
  const actives: T[] = [];
  const basics: T[] = [];
  for (const item of list) {
    if (item.basic) basics.push(item);
    else actives.push(item);
  }
  // concat 而不是 `[...actives, ...basics]`：打包 loose 会把展开降级（audit-map-origin 的判据），
  // 这里两边都是数组，用 concat 语义相同且不受影响
  return actives.concat(basics);
}

/**
 * 挑此刻该放的技能：排序后第一个「不在冷却 **且** 蓝够」的
 *
 * 全部不可用返回 `null` —— 调用方原地等冷却（别拿一个放不出的技能去走位/空放）。
 * 每帧现算，所以某个技能冷却结束的下一帧就会轮到它。
 */
export function pickReadyAutoSkill<T extends AutoSkillReadyLike>(list: readonly T[]): T | null {
  for (const item of orderAutoSkillCandidates(list)) {
    if (item.cooling || !item.affordable) continue;
    return item;
  }
  return null;
}
