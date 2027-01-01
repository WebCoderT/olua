import type { SortSpec } from "./sort.util";

/**
 * 列表排序白名单的**唯一来源**
 *
 * 集中放一处的原因有两个：
 * 1. 仓储只为「已登记的键」映射 SQL 列（`Record<K, string>` 少一个键就编译不过），
 *    接口文档又要列出同一份字段名 —— 各写一份必然漂移，这里给两边同一份；
 * 2. e2e 可以直接遍历这张表断言「白名单外的值一律退回默认排序」（防注入）。
 *
 * 键是**对外的字段名**（客户端与界面用的），值是 SQL 列（含表别名）。
 */

/** 账号列表：字段名 → 列；`roleCount` 是列表查询里的子查询别名 */
export const ACCOUNT_SORT: SortSpec<"username" | "status" | "roleCount" | "createdAt" | "lastLoginAt"> = {
  columns: {
    username: "a.username",
    status: "a.status",
    roleCount: "role_count",
    createdAt: "a.created_at",
    lastLoginAt: "a.last_login_at",
  },
  default: "createdAt",
  defaultOrder: "desc",
};

/** 角色列表：`accountName` 来自 join 出来的账号表 */
export const ROLE_SORT: SortSpec<"name" | "accountName" | "level" | "revision" | "createdAt" | "updatedAt"> = {
  columns: {
    name: "r.name",
    accountName: "a.username",
    level: "r.level",
    revision: "r.revision",
    createdAt: "r.created_at",
    updatedAt: "r.updated_at",
  },
  default: "updatedAt",
  defaultOrder: "desc",
};

/** 管理员列表：默认保持既有行为（创建时间升序，最早注册的在最前） */
export const ADMIN_SORT: SortSpec<"username" | "role" | "status" | "createdAt" | "updatedAt" | "lastLoginAt"> = {
  columns: {
    username: "username",
    role: "role",
    status: "status",
    createdAt: "created_at",
    updatedAt: "updated_at",
    lastLoginAt: "last_login_at",
  },
  default: "createdAt",
  defaultOrder: "asc",
};

/** 操作日志 */
export const AUDIT_SORT: SortSpec<"createdAt" | "actorName" | "action" | "targetType" | "success" | "statusCode" | "ip"> = {
  columns: {
    createdAt: "a.created_at",
    actorName: "a.actor_name",
    action: "a.action",
    targetType: "a.target_type",
    success: "a.success",
    statusCode: "a.status_code",
    ip: "a.ip",
  },
  default: "createdAt",
  defaultOrder: "desc",
};

/** 公告列表：默认按更新时间倒序（运营改完一条就能在列表顶部看到） */
export const ANNOUNCEMENT_SORT: SortSpec<"title" | "level" | "enabled" | "startsAt" | "endsAt" | "createdAt" | "updatedAt"> = {
  columns: {
    title: "title",
    level: "level",
    enabled: "enabled",
    startsAt: "starts_at",
    endsAt: "ends_at",
    createdAt: "created_at",
    updatedAt: "updated_at",
  },
  default: "updatedAt",
  defaultOrder: "desc",
};

/** 邮件投递队列：默认按创建时间倒序（运营刚点的那封在最上面） */
export const MAIL_SORT: SortSpec<"toEmail" | "status" | "attempts" | "sentAt" | "createdAt" | "updatedAt"> = {
  columns: {
    toEmail: "m.to_email",
    status: "m.status",
    attempts: "m.attempts",
    sentAt: "m.sent_at",
    createdAt: "m.created_at",
    updatedAt: "m.updated_at",
  },
  default: "createdAt",
  defaultOrder: "desc",
};

/**
 * 称号配置列表：默认按 id 升序（= 创建顺序，新的在最后）
 *
 * #1727 起没有「等级号」这一层语义了：档位的先后只由成长列表的 `upgrade_order` 决定，
 * 这里排序只是让列表稳定、好找人。要按升级链看就开「称号成长列表」。
 */
export const TITLE_SORT: SortSpec<"id" | "label" | "bindGold" | "acquireChannel" | "updatedAt"> = {
  columns: {
    id: "rowid",
    label: "label",
    bindGold: "bind_gold",
    acquireChannel: "acquire_channel",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 战魂配置列表：默认按阶数升序（同称号的价目表语义） */
export const SOUL_SORT: SortSpec<"level" | "label" | "bindGold" | "updatedAt"> = {
  columns: {
    level: "level",
    label: "label",
    bindGold: "bind_gold",
    updatedAt: "updated_at",
  },
  default: "level",
  defaultOrder: "asc",
};

/** 把白名单里的字段名拼成一行，供接口文档说明用（`sort` 的取值） */
export function sortFieldNames<K extends string>(spec: SortSpec<K>): string {
  return Object.keys(spec.columns)
    .map((key) => `\`${key}\``)
    .join(" / ");
}



/** 装备变体列表（#655）：默认按基础件 + 前缀 + 后缀升序（同一件装备的 15 个变体连成一片） */
export const EQUIPMENT_VARIANT_SORT: SortSpec<"id" | "baseId" | "level" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "id",
    baseId: "base_id",
    level: "level",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "baseId",
  defaultOrder: "asc",
};


/** 成长标量参数列表：默认按键名升序（同来源的参数排在一起，如 attributeRange.*） */
export const GROWTH_SCALAR_SORT: SortSpec<"key" | "value" | "updatedAt"> = {
  columns: {
    key: "key",
    value: "value",
    updatedAt: "updated_at",
  },
  default: "key",
  defaultOrder: "asc",
};

/** 军衔配置列表：默认按阶数升序（同称号的价目表语义） */
export const RANK_SORT: SortSpec<"level" | "label" | "tier" | "bindGold" | "updatedAt"> = {
  columns: {
    level: "level",
    label: "label",
    tier: "tier",
    bindGold: "bind_gold",
    updatedAt: "updated_at",
  },
  default: "level",
  defaultOrder: "asc",
};

/**
 * 装备基础件列表（#252）：默认按等级升序（等级是装备定强的主轴，同级内按 id 稳定排序）
 * 注：slot 是 TEXT 列，字典序与客户端槽位顺序无关 —— 部位只作筛选，不参与默认排序。
 */
export const EQUIPMENT_SORT: SortSpec<"id" | "slot" | "level" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "id",
    slot: "slot",
    level: "level",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "level",
  defaultOrder: "asc",
};

/** 药品配置列表（#253）：默认按 id 升序（血药组在前、蓝药组在后的分组习惯） */
export const DRUG_SORT: SortSpec<"id" | "label" | "level" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "rowid",
    label: "label",
    level: "level",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 货币物品列表（#785）：默认按货币升序（收敛后只有 bindGold 一种），仓储再补「面值升序」 */
export const MONEY_ITEM_SORT: SortSpec<"id" | "label" | "currency" | "amount" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "id",
    label: "label",
    currency: "currency",
    amount: "amount",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "currency",
  defaultOrder: "asc",
};

/** 礼包列表（#2170）：默认按 id 升序，运营按礼包 id/label 查找 */
export const GIFT_PACK_SORT: SortSpec<"id" | "label" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "rowid",
    label: "label",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 升级卷轴列表（#787）：默认按**等级下限**升序 —— 卷轴天生有序（Lv1 → Lv7） */
export const LEVEL_SCROLL_SORT: SortSpec<
  "id" | "label" | "minLevel" | "maxLevel" | "sellPrice" | "updatedAt"
> = {
  columns: {
    id: "id",
    label: "label",
    minLevel: "min_level",
    maxLevel: "max_level",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "minLevel",
  defaultOrder: "asc",
};

/** 技能书列表（#2164）：默认按物品 id 升序，运营按书查找 */
export const SKILL_BOOK_SORT: SortSpec<"id" | "label" | "skillId" | "updatedAt"> = {
  columns: {
    id: "rowid",
    label: "label",
    skillId: "skill_id",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 转生配置列表（#1781）：默认按**第几转**升序 —— 「第 1 转 → 第 2 转」就是它的顺序 */
export const REBIRTH_SORT: SortSpec<"times" | "levelNeed" | "label" | "updatedAt"> = {
  columns: {
    times: "times",
    levelNeed: "level_need",
    label: "label",
    updatedAt: "updated_at",
  },
  default: "times",
  defaultOrder: "asc",
};

/** 回城石列表（#1780）：默认按 id 升序（id 派生自目标图，天然按图聚在一起） */
export const RETURN_STONE_SORT: SortSpec<
  "id" | "label" | "targetMapId" | "sellPrice" | "updatedAt"
> = {
  columns: {
    id: "rowid",
    label: "label",
    targetMapId: "target_map_id",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 红包列表（#1798）：默认按额度升序（与货币物品「按面值升序」同一动线） */
export const RED_PACKET_SORT: SortSpec<
  "id" | "label" | "amountYuan" | "sellPrice" | "updatedAt"
> = {
  columns: {
    id: "id",
    label: "label",
    amountYuan: "amount_yuan",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "amountYuan",
  defaultOrder: "asc",
};

/** 奖池列表（#1818）：默认按展示顺序升序（玩家侧动线一致） */
export const LOTTERY_POOL_SORT: SortSpec<
  "id" | "name" | "costBindGold" | "dailyLimit" | "enabled" | "sortOrder" | "updatedAt"
> = {
  columns: {
    id: "id",
    name: "name",
    costBindGold: "cost_bind_gold",
    dailyLimit: "daily_limit",
    enabled: "enabled",
    sortOrder: "sort_order",
    updatedAt: "updated_at",
  },
  default: "sortOrder",
  defaultOrder: "asc",
};

/** 客户端活动入口列表：默认按展示顺序升序 */
export const ACTIVITY_ENTRY_SORT: SortSpec<"id" | "name" | "key" | "enabled" | "sortOrder" | "updatedAt"> = {
  columns: {
    id: "id",
    name: "name",
    key: "key",
    enabled: "enabled",
    sortOrder: "sort_order",
    updatedAt: "updated_at",
  },
  default: "sortOrder",
  defaultOrder: "asc",
};

/** 六道轮回（#2148）：默认按晋升链顺序升序，与快照 / 管理端拖拽结果同序 */
export const SAMSARA_PATH_SORT: SortSpec<"id" | "label" | "sortOrder" | "updatedAt"> = {
  columns: {
    id: "id",
    label: "label",
    sortOrder: "sort_order",
    updatedAt: "updated_at",
  },
  default: "sortOrder",
  defaultOrder: "asc",
};


/** 贵族等级列表（#1798）：默认按阈值升序（低档在前，高档在后） */
export const NOBLE_SORT: SortSpec<"id" | "label" | "threshold" | "updatedAt"> = {
  columns: {
    id: "id",
    label: "label",
    threshold: "threshold",
    updatedAt: "updated_at",
  },
  default: "threshold",
  defaultOrder: "asc",
};

/** 传送点模板列表（#1472）：默认按 id 升序（自增主键，运营按创建顺序翻页） */
export const TELEPORT_SORT: SortSpec<"id" | "label" | "updatedAt"> = {
  columns: {
    id: "rowid",
    label: "label",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 物品与材料列表（#255）：默认按 id 升序（物品 id 的字典序即分组习惯） */
export const ITEM_SORT: SortSpec<"id" | "type" | "label" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "rowid",
    type: "type",
    label: "label",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 怪物基础数据列表（#258）：默认按等级升序（练级动线从低到高） */
export const MONSTER_SORT: SortSpec<"id" | "label" | "tier" | "level" | "maxHp" | "updatedAt"> = {
  columns: {
    id: "id",
    label: "label",
    tier: "tier",
    level: "level",
    maxHp: "max_hp",
    updatedAt: "updated_at",
  },
  default: "level",
  defaultOrder: "asc",
};

/** NPC 基础数据列表（#258）：默认按 id 升序（id 的分段习惯即功能分组） */
export const NPC_SORT: SortSpec<"id" | "label" | "updatedAt"> = {
  columns: {
    id: "rowid",
    label: "label",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 时装配置列表（#257）：默认按价格升序，同价按 id 升序（仓储补的次级排序） */
export const FASHION_SORT: SortSpec<"id" | "label" | "sort" | "sellPrice" | "updatedAt"> = {
  columns: {
    id: "id",
    label: "label",
    sort: "sort",
    sellPrice: "sell_price",
    updatedAt: "updated_at",
  },
  default: "sort",
  defaultOrder: "asc",
};

/**
 * 每怪掉落列表（#254）：monsterKey 用数值序 —— key 是数字字符串，
 * TEXT 排序会 1,10,11…乱序，CAST 成整数才与怪物配置页同一动线
 */
export const MONSTER_DROP_SORT: SortSpec<"monsterKey" | "source" | "updatedAt"> = {
  columns: {
    monsterKey: "CAST(monster_key AS INTEGER)",
    source: "source",
    updatedAt: "updated_at",
  },
  default: "monsterKey",
  defaultOrder: "asc",
};

/**
 * 技能列表（#367）：默认按创建顺序（`rowid`）
 *
 * 主键统一 UUID（TEXT）之后按 id 排只会得到字典序（等于随机顺序），
 * 旧口径的「数字段位分块」已不存在 —— 归属看 `owner` 列，列表按创建顺序更稳定
 */
export const SKILL_SORT: SortSpec<"id" | "owner" | "label" | "levelReq" | "cooldown" | "updatedAt"> = {
  columns: {
    id: "rowid",
    owner: "owner",
    label: "label",
    levelReq: "level_req",
    cooldown: "cooldown",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 状态列表（#367）：默认按创建顺序（`rowid`，与技能同一口径；归属看 `owner` 列） */
export const STATUS_SORT: SortSpec<"id" | "owner" | "label" | "duration" | "updatedAt"> = {
  columns: {
    id: "rowid",
    owner: "owner",
    label: "label",
    duration: "duration",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/** 任务配置列表（#396）：默认按 id 数值序（主线 8001~8099 与 8110 起 / 日常 8100~8109，与技能同一动线） */
export const QUEST_SORT: SortSpec<"id" | "kind" | "label" | "minLevel" | "updatedAt"> = {
  columns: {
    id: "rowid",
    kind: "kind",
    label: "label",
    minLevel: "min_level",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};

/**
 * 成就配置列表（#401）：默认按「分类 → 分类内顺序 → id」—— 成就 id 是语义串
 * （`ach_kill_10`），按 id 排没有意义，运营看的顺序就是面板里的顺序。
 */
export const ACHIEVEMENT_SORT: SortSpec<"id" | "category" | "label" | "sortOrder" | "updatedAt"> = {
  columns: {
    id: "id",
    category: "category",
    label: "label",
    sortOrder: "sort_order",
    updatedAt: "updated_at",
  },
  default: "sortOrder",
  defaultOrder: "asc",
};

/**
 * 掉落流水（#803）：默认按终态时刻倒序 —— 运维看的是「刚才地上那些东西去哪了」。
 *
 * 存活时长也能排：排查「是不是有人守着高价值掉落不捡」时按 `livedMs` 升序看最短的那批。
 */
export const DROP_RECORD_SORT: SortSpec<"createdAt" | "resolvedAt" | "livedMs"> = {
  columns: {
    createdAt: "created_at",
    resolvedAt: "resolved_at",
    livedMs: "lived_ms",
  },
  default: "resolvedAt",
  defaultOrder: "desc",
};

/**
 * 当前地面掉落（`world_drops` 投影，#805）：默认按**过期时刻升序**
 *
 * 监控页要回答的是「接下来会消失的是什么」—— 先到期的排在最上面，运营才来得及去现场看。
 * 想按「刚掉下来的」看就 `sort=createdAt&order=desc`；保护期用 `protectUntil`。
 */
export const DROP_GROUND_SORT: SortSpec<"createdAt" | "expireAt" | "protectUntil"> = {
  columns: {
    createdAt: "created_at",
    expireAt: "expire_at",
    protectUntil: "protect_until",
  },
  default: "expireAt",
  defaultOrder: "asc",
};


/**
 * 技能特效列表（#1656）：默认**最近更新的在前**
 *
 * 运营在新页面里刚调完一条就希望它还在眼皮底下；`id` 是自增主键，
 * 按它降序等价于「新建的在前」，但改完老记录不会跳到顶部。
 */
export const EFFECT_SORT: SortSpec<"id" | "name" | "updatedAt"> = {
  columns: {
    id: "id",
    name: "name",
    updatedAt: "updated_at",
  },
  default: "updatedAt",
  defaultOrder: "desc",
};

/** 怪物卡片定义（#2147）：默认按 id 升序，与后台陈列的「按 monster_id 找卡」直觉一致 */
export const MONSTER_CARD_SORT: SortSpec<"id" | "monsterId" | "quality" | "maxStar" | "updatedAt"> = {
  columns: {
    id: "rowid",
    monsterId: "monster_id",
    quality: "quality",
    maxStar: "max_star",
    updatedAt: "updated_at",
  },
  default: "id",
  defaultOrder: "asc",
};
