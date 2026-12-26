import type { Node } from "cc";
import { SkillConfig, SkillTargetType } from "../../../types/skill";
import { canAttackTarget } from "./BattleMath";

/**
 * 技能「是否需要选中一只合法目标」的唯一口径（管理端「要求有合法目标」= requireTarget）
 *
 * - 自身 / 状态 / 突进（`behavior !== "attack"`）不要求目标；
 * - **区域技能（`targetType = PLACE`）恒不要求目标**：始终跟随鼠标悬停的世界坐标释放
 *   （不允许自动释放，服务端也会把 `can_auto` / `require_target` 归一成 0）；
 * - `requireTarget === false` 的攻击技能同样按鼠标落点释放；
 * - 其余攻击技能（单体 / 群体）一律要求先选中一只存活目标：**单体**打选中目标，
 *   **群体**以选中目标的世界坐标为落点（服务端按这个落点扫 `aoeRadius` 内的目标）。
 *
 * 这条判据被 `SkillManager.tryCast`、`AutoBattle.tick` 与 `skills/warrior.ts` 的 `skillArea` 共用；
 * 三处各写一套就会出现「提示要目标、落点却跟鼠标」或「挂机走近了却放不出来」。
 */
export function needsSelectedTarget(config: SkillConfig): boolean {
  if (config.behavior && config.behavior !== "attack") return false;
  // 区域技能恒跟随鼠标位置释放，跟是否选中目标、requireTarget 无关
  if (config.targetType === SkillTargetType.PLACE) return false;
  if (config.requireTarget === false) return false;
  return config.targetType === SkillTargetType.SINGLE || config.targetType === SkillTargetType.MUTIPLE;
}

/**
 * 目标此刻是否在技能射程内
 *
 * - 单体：沿用 `canAttackTarget`（碰撞盒边缘间距，与服务端 `CastGuardService.rangeVerdict` 同式）；
 * - 群体 / 区域：以落点中心到施法者中心的距离比 `distance`（与服务端 `areaSpotOf` 的施法距离硬闸同式）。
 * `distance <= 0` 表示不限距离。
 */
export function inSkillRange(config: SkillConfig, target: Node, caster: Node): boolean {
  if (!(config.distance > 0)) return true;
  if (config.targetType === SkillTargetType.SINGLE) return canAttackTarget(target, caster, config.distance);
  const to = target.getWorldPosition();
  const from = caster.getWorldPosition();
  return Math.hypot(to.x - from.x, to.y - from.y) <= config.distance;
}
