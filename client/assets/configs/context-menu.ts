/**
 * 背包物品右键菜单的**唯一内容来源**（#2058 建，#2061 改为只渲染可用项）
 *
 * 一张表看全「每种物品右键菜单里有什么」——菜单 prefab 烘 10 行的骨架，
 * 本表决定**哪几行出现**（可用才渲染，不适用与未上线一律不出现），
 * 控制器只把结果交给 Body 写文案。
 *
 * 口径（用户拍板 2026-12-09，三次）：
 * · 有真接口才亮：使用（StorageManager.useGood）、批量使用（useBagCellAll → 服务端
 *   bagUseBatch，一次请求用完整格）、穿戴（equipFromBag）、卖出（sellGoods）、
 *   丢弃（discardBagGood，二次确认）；
 * · 卖出**只看价签**（sellPirce > 0）：服务端唯一判据也是价签，0 价物品干脆不出现；
 * · **只显示能用项**：不适用（消耗品无穿戴）与未上线（拆分/锁定/寄售/交易）**不渲染**，
 *   不再以置灰行占位 —— 用户否掉了「9 项全显示、不适用的灰着」的第一版；
 * · 装备 ↔ 其他物品：使用/穿戴互斥；卸下在背包格恒 false（穿戴中卸下走角色信息页）。
 *
 * 严禁在控制器/弹窗里另写一份「什么物品能干什么」：新物品大类必须在这里补一行，
 * 否则 `test-context-menu.cjs` 的「全覆盖」断言会红。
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
 * 菜单摆位几何（#2061）：只用于「相对格子摆放 + 夹屏 + 按行数算高度」。
 * 样式不在这里（全在 prefab）；放配置表是为了让可调数值单一来源（audit-config-leak）。
 *
 * 高度必须与 `gen-context-menu-static-layout.cjs` 烘的 Layout / 运行时夹屏一致 ——
 * 两边都读这里同一组常量，改行高 / 内边距只改这里。
 */
export const CONTEXT_MENU_GEOMETRY = {
  /** 菜单宽（设计稿 .ctx-menu 176） */
  width: 176,
  /** 行宽 = 菜单宽 - 两侧内缩（与 MenuRow.prefab 的 160 一致） */
  rowInset: 8,
  /** 与锚点格的间距 */
  gap: 8,
  /** 与屏幕边缘的最小距离 */
  margin: 12,
  /** 行高（= MenuRow.prefab 的高度） */
  rowHeight: 32,
  /** 上下内边距 */
  padY: 8,
  /** 标题行高 */
  headHeight: 32,
  /** 底部提示高 */
  helpHeight: 28,
  /** 最后一行与提示之间的间距 */
  helpGap: 8,
};

/** 按可见行数算菜单高度（prefab 生成器与运行时摆位共用同一公式） */
export function contextMenuHeight(rowCount: number): number {
  const g = CONTEXT_MENU_GEOMETRY;
  return g.padY * 2 + g.headHeight + rowCount * g.rowHeight + (rowCount > 0 ? g.helpGap : 0) + g.helpHeight;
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
 * 未列出的大类走 `OTHER` 行；新增 GOOD_TYPE 必须在此补行（守点全覆盖断言）。
 * 装备的「使用」与消耗品的「穿戴」互斥；「卸下」在背包格恒 false。
 *
 * 两处「true 还要再过一道」的项（见 `buildContextMenu`）：
 * · `sell`：类型位只表达「这类物品允许卖」，真正出现还要**价签 > 0**；
 * · `useAll`：只表达「这类物品能批量用」，真正出现还要**这一格数量 > 1**。
 */
export const CONTEXT_MENU_AVAILABILITY: Record<GOOD_TYPE, Record<ContextMenuAction, boolean>> = {
  [GOOD_TYPE.EQUIPMENT]: {
    use: false,
    useAll: false,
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
    useAll: true,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.MATERIAL]: {
    use: false,
    useAll: false,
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
    useAll: true,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.SCROLL]: {
    use: true,
    useAll: true,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.SKILL_BOOK]: {
    use: true,
    useAll: false,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.RETURN_STONE]: {
    use: true,
    useAll: true,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.RED_PACKET]: {
    use: true,
    useAll: true,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
  [GOOD_TYPE.OTHER]: {
    use: true,
    useAll: true,
    equip: false,
    unequip: false,
    sell: true,
    discard: true,
    split: false,
    lock: false,
    consign: false,
    trade: false,
  },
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
 * **只返回可用项**：不适用 / 未上线一律不出现（用户口径 2026-12-09）。
 * 两类项还有额外条件（用户口径 2026-12-09 第三轮）：
 * · `sell` 不看类型只看**价签**（`sellPirce > 0`）—— 服务端 `sellGoods` 的唯一判据也是
 *   `sellPriceOf > 0`，0 价物品点「卖出」只会被拒「不可出售」，干脆不出现；
 * · `useAll` 只在**这一格数量 > 1** 时出现（数量 1 与「使用」完全重复）。
 * 返回顺序保持 `CONTEXT_MENU_ACTIONS` 的顺序；Body 按此顺序填 prefab 的 10 行骨架，
 * 其余行 `active = false`。
 *
 * @param good 物品配置（取大类与价签）；配置表里认不出的物品走 OTHER 行
 * @param count 这一格的当前数量（决定是否出现「批量使用」；缺省 1）
 */
export function buildContextMenu(good: Goods, count = 1): ContextMenuItem[] {
  const kind = good.type in CONTEXT_MENU_AVAILABILITY ? good.type : GOOD_TYPE.OTHER;
  const availability = CONTEXT_MENU_AVAILABILITY[kind];
  return CONTEXT_MENU_ACTIONS.filter((action) => {
    if (!availability[action]) return false;
    if (action === "sell") return Number(good.sellPirce) > 0;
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
