/**
 * 物品冷却（按类型，#2055 建 / #2062 改口径）
 *
 * 每类物品一道闸、各自计时：同类互斥（连嗑两瓶药要等），跨类不干扰
 * （用掉红包不影响药品，换装不影响时装）。
 *
 * 唯一来源是服务端配置快照 `runtimeParams.itemUse`：
 * 进游戏拉到快照后由 `applyItemUseParams` 覆写；没有快照之前全是 0（不显示冷却），
 * 不在这里放一份出厂值 —— 服务端才是权威。
 *
 * 注意：本文件**不引 `types/good.ts`**（它为了 Vec2 拉进 `cc`）。配置模块要保持零 `cc` 依赖，
 * 否则所有「编 configs 做纯函数测试」的沙盒都要为它补 `cc` 桩。大类用字符串键映射，
 * 值与 `GOOD_TYPE` 逐字一致，漂移由 `client/tools/test-item-cooldown.cjs` 比真文件守住。
 */

/** 冷却类型（与服务端 `ItemUseKind` 一一对应；服务端权威定义在 common/constants/runtime-params.ts） */
export type ItemUseKind = "drug" | "money" | "scroll" | "skillBook" | "returnStone" | "redPacket" | "gift" | "equipment" | "fashion" | "bagOp";

/** 快照里 `itemUse` 段的形状（八类毫秒值） */
export interface ItemUseSnapshot {
  drugMs: number;
  moneyMs: number;
  scrollMs: number;
  /** 技能书（#2164）：客户端本地占位，服务端没有这项冷却，恒 0 */
  skillBookMs: number;
  returnStoneMs: number;
  redPacketMs: number;
  /** 礼包（#2170）：客户端本地占位，服务端没有这项冷却，恒 0 */
  giftMs: number;
  equipmentMs: number;
  fashionMs: number;
  bagOpMs: number;
}

/** 类型 → 配置字段名（一张表锁死对应关系；加类型漏改会在这里报错） */
const PARAM_KEY: Record<ItemUseKind, keyof ItemUseSnapshot> = {
  drug: "drugMs",
  money: "moneyMs",
  scroll: "scrollMs",
  skillBook: "skillBookMs",
  returnStone: "returnStoneMs",
  redPacket: "redPacketMs",
  gift: "giftMs",
  equipment: "equipmentMs",
  fashion: "fashionMs",
  bagOp: "bagOpMs",
};

/**
 * 物品大类（`GOOD_TYPE` 的字符串值）→ 冷却类型
 *
 * 材料 / 其他没有「使用」行为，不在表里 → 走 `?? null`，不参与冷却。
 * 键就是 `GOOD_TYPE` 的取值（`drug` / `money` / …），不 import 那个枚举是为了不拉 `cc`。
 */
const GOOD_TYPE_TO_KIND: Record<string, ItemUseKind> = {
  drug: "drug",
  money: "money",
  scroll: "scroll",
  skill_book: "skillBook",
  // 注意：键是 GOOD_TYPE 的字面值（带下划线），值是冷却类型（驼峰）—— 两套命名不要混
  return_stone: "returnStone",
  red_packet: "redPacket",
  gift: "gift",
  equipment: "equipment",
};

/** 物品大类对应哪一类冷却（材料 / 其他 / 认不出的类型返回 null = 不参与冷却） */
export function itemUseKindOfGoodType(type: string | null | undefined): ItemUseKind | null {
  if (!type) return null;
  return GOOD_TYPE_TO_KIND[type] ?? null;
}

/** 当前生效的八类冷却（毫秒）；快照没到 = 全 0 */
const cooldowns: Record<ItemUseKind, number> = {
  drug: 0,
  money: 0,
  scroll: 0,
  skillBook: 0,
  returnStone: 0,
  redPacket: 0,
  gift: 0,
  equipment: 0,
  fashion: 0,
  bagOp: 0,
};

/** 设置快照下发的按类型冷却（毫秒；0 = 该类不限制） */
export function applyItemUseParams(params: Partial<ItemUseSnapshot> | undefined): void {
  for (const kind of Object.keys(cooldowns) as ItemUseKind[]) {
    cooldowns[kind] = Math.max(0, Math.floor(Number(params?.[PARAM_KEY[kind]]) || 0));
  }
}

/** 某一类当前生效的冷却（毫秒）；快照没到 / 该类关闸 = 0 */
export function itemUseCooldownMs(kind: ItemUseKind): number {
  return cooldowns[kind] ?? 0;
}

/**
 * 批量接口回执里的 `kind` → 冷却类型
 *
 * 服务端 DTO 用的是它自己那套名字（`levelScroll` 而不是 `scroll`），这里做一次翻译；
 * `unknown` 与将来新增但没登记的值返回 null —— 没占过冷却的就不该在客户端起表。
 */
export function itemUseKindOfBatchKind(kind: string | null | undefined): ItemUseKind | null {
  switch (kind) {
    case "drug":
      return "drug";
    case "money":
      return "money";
    case "levelScroll":
      return "scroll";
    case "redPacket":
      return "redPacket";
    default:
      return null;
  }
}
