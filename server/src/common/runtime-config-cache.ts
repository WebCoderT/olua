/**
 * 运行时配置快照（#544 起叫「覆盖层」，#655 起它就是**唯一**的读取入口）
 *
 * ===========================================================================
 * 解决什么
 * ===========================================================================
 * 服务端结算（角色属性 / 技能 / 背包叠加 / 售卖）读的是「当前生效的配置」。
 * 配置的权威在数据库：管理端改一行，下一次结算就必须用新值 —— 否则玩家会看到
 * 「面板 20、实际按 10 算」，而且**没有任何报错**（只会被当成"数值算错了"）。
 *
 * 但结算链路是**纯函数**（`combat/role-attributes` 拿不到 Nest 的注入），所以这里放一份
 * 进程内的只读投影：启动时 + 管理端每次写操作之后由 `RuntimeConfigService.refreshAll()`
 * 重装；纯函数从 Map 里查。
 *
 * ===========================================================================
 * #655：不再有「回落生成物」这回事
 * ===========================================================================
 * 以前这里每个 getter 都是「先查覆盖层、没有就回落 `shared/*.generated` 的出厂值」。
 * 那套兜底的后果是：**运营删了一行，运行时照样有值**，于是「有没有配」在运行时看不出来，
 * 而且生成物是 `[min,max]` 元组、读方按 `{min,max}` 取 —— 兜底一触发就拿到 undefined
 * （属性变 NaN）。现在库里是唯一来源：表里没有就是 `null`，调用方按「没配」处理。
 *
 * 唯一还能算「兜底」的是 `combatWeightsOf()` 的**空表**情形：返回空对象 = 战力为 0，
 * 这比返回一份代码里的数字更诚实（空表就是没配，`refreshAll` 会 warn）。
 */

//#region 类型（DB 行的形状；只依赖结构化类型，不引 database 层）

import { buildRoleLevelRow, RoleLevelCurveSegment } from "./constants/role-level-curve";
import { parseControlFlagsJson } from "./config-json";
import { parseStatusLevelsJson, StatusLevelRatio } from "./constants/status-level-ratio";
import { parseCooldownsJson } from "./constants/skill-cooldown";
import { parseMpCostsJson } from "./constants/skill-mp-cost";
import { parseUpgradeLevelReqsJson } from "./constants/skill-upgrade-level-req";

/** 结算用的一份属性包：单值 + 六项区间元组（键是 camelCase，与客户端配置同形） */
export type AttributeBundle = Record<string, unknown>;

/**
 * 八项属性在**数据库行**里的扁平列形状
 *
 * 装备 / 称号 / 战魂 / 军衔四张表用的是同一组列（只多不少），所以一个接口够用。
 */
const ATTRIBUTE_COLUMNS = [
  "max_hp", "hp_recover",
  "physical_attack_min", "physical_attack_max",
  "magic_attack_min", "magic_attack_max",
  "taoist_attack_min", "taoist_attack_max",
  "physical_defense_min", "physical_defense_max",
  "magic_defense_min", "magic_defense_max",
  "taoist_defense_min", "taoist_defense_max",
] as const satisfies ReadonlyArray<keyof AttributeColumns>;

export interface AttributeColumns {
  max_hp: number;
  hp_recover: number;
  physical_attack_min: number;
  physical_attack_max: number;
  magic_attack_min: number;
  magic_attack_max: number;
  taoist_attack_min: number;
  taoist_attack_max: number;
  physical_defense_min: number;
  physical_defense_max: number;
  magic_defense_min: number;
  magic_defense_max: number;
  taoist_defense_min: number;
  taoist_defense_max: number;
}

/** 装备变体的一行（`equipment_variants` 表；逐行配置） */
export interface EquipmentVariantSource extends AttributeColumns {
  id: string;
  base_id: string;
  prefix: number;
  suffix: number;
  label: string;
  level: number;
  sell_price: number;
}

/** 装备基础件的一行（`equipments` 表；掉落直接产出基础件，属性 / 售价 / 部位全从这里读） */
export interface EquipmentBaseSource extends Partial<AttributeColumns> {
  id: string;
  slot: string;
  level: number;
  label: string;
  sell_price?: number;
  /**
   * 职业限制（#838）：`1` 战士 / `2` 魔法师 / `3` 道士 / `4` 全职业
   *
   * 只有基础件有这两列（变体表没有），语义上 15 个变体必然同职业 —— 与 `slot` 一样按
   * 「结构属性归基础件」处理。缺省 / 空串读成 null，穿戴校验按「不限制」放行。
   */
  occupation?: string;
  /** 性别限制（#838）：`1` 男 / `2` 女 / `3` 全性别；缺省 / 空串 = 不限制 */
  sex?: string;
  /** 掉落强制绑定（#789）：1 = 这件装备掉出来就绑定角色（变体沿用基础件的设置） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/** 物品 / 材料的一行（`items` 表：叠加上限与卖价参与结算） */
export interface ItemSource {
  id: string;
  type: string;
  label: string;
  description: string;
  level: number;
  sell_price: number;
  max_stack: number;
  /** 掉落强制绑定（#789） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/** 战魂 / 军衔的一行（`level` 是主键，1 起） */
export interface LevelSource extends AttributeColumns {
  level: number;
}

/**
 * 称号的一行（主键是行 `id`，由服务端分配）
 *
 * #1727 起称号没有「等级号」了：属性包按 `id` 索引，玩家的 `title` 记的也是这个 id。
 */
export interface TitleLevelSource extends AttributeColumns {
  id: string;
}

/** 技能行（服务端结算读冷却 / 伤害系数 / 耗蓝） */
export interface SkillSource {
  id: string;
  owner: string;
  label: string;
  icon: string;
  category: string;
  target_type: string;
  action: string;
  distance: number;
  /** 伤害半径（0 = 沿用 distance；#2216） */
  aoe_radius: number;
  /** 命中上限（0 = 沿用 8；#2216） */
  max_targets: number;
  level_req: number;
  description: string;
  damage_coefficients: string;
  status_id: string;
  require_target: number;
  can_auto: number;
  /** 自动释放边框 key（2026-12-26；空串 = 不显示） */
  auto_border_key: string;
  /** 击退距离（#670：客户端不再有这份配置，结算后用它在服务端位移怪物） */
  push_distance: number;
  /** 撞飞概率（0~1；#826 第二批，0 = 从不撞飞，1 = 必撞） */
  push_chance: number;
  /** 技能自带暴击率（0~1；#826，与角色暴击率相加） */
  crit_rate: number;
  /** 技能自带暴击倍率（> 1 才生效；0 = 用角色那一份） */
  crit_damage: number;
  /** 无视防御比例（0~1；#826） */
  def_ignore: number;
  /** 两段连击的第二段系数（0 = 没有第二段；#826 第三批） */
  second_hit_ratio: number;
  /** 拉人距离（像素；0 = 不拉；#826 第三批） */
  pull_distance: number;
  /** 释放行为（#1166：attack | status | dash；结算用它兜住「突进不该找目标」） */
  behavior: string;
  /** 按等级的冷却（#1674）：JSON 数组（秒），下标 = 技能等级 - 1；`'[]'` = 0（不限制） */
  cooldowns: string;
  /** 按等级的蓝耗（#1684）：JSON 数组（点法力），下标 = 技能等级 - 1；`'[]'` = 0（不消耗） */
  mp_costs: string;
  /** 按等级的升级等级条件（2026-12-26）：JSON 数组，下标 = 目标技能等级 - 1；`'[]'` = 不限 */
  upgrade_level_reqs: string;
  /** 基础攻击技能标记（#1743；1 = 是。与其余技能一样按档位升级） */
  is_basic_attack: number;
}

/** 状态行（#822；#1713 起只保留面板倍率与控制标记）
 *
 * 只进结算要用的几列。怪物 AI 另有一份整表缓存（它还要 duration 来给怪挂状态、按状态
 * 类型排序），两份读的是**同一张表的同一批行**，口径不会分叉 —— 分开的原因是加载时机不同
 * （AI 用 1 秒 TTL 自取，结算层跟着管理端写操作重装）。
 */
export interface StatusSource {
  id: string;
  owner: string;
  label: string;
  icon: string;
  /** 持续时间（秒；重复获得从头计时） */
  duration: number;
  /** 控制标记（JSON 字符串：{stun, root, silence}） */
  control_flags: string;
  /** 按等级的属性调整倍率（JSON 字符串，数组；解析走 parseStatusLevelsJson；#1674 / #1713） */
  levels: string;
}

/** 控制标记（#826 第三批）：stun 既禁移动也禁出手，root 只禁移动，silence 只禁出手 */
export interface StatusControlFlags {
  stun: boolean;
  root: boolean;
  silence: boolean;
}

/** 解析后的状态定义（缓存里放的就是这个形状） */
export type ResolvedStatus = StatusSource & {
  /** 按等级的属性调整倍率（#1674 / #1713）：下标 = 等级 - 1，空数组 = 没有等级曲线 */
  levelRatios: StatusLevelRatio[];
  control: StatusControlFlags;
};

/** 药品行（背包叠加 / 用药回复） */
export interface DrugSource {  id: string;
  label: string;
  description: string;
  level: number;
  sell_price: number;
  max_stack: number;
  cooldown: number;
  effect_hp: number;
  effect_mp: number;
  effect_hp_percent: number;
  effect_mp_percent: number;
  /** 掉落强制绑定（#789） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/**
 * 装载货币道具所需的最小列集（`money_items` 行的投影，#785）
 *
 * 进缓存的理由与药品一致：回收价 / 显示名 / 「这个 id 认不认得」都要在**结算层**
 * 回答，而结算层拿不到仓储。使用入账的金额与币种**不走这里** —— 那条路直读库
 * （`MoneyItemRepository`），因为入账必须是最新值，不能靠 10 秒一次的重装。
 */
export interface MoneyItemSource {
  id: string;
  label: string;
  description: string;
  currency: string;
  amount: number;
  max_stack: number;
  sell_price: number;
  /** 掉落强制绑定（#789） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/**
 * 升级卷轴（#787）：区间 / 显示名 / 这一格「认不认得」
 *
 * 与货币道具同样**不做使用裁决**：真正使用时的 +1 与区间判定直读 `level_scrolls` 表
 * （`RolesService.useLevelScroll`），这里只服务不需要即时性的那几处查询。
 */
export interface LevelScrollSource {
  id: string;
  label: string;
  description: string;
  min_level: number;
  max_level: number;
  max_stack: number;
  sell_price: number;
  /** 掉落强制绑定（#789） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/** 技能书（#2164）：背包识别 / 显示名 / 堆叠 / 回收价；教会谁不进缓存，使用时直读库 */
export interface SkillBookSource {
  id: string;
  label: string;
  description: string;
  skill_id: string;
  max_stack: number;
  sell_price: number;
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/** 礼包（#2170）：背包识别 / 显示名 / 堆叠 / 回收价；内容清单不进缓存（使用时直读库） */
export interface GiftPackSource {
  id: string;
  label: string;
  description: string;
  max_stack: number;
  sell_price: number;
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/**
 * 回城石（#1780）：显示名 / 回收价 / 堆叠 / 「这个 id 认不认得」
 *
 * 与卷轴同理**不做使用裁决**：目标图是不是安全图、有没有复活点、要不要扣，
 * 全在 `RolesService.useReturnStone` 里现读库。这里只让「拾取 / 购买 / 发奖 / 出售」
 * 这几条不需要即时性的路径认得出它。
 */
export interface ReturnStoneSource {
  id: string;
  label: string;
  description: string;
  max_stack: number;
  sell_price: number;
  /** 掉落强制绑定（#789） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

/**
 * 红包（#1798）的一行（`red_packets` 表）
 *
 * 与卷轴 / 回城石同理**不做使用裁决**：额度是不是有效、比例取多少、入账记多少，
 * 全在 `RolesService.useRedPacket` 里现读库（额度要和**当下**的兑换比例相乘）。
 * 这里只让「拾取 / 购买 / 发奖 / 出售」这几条不需要即时性的路径认得出它。
 */
export interface RedPacketSource {
  id: string;
  label: string;
  description: string;
  /** 红包额度（元）：使用时按当时兑换比例换算成绑定元宝 */
  amount_yuan: number;
  max_stack: number;
  sell_price: number;
  /** 掉落强制绑定（#789） */
  bind_on_drop?: number;
  /** 获取时播报（1 = 任何人通过任何途径获得该物品时全服公告 + 聊天框系统消息） */
  broadcast_on_gain?: number;
}

//#endregion

//#region 存储（null = 还没装载）
/**
 * 装备变体：id → { 属性包, 穿戴等级, 回收价 }
 *
 * 三个值同进同出：它们在一行里，分开存三个 Map 只会让「装了属性忘了装价」这种
 * 半截状态成为可能。
 */
let equipmentVariantRows: Map<string, { bundle: AttributeBundle; level: number; price: number }> | null = null;
/**
 * 装备基础件：id → { 部位, 等级, 名称, 属性包, 回收价 }
 *
 * 掉落直接产出基础件，所以属性 / 售价 / 部位 / 穿戴限制全以这里为准；
 * `equipmentVariantRows` 仅作旧数据兼容。
 */
let equipmentBases: Map<
  string,
  {
    slot: string;
    level: number;
    label: string;
    bindOnDrop: boolean;
    /** 获取时播报（继承到所有派生变体） */
    broadcastOnGain: boolean;
    occupation: string;
    sex: string;
    bundle?: AttributeBundle;
    price?: number;
  }
> | null = null;
/**
 * 角色等级曲线（#786：4 条 × 6 段，1..100 万级全靠它算）
 *
 * 这是等级的**唯一来源**：`role_levels` 逐级表已随 #786 删除（100 万级存不下），
 * 覆盖行那套也一起去掉了 —— 想改某一级的数值，改对应段（或把那段切细），
 * 不再有「某一级单独钉死、曲线改了它不动」这种第二来源。
 */
let roleLevelCurveRows: Record<string, RoleLevelCurveSegment[]> | null = null;
/** 曲线求值的 memo（同一等级在一次结算里会被问好几次；容量封顶，超了就整体清空） */
const roleLevelCurveMemo = new Map<number, AttributeBundle | null>();
let titleBundles: Map<string, AttributeBundle> | null = null;
let soulBundles: Map<number, AttributeBundle> | null = null;
let rankBundles: Map<number, AttributeBundle> | null = null;
/** 时装属性包（2026-12-04：按穿着 id 取，key 是字符串而非数字等级） */
let fashionBundles: Map<string, AttributeBundle> | null = null;
let skillRows: Map<string, Record<string, unknown>> | null = null;
/**
 * 状态定义（#822）：结算层要回答「面板倍率 / 能不能动」
 *
 * `levelRatios` 与 `control` 都是**从 JSON 列解析出来的派生字段**：消费方（状态层、
 * 出手闸）只读这两个 camelCase 字段，不再各自 `JSON.parse` —— 各写一份必然在
 * 「坏 JSON 怎么办」上分叉。
 */
let statusRows: Map<string, ResolvedStatus> | null = null;
let drugRows: Map<string, Record<string, unknown>> | null = null;
/** 货币道具（#785）：背包格子认得出 / 回收价 / 显示名都要它 */
let moneyRows: Map<string, Record<string, unknown>> | null = null;
/** 升级卷轴（#787）：同上；区间也留一份给「道具详情」这类查询用 */
let levelScrollRows: Map<string, Record<string, unknown>> | null = null;
/** 技能书（#2164）：背包认得出 / 显示名 / 堆叠；教会谁不缓存（使用路径现读 `skill_books` 表） */
let skillBookRows: Map<string, Record<string, unknown>> | null = null;
/** 回城石（#1780）：同上；目标图不缓存（使用路径现读 `return_stones` 表） */
let returnStoneRows: Map<string, Record<string, unknown>> | null = null;
/** 红包（#1798）：同上；额度换算不缓存（使用路径按当下兑换比例现算） */
let redPacketRows: Map<string, Record<string, unknown>> | null = null;
/** 礼包（#2170）：同上；内容清单不缓存（使用路径现读 gift_packs 表） */
let giftPackRows: Map<string, Record<string, unknown>> | null = null;
let itemRows: Map<string, Record<string, unknown>> | null = null;
/** 成长标量（`growth_scalars` 表：等级上限 / 属性区间比例 / 经验节奏 / 回蓝） */
let growthScalars: Map<string, number> | null = null;
/** 装备槽位键（`equipment_slots` 表：13 个部位，穿戴请求的 `slot` 只认这些） */
let equipmentSlotKeys: Set<string> | null = null;
/** 战斗力权重（`combat_weights` 表；null = 还没装载） */
let combatWeights: Record<string, number> | null = null;

//#endregion

//#region 写入（由 RuntimeConfigService / CombatWeightsService 调用）

/** 数据库纳秒级 timestamp 之类的空值统一转 0，避免 NaN 传染到属性里 */
function numberOr(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** DB 行 → 属性包（列 → 单值 / 元组） */
export function attributeBundleOf(row: AttributeColumns): AttributeBundle {
  return {
    maxHp: numberOr(row.max_hp),
    hpRecover: numberOr(row.hp_recover),
    physicalAttack: [numberOr(row.physical_attack_min), numberOr(row.physical_attack_max)],
    magicAttack: [numberOr(row.magic_attack_min), numberOr(row.magic_attack_max)],
    taoistAttack: [numberOr(row.taoist_attack_min), numberOr(row.taoist_attack_max)],
    physicalDefense: [numberOr(row.physical_defense_min), numberOr(row.physical_defense_max)],
    magicDefense: [numberOr(row.magic_defense_min), numberOr(row.magic_defense_max)],
    taoistDefense: [numberOr(row.taoist_defense_min), numberOr(row.taoist_defense_max)],
  };
}

/**
 * 装进角色等级曲线（`role_level_curves` 表；#786）
 *
 * 4 条曲线各自的段按 `seq` 升序排好再存 —— 求值时按 `from_level` 取「不超过该级的
 * 最后一段」，乱序会让结果随插入顺序漂移（同一个等级有时算 100、有时算 118）。
 * 一条段都没有 = 曲线没配，`roleLevelAttributesOf` 返回 null（属性会算成 0，
 * `refreshAll` 会 warn —— 与 #655 起「空表就是没配」的口径一致）。
 */
export function applyRoleLevelCurves(rows: RoleLevelCurveSegment[]): void {
  roleLevelCurveMemo.clear();
  if (!rows.length) {
    roleLevelCurveRows = null;
    return;
  }
  const map: Record<string, RoleLevelCurveSegment[]> = {};
  for (const row of rows) {
    const key = String(row.curve ?? "");
    if (!key) continue;
    const list = map[key];
    if (list) list.push(row);
    else map[key] = [row];
  }
  for (const key of Object.keys(map)) {
    map[key].sort((a, b) => a.from_level - b.from_level || a.seq - b.seq);
  }
  roleLevelCurveRows = map;
}

/** 装进装备变体（`equipment_variants` 表；每件基础件 15 行）—— 不乘任何倍率，一行就是最终值 */
export function applyEquipmentVariants(rows: EquipmentVariantSource[]): void {
  if (!rows.length) {
    equipmentVariantRows = null;
    return;
  }
  const map = new Map<string, { bundle: AttributeBundle; level: number; price: number }>();
  for (const row of rows) {
    map.set(row.id, {
      bundle: attributeBundleOf(row),
      level: numberOr(row.level),
      price: numberOr(row.sell_price),
    });
  }
  equipmentVariantRows = map;
}

/** 装进装备基础件（`equipments` 表；属性 / 售价 / 部位的唯一来源，掉落直接产出基础件） */
export function applyEquipmentBases(rows: EquipmentBaseSource[]): void {
  if (!rows.length) {
    equipmentBases = null;
    return;
  }
  const map = new Map<
    string,
    {
      slot: string;
      level: number;
      label: string;
      bindOnDrop: boolean;
      broadcastOnGain: boolean;
      occupation: string;
      sex: string;
      bundle?: AttributeBundle;
      price?: number;
    }
  >();
  for (const row of rows) {
    const hasAttributes = ATTRIBUTE_COLUMNS.some((col) => row[col] !== undefined);
    map.set(row.id, {
      slot: String(row.slot ?? ""),
      level: numberOr(row.level),
      label: String(row.label ?? ""),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
      // 空串 = 没配（手改库 / 迁移漏跑），穿戴校验按「不限制」处理，见 `equipRefusalOf`
      occupation: String(row.occupation ?? "").trim(),
      sex: String(row.sex ?? "").trim(),
      // 旧调用方只给结构列（部位 / 职业）时不出空属性包，留给 equipment_variants 兼容
      bundle: hasAttributes ? attributeBundleOf(row as AttributeColumns) : undefined,
      price: row.sell_price === undefined ? undefined : numberOr(row.sell_price),
    });
  }
  equipmentBases = map;
}

/** 装进物品 / 材料（`items` 表：叠加上限、卖价、类型） */
export function applyItemOverrides(rows: ItemSource[]): void {
  if (!rows.length) {
    itemRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      type: String(row.type ?? ""),
      label: row.label,
      description: row.description,
      level: numberOr(row.level),
      sellPrice: numberOr(row.sell_price),
      maxStack: numberOr(row.max_stack),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  itemRows = map;
}

/** 装进称号（键 = 行 id）/ 战魂 / 军衔（键 = 阶数，1 起） */
export function applyTitleOverrides(rows: TitleLevelSource[]): void {
  if (!rows.length) {
    titleBundles = null;
    return;
  }
  const map = new Map<string, AttributeBundle>();
  for (const row of rows) map.set(String(row.id), attributeBundleOf(row));
  titleBundles = map;
}

export function applySoulOverrides(rows: LevelSource[]): void {
  soulBundles = rows.length ? bundleMapOf(rows, (row) => (row as LevelSource).level) : null;
}

export function applyRankOverrides(rows: LevelSource[]): void {
  rankBundles = rows.length ? bundleMapOf(rows, (row) => (row as LevelSource).level) : null;
}

/**
 * 装进时装属性包（2026-12-04：按穿着 id 取）
 *
 * `fashions` 行的属性列与称号 / 战魂同构（`AttributeColumns`），只是 key 是字符串 id
 * 而不是数字等级 —— 所以用独立的字符串 Map，不复用 `bundleMapOf`（那一个是数字 key）。
 */
export function applyFashionOverrides(rows: Array<AttributeColumns & { id: string }>): void {
  const map = new Map<string, AttributeBundle>();
  for (const row of rows) map.set(String(row.id), attributeBundleOf(row));
  fashionBundles = map.size ? map : null;
}

/** 装进技能（整行；结算读冷却 / 伤害系数 / 耗蓝 / 施法硬直） */
export function applySkillOverrides(rows: SkillSource[]): void {
  if (!rows.length) {
    skillRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      owner: row.owner,
      label: row.label,
      icon: row.icon,
      category: row.category,
      targetType: row.target_type,
      action: row.action,
      distance: numberOr(row.distance),
      // #2216：0 = 回退旧口径（半径=施法距离、上限=8），由结算侧判回退
      aoeRadius: numberOr(row.aoe_radius),
      maxTargets: numberOr(row.max_targets),
      levelReq: numberOr(row.level_req),
      description: row.description,
      damageCoefficients: parseDamageCoefficients(row.damage_coefficients),
      statusId: row.status_id,
      requireTarget: row.require_target === 1,
      canAuto: row.can_auto === 1,
      autoBorderKey: row.auto_border_key ?? "",
      pushDistance: numberOr(row.push_distance),
      pushChance: numberOr(row.push_chance),
      // #826：暴击与破防。结算读 `skillOf` 拿这三项，缺字段一律按「不生效」处理
      critRate: numberOr(row.crit_rate),
      critDamage: numberOr(row.crit_damage),
      defIgnore: numberOr(row.def_ignore),
      // #826 第三批：两段连击与拉人。缺字段一律按 0（= 没有这两件事），旧配置行为不变
      secondHitRatio: numberOr(row.second_hit_ratio),
      pullDistance: numberOr(row.pull_distance),
      // #1166：释放行为。旧快照没有这列时按 attack 兜底（= 所有单体技能的老行为）
      behavior: row.behavior || "attack",
      // 按等级冷却与蓝耗（#1674 / #1684）：这里就解析成数组 —— 读侧（闸门 / 快照帧）
      // 每次出手都要取档，让它每次自己 JSON.parse 等于把同一份解析写两遍
      cooldowns: parseCooldownsJson(row.cooldowns),
      mpCosts: parseMpCostsJson(row.mp_costs),
      // 按等级的升级等级条件（2026-12-26）：升级接口按「角色累计等级 >= 目标等级这一项」判
      upgradeLevelReqs: parseUpgradeLevelReqsJson(row.upgrade_level_reqs),
      // 基础攻击技能标记（#1743）：现在只用于身份识别，升级与普通技能同口径
      isBasicAttack: row.is_basic_attack === 1,
    });
  }
  skillRows = map;
}

/**
 * 装进状态定义（#822：角色侧状态参与结算）
 *
 * 与怪物 AI 各自持有一份的理由见 `StatusSource` 的注释。这里预先解析 `levels` 与
 * `control_flags`：结算每次重算属性都要问一次，JSON.parse 放在装载时做，读的时候只剩字段访问。
 */
export function applyStatusOverrides(rows: StatusSource[]): void {
  if (!rows.length) {
    statusRows = null;
    return;
  }
  const map = new Map<string, ResolvedStatus>();
  for (const row of rows) {
    map.set(row.id, {
      ...row,
      levelRatios: parseStatusLevelsJson(row.levels),
      control: parseControlFlagsJson(row.control_flags),
    });
  }
  statusRows = map;
}

/** 装进药品（背包叠加 / 用药回复 / 出售价） */
export function applyDrugOverrides(rows: DrugSource[]): void {
  if (!rows.length) {
    drugRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      level: numberOr(row.level),
      sellPrice: numberOr(row.sell_price),
      maxStack: numberOr(row.max_stack),
      cooldown: numberOr(row.cooldown),
      hp: numberOr(row.effect_hp),
      mp: numberOr(row.effect_mp),
      hpPercent: numberOr(row.effect_hp_percent),
      mpPercent: numberOr(row.effect_mp_percent),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  drugRows = map;
}

/**
 * 装进货币道具（#785）：显示名 / 回收价 / 「这个 id 认不认得」
 *
 * **不含入账金额的裁决**：使用货币道具时服务端直读 `money_items` 表（`RolesService.useMoneyItem`），
 * 因为那是「点一下就加钱」，必须是最新值；这里只服务不需要即时性的那几处查询。
 */
export function applyMoneyItemOverrides(rows: MoneyItemSource[]): void {
  if (!rows.length) {
    moneyRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      currency: row.currency,
      amount: numberOr(row.amount),
      maxStack: numberOr(row.max_stack),
      sellPrice: numberOr(row.sell_price),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  moneyRows = map;
}

/**
 * 装进升级卷轴（#787）：显示名 / 回收价 / 等级区间 / 「这个 id 认不认得」
 *
 * **不含使用裁决**：真正 +1 与区间判定直读 `level_scrolls` 表
 * （`RolesService.useLevelScroll`）—— 运营改了区间，玩家下一次使用就按新区间判。
 */
export function applyLevelScrollOverrides(rows: LevelScrollSource[]): void {
  if (!rows.length) {
    levelScrollRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      minLevel: numberOr(row.min_level),
      maxLevel: numberOr(row.max_level),
      maxStack: numberOr(row.max_stack),
      sellPrice: numberOr(row.sell_price),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  levelScrollRows = map;
}

/** 装进技能书（#2164）：显示名 / 堆叠 / 回收价 / 「这个 id 认不认得」；教会谁现读库 */
export function applySkillBookOverrides(rows: SkillBookSource[]): void {
  if (!rows.length) {
    skillBookRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      maxStack: numberOr(row.max_stack),
      sellPrice: numberOr(row.sell_price),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  skillBookRows = map;
}

/** 装进礼包（#2170）：显示名 / 回收价 / 堆叠 / 「这个 id 认不认得」；内容清单现读库 */
export function applyGiftPackOverrides(rows: GiftPackSource[]): void {
  if (!rows.length) {
    giftPackRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      maxStack: numberOr(row.max_stack),
      sellPrice: numberOr(row.sell_price),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  giftPackRows = map;
}

/**
 * 装进回城石（#1780）：显示名 / 回收价 / 堆叠上限 / 「这个 id 认不认得」
 *
 * 就这四件事 —— **目标图不进缓存**：运营把石头改指别的城之后，
 * 玩家下一次使用必须按新目标走（`RolesService.useReturnStone` 现读库）。
 */
export function applyReturnStoneOverrides(rows: ReturnStoneSource[]): void {
  if (!rows.length) {
    returnStoneRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      maxStack: numberOr(row.max_stack),
      sellPrice: numberOr(row.sell_price),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  returnStoneRows = map;
}

/**
 * 装进红包（#1798）：显示名 / 回收价 / 堆叠上限 / 额度 / 「这个 id 认不认得」
 *
 * **额度换算不进缓存**：`1 元 = N 绑定元宝` 的比例是单行配置（`exchange_rates` 表），
 * 玩家使用那一刻必须按当时的比例现算 —— 管理端改了比例，下一颗红包立刻按新比例到账。
 */
export function applyRedPacketOverrides(rows: RedPacketSource[]): void {
  if (!rows.length) {
    redPacketRows = null;
    return;
  }
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    map.set(row.id, {
      label: row.label,
      description: row.description,
      amountYuan: numberOr(row.amount_yuan),
      maxStack: numberOr(row.max_stack),
      sellPrice: numberOr(row.sell_price),
      bindOnDrop: numberOr(row.bind_on_drop) === 1,
      broadcastOnGain: numberOr(row.broadcast_on_gain) === 1,
    });
  }
  redPacketRows = map;
}

/** 装进成长标量（`growth_scalars` 表；空表 = 没配 → 读取方拿到 null） */
export function applyGrowthScalars(rows: Array<{ key: string; value: number }>): void {
  if (!rows.length) {
    growthScalars = null;
    return;
  }
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.key, numberOr(row.value));
  growthScalars = map;
}

/**
 * 装进战斗力权重（`combat_weights` 表）
 *
 * **只认调用方给的键集**（键集就是战斗力算法本身，来自 `combat_weights` 的行）：
 * 库里冒出未知键说明有人在手改数据，直接忽略比让它参与求和更安全（否则一个拼错的键
 * 会静默抬高所有人的战力）。非有限数字 / 负数同样忽略 → 记 0。
 */
export function applyCombatWeights(rows: Array<{ key: string; value: number }> | null): void {
  if (!rows || !rows.length) {
    combatWeights = null;
    return;
  }
  const next: Record<string, number> = {};
  for (const row of rows) {
    const value = Number(row.value);
    next[row.key] = Number.isFinite(value) && value >= 0 ? value : 0;
  }
  combatWeights = next;
}

/** 装进装备槽位键（`equipment_slots` 表；穿戴请求的 `slot` 只认这些） */
export function applyEquipmentSlotKeys(rows: Array<{ key: string }>): void {
  equipmentSlotKeys = rows.length ? new Set(rows.map((row) => String(row.key))) : null;
}

/** 某个 `slot` 是不是一个真实部位（不是 → 穿戴请求直接拒） */
export function isEquipmentSlot(slot: string): boolean {
  return equipmentSlotKeys?.has(String(slot ?? "")) ?? false;
}


//#endregion

//#region 读取（结算链路的唯一入口）

/**
 * 当前战斗力权重（**服务端算战力 / 地图准入门槛的唯一入口**）
 *
 * 运营在管理端「战斗力权重」页改完，下一次算属性就用新倍率 —— 客户端也从快照拿到
 * 同一组数字（`applyCombatWeights`），两端不会「面板显示 1200、服务端按 1000 判准入」。
 *
 * 返回空对象 = 表里没有行（没配）。这是**有意为之**：战力为 0 会立刻暴露问题，
 * 比悄悄用一份代码里的数字好（`refreshAll` 同时会 warn）。
 */
export function combatWeightsOf(): Record<string, number> {
  return combatWeights ?? {};
}

/** 成长标量；键不存在返回 null（调用方决定要不要报错 / 用 0） */
export function growthScalarOf(key: string): number | null {
  const value = growthScalars?.get(key);
  return value === undefined ? null : value;
}


/**
 * 某等级的角色裸属性（#786：**按曲线求值**）
 *
 * - 按 4 条曲线算（`buildRoleLevelRow`），1..100 万级都算得出来；
 * - 曲线没配（空库 / 迁移没跑）→ null，调用方按「这一级没配」处理（与 #724 的
 *   「客户端零兜底」同一条口径：没配就是没配，不凭空造一份属性）。
 *
 * 结果是 memo 的：一次属性重算里同一级会被问两三次，而 100 万级下没人愿意
 * 每次重算都过一遍段扫描。缓存容量封顶 4096 条（够装一次战斗涉及的所有等级）。
 */
export function roleLevelAttributesOf(level: number | undefined): AttributeBundle | null {
  const value = Number(level);
  if (!Number.isFinite(value) || value < 1) return null;
  const key = Math.trunc(value);
  if (roleLevelCurveMemo.has(key)) return roleLevelCurveMemo.get(key) ?? null;
  const row = roleLevelCurveRows ? buildRoleLevelRow(roleLevelCurveRows, key) : null;
  const bundle: AttributeBundle | null = row
    ? { ...attributeBundleOf(row), maxMp: numberOr(row.max_mp), exp: numberOr(row.exp) }
    : null;
  if (roleLevelCurveMemo.size >= 4096) roleLevelCurveMemo.clear();
  roleLevelCurveMemo.set(key, bundle);
  return bundle;
}

/**
 * 升到下一级所需经验（曲线 `exp`）
 *
 * 与 `roleLevelAttributesOf` 同一个 memo：升级循环里每一级问一次，
 * 不能每级一条 SELECT，也不能每次重新扫段。
 */
export function roleLevelExpOf(level: number): number | null {
  const bundle = roleLevelAttributesOf(level);
  if (!bundle) return null;
  const exp = Number(bundle.exp);
  return Number.isFinite(exp) ? exp : null;
}

/**
 * 曲线**配到**的最高级（各条曲线末段 `to_level` 的最大值；没装载返回 null）
 *
 * 用途只有一个：`growth_scalars.roleMaxLevel` 那行缺失时的兜底（#832 / B14）。
 * 它不等于「运营设的等级上限」—— 那个仍然只在 `growth_scalars` 里，
 * 求值本身按末段外推（见 `role-level-curve.ts`），所以这里给的是「曲线明确覆盖到哪」，
 * 拿它当兜底是保守的：不会比配过的数据更激进。
 */
export function roleLevelCurveMaxLevel(): number | null {
  if (!roleLevelCurveRows) return null;
  let max = 0;
  for (const segments of Object.values(roleLevelCurveRows)) {
    for (const segment of segments) {
      const to = Number(segment.to_level);
      if (Number.isFinite(to) && to > max) max = to;
    }
  }
  return max > 0 ? max : null;
}


/** 某件装备的当前属性；不是装备 / 没配返回 null（基础件优先，旧变体行仅作兼容） */
export function equipmentAttributesOf(id: string): AttributeBundle | null {
  return equipmentBases?.get(baseKeyOf(id) ?? id)?.bundle ?? equipmentVariantRows?.get(id)?.bundle ?? null;
}

/**
 * 某件装备（含变体）的**穿戴等级门槛**；不是装备返回 null
 *
 * 变体行自带 `level`，所以改某一件只影响那一件；变体行缺失时回落到基础件
 * （基础件没配过变体 —— 只可能出现在数据被删了一半的库上）。
 */
export function equipmentLevelOf(id: string): number | null {
  const variant = equipmentVariantRows?.get(id)?.level;
  if (variant !== undefined) return variant;
  const baseId = baseKeyOf(id);
  const base = baseId === null ? undefined : equipmentBases?.get(baseId);
  return base ? base.level : null;
}

/**
 * 某件装备（含变体）的**部位**；不是装备返回 null
 *
 * 部位是结构（`equipments.slot`）：15 个变体与基础件必然同部位，所以只查基础件那一行 ——
 * 这也是「`cloth_1_p3s2` 能不能穿在衣服位」的判据。
 */
export function equipmentSlotOf(id: string): string | null {
  const baseId = baseKeyOf(id);
  if (baseId === null) return null;
  const slot = equipmentBases?.get(baseId)?.slot;
  return slot ? slot : null;
}

/**
 * 某件装备（含变体）的**职业限制**；不是装备 / 没配返回 null（#838）
 *
 * 与 `equipmentSlotOf` 同一形状：两列只存在于基础件，15 个变体必然同职业 ——
 * 只查基础件那一行，改一件不会出现「+1 是战士装、+2 是法师装」。
 *
 * 返回 null 与返回 `"4"` 在穿戴校验里是同一件事（不限制），分开只是因为
 * 「没配」和「配成全职业」在排查时要分得清（与 `equipmentLevelOf` 的 null 口径一致）。
 */
export function equipmentOccupationOf(id: string): string | null {
  const baseId = baseKeyOf(id);
  if (baseId === null) return null;
  const occupation = equipmentBases?.get(baseId)?.occupation;
  return occupation ? occupation : null;
}

/** 某件装备（含变体）的**性别限制**；不是装备 / 没配返回 null（#838，口径同上） */
export function equipmentSexOf(id: string): string | null {
  const baseId = baseKeyOf(id);
  if (baseId === null) return null;
  const sex = equipmentBases?.get(baseId)?.sex;
  return sex ? sex : null;
}

/** 某个称号（按行 id）的当前属性；未佩戴 / 空串 / 已删档 → null */
export function titleAttributesOf(id: string | null | undefined): AttributeBundle | null {
  if (!id || typeof id !== "string") return null;
  return titleBundles?.get(id) ?? null;
}

/** 某阶战魂的当前属性（1 起） */
export function soulAttributesOf(level: number | undefined): AttributeBundle | null {
  return bundleAt(soulBundles, level);
}

/** 某阶军衔的当前属性（1 起） */
export function rankAttributesOf(level: number | undefined): AttributeBundle | null {
  return bundleAt(rankBundles, level);
}

/**
 * 某件时装的当前属性（2026-12-04：按穿着 id 取）
 *
 * 未穿 / 空串 / 查不到这一 id 都返回 null —— 与「未激活称号 / 战魂返回 null」同一口径，
 * 汇总侧据此跳过加成。
 */
export function fashionAttributesOf(id: string | null | undefined): AttributeBundle | null {
  if (!id || typeof id !== "string") return null;
  return fashionBundles?.get(id) ?? null;
}

/**
 * 新角色默认会的技能：只给基础攻击（#2164）
 *
 * 其他技能必须由技能书学会（`skill_books` → `role.skillBookUse`），
 * 学会后才进 `data.skills`、才允许 `skill-upgrade`。
 */
export function basicAttackSkillIds(): string[] {
  if (!skillRows) return [];
  const ids: string[] = [];
  for (const [id, row] of skillRows) {
    // 与 applySkillOverrides 的缓存形状一致：isBasicAttack 存的是布尔值（别拿 === 1 比，永远为假）
    if (row.owner === "role" && row.isBasicAttack === true) ids.push(id);
  }
  return ids.sort();
}

/** 某个技能的当前配置；没配返回 null（结算会报缺配置，而不是按 0 冷却放技能） */
export function skillOf(id: string): Record<string, unknown> | null {
  return skillRows?.get(id) ?? null;
}

/**
 * 状态定义（#822）：`null` = 没这个状态（没装载 / 配置里删了）
 *
 * 返回 `levelRatios` / `control` 已解析好；`duration` 用秒，调用方自己乘 1000 换成到期时刻。
 */
export function statusOf(id: string): ResolvedStatus | null {
  return statusRows?.get(id) ?? null;
}

/** 某个药品的当前配置；不是药品返回 null */
export function drugOf(id: string): Record<string, unknown> | null {
  return drugRows?.get(id) ?? null;
}

/** 某个货币道具的当前配置；不是货币道具返回 null */
export function moneyItemOf(id: string): Record<string, unknown> | null {
  return moneyRows?.get(id) ?? null;
}

/** 某个升级卷轴的当前配置（含 minLevel / maxLevel）；不是卷轴返回 null */
export function levelScrollOf(id: string): Record<string, unknown> | null {
  return levelScrollRows?.get(id) ?? null;
}

/** 某本技能书的当前配置；不是技能书返回 null */
export function skillBookOf(id: string): Record<string, unknown> | null {
  return skillBookRows?.get(id) ?? null;
}

/** 某颗回城石的当前配置（不含目标图 —— 那个由使用路径现读库）；不是回城石返回 null */
export function returnStoneOf(id: string): Record<string, unknown> | null {
  return returnStoneRows?.get(id) ?? null;
}

/** 某个红包的当前配置（不含兑换比例 —— 那个由使用路径按当下配置现算）；不是红包返回 null */
export function redPacketOf(id: string): Record<string, unknown> | null {
  return redPacketRows?.get(id) ?? null;
}

/** 某个礼包的当前配置（不含内容清单 —— 那个由使用路径现读库）；不是礼包返回 null */
export function giftPackOf(id: string): Record<string, unknown> | null {
  return giftPackRows?.get(id) ?? null;
}

/** 材料 / 其它物品的当前配置；不是物品返回 null */
export function itemBaseOf(id: string): Record<string, unknown> | null {
  return itemRows?.get(id) ?? null;
}

/**
 * 物品类型：`equipment` / `drug` / `material` 等（`items.type` 的原值）；查不到返回 null
 *
 * 三张表各管一类：装备在 `equipment_variants`、药在 `drugs`、材料在 `items`。
 * 以前这是一张 571 行的 `ITEM_TYPES` 生成表 —— 那就是这三张表的投影，没必要单独存一份。
 */
export function itemTypeOf(id: string): string | null {
  if (equipmentVariantRows?.has(id) || equipmentBases?.has(id)) return "equipment";
  if (drugRows?.has(id)) return "drug";
  // 货币道具（#785）：`money` 是客户端 GOOD_TYPE 里的那一档，两端同名
  if (moneyRows?.has(id)) return "money";
  // 升级卷轴（#787）：`scroll` 同上 —— 两端同名，客户端靠它分到「使用」分支
  if (levelScrollRows?.has(id)) return "scroll";
  // 技能书（#2164）：与客户端 GOOD_TYPE.SKILL_BOOK 同名 —— 背包靠它分到「使用」分支
  if (skillBookRows?.has(id)) return "skill_book";
  // 回城石（#1780）：`return_stone` 与客户端 GOOD_TYPE.RETURN_STONE 同名 —— 背包靠它分到「使用」分支
  if (returnStoneRows?.has(id)) return "return_stone";
  // 红包（#1798）：`red_packet` 与客户端 GOOD_TYPE.RED_PACKET 同名 —— 背包靠它分到「使用」分支
  if (redPacketRows?.has(id)) return "red_packet";
  // 礼包（#2170）：与客户端 GOOD_TYPE.GIFT 同名
  if (giftPackRows?.has(id)) return "gift";
  const item = itemRows?.get(id);
  return item ? String(item.type ?? "") || null : null;
}

/** 物品是否存在（任务目标 / 奖励里配的 id 校验用） */
export function itemExists(id: string): boolean {
  return itemTypeOf(id) !== null;
}

/** 物品显示名（装备 / 药品 / 材料）；查不到返回 null */
export function itemLabelOf(id: string): string | null {
  const equipment = equipmentVariantRows?.get(id)?.bundle?.label;
  if (typeof equipment === "string") return equipment;
  const base = equipmentBases?.get(baseKeyOf(id) ?? "")?.label;
  if (base) return base;
  const drug = drugRows?.get(id)?.label;
  if (typeof drug === "string") return drug;
  const money = moneyRows?.get(id)?.label;
  if (typeof money === "string") return money;
  const scroll = levelScrollRows?.get(id)?.label;
  if (typeof scroll === "string") return scroll;
  const book = skillBookRows?.get(id)?.label;
  if (typeof book === "string") return book;
  const stone = returnStoneRows?.get(id)?.label;
  if (typeof stone === "string") return stone;
  const packet = redPacketRows?.get(id)?.label;
  if (typeof packet === "string") return packet;
  const gift = giftPackRows?.get(id)?.label;
  if (typeof gift === "string") return gift;
  const item = itemRows?.get(id)?.label;
  return typeof item === "string" ? item : null;
}

/**
 * 该物品是否勾了「获取时播报」：任何入包途径共用同一判据。
 *
 * 装备的开关配在基础件上、变体按 `base_id` 继承；其余八类道具直接读各自表的
 * `broadcast_on_gain` 列。查不到返回 false —— 没配过的旧物品保持静默，不会刷屏。
 */
export function broadcastOnGainOf(id: string): boolean {
  const baseId = baseKeyOf(id);
  const base = baseId === null ? undefined : equipmentBases?.get(baseId);
  if (base) return base.broadcastOnGain;
  const variant = equipmentVariantRows?.get(id);
  if (variant) return Number((variant.bundle as unknown as Record<string, unknown>).broadcast_on_gain ?? 0) === 1;
  for (const map of [
    drugRows, moneyRows, levelScrollRows, skillBookRows,
    returnStoneRows, redPacketRows, giftPackRows, itemRows,
  ]) {
    const row = map?.get(id);
    if (row) return row.broadcastOnGain === true;
  }
  return false;
}

/**
 * 某个物品的**掉落强制绑定**（#789）：`true` = 掉出来就绑定角色、不可交易
 *
 * 六张表各有一列 `bind_on_drop`（装备 / 药品 / 物品 / 货币道具 / 升级卷轴 / 回城石）。
 * 装备按**基础件**读（变体 id 先折回 base_id）—— 绑定是这件装备的属性，
 * 不是某个前后缀组合的属性（掉落表里写的也全是前后缀 0/0 的光板）。
 *
 * 查不到的 id 返回 `false`：绑定只是「多一层限制」，认不出的东西不该被顺便锁死。
 */
export function bindOnDropOf(id: string): boolean {
  const base = equipmentBases?.get(baseKeyOf(id) ?? id);
  if (base) return base.bindOnDrop;
  const drug = drugRows?.get(id)?.bindOnDrop;
  if (drug !== undefined) return drug === true;
  const money = moneyRows?.get(id)?.bindOnDrop;
  if (money !== undefined) return money === true;
  const scroll = levelScrollRows?.get(id)?.bindOnDrop;
  if (scroll !== undefined) return scroll === true;
  const book = skillBookRows?.get(id)?.bindOnDrop;
  if (book !== undefined) return book === true;
  const stone = returnStoneRows?.get(id)?.bindOnDrop;
  if (stone !== undefined) return stone === true;
  const packet = redPacketRows?.get(id)?.bindOnDrop;
  if (packet !== undefined) return packet === true;
  const gift = giftPackRows?.get(id)?.bindOnDrop;
  if (gift !== undefined) return gift === true;
  const item = itemRows?.get(id)?.bindOnDrop;
  return item === true;
}

/**
 * 某个物品的**出售单价**（货币 = 绑定元宝/个）；`null` = 不可卖
 *
 * 三条来源，按「谁有裁决权」排序：
 * 1. 装备（含变体）→ `equipment_variants.sell_price`（这一行直接就是到账价）；
 * 2. 药品 / 材料 → 各自表里的 `sell_price`；
 * 3. 都没有 = 不可卖（任务物 / 关键道具就靠这条拦住，`SELL_NOT_SELLABLE`）。
 */
export function sellPriceOf(id: string): number | null {
  const equipment = equipmentBases?.get(baseKeyOf(id) ?? id)?.price ?? equipmentVariantRows?.get(id)?.price;
  if (equipment !== undefined) return equipment;
  const drug = drugRows?.get(id)?.sellPrice;
  if (drug !== undefined) return numberOr(drug);
  // 货币道具（#785）：售价缺省 0 = 不可回收（运营把它当「不能卖的钱」就不会填）
  const money = moneyRows?.get(id)?.sellPrice;
  if (money !== undefined) return numberOr(money);
  // 升级卷轴（#787）：出厂 0 = 不可回收（点一下就升一级的东西，别让它变成印钞机）
  const scroll = levelScrollRows?.get(id)?.sellPrice;
  if (scroll !== undefined) return numberOr(scroll);
  const book = skillBookRows?.get(id)?.sellPrice;
  if (book !== undefined) return numberOr(book);
  // 回城石（#1780）：出厂 0 = 不可回收（回城石是逃命道具，别让它变成印钞机）
  const stone = returnStoneRows?.get(id)?.sellPrice;
  if (stone !== undefined) return numberOr(stone);
  // 红包（#1798）：出厂 0 = 不可回收（红包是充值入账道具，别让它绕开兑换比例变成印钞机）
  const packet = redPacketRows?.get(id)?.sellPrice;
  if (packet !== undefined) return numberOr(packet);
  // 礼包（#2170）：出厂可配售卖价；0 = 不可回收
  const gift = giftPackRows?.get(id)?.sellPrice;
  if (gift !== undefined) return numberOr(gift);
  const item = itemRows?.get(id)?.sellPrice;
  if (item !== undefined) return numberOr(item);
  return null;
}

/**
 * 单格叠加上限的**唯一出口**（#841 / B19）
 *
 * 之前有两处各查各的表：拾取入包只认 `drugs`/`items`（`money_items` 的 999 / `level_scrolls`
 * 全部被当成 99），购买入包更糟 —— 只查 `drugs`、查不到一律按 1。两处默认值还不一样（99 vs 1）。
 * 现在所有入包路径都走这里，按「这件东西属于哪张表」读它自己的 `max_stack`：
 *
 * - **装备恒 1**（#837，用户口径「装备在任何情况下都不允许重叠」）：装备不可堆叠不是默认值，
 *   是不变式 —— 任何写路径都不允许产生 `count > 1` 的装备格；
 * - 药品 / 材料读 `drugs` / `items`，货币道具读 `money_items`，升级卷轴读 `level_scrolls`；
 * - 认不出的 id 返回 `BAG_UNKNOWN_MAX_STACK`（99）：认不出多半是客户端配置比服务端快照新，
 *   按 99 放行不锁玩家的东西 —— 真要收紧等它进了表自然会变。
 */
export const BAG_UNKNOWN_MAX_STACK = 99;

export function resolveMaxStack(id: string): number {
  // 装备（含基础件与变体）：一格一件，永不叠加
  if (equipmentVariantRows?.has(id) || equipmentBases?.has(id)) return 1;
  const row = (drugOf(id) ??
    moneyItemOf(id) ??
    levelScrollOf(id) ??
    skillBookOf(id) ??
    returnStoneOf(id) ??
    redPacketOf(id) ??
    giftPackOf(id) ??
    itemBaseOf(id)) as Record<string, unknown> | null;
  if (!row) return BAG_UNKNOWN_MAX_STACK;
  const value = Math.floor(Number(row.maxStack) || 0);
  return value >= 1 ? value : 1;
}

//#endregion

//#region 内部实现

/**
 * 装备 id → 基础件 id（剥掉 `_pXsY`）
 *
 * 与客户端 `getEquipmentBaseKey` 同一口径：只有末尾的 `_pXsY` 是变体段，
 * 其余 id（基础件本身）就是 p=0 / s=0 的那一档。
 */
function baseKeyOf(id: string): string | null {
  const match = String(id ?? "").match(/^(.*)_p\d+s\d+$/);
  if (!match) return id ? String(id) : null;
  return match[1] ? match[1] : null;
}

function bundleMapOf(rows: readonly AttributeColumns[], keyOf: (row: AttributeColumns) => unknown): Map<number, AttributeBundle> {
  const map = new Map<number, AttributeBundle>();
  for (const row of rows) map.set(numberOr(keyOf(row)), attributeBundleOf(row));
  return map;
}

/** 按等级取属性包：等级是 1 起的整数，非数字 / 0 / 负数一律 null */
function bundleAt(table: Map<number, AttributeBundle> | null, level: number | undefined): AttributeBundle | null {
  const value = Number(level);
  if (!Number.isFinite(value) || value < 1) return null;
  return table?.get(Math.trunc(value)) ?? null;
}

/** 伤害系数列是 JSON 字符串；解析失败当作「该技能没有系数」（结算会报 missing_coefficient） */
function parseDamageCoefficients(raw: string): unknown[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

//#endregion

//#region 转生（#1781）

/**
 * 转生的运行时投影放在 `constants/rebirth-runtime`（那边**自包含**，`tools/test-rebirth.ts`
 * 能直接导入把「空表 = 没配 / 不跳号」两条钉死）。
 *
 * 这里只做转出：调用方仍从本模块取（与其它配置同一入口，`refreshAll` 灌装配对的仍是本模块）。
 */
export { applyRebirthOverrides, nextRebirthOf, parseBindGoldCost, parseRebirthCosts, rebirthCount } from "./constants/rebirth-runtime";
export type { RebirthCost, RebirthSource } from "./constants/rebirth-runtime";

//#endregion

//#region 贵族（#1957）：读边界按充值额度现算「最高档」

import { parseNobleDiscount } from "./constants/nobles";
import { parseEffectOffsets } from "./constants/effect";

/**
 * 贵族档的读边界投影
 *
 * 称号只带 id（客户端从 titles 快照取文案，不在两份配置间抄字段）；特效展开成
 * 完整记录（客户端贵族外显直接照演，与状态身上光同一套数据形状）。
 */
export interface NobleTierCache {
  id: string;
  label: string;
  threshold: number;
  discount: number;
  titleId: string;
  /** 关联特效的完整记录（空串 / 记录被删 = null） */
  effect: {
    id: string;
    name: string;
    resource: string;
    action: string;
    playMode: string;
    duration: number;
    layer: string;
    offsets: Array<{ x: number; y: number }>;
    scale: number;
  } | null;
}

let nobleTiers: NobleTierCache[] | null = null;

/**
 * 装进贵族档（#1957）
 *
 * 特效记录在装载时就地展开（缓存层不知道 EffectDto，按结构化类型收），管理端改了
 * 贵族或特效都会走 `refreshAll()` 重装，这里不需要失效逻辑。
 */
export function applyNobleOverrides(
  rows: Array<{
    id: string;
    label: string;
    threshold: number;
    discount: unknown;
    title_id: unknown;
    effect_id: unknown;
  }>,
  effectsById: Map<
    string,
    { id?: string; name: string; resource: string; action: string; play_mode: string; duration: number; layer: string; offsets: string; scale: number }
  >,
): void {
  nobleTiers = rows
    .map((row) => {
      const effectId = String(row.effect_id ?? "");
      const record = effectId ? effectsById.get(effectId) : undefined;
      return {
        id: String(row.id ?? ""),
        label: row.label,
        threshold: Math.max(0, Math.floor(Number(row.threshold) || 0)),
        discount: parseNobleDiscount(row.discount),
        titleId: String(row.title_id ?? ""),
        effect: record
          ? {
              id: effectId,
              name: record.name,
              resource: record.resource,
              action: record.action,
              playMode: record.play_mode,
              duration: Number(record.duration) || 0,
              layer: record.layer,
              offsets: parseEffectOffsets(record.offsets),
              scale: Number(record.scale) > 0 ? Number(record.scale) : 1,
            }
          : null,
      };
    })
    .sort((a, b) => a.threshold - b.threshold || b.id.localeCompare(a.id));
}

/**
 * 角色此刻所在的最高贵族档（`threshold <= rechargeTotal` 里 threshold 最大的那行）
 *
 * 与 `NobleRepository.highestAtOrBelow` 同判据（同阈值并列取 id 大），区别只在数据源：
 * 仓储直读库（RoleStatusService 的状态层），这里读进程内缓存（RoleDto 读边界没有注入）。
 */
export function nobleTierOf(rechargeTotal: number): NobleTierCache | null {
  const total = Math.max(0, Math.floor(Number(rechargeTotal) || 0));
  if (!nobleTiers) return null;
  let match: NobleTierCache | null = null;
  for (const tier of nobleTiers) {
    // 已按 threshold 升序排列，最后一个满足阈值的行就是最高档
    if (tier.threshold <= total) match = tier;
    else break;
  }
  return match;
}

//#endregion

//#region 贵族授予（#1957）：读边界 / 实时帧共用的注入对象

import { nobleDiscountActive } from "./constants/nobles";

/** 贵族自动获得的授予对象：只在配置了对应项时带键（读侧「缺键 = 没配」） */
export interface NobleGrant {
  /**
   * 自动获得的**全部**称号 id（#1993：额度够过的档位都算，升档不回收低档称号；
   * 去重、按档位从低到高）。进收藏合法域，属性仍走称号自己的激活槽
   */
  nobleTitles?: string[];
  /** 自动获得的特效完整记录（常驻播放，无需佩戴；只认最高档） */
  nobleEffect?: NonNullable<NobleTierCache["effect"]>;
  /** 商城折扣倍率（0.9 = 9 折；展示口径，结算在 purchaseMallGood 服务端现算；只认最高档） */
  nobleDiscount?: number;
}

/**
 * 额度已达到的**全部**贵族档（threshold <= rechargeTotal），按档位从低到高
 *
 * 与 `nobleTierOf` 同一判据、只是不收窄到最高那一行：#1993 起称号授予要「达过就永久拥有」，
 * 而特效 / 折扣仍然只按最高档（`nobleTierOf`）。
 */
export function nobleTiersAtOrBelow(rechargeTotal: number): NobleTierCache[] {
  const total = Math.max(0, Math.floor(Number(rechargeTotal) || 0));
  if (!nobleTiers) return [];
  const reached: NobleTierCache[] = [];
  for (const tier of nobleTiers) {
    // 已按 threshold 升序排列，遇到第一行够不着的就可以停
    if (tier.threshold > total) break;
    reached.push(tier);
  }
  return reached;
}

/**
 * 角色此刻的贵族授予（读时现算不落库，与 #1798 贵族状态同架构）
 *
 * `RoleDto.from`（HTTP 读边界）与 `realtime.buildRoleUpdate`（WS 帧）都从这里取，
 * 保证「详情接口」与「推送帧」永远同源 —— 两处各算一份迟早漂。
 */
export function nobleGrantOf(rechargeTotal: number): NobleGrant {
  const grant: NobleGrant = {};
  // 称号（#1993）：达过的每一档都算，升档不回收 —— 运营给 1 级 / 2 级各配一个，
  // 升到 2 级时两个都属于这个角色；同一 id 被多档重复引用时只留一份
  const titles: string[] = [];
  for (const tier of nobleTiersAtOrBelow(rechargeTotal)) {
    if (tier.titleId && !titles.includes(tier.titleId)) titles.push(tier.titleId);
  }
  if (titles.length) grant.nobleTitles = titles;
  const tier = nobleTierOf(rechargeTotal);
  if (!tier) return grant;
  if (tier.effect) grant.nobleEffect = tier.effect;
  if (nobleDiscountActive(tier.discount)) grant.nobleDiscount = tier.discount;
  return grant;
}

//#endregion
