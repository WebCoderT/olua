import { sys } from "cc";
import type { BagRecycleSelection } from "../../../configs/items";

/**
 * 自动回收 / 自动使用的勾选偏好（#1278；#2139 回收清单改为「只按部位勾选」）
 *
 * 两份勾选都是**本机偏好**（用户拍板）：存 `sys.localStorage`、按角色 id 分键 ——
 * 换设备或清缓存后要重新勾一遍，这是接受的代价（不为此动服务端存档）。
 * 旧档 `recycle.slots` 为「部位 → 等级段下界数组」时读成部位列表：曾勾过任意段即视为勾中该部位。
 *
 * 存的是「勾了什么」，**不是**游戏数据：真正的回收 / 使用 / 穿戴照旧走服务端权威接口，
 * 这里只影响「客户端要不要替玩家做」。解析失败（手改 / 版本变更 / **旧形状**）一律回落
 * 全不勾 —— 宁可让玩家重新勾，也不替他多勾一样东西。
 */

/** localStorage 键前缀（按角色分键：`<前缀>:<roleId>`） */
const KEY_PREFIX = "auto_bag_prefs";

/** 回收段（`recycle`）的落盘形状 */
interface RecyclePrefsSection {
  /** 勾中的部位 key 列表（旧档是「部位 → 等级段下界数组」，读取时迁移） */
  slots?: unknown;
}

/** 一份角色的全部勾选（落盘形状） */
interface AutoBagPrefsBlob {
  /** 自动回收勾选：勾中的部位 key 列表（旧形状 allEquipment/ids 读不到 → 回落全不勾） */
  recycle?: RecyclePrefsSection;
  /** 自动使用勾选的非装备 id 列表 */
  use?: unknown;
  /** 自动回收开关（开启后背包满时回收勾中部位的装备） */
  autoRecycle?: boolean;
  /** 自动穿戴开关（开启后背包变化就把更好的装备换上） */
  autoWear?: boolean;
}

/** 未知形状安全地读成 string[]（只收字符串元素，其余丢弃） */
function stringListOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && item.length > 0);
}

/**
 * 未知形状安全地读成「勾中的部位列表」
 *
 * 新档是字符串数组；旧档（#1289 的「部位 → 等级段下界数组」）里只要某部位勾过任意段，
 * 就迁移成该部位被勾中 —— 升级后老玩家不必重新勾一遍。其余脏形状回落空列表。
 */
function slotListOf(raw: unknown): string[] {
  if (Array.isArray(raw)) return stringListOf(raw);
  if (!raw || typeof raw !== "object") return [];
  const record = raw as Record<string, unknown>;
  return Object.keys(record).filter((slot) => {
    const bands = record[slot];
    return !!slot && Array.isArray(bands) && bands.length > 0;
  });
}

/** 读某角色的整份偏好（没有 / 坏了回落全不勾） */
function readBlob(roleId: string): AutoBagPrefsBlob {
  if (!roleId) return {};
  try {
    const raw = sys.localStorage.getItem(`${KEY_PREFIX}:${roleId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as AutoBagPrefsBlob;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** 写某角色的整份偏好（落盘失败静默 —— 偏好丢了不影响玩法，只影响便利） */
function writeBlob(roleId: string, blob: AutoBagPrefsBlob): void {
  if (!roleId) return;
  try {
    sys.localStorage.setItem(`${KEY_PREFIX}:${roleId}`, JSON.stringify(blob));
  } catch {
    // 存储不可用（隐私模式 / 已满）：保持内存态，下次进来重新勾
  }
}

/** 自动回收勾选的默认值（全不勾 = 永不自动回收） */
export const DEFAULT_RECYCLE_SELECTION: BagRecycleSelection = { slots: [] };

/** 读自动回收勾选（没有 / 旧形状坏数据 = 全不勾；旧档的段下界迁移成部位列表） */
export function getRecycleSelection(roleId: string): BagRecycleSelection {
  const recycle = readBlob(roleId).recycle;
  if (!recycle || typeof recycle !== "object" || Array.isArray(recycle)) return DEFAULT_RECYCLE_SELECTION;
  return { slots: slotListOf(recycle.slots) };
}

/** 写自动回收勾选（只存非空字符串部位，重复的合并） */
export function setRecycleSelection(roleId: string, selection: BagRecycleSelection): void {
  const slots: string[] = [];
  for (const slot of selection.slots) {
    if (typeof slot === "string" && slot.length > 0 && slots.indexOf(slot) === -1) slots.push(slot);
  }
  const blob = readBlob(roleId);
  writeBlob(roleId, { ...blob, recycle: { slots } });
}

/** 读自动使用勾选的物品 id 集（没有记录 = 空集 = 永不自动使用） */
export function getUseIds(roleId: string): Set<string> {
  return new Set(stringListOf(readBlob(roleId).use));
}

/** 写自动使用勾选 */
export function setUseIds(roleId: string, ids: ReadonlySet<string>): void {
  writeBlob(roleId, { ...readBlob(roleId), use: Array.from(ids) });
}


/** 读自动回收开关（没有记录 = 关；开了但清单全空 = 一步都不会回收，见 hasRecycleSelection） */
export function getAutoRecycle(roleId: string): boolean {
  return readBlob(roleId).autoRecycle === true;
}

/** 写自动回收开关 */
export function setAutoRecycle(roleId: string, enabled: boolean): void {
  writeBlob(roleId, { ...readBlob(roleId), autoRecycle: enabled });
}

/** 读自动穿戴开关（没有记录 = 关；勾上后背包变化就逐槽位换更好的装备） */
export function getAutoWear(roleId: string): boolean {
  return readBlob(roleId).autoWear === true;
}

/** 写自动穿戴开关（读改写整份 blob，不丢回收 / 使用 / 自动回收勾选） */
export function setAutoWear(roleId: string, enabled: boolean): void {
  writeBlob(roleId, { ...readBlob(roleId), autoWear: enabled });
}
