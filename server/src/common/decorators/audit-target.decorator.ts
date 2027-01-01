import { SetMetadata } from "@nestjs/common";

/**
 * 审计元数据 key
 *
 * 两件事分开存：**动作**由 `ApiAdminDoc` 自动写入（就是 operationId，唯一来源已经存在，
 * 不需要每个接口再抄一遍），**目标类型**由 `@AuditTarget` 按需标注。
 */
export const AUDIT_ACTION_KEY = "olua:audit:action";
export const AUDIT_TARGET_KEY = "olua:audit:target";

/**
 * 审计目标类型的**唯一来源**（运行时数组）
 *
 * 类型层（`AuditTargetType`）与查询层的 `@IsIn` 校验都从这里派生 —— 之前两处各写一份，
 * 结果查询那侧停在最早的 5 种（account / role / admin / announcement / mail），
 * 后面加的装备 / 称号 / 帮会 / 对齐…全筛不出来。加新类型只改这个数组。
 */
export const AUDIT_TARGET_TYPES = [
  "account",
  "role",
  "admin",
  "announcement",
  "mail",
  // 游戏内消息群发（#438）：一批影响成千上万个角色，与单发（挂在 role 上）分开筛
  "gameMail",
  "title",
  "soul",
  "rank",
  "equipment",
  "drug",
  "item",
  "monster",
  "npc",
  "mall",
  "fashion",
  "dropTable",
  "monsterDrop",
  // 怪物卡片（#2147）：卡片定义与每星合成规则，改品质 / 材料 / 属性包要能单独筛出来
  "monsterCard",
  // 卡片数量的全服升级门槛（#2152）
  "cardLevel",
  "monsterCardStar",
  // 清空某张图的地面掉落（#805）：一次删掉玩家还没捡的东西，必须能单独筛出来
  "drop",
  "levelCurve",
  "equipmentVariant",
  "growthScalar",
  "skill",
  // 技能书配置（#2164）：书本映射哪个技能，改错会让玩家学错技能
  "skillBook",
  // 技能特效库（#1656）：独立记录、可增删；调挂点要能按它单独筛出来
  "effect",
  "status",
  "zone",
  "guild",
  "quest",
  // 任务链（#2183）：链的顺序决定玩家「一个连一个」接到哪一环，改了要能审计
  "questChain",
  "achievement",
  "equipAlign",
  "equipInAlign",
  "map",
  "uiEffect",
  "audioSetting",
  "runtimeParams",
  "combatWeights",
  "guideSteps",
  // 动作速度与走跑移动速度（#2391）：一次改动影响全服动作节奏与移动，要能单独筛出来
  "speedSettings",
  "equipmentAppearance",
  "moneyItem",
  // 礼包（#2170）：内容清单 / 价格改一次要能单独筛出来
  "giftPack",
  "levelScroll",
  // 转生（#1781）：门槛 / 倍率都是玩家面板上的数字，改一次要能单独筛出来
  "rebirth",
  // 回城石（#1780）：独立物品分类，改目标图 / 价格要能单独筛出来
  "returnStone",
  // 红包 / 贵族 / 兑换比例（#1798）：资金与特权相关，改一次要能单独筛出来
  "redPacket",
  "noble",
  "exchangeRate",
  // 抽奖（#1818）：消耗与概率都是玩家面板上的数字，改一次要能单独筛出来
  "lotteryPool",
  // 客户端活动入口：启停直接决定玩家侧按钮显隐，改一次要能单独筛出来
  "activityEntry",
  // 六道轮回（#2148）：加成与晋升材料都是玩家成长配置，改一次要能单独筛出来
  "samsaraPath",
  // 传送点（#1434）：表演配置，运营维护的行；改一张图的传送网要能单独筛出来
  "teleport",
  // 世界地图（#1470）：节点摆位 + 连线；改世界地图结构要能单独筛出来
  "world_map",
  // 副本配置（dungeons）：门槛 / 次数 / 通关条件与奖励，改一次要能单独筛出来
  "dungeon",
  // 配置版本链（#882）：回滚是一次改全部配置表，审计里必须能单独筛出来
  "config",
] as const;

/** 审计目标类型（与 AuditLogRow.target_type 一致；界面按它决定怎么展示目标） */
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

/**
 * 目标 id 从哪来
 * - `param`（默认）：路由参数 `:id`
 * - `self`：当前登录者自己（自助改密这类「只操作自身」的接口没有 :id）
 */
export type AuditTargetSource = "param" | "self";

export interface AuditTargetMeta {
  type: AuditTargetType;
  source: AuditTargetSource;
}

/**
 * 声明该接口的审计目标
 *
 * 动作（action）不用标 —— 由 `ApiAdminDoc({ operationId })` 顺带写入审计元数据，
 * 保证「文档里的接口标识」与「审计日志里的动作」永远是同一个字符串。
 *
 * 只对**写方法**（POST / PUT / PATCH / DELETE）生效，读接口不记（否则日志会被查询刷满）。
 */
export function AuditTarget(type: AuditTargetType, source: AuditTargetSource = "param") {
  return SetMetadata(AUDIT_TARGET_KEY, { type, source } satisfies AuditTargetMeta);
}
