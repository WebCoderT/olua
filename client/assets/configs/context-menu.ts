/**
 * 背包物品右键菜单的**唯一内容来源**（#2058 建，#2061 只渲染可用项，#2331 收敛为两项）
 *
 * 一张表看全「每种物品右键菜单里有什么」——菜单 prefab 烘 10 行的骨架，
 * 本表决定**哪几行出现**（可用才渲染），控制器只把结果交给 Body 写文案。
 *
 * 口径（用户拍板 2026-12-20，覆盖 2026-12-09 的旧口径）：
 * · **装备没有右键菜单**：左右键都直接穿戴（useGood 内部对装备走 equipFromBag），
 *   在 BagDialog 点击分发处拦截，不进本表；
 * · **其他物品右键菜单只有两项**：使用（useGood）、批量使用（useBagCellAll → 服务端
 *   bagUseBatch，一次请求用完整格，仅数量 > 1 时出现）；
 * · 卖出 / 丢弃 / 穿戴 / 卸下 / 拆分 / 锁定 / 寄售 / 交易 **一律不进右键菜单**；
 * · 不可使用的物品（材料等）两项都不适用 → 菜单项为空，BagDialog 不弹菜单。
 *
 * 候选全集 CONTEXT_MENU_ACTIONS 保留（prefab 骨架 10 行与字段口径依赖它），
 * 但 buildContextMenu 只返回 use / useAll 两项。
 *
 * 严禁在控制器/弹窗里另写一份「什么物品能干什么」：新物品大类必须在这里补一行。
 */
import { GOOD_TYPE } from "../types/good";
import type { Goods } from "../types/good";

/**
 * 菜单项全集（顺序 = 表里的展示顺序）
 *
 * 注意这是**候选全集**，不是每次渲染的项数：真正渲染哪些由 `CONTEXT_MENU_AVAILABILITY`
 * 决定（见 `buildContextMenu`）。保留全集是为了「一眼看全每种物品有没有这项」。
 */
export const CONTEXT_MENU_ACTIONS = [
  "use",
  "useAll",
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

/** 分组：同组连续渲染，组间画分隔（当前只有 action 组有可用项 → 实际不出现分隔线） */
export type ContextMenuGroup = "action" | "manage" | "trade";

export const CONTEXT_MENU_GROUPS: Record<ContextMenuAction, ContextMenuGroup> = {
  use: "action",
  useAll: "action",
  equip: "action",
  unequip: "action",
  sell: "action",
  discard: "action",
  split: "manage",
  lock: "manage",
  consign: "trade",
  trade: "trade",
};

/** 一项菜单的展示数据（由 buildContextMenu 现算，不可缓存：物品类型随配置变） */
export interface ContextMenuItem {
  action: ContextMenuAction;
  /** 左侧单字图标（用 / 穿 / 卸 / 卖 / 弃 …；与设计稿 38 号一致） */
  icon: string;
  /** 按钮主文案 */
  label: string;
  /** 右侧小字提示（例：一次一件 / 替换旧装 / 需确认） */
  hint: string;
  /** 危险项（丢弃）：朱红档，需二次确认 */
  danger: boolean;
}

/**
 * 「批量使用」的请求分块（#2064）
 *
 * `chunk` 必须与服务端 `BAG_USE_BATCH_MAX_APPLY`（64）一致：服务端一次请求最多真正
 * 用掉 64 件，多报的部分不结算。`maxRounds` 是客户端自保上限（超大堆叠不无限打请求），
 * 达到后剩下的下一次再点 —— 这里只是行为参数，样式不在此（全在 prefab）。
 */
export const CONTEXT_MENU_USE_ALL = {
  chunk: 64,
  maxRounds: 8,
};

/** 项 → 文案（prefab 与此同源；生成器读本表烘初始值） */
export const CONTEXT_MENU_LABELS: Record<ContextMenuAction, { icon: string; label: string; hint: string }> = {
  use: { icon: "用", label: "使用", hint: "一次一件" },
  useAll: { icon: "批", label: "批量使用", hint: "整格用完" },
  equip: { icon: "穿", label: "穿戴", hint: "替换旧装" },
  unequip: { icon: "卸", label: "卸下", hint: "" },
  sell: { icon: "卖", label: "卖出", hint: "找商店" },
  discard: { icon: "弃", label: "丢弃", hint: "需确认" },
  split: { icon: "拆", label: "拆分", hint: "" },
  lock: { icon: "锁", label: "锁定", hint: "" },
  consign: { icon: "售", label: "寄售", hint: "" },
  trade: { icon: "易", label: "交易", hint: "" },
};

/**
 * 各大类的可用表（**一眼看全**）：true = 允许，false = 不出现。
 *
 * 2026-12-20 口径：右键菜单只有 use / useAll 两项，其余 action 恒 false。
 * 装备整行 false（右键不弹菜单，在 BagDialog 直接穿戴）；材料不可使用，两项都 false。
 *
 * `useAll` 还要再过一道：只表达「这类物品能批量用」，真正出现还要**这一格数量 > 1**。
 *
 * 未列出的大类走 `OTHER` 行；新增 GOOD_TYPE 必须在此补行。
 */
export const CONTEXT_MENU_AVAILABILITY: Record<GOOD_TYPE, Record<ContextMenuAction, boolean>> = {
  // 装备无右键菜单：右键直接穿戴（BagDialog 拦截），整行 false
  [GOOD_TYPE.EQUIPMENT]: { use: false, useAll: false, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.DRUG]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  // 材料不可使用：两项都 false → 不弹菜单
  [GOOD_TYPE.MATERIAL]: { use: false, useAll: false, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.MONEY]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.SCROLL]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  // 技能书只能单本学（useAll 服务端无批量语义）
  [GOOD_TYPE.SKILL_BOOK]: { use: true, useAll: false, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.RETURN_STONE]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.RED_PACKET]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.GIFT]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
  [GOOD_TYPE.OTHER]: { use: true, useAll: true, equip: false, unequip: false, sell: false, discard: false, split: false, lock: false, consign: false, trade: false },
};

/**
 * 未上线项的**重开条件**（不进菜单 —— 不渲染；留在这里供运营 / 后来人查）
 *
 * 按用户口径：「不做」要写成「暂时放置 + 重开条件」。
 */
export const CONTEXT_MENU_RESUME_WHEN: Partial<Record<ContextMenuAction, string>> = {
  split: "服务端支持整格拆分（背包格协议改按件扣）后放开",
  lock: "服务端增加锁定字段并在丢弃/卖出/交易处校验后放开",
  consign: "寄售系统上线后放开",
  trade: "面对面交易系统上线后放开",
};

/**
 * 按物品现算菜单内容（客户端唯一入口）
 *
 * **只返回可用的「使用 / 批量使用」两项**（用户口径 2026-12-20）：
 * · `use` 由类型可用性决定（装备整行 false，材料 false）；
 * · `useAll` 还要**这一格数量 > 1**（数量 1 与「使用」重复）。
 * 装备 / 材料等两项都不适用时返回空数组，调用方据此不弹菜单。
 * Body 按 CONTEXT_MENU_ACTIONS 顺序填 prefab 的 10 行骨架，其余行 `active = false`。
 *
 * @param good 物品配置（取大类）；配置表里认不出的物品走 OTHER 行
 * @param count 这一格的当前数量（决定是否出现「批量使用」；缺省 1）
 */
export function buildContextMenu(good: Goods, count = 1): ContextMenuItem[] {
  const kind = good.type in CONTEXT_MENU_AVAILABILITY ? good.type : GOOD_TYPE.OTHER;
  const availability = CONTEXT_MENU_AVAILABILITY[kind];
  return CONTEXT_MENU_ACTIONS.filter((action) => {
    if (!availability[action]) return false;
    if (action === "useAll") return count > 1;
    return true;
  }).map((action) => {
    const base = CONTEXT_MENU_LABELS[action];
    return {
      action,
      icon: base.icon,
      label: base.label,
      hint: base.hint,
      danger: action === "discard",
    };
  });
}
