import type { AppearanceEffect } from "../../../types/appearance";
import { skills } from "../../../configs/skill";
import { SkillId, SkillTargetType } from "../../../types/skill";
import GameUiHelper from "../../helpers/GameUiHelper";
import StorageManager from "../StorageManager";
import { getAutoSkillIds, setAutoSkillIds } from "./skill-auto-prefs";

/**
 * 技能自动释放的双闸口径（2026-12-26）
 *
 * 服务端 `skills.can_auto` 只是「管理端允许」，玩家自己还要在快捷栏**右键**决定
 * 「客户端允许这个技能自动放」。两道都通过才算可自动释放：
 * · 挂机选技能（`SkillManager.autoSkillEntries` / `findReadyAutoSkill`）只认双允许；
 * · 快捷栏边框只在双允许时显示管理端配的 `autoBorderKey`；
 * · 管理端 `canAuto = false` 时右键直接拒绝，客户端改不了这份偏好。
 *
 * **基础攻击例外（2026-12-26 用户口径）**：`isBasicAttack === true` 的技能永远自动释放 ——
 * 服务端 `normalizeBasicAttack` 已把 `can_auto` 归一成 1，客户端也不允许右键关掉它。
 *
 * **区域技能例外（2026-12-27 用户口径）**：`targetType = PLACE` 恒跟随鼠标位置释放，
 * 不允许自动释放（服务端 `normalizePlaceSkill` 已把 `can_auto` 归一成 0，客户端再加一道闸，
 * 兼容旧快照与老偏好），也不显示自动释放边框。
 *
 * 偏好本身按角色存本机（`ui/core/storage/skill-auto-prefs`），不写服务端存档。
 */

/** 服务端（canAuto）与客户端右键开关都允许时，才返回 true；基础攻击恒为 true，区域技能恒为 false */
export function isSkillAutoAllowed(skillId: SkillId, roleId?: string): boolean {
  const config = skills.get(skillId);
  if (!config?.canAuto) return false;
  // 区域技能恒跟随鼠标位置释放：不能自动释放，旧快照 / 老偏好也不放行
  if (config.targetType === SkillTargetType.PLACE) return false;
  // 基础攻击永远自动释放（2026-12-26 用户口径）：不看客户端右键偏好
  if (config.isBasicAttack === true) return true;
  const id = roleId ?? StorageManager.findOnlineRole()?.id ?? "";
  return getAutoSkillIds(id).has(skillId);
}

/**
 * 右键切换客户端自动释放开关
 * @returns 切换后的允许状态；服务端不允许 / 区域技能 / 没有在线角色时返回 false 且不改偏好
 */
export function toggleSkillAuto(skillId: SkillId): boolean {
  const config = skills.get(skillId);
  const roleId = StorageManager.findOnlineRole()?.id ?? "";
  if (!config) return false;
  // 区域技能恒跟随鼠标释放，不允许自动释放（明确告诉玩家原因）
  if (config.targetType === SkillTargetType.PLACE) {
    GameUiHelper.createTip("skill_auto_area_not_allowed_tip", { skill: config.label });
    return false;
  }
  // 服务端不允许：客户端无从设置，连提示也明确告诉玩家原因
  if (!config.canAuto) {
    GameUiHelper.createTip("skill_auto_not_allowed_tip", { skill: config.label });
    return false;
  }
  // 基础攻击永远自动释放：右键不改偏好，明确回一句提示
  if (config.isBasicAttack === true) {
    GameUiHelper.createTip("skill_auto_basic_always_tip", { skill: config.label });
    return true;
  }
  if (!roleId) return false;
  const ids = new Set(getAutoSkillIds(roleId));
  const enabled = !ids.has(skillId);
  if (enabled) ids.add(skillId);
  else ids.delete(skillId);
  setAutoSkillIds(roleId, ids);
  GameUiHelper.createTip(enabled ? "skill_auto_on_tip" : "skill_auto_off_tip", { skill: config.label });
  return enabled;
}

/** 快捷栏自动释放边框：只有双允许才返回管理端配置的边框 key + 边框清单效果 */
export function autoBorderPickOf(skillId?: SkillId): { key: string; effect?: AppearanceEffect } | undefined {
  if (!skillId || !isSkillAutoAllowed(skillId)) return undefined;
  const config = skills.get(skillId);
  const key = (config?.autoBorderKey ?? "").trim();
  return key ? { key, effect: config?.autoBorderEffect } : undefined;
}
