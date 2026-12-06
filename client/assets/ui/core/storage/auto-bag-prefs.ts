import { sys } from "cc";
import type { BagRecycleSelection } from "../../../configs/items";

/**
 * 自动回收 / 自动使用 / 自动穿戴的勾选偏好（#1278；#1289 回收清单重做为「部位 × 等级段」）
 *
 * 三份勾选都是**本机偏好**（用户拍板）：存 `sys.localStorage`、按角色 id 分键 ——
 * 换设备或清缓存后要重新勾一遍，这是接受的代价（不为此动服务端存档）。
 * 一键回收弹窗的**等级区间**（#2045）与部位勾选同属一份 `recycle` 段：重开弹窗要回显，
 * 写一侧不能抹掉另一侧。
 *
 * 存的是「勾了什么」，**不是**游戏数据：真正的回收 / 使用 / 穿戴照旧走服务端权威接口，
 * 这里只影响「客户端要不要替玩家做」。解析失败（手改 / 版本变更 / **旧形状**）一律回落
 * 全不勾 —— 宁可让玩家重新勾，也不替他多勾一样东西。
 */

/** localStorage 键前缀（按角色分键：`<前缀>:<roleId>`） */
const KEY_PREFIX = "auto_bag_prefs";

/** 回收段（`recycle`）的落盘形状：勾选与等级区间同属一份，写一侧不能抹掉另一侧（#2045） */
interface RecyclePrefsSection {
  /** 部位 key → 等级段下界数组（#1289） */
  slots?: unknown;
  /** 上次输入的等级区间（#2045：重开弹窗回显，只存**合法**输入） */
  range?: unknown;
}

/** 一份角色的全部勾选（落盘形状） */
interface AutoBagPrefsBlob {
  /** 自动回收勾选：部位 key → 等级段下界数组（#1289；旧形状 allEquipment/ids 读不到 → 回落全不勾） */
  recycle?: RecyclePrefsSection;
  /** 自动使用勾选的非装备 id 列表 */
  use?: unknown;
  /** 自动回收开关（#1289：开启后自动扫描背包，回收勾选的部位 × 等级段） */
  autoRecycle?: boolean;
}

/** 等级区间（一键回收弹窗的两个等级输入框，#2045 回显用） */
export interface RecycleLevelRange {
  /** 起始等级 */
  start: number;
  /** 结束等级（>= start） */
  end: number;
}

/** 未知形状安全地读成 string[]（只收字符串元素，其余丢弃） */
function stringListOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string" && item.length > 0);
}

/** 未知形状安全地读成「部位 → 正整数段下界数组」（手改 / 旧形状一律回落空表） */
function slotBandsOf(raw: unknown): Record<string, number[]> {
  const result: Record<string, number[]> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return result;
  const record = raw as Record<string, unknown>;
  const slots = Object.keys(record);
  for (const slot of slots) {
    const bands = record[slot];
    if (!slot || !Array.isArray(bands)) continue;
    const mins: number[] = [];
    for (const value of bands) {
      if (typeof value === "number" && Number.isInteger(value) && value > 0) mins.push(value);
    }
    if (mins.length > 0) result[slot] = mins;
  }
  return result;
}

/** 未知形状安全地读成「整数 + 下界 <= 上界」的等级区间（手改 / 旧形状 / 倒序一律回落 null） */
function levelRangeOf(raw: unknown): RecycleLevelRange | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const start = record.start;
  const end = record.end;
  const isLevel = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value > 0;
  if (!isLevel(start) || !isLevel(end) || start > end) return null;
  return { start, end };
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
export const DEFAULT_RECYCLE_SELECTION: BagRecycleSelection = { slots: {} };

/** 读 blob 里的回收段（形状不对 = 空对象）—— 写回时用它保留同段其它字段，别整块替换（#2045） */
function recycleSectionOf(blob: AutoBagPrefsBlob): RecyclePrefsSection {
  const section = blob.recycle;
  return section && typeof section === "object" ? section : {};
}

/** 读自动回收勾选（没有记录 / 旧形状 / 坏数据 = 全不勾） */
export function getRecycleSelection(roleId: string): BagRecycleSelection {
  const recycle = recycleSectionOf(readBlob(roleId));
  if (!recycle.slots) return DEFAULT_RECYCLE_SELECTION;
  return { slots: slotBandsOf(recycle.slots) };
}

/** 写自动回收勾选 */
export function setRecycleSelection(roleId: string, selection: BagRecycleSelection): void {
  const slots: Record<string, number[]> = {};
  const keys = Object.keys(selection.slots);
  for (const slot of keys) {
    const mins: number[] = [];
    for (const value of selection.slots[slot]) {
      if (Number.isInteger(value) && value > 0) mins.push(value);
    }
    if (mins.length > 0) slots[slot] = mins;
  }
  const blob = readBlob(roleId);
  writeBlob(roleId, { ...blob, recycle: { ...recycleSectionOf(blob), slots } });
}

/**
 * 读上次输入的等级区间（#2045：一键回收弹窗回显用；没有 / 坏数据 = null，两个输入框留空）
 *
 * 与勾选共用同一份 `recycle` 段：写入一侧不抹掉另一侧（`setRecycleSelection` 也按此口径改过）。
 */
export function getRecycleRange(roleId: string): RecycleLevelRange | null {
  return levelRangeOf(recycleSectionOf(readBlob(roleId)).range);
}

/** 写等级区间（只收合法区间；非法直接不落，保住上次的正确值） */
export function setRecycleRange(roleId: string, range: RecycleLevelRange): void {
  const bounds = levelRangeOf(range);
  if (!bounds) return;
  const blob = readBlob(roleId);
  writeBlob(roleId, { ...blob, recycle: { ...recycleSectionOf(blob), range: bounds } });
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
