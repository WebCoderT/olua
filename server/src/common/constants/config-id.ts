/**
 * 配置行 id 的段位规则（#1696）
 *
 * 技能与状态都是「角色一档、怪物一档」的两段 id 空间，运营在管理端手填：
 *
 * | 域 | 角色段 | 怪物段 |
 * | --- | --- | --- |
 * | `skills` | 1000–8999（1000 是普攻占位） | 9000–9999 |
 * | `statuses` | 2000–8999 | 9000–9999 |
 *
 * 为什么要分段而不是「不重复就行」：段位是**归属的另一种写法**。运营填 9500 建了个
 * 状态，却把 owner 选成角色 —— 客户端按角色状态挂上去，怪物 AI 按 `owner=monster`
 * 缓存里查不到，最后表现成「配了但没效果」，没有任何报错。
 *
 * 这一份是**唯一来源**：服务端 DTO 的 `@Matches` 与错误文案、管理端表单的即时校验
 * 都读这里（管理端直引 server 常量是本仓既有做法，见 `skill-effect.ts`）。
 * 自包含、零依赖 —— 两端都能直接 import。
 */

/** 配置域：技能 / 状态（两者的段位不同，别混用） */
export type ConfigIdDomain = "skill" | "status";

/** 归属码（与 `SKILL_OWNER_VALUES` 同值） */
export type ConfigOwnerValue = "role" | "monster";

/** 角色技能段：1000–8999 */
export const ROLE_SKILL_ID_PATTERN = /^[1-8]\d{3}$/;

/** 角色状态段：2000–8999（1000–1999 留给技能，避免两张表 id 撞车时看不出是谁） */
export const ROLE_STATUS_ID_PATTERN = /^[2-8]\d{3}$/;

/** 怪物段：9000–9999（技能与状态共用这一段） */
export const MONSTER_ID_PATTERN = /^9\d{3}$/;

/** 技能 id 整段（角色 + 怪物） */
export const SKILL_ID_PATTERN = /^(?:[1-8]\d{3}|9\d{3})$/;

/** 状态 id 整段（角色 + 怪物） */
export const STATUS_ID_PATTERN = /^(?:[2-8]\d{3}|9\d{3})$/;

/**
 * 这个 id 落在谁的段里
 *
 * 格式不对返回 `null` —— 调用方负责拼「必须是 …」的完整提示（用 {@link idRuleText}），
 * 这里只回答「哪一段」。
 */
export function ownerOfConfigId(id: string, domain: ConfigIdDomain): ConfigOwnerValue | null {
  if (MONSTER_ID_PATTERN.test(id)) return "monster";
  const rolePattern = domain === "skill" ? ROLE_SKILL_ID_PATTERN : ROLE_STATUS_ID_PATTERN;
  return rolePattern.test(id) ? "role" : null;
}

/** id 规则的说明文案（接口 400 与管理端表单提示共用一句，别两处各写） */
export function idRuleText(domain: ConfigIdDomain): string {
  return domain === "skill"
    ? "四位数字：角色技能 1000~8999 / 怪物技能 9000~9999"
    : "四位数字：角色状态 2000~8999 / 怪物状态 9000~9999";
}
