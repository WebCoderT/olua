/**
 * 货币物品（绑定元宝）—— 取值域与新建派生
 *
 * ===========================================================================
 * 这是什么
 * ===========================================================================
 * 背包里可以「使用」的道具，使用后直接给角色账本入账一笔钱：
 *
 * · `bindGold` → 绑定元宝（`data.bindGold`，商城 / 成长线扣的就是它）
 *
 * 2026-11-11 货币收敛（#843、#844）：**全局只留 `bindGold` 一种货币**。
 * 旧币种从代码层面整体移除 —— 存档字段、协议帧、
 * 出厂货币道具一并删除；旧档里的旧币种余额不迁移（作废），
 * 持有的旧币种道具成为死道具（使用时按「格子不是货币道具」拒用）。
 *
 * **行本身归运营**：管理端「货币物品」页可新建 / 删除 / 改数值。
 * #1604 起服务端**不再补任何出厂行**，代码里也没有出厂清单 —— 空表就是没配，
 * 新建时由 `moneyItemSeedOf` 按「货币种类 + 面值」派生 id / 名称 / 图标 / 叠加上限。
 */

/** 货币取值域（取值 = 角色存档 `data` 里的字段名，服务端账本字段也是它）。
 *  收敛后只剩 bindGold 一种；保留数组形状是为了 DTO 校验 / 管理端下拉共用同一份。 */
export const MONEY_KINDS = ["bindGold"] as const;

/** 货币类型 */
export type MoneyKind = (typeof MONEY_KINDS)[number];

/** 货币中文名（管理端下拉、客户端提示、出厂名称都用这一份） */
export const MONEY_KIND_LABELS: Record<MoneyKind, string> = {
  bindGold: "绑定元宝",
};

/** 单件金额上限（防御性：账本字段是整数，100 万够任何面值用） */
export const MONEY_AMOUNT_MAX = 1_000_000;

/** 单格叠加上限（货币道具是叠着用的，不占格子） */
export const MONEY_ITEM_STACK_MAX = 999;

/** 名称 / 描述长度上限（与药品 / 物品同一档） */
export const MONEY_ITEM_LABEL_MAX = 20;
export const MONEY_ITEM_DESCRIPTION_MAX = 200;

/** id 形状：小写字母开头，字母数字下划线（与装备 / 药品的 id 风格一致） */
export const MONEY_ITEM_ID_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

/** 一条货币物品（出厂清单的行形状；与 `money_items` 表逐列对应） */
export interface MoneyItemSeed {
  id: string;
  label: string;
  description: string;
  icon: string;
  currency: MoneyKind;
  amount: number;
  maxStack: number;
  sellPrice: number;
}

/** 货币 id 前缀（`money_bind_gold_10` 里的 `bind_gold`） */
const CURRENCY_ID_PART: Record<MoneyKind, string> = {
  bindGold: "bind_gold",
};

/**
 * 图标文件名前缀（resources 命名纪律：全小写 + 连字符，见 client/RESOURCES.md）
 *
 * #1534 核对：磁盘与库表 `money_items.icon` 实际用的都是 `item/currency/gold-<面值>`
 * （8 行逐条比对）。这里写 `bind-gold` 会让「管理端新建一档面值」派生出磁盘上
 * 不存在的路径，背包格子直接空着。
 */
const CURRENCY_ICON_PART: Record<MoneyKind, string> = {
  bindGold: "gold",
};

/**
 * 按货币 + 面值生成一条出厂行
 *
 * id / 图标路径都由这两个值派生，所以「同一种货币的 8 档」天然成套；
 * 运营在管理端新建时也走同一个派生（见 `GameConfigService.createMoneyItem`）。
 */
export function moneyItemSeedOf(currency: MoneyKind, amount: number): MoneyItemSeed {
  const label = `${MONEY_KIND_LABELS[currency]}（${amount}）`;
  return {
    id: `money_${CURRENCY_ID_PART[currency]}_${amount}`,
    label,
    description: `使用后获得 ${amount} 点${MONEY_KIND_LABELS[currency]}。`,
    icon: `item/currency/${CURRENCY_ICON_PART[currency]}-${amount}`,
    currency,
    amount,
    maxStack: MONEY_ITEM_STACK_MAX,
    sellPrice: 0,
  };
}
