import { sys } from "cc";

/**
 * 客户端「允许自动释放」的技能偏好（2026-12-26）
 *
 * 与 `auto-bag-prefs` 同一口径：**本机偏好**，存 `sys.localStorage`、按角色 id 分键 ——
 * 换设备或清缓存后要重新右键勾一遍，不为此动服务端存档。
 *
 * 这里只记「客户端允许哪些技能自动释放」；服务端 `skills.can_auto` 是另一道闸，
 * 两道都通过才允许挂机自动出手、才显示管理端配的自动释放边框。解析失败一律回落空集
 * （宁可让玩家重新右键开，也不替他多开一个技能）。
 */

/** localStorage 键前缀（按角色分键：`<前缀>:<roleId>`） */
const KEY_PREFIX = "skill_auto_prefs";

/** 当前缓存对应的角色 id（避免每帧 findReadyAutoSkill 反复 parse localStorage） */
let cachedRoleId: string | null = null;
let cachedIds = new Set<string>();

/** 读某角色的技能 id 集（只收非空字符串，坏数据回落空集） */
function readIds(roleId: string): Set<string> {
  if (!roleId) return new Set();
  try {
    const raw = sys.localStorage.getItem(`${KEY_PREFIX}:${roleId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string" && item.length > 0));
  } catch {
    return new Set();
  }
}

/** 写某角色的技能 id 集（落盘失败静默 —— 偏好丢了不影响玩法，内存态仍生效） */
function writeIds(roleId: string, ids: ReadonlySet<string>): void {
  if (!roleId) return;
  try {
    sys.localStorage.setItem(`${KEY_PREFIX}:${roleId}`, JSON.stringify(Array.from(ids)));
  } catch {
    // 存储不可用（隐私模式 / 已满）：保持内存态
  }
}

/** 取指定角色当前允许自动释放的技能 id 集（命中内存缓存，调用方只读不修改） */
export function getAutoSkillIds(roleId: string): ReadonlySet<string> {
  if (!roleId) return new Set();
  if (cachedRoleId !== roleId) {
    cachedRoleId = roleId;
    cachedIds = readIds(roleId);
  }
  return cachedIds;
}

/** 覆盖指定角色允许自动释放的技能 id 集（读改写同步刷新缓存） */
export function setAutoSkillIds(roleId: string, ids: ReadonlySet<string>): void {
  if (!roleId) return;
  const clean = new Set<string>();
  for (const id of ids) {
    if (typeof id === "string" && id.length > 0) clean.add(id);
  }
  cachedRoleId = roleId;
  cachedIds = clean;
  writeIds(roleId, clean);
}

/** 角色切换 / 退出登录时清内存缓存（不落盘，下次按角色 id 重新读） */
export function clearAutoSkillIdsCache(): void {
  cachedRoleId = null;
  cachedIds = new Set();
}
