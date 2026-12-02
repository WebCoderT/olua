/**
 * 红包 / 兑换比例（#1798）的取值域与缺省派生
 *
 * 数值只有一份，放在常量里而不是散在 DTO / service / 脚本中；红包表本身**不 seed**，
 * 所有行由运营在管理端自己添加（用户口径「所有数据我自己来添加」）。
 */

/** 红包 id：小写字母开头 + 字母数字下划线（与货币物品同一套） */
export const RED_PACKET_ID_PATTERN = /^[a-z][a-z0-9_]*$/;

/** 单个红包的额度上限（元） */
export const RED_PACKET_AMOUNT_MAX = 1_000_000;

/** 叠加上限的默认值与上限（与回城石同档） */
export const RED_PACKET_STACK_DEFAULT = 9999;
export const RED_PACKET_STACK_MAX = 9999;

/** 售卖价上限（与货币物品 / 药品同档） */
export const RED_PACKET_SELL_PRICE_MAX = 100_000_000;

/** 兑换比例上限：1 元最多换这么多绑定元宝 */
export const EXCHANGE_RATE_MAX = 1_000_000;

/**
 * 红包使用冷却（毫秒）
 *
 * 与货币道具（#847）同一个理由：兑换是「点一下就到账」的资金路径，
 * 没有间隔就能把 999 个红包在一秒内变现。键是「角色 + 红包 id」。
 */
export const RED_PACKET_COOLDOWN_MS = 1000;

/** 新建红包时 id / 名称 / 描述的缺省派生（只填额度就能开一档） */
export function redPacketDraftOf(amountYuan: number): {
  id: string;
  label: string;
  description: string;
} {
  return {
    id: `red_packet_${amountYuan}`,
    label: `红包（${amountYuan} 元）`,
    description: `使用后按当前兑换比例获得绑定元宝，并累计 ${amountYuan} 元充值额度`,
  };
}
