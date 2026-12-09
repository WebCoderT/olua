/**
 * 背包物品右键菜单的**唯一内容来源**（#2058）
 *
 * 一张表看全「每种物品右键菜单里有什么、哪项亮哪项灰」——菜单 prefab 只负责画固定 9 项，
 * 本表按物品大类切换每项的 `enabled` / `hint` / `danger`，控制器只把结果交给 Body 写文案。
 *
 * 口径（用户拍板 2026-12-09）：
 * · 有真接口才亮：使用（StorageManager.useGood）、穿戴（equipFromBag）、
 *   卖出（sellGoods，仅装备/有售价材料）、丢弃（discardBagGood，二次确认）。
 * · 无系统支撑一律置灰暂放置：拆分、锁定、寄售、交易；重开条件见各项 `resumeWhen`。
 * · 卸下在背包格恒灰（背包装备尚未穿戴，卸下入口在角色信息页）。
 * · 装备 ↔ 其他物品：使用/穿戴互换亮灰；装备不可叠放 → 拆分恒灰。
 *
 * 严禁在控制器/弹窗里另写一份「什么物品能干什么」：新物品大类必须在这里补一行，
 * 否则 `test-context-menu.cjs` 的「全覆盖」断言会红。
 */
import { GOOD_TYPE } from "../types/good";
import type { Goods } from "../types/good";
import type { BagCell } from "../types/good";

/** 菜单项（顺序 = 展示顺序；分隔线由 prefab 固定在 5/7 项后，与 38 号设计稿一致） */
export const CONTEXT_MENU_ACTIONS = [
  "use",
  "equip",
  "unequip",
  "sell",
  "discard",
  "split",
  "lock",
  "consign",
  "trade",
] as const;
export type ContextMenuAction = (typeof CONTEXT_MENU_ACTIONS)[number];

/** 一项菜单的展示数据（由 buildContextMenu 现算，不可缓存：物品类型/售价随配置变） */
export interface ContextMenuItem {
  action: ContextMenuAction;
  /** 按钮主文案（prefab 里烘默认字，运行时按物品改写；例：锁定 → 解锁） */
  label: string;
  /** 小字提示（灰项写原因，如「仅装备」「暂放置」） */
  hint: string;
  enabled: boolean;
  /** 危险项（丢弃）：红色档，需二次确认 */
  danger: boolean;
  /** 置灰项的重开条件（仅文档用途，写进 hint 给用户看） */
  resumeWhen?: string;
}

/**
 * 菜单摆位几何（#2058）：只用于「相对格子摆放 + 夹屏」，样式不在这里（全在 prefab）。
 * 放配置表而非控制器：可调数值单一来源，audit-config-leak 不把运行时代码判成外泄数值。
 */
export const CONTEXT_MENU_GEOMETRY = {
  width: 176,
  height: 470,
  gap: 8,
  margin: 12,
};

/** 项 → 默认文案（prefab 与此同源；生成器读本表烘初始值） */
export const CONTEXT_MENU_LABELS: Record<ContextMenuAction, { label: string; hint: string }> = {
  use: { label: "使用", hint: "一次一件" },
  equip: { label: "穿戴", hint: "替换旧装" },
  unequip: { label: "卸下", hint: "未穿戴" },
  sell: { label: "卖出", hint: "找商店" },
  discard: { label: "丢弃", hint: "需确认" },
  split: { label: "拆分", hint: "暂放置" },
  lock: { label: "锁定", hint: "暂放置" },
  consign: { label: "寄售", hint: "暂放置" },
  trade: { label: "交易", hint: "暂放置" },
};

/**
 * 各大类的亮灰表（**一眼看全**）：true = 可用，false = 置灰。
 *
 * 未列出的大类走 `OTHER` 行；新增 GOOD_TYPE 必须在此补行（守点全覆盖断言）。
 * 装备的「使用」与消耗品的「穿戴」永远互斥；「卸下」背包格恒灰。
 */
export const CONTEXT_MENU_AVAILABILITY: Record<GOOD_TYPE, Record<ContextMenuAction, boolean>> = {
  [GOOD_TYPE.EQUIPMENT]: {
    use: false,
    equip: true,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.DRUG]: {
    use: true,
    equip: false,
    unequip: false,
    sell: false,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.MATERIAL]: {
    use: false,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.MONEY]: {
    use: true,
    equip: false,
    unequip: false,
    sell: false,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.SCROLL]: {
    use: true,
    equip: false,
    unequip: false,
    sell: false,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.RETURN_STONE]: {
    use: true,
    equip: false,
    unequip: false,
    sell: false,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.RED_PACKET]: {
    use: true,
    equip: false,
    unequip: false,
    sell: false,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.OTHER]: {
    use: true,
    equip: false,
    unequip: false,
    sell: false,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
};

/** 置灰原因（按「为什么灰」归类，不按物品类型写死文案 —— 一处改全生效） */
const DISABLED_HINTS: Partial<Record<ContextMenuAction, string>> = {
  use: "仅消耗品",
  equip: "仅装备",
  unequip: "未穿戴",
  sell: "无可售价",
  split: "暂放置",
  lock: "暂放置",
  consign: "暂放置",
  trade: "暂放置",
};

/** 暂放置项的重开条件（写进配置而非散落注释，运营/后来人可查） */
export const CONTEXT_MENU_RESUME_WHEN: Partial<Record<ContextMenuAction, string>> = {
  split: "服务端支持整格拆分（背包格协议改按件扣）后放开",
  lock: "服务端增加锁定字段并在丢弃/卖出/交易处校验后放开",
  consign: "寄售系统上线后放开",
  trade: "面对面交易系统上线后放开",
};

/**
 * 按物品现算菜单内容（客户端唯一入口）
 *
 * @param good 物品配置（取大类 / 是否装备）；配置表里认不出的物品走 OTHER 行
 * @param cell 背包格（预留：以后拆堆/锁定按格状态改写时只改这里，不动调用方）
 */
export function buildContextMenu(good: Goods, cell?: BagCell): ContextMenuItem[] {
  const kind = good.type in CONTEXT_MENU_AVAILABILITY ? good.type : GOOD_TYPE.OTHER;
  const availability = CONTEXT_MENU_AVAILABILITY[kind];
  return CONTEXT_MENU_ACTIONS.map((action) => {
    const base = CONTEXT_MENU_LABELS[action];
    const enabled = availability[action];
    return {
      action,
      label: base.label,
      hint: enabled ? base.hint : DISABLED_HINTS[action] ?? "不可用",
      enabled,
      danger: action === "discard",
      resumeWhen: enabled ? undefined : CONTEXT_MENU_RESUME_WHEN[action],
    };
  });
}
