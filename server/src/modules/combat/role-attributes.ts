/**
 * 角色战斗属性汇总（服务端版）
 *
 * ===========================================================================
 * 这条为什么存在
 * ===========================================================================
 * 服务端要成为战斗权威，第一步不是「会算伤害」，而是**得先知道玩家有多强**。
 * 这份函数就是那个答案：给定一份角色存档，算出八项战斗属性与战斗力。
 *
 * #541 起这就是**唯一的属性算法**：客户端的 `GameHelper.combatCalc` 已随「服务端权威、
 * 实时下发」一起删除 —— 客户端不再自己算、只消费 roleUpdate 帧，两端各算一份再拿审计
 * 对账的旧形态到此为止。属性只有一个出处（这里），错了就是错了，不存在「对齐谁」。
 *
 * 历史备注：本文件的算法是从客户端原版逐行平移来的（包括几处看着别扭的地方），
 * 当年的比对由 `audit-combat-parity` 完成 —— 那个审计已随客户端算子一起删除，
 * 现在改这里没有任何对账网兜，唯一的安全网是 e2e-roles 的「权威覆盖」断言。
 *
 * ===========================================================================
 * 输入的数据从哪来（#544 起口径变了）
 * ===========================================================================
 * 五张表都走 `shared/runtime-overrides` 的读取函数：**先查运营库覆盖层（管理端改过的
 * 当前值），没有再回落到 `@generated` 生成物（出厂值）**。
 *
 * 这条改动之前，这里直接读生成物 —— 生成物是**编译期**快照，于是「管理端把某件装备的
 * 攻击调到 20」在客户端生效（快照下发后 `apply-snapshot` 覆写），服务端算伤害还是 10：
 * 面板与伤害分裂，且没有任何报错。覆盖层由 `RuntimeConfigService` 在启动时与管理端
 * 每次写操作后装载。
 *
 * 数据来源只有一处：数据库（出厂值由管理端导入的配置快照带进来）。
 */

import { COMBAT_RANGE_KEYS } from "../../common/constants/game-enums";
import { type AttrAllocation, type AttrKey, attrAllocationOf, attrPointRatio } from "../../common/utils/attr-points.util";
import { applyStatusRatios, isNeutralRatios, StatusRatios } from "../../common/constants/status-level-ratio";
import { computeCombatPower } from "../../common/utils/combat-power.util";
import { rebirthsOf } from "../../common/utils/rebirth.util";
import {
  combatWeightsOf,
  equipmentAttributesOf,
  equipmentSlotOf,
  fashionAttributesOf,
  growthScalarOf,
  rankAttributesOf,
  rebirthRateOf,
  roleLevelAttributesOf,
  soulAttributesOf,
  titleAttributesOf,
} from "../../common/runtime-config-cache";

/** 汇总所需的那几个角色字段（角色存档里的原样字段名） */
export interface RoleAttributeSource {
  /** 角色等级（等级曲线里没有这个等级时算不出属性，返回 null） */
  level: number;
  /**
   * 已穿戴装备：槽位 → `{ id }` 对象（#816 起槽位存对象，不再只存裸 id；查不到的 id 会被跳过）
   *
   * 这里只声明**结构上够用**的那部分（`id`），不 import `roles/role-inventory` 的
   * `WornItem`：战斗模块读的是「存档里有什么」，与背包算子不该有编译期依赖。
   */
  equipments?: Record<string, { id?: unknown } | null> | null;
  /** 战魂等级（0 = 未激活）。#1406 起这里读的是**属性生效槽**（见 `roleAttributeSourceOf`） */
  soulOfWar?: number;
  /** 称号等级（0 = 未激活）。#1406 起这里读的是**属性生效槽**（见 `roleAttributeSourceOf`） */
  title?: number;
  /** 军衔阶数（0 = 未授衔） */
  rank?: number;
  /**
   * 四维加点（#833；已分配的点数，缺省 = 全 0）
   *
   * 与 `equipments` 一样是**数值的输入**：改它就是改面板，所以它在
   * `role-authority.ts` 的 `SERVER_INVENTORY_FIELDS` 里（客户端不能自己写）。
   */
  attrs?: AttrAllocation | null;
  /**
   * 转生次数（#1781）
   *
   * 只影响**等级曲线那一份**属性（乘 `rebirthRateOf(reborn)`），装备 / 战魂 / 称号 / 军衔
   * 都不乘 —— 否则装备也会随转生滚雪球，运营调一次倍率等于把全部数值体系翻倍。
   * 缺省 / 0 = 没转过 = 倍率 1，与转生上线前的行为逐值一致。
   */
  reborn?: number;
  /**
   * 当前穿着的时装 id（2026-12-04：时装属性计入面板 / 战力）
   *
   * 按**穿着**而非拥有清单（`fashionCloth`，与外观同源）取属性包；未穿 / 空串 = 不加成。
   * 穿脱走 `POST /roles/:id/fashion-wear`，服务端当场重算属性。
   */
  fashionCloth?: string | null;
}

/**
 * 从**角色存档**取汇总输入（把「摊平 data」的容错逻辑收成一处）
 *
 * 存档里装备 / 战魂 / 称号 / 军衔都是普通 JSON 字段，形状可能旧、可能缺 ——
 * 这里的容错与 `compareRoleAttributesOfRole` 原来那版完全一致，只是从「比对专用」
 * 提升为所有调用方共用：伤害结算、互见血条、成就战力、用药上限、存档重算
 * 必须吃同一份输入，否则就会出现「伤害按裸等级算、排行榜却算装备」的口径分裂。
 *
 * @param level 取**索引列**（`roles.level`）而不是 `data.level`：前者是服务端维护的权威值
 * @param data 已解码的角色存档（`decodeStoredRoleData` 的产物）
 */
export function roleAttributeSourceOf(level: number, data: Record<string, unknown>): RoleAttributeSource {
  // 双槽位（#1406）：属性按**生效槽**算，缺键（老档）回落进度 —— 写入侧已保证槽位合法，
  // 读侧只做缺键回落兜底。0 也是合法的进度值（未激活），不能被 `??` 误伤（number ?? number 恒取前者）
  const titleEffective = pickWearLevel(data, "titleEffective", "title");
  const soulEffective = pickWearLevel(data, "soulEffective", "soulOfWar");
  return {
    level,
    equipments:
      data.equipments && typeof data.equipments === "object" && !Array.isArray(data.equipments)
        ? (data.equipments as Record<string, { id?: unknown } | null>)
        : null,
    soulOfWar: soulEffective,
    title: titleEffective,
    rank: typeof data.rank === "number" ? data.rank : undefined,
    attrs: attrAllocationOf(data.attrs),
    // 转生次数从存档历史读（列是索引，文档才是真相）；缺字段 = 老档 = 0 次
    reborn: rebirthsOf(data.rebirths).length,
    // 时装属性按穿着算（fashionCloth 归服务端，穿脱接口当场重算）
    fashionCloth: typeof data.fashionCloth === "string" && data.fashionCloth ? data.fashionCloth : null,
  };
}

/**
 * 取「生效槽 ?? 进度」的双槽位值（#1406）
 *
 * 缺键 = 老档，回落进度（称号解锁后属性按当前阶、战魂同理的现状不变）；
 * 键存在但不是有限数 = 脏档，同样回落进度而不是按 0 处理（0 会让整份加成消失，
 * 「属性突然全没了」比「停在这一档」更难排查）。
 *
 * **导出**：不是所有调用方都走 `roleAttributeSourceOf`（如战力榜的 `combatOf` 只拼
 * 最小入参），它们也要吃到同一套回落口径 —— 分散手写必然漂移。
 */
export function pickWearLevel(data: Record<string, unknown>, wearField: string, progressField: string): number | undefined {
  const wear = data[wearField];
  if (typeof wear === "number" && Number.isFinite(wear)) return wear;
  return typeof data[progressField] === "number" ? (data[progressField] as number) : undefined;
}

/** 汇总结果（八项战斗属性 + 战斗力 + 暴击两项） */
export interface RoleAttributeSummary {
  maxHp: number;
  hpRecover: number;
  maxMp: number;
  physicalAttack: [number, number];
  magicAttack: [number, number];
  taoistAttack: [number, number];
  physicalDefense: [number, number];
  magicDefense: [number, number];
  taoistDefense: [number, number];
  combat: number;
  /**
   * 角色基础暴击率（0~1；#826）
   *
   * 来源是 `growth_scalars.critRate`（运营在「成长参数」页调），**不是装备词条** ——
   * 24 篇的装备洗练没上线，先让这条链路有真实来源、可调、可测。
   * 与技能自带的 `skills.crit_rate` **相加**（`desc` 里「附带 15% 暴击率」是叠加）。
   */
  critRate: number;
  /** 角色基础暴击倍率（#826；`growth_scalars.critDamage`，缺行/非法 → 1.5） */
  critDamage: number;
}

/**
 * 汇总过程中需要被注意的地方
 *
 * 客户端的做法是「查不到的装备跳过，当作没穿」，这里也一样 —— 但服务端不能把这件事
 * 咽下去：客户端配置里删掉一件装备（或存档里留着旧 id）时，属性会悄悄少一截，
 * 而表面上一切正常。所以把它作为**可读的证据**交出去，让调用方能区分
 * 「这一格是空的」和「这一格里有东西但我查不到」。
 */
export interface RoleAttributeNotes {
  /** 查不到属性的装备 id（顺序即槽位遍历顺序） */
  unknownEquipmentIds: string[];
  /**
   * 部位不符、因此没算进属性的槽位（#825）
   *
   * 正常存档里恒为空 —— 穿戴算子只往合法槽位写。出现即说明是脏档（老存档 / 运营 PATCH /
   * 改包），此时按「宁可少算」处理：这件装备不计属性，但**不改写存档**（修档是
   * `sanitizeEquipments` 的职责，发生在读档写档路径上）。
   */
  misfitEquipmentSlots: Array<{ slot: string; id: string; actualSlot: string }>;
}

/**
 * 汇总一个角色的战斗属性
 *
 * 与原客户端 `combatCalc`（已删除）只有两处差异，都是刻意的：
 *
 * 1. **不改传入对象**：原客户端 `Object.assign(role, ...)` 直接把结果写回角色，
 *    这里是纯函数。服务端没有「改完要同步回客户端」的语境，写回还会让调用方分不清
 *    哪些字段是算出来的、哪些是存档里原本就有的。
 * 2. **等级查不到时返回 null**：原客户端是「原样返回 role」（一次兜底，等于没重算）。
 *    服务端无处可取旧值，返回 null 让调用方自己决定是报错还是兜底 —— 不能静默给 0，
 *    「属性全 0」会被读成「算过了、结果就是 0」，那是完全不同的两句话。
 *
 * @param source 角色存档里的相关字段
 * @returns 汇总结果；等级曲线里没有这个等级时返回 null
 */
export function summarizeRoleAttributes(source: RoleAttributeSource): RoleAttributeSummary | null {
  return summarizeRoleAttributesWithNotes(source).summary;
}

/**
 * 在线角色的属性汇总：在存档属性之上叠一层**状态的倍率调整**（#1674 / #1713）
 *
 * 为什么要单独一个入口，而不是给 `summarizeRoleAttributes` 加参数：
 * 那份汇总会被 `applyAttributeSummary` **写回存档**（后台改档、玩家写档重算）。
 * 一旦状态倍率混进那个返回值，护体神盾挂一分钟就能把 `maxHp` 永久写高 —— 而且
 * 存档里的数一旦变大，掉状态之后也不会自己降回来（下次汇总用的是存档里的旧基数）。
 *
 * 所以口径是：**存档属性 = 纯函数算出来的那份；在线属性 = 它再乘一次状态比例**。
 * 只有「此刻在战斗 / 要显示面板」的地方调这个函数（roleUpdate / 出伤 / 受击 / 用药上限）。
 */
export function summarizeOnlineAttributes(source: RoleAttributeSource, ratios: StatusRatios): RoleAttributeSummary | null {
  const summary = summarizeRoleAttributes(source);
  if (!summary) return null;
  if (isNeutralRatios(ratios)) return summary;
  // 状态把面板属性乘过之后，战力必须按**放大后的属性**重算 —— 否则「+20% 血」只改面板、
  // 战力纹丝不动（2026-12-04 用户点出的分裂）。存档那份 combat 不受影响（不参与倍率）。
  const online = applyStatusRatios(summary, ratios);
  online.combat = computeCombatPower(online, combatWeightsOf());
  return online;
}

/**
 * 把汇总结果写回存档字段（属性重算的**写回**步骤，#836 抽出）
 *
 * 之前这段八项赋值只存在于 `RolesService.applyAuthoritativeAttributes` 一处；管理端
 * `patchRole` 也要在改完装备 / 等级后落一份「服务端算的」属性 —— 复制一份必然漂移
 * （管理端少写一项，面板现算与落库值就分裂，下次存档脏装备被清时物品凭空消失）。
 * 所以写回也收进这个纯函数：`summarizeRoleAttributes` 算、`applyAttributeSummary` 写，
 * 玩家侧与管理端共用同一对，谁都不能只抄一半。
 *
 * 与 `summarizeRoleAttributes` 同约定：**不碰传入对象之外的东西**，调用方拿到 data 后
 * 自己 JSON.stringify 落库。
 */
export function applyAttributeSummary(data: Record<string, unknown>, summary: RoleAttributeSummary): void {
  data.maxHp = summary.maxHp;
  data.hpRecover = summary.hpRecover;
  data.maxMp = summary.maxMp;
  data.physicalAttack = Array.from(summary.physicalAttack);
  data.magicAttack = Array.from(summary.magicAttack);
  data.taoistAttack = Array.from(summary.taoistAttack);
  data.physicalDefense = Array.from(summary.physicalDefense);
  data.magicDefense = Array.from(summary.magicDefense);
  data.taoistDefense = Array.from(summary.taoistDefense);
  // 战斗力不落库（2026-12-04 Q4）：战力是**现算**的派生值（属性全集加权和），存档里不再写
  // combat —— 面板 / roleUpdate / 榜单 / 成就一律现算。显式删掉键而不是留着旧值：客户端
  // 上报的 data 里可能还带一个旧的 combat（改包 / 旧版本），留着会让「存档里有个战力求值」
  // 这件事重新变成第二个真相。
  delete data.combat;
}

/**
 * 同上，但把「哪几个装备 id 查不到」一起交出来
 *
 * 想要知道这次汇总有没有踩到未知装备时用这个（例如给运营看的那份角色详情）。
 */
export function summarizeRoleAttributesWithNotes(source: RoleAttributeSource): { summary: RoleAttributeSummary | null; notes: RoleAttributeNotes } {
  const notes: RoleAttributeNotes = { unknownEquipmentIds: [], misfitEquipmentSlots: [] };

  const levelBundle = roleLevelAttributesOf(source.level);
  if (!levelBundle) return { summary: null, notes };

  // 转生（#1781）：等级曲线那一份乘倍率，其余来源（装备 / 战魂 / 称号 / 军衔）不乘。
  // 倍率 1（没转过 / 没配）时下面两行等价于原值，不引入任何取整差异。
  const rebirthRate = rebirthRateOf(source.reborn);
  const levelScalar = (key: string, fallback: number): number => singleOf(levelBundle, key, fallback) * rebirthRate;
  const levelRange = (key: string): [number, number] | null => {
    const value = rangeOf(levelBundle, key);
    return value ? [value[0] * rebirthRate, value[1] * rebirthRate] : null;
  };

  const equipmentBundles = collectEquipmentBundles(source.equipments, notes);
  // 战魂 / 称号 / 军衔 / 时装：都是「当前等级（时装是穿着件）提供整份加成」。
  // 时装按穿着算（2026-12-04 Q1）：fashionCloth 为空时 fashionAttributesOf 返回 null，
  // 老档未穿时装的行为与加成本功能前逐值一致。
  const extras = [
    soulAttributesOf(source.soulOfWar),
    titleAttributesOf(source.title),
    rankAttributesOf(source.rank),
    fashionAttributesOf(source.fashionCloth),
  ].filter((bundle): bundle is GeneratedBundle => bundle !== null);

  // 四维（#833）：只放大**等级曲线**那一份，不放大装备 / 战魂 / 称号 / 军衔 ——
  // 「装备越好加点越值」是滚雪球，而且会让面板数字随换装跳得看不懂。
  // 系数与映射的唯一说明在 `common/utils/attr-points.util.ts`
  const attrs = attrAllocationOf(source.attrs);
  const ratio = attrPointRatio();
  const strFactor = 1 + ratio * attrs.str;
  const vitFactor = 1 + ratio * attrs.vit;
  const spiFactor = 1 + ratio * attrs.spi;
  // 乘出来的小数按 round 收口：面板与伤害都吃整数，留 100.4999 只会让两处显示不一致
  const scaled = (value: number, factor: number) => Math.round(value * factor);

  // maxHp / hpRecover 是单值，六项攻防是 [下限, 上限] 元组 —— 两条路径，别合并着写
  let maxHp = scaled(levelScalar("maxHp", 0), vitFactor);
  // 回血是「生命上限的 1%」（`ROLE_LEVEL_RATIOS.hpRecoverOfHp`），体质放大上限就必须同步放大回血：
  // 只放大血不放大回血，等于越加体质越「虚」
  let hpRecover = scaled(levelScalar("hpRecover", 0), vitFactor);
  for (const bundle of [...equipmentBundles, ...extras]) {
    maxHp += singleOf(bundle, "maxHp", 0);
    hpRecover += singleOf(bundle, "hpRecover", 0);
  }
  // 魔法值只跟等级走（客户端注释：「装备暂不影响魔法值」）；精神放大的就是这一份
  const maxMp = scaled(levelScalar("maxMp", 0), spiFactor);

  const ranges: Record<string, [number, number]> = {};
  const factorOf: Record<AttrKey, number> = { str: strFactor, agi: 1, vit: vitFactor, spi: spiFactor };
  for (const key of COMBAT_RANGE_KEYS) {
    // 只有等级曲线那一份吃四维系数（见上面「不放大装备」）；没登记的键按 1 算
    const base = levelRange(key);
    const attrKey = ATTR_RANGE_KEY_OF[key];
    const factor = attrKey ? factorOf[attrKey] : 1;
    let low = base ? scaled(base[0], factor) : 0;
    let high = base ? scaled(base[1], factor) : 0;
    for (const bundle of [...equipmentBundles, ...extras]) {
      const value = rangeOf(bundle, key);
      if (!value) continue;
      low += value[0];
      high += value[1];
    }
    ranges[key] = [low, high];
  }

  // 暴击两项（#826）：来自成长标量，与技能自带的暴击相加 / 取技能倍率。
  // 缺行时给 0 / 1.5 —— 「新号不暴击」是 22 篇定的默认，不是兜底巧合。
  // 四维里的敏捷（#833）加的是**绝对百分点**（0.005 = +0.5%），不是百分比放大
  const critRate = clamp01((growthScalarOf("critRate") ?? 0) + ratio * attrs.agi);
  const critDamage = positiveOr(growthScalarOf("critDamage"), DEFAULT_CRIT_DAMAGE);

  // 战斗力 = 完整属性快照的加权和（2026-12-04 统一到纯函数 combat-power.util）：
  //   ① 区间属性取**两端之和**；② 单值属性（含 hpRecover/maxMp/critRate/critDamage）
  //   直接取值；③ 权重表有哪几项算哪几项（运营可改），整体 floor 不保留小数。
  const combat = computeCombatPower(
    { maxHp, hpRecover, maxMp, critRate, critDamage, ...ranges },
    combatWeightsOf(),
  );

  return {
    summary: {
      maxHp,
      hpRecover,
      maxMp,
      physicalAttack: ranges.physicalAttack,
      magicAttack: ranges.magicAttack,
      taoistAttack: ranges.taoistAttack,
      physicalDefense: ranges.physicalDefense,
      magicDefense: ranges.magicDefense,
      taoistDefense: ranges.taoistDefense,
      combat,
      critRate,
      critDamage,
    },
    notes,
  };
}

/**
 * 四维 → 面板属性的**放大关系**（#833）
 *
 * | 四维 | 放大的属性 | 依据 |
 * |---|---|---|
 * | 力量 | 物攻 | `docs/23` §9.1 |
 * | 体质 | 生命上限 + 物防（回血随之） | 同上 |
 * | 精神 | 法攻 + 道攻 + 法力上限 | 同上；三系攻同值，所以一项覆盖法 / 道两家职业 |
 * | 敏捷 | **不加面板属性**，只加暴击率 | 移速那一半按用户口径暂时放置（服务端无移速属性） |
 *
 * 没登记的键（法防 / 道防）不受四维影响 —— 它们没有对应的「点」，硬塞一项会让
 * 「堆哪一项」变成猜谜。
 */
const ATTR_RANGE_KEY_OF: Record<string, AttrKey> = {
  physicalAttack: "str",
  magicAttack: "spi",
  taoistAttack: "spi",
  physicalDefense: "vit",
};

/** 暴击倍率的出厂值（`growth_scalars.critDamage` 缺行 / 非法时用它） */
export const DEFAULT_CRIT_DAMAGE = 1.5;

/** 把任意数收进 [0, 1]；非有限值按 0（运营手滑写了 NaN 不该让整条链路炸） */
function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** 大于 1 才认，否则回落（倍率 0 会让暴击打出 0 伤害，那不是「没配」该有的样子） */
function positiveOr(value: number | null, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 1 ? value : fallback;
}

//#region 内部实现

/** 生成物里一份「属性包」的最小可访问形状 */
type GeneratedBundle = Record<string, unknown>;

/** 取单值属性（取不到用兜底值） */
function singleOf(bundle: GeneratedBundle, key: string, fallback: number): number {
  const value = bundle[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 取区间属性（不是 [a, b] 形状时返回 null） */
function rangeOf(bundle: GeneratedBundle, key: string): [number, number] | null {
  const value = bundle[key];
  if (!Array.isArray(value) || value.length < 2) return null;
  const low = Number(value[0]);
  const high = Number(value[1]);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  return [low, high];
}

/**
 * 收集穿戴装备的属性包（同一件只算一次；查不到 / 部位不符的跳过但记进 notes）
 *
 * **这里必须自己去重与校验部位（#825）**：属性是「遍历 `equipments` 的所有值」累加出来的，
 * 不看键。于是同一件顶级武器同时写进 5 个槽位就能把属性算 5 遍 —— 改包、运营 PATCH 存档、
 * 老存档都能造出这种档，而写入侧的 `sanitizeEquipments` 只在**读档写档**那两条路上，
 * 结算 / 互见 / 榜单 / 成就读的是同一个 `data`，谁都没兜住。
 *
 * 两条处置口径（与 `sanitizeEquipments` 一致，只是这里不改写存档）：
 * - **同一件出现多次**：只算一次，且优先采用「槽位对得上」的那一处（脏档常把正确槽位写在后面）；
 * - **部位不符**：直接不计（记进 `notes.misfitEquipmentSlots`），挪槽是修档的职责。
 */
function collectEquipmentBundles(equipments: RoleAttributeSource["equipments"], notes: RoleAttributeNotes): GeneratedBundle[] {
  if (!equipments || typeof equipments !== "object") return [];
  // 第一遍：按 id 收口，同一件只留一处 —— 槽位对的优先
  const chosen = new Map<string, { slot: string; actualSlot: string | null }>();
  for (const [slot, entry] of Object.entries(equipments)) {
    // 空槽位 / 形状不对（`{}` 没有 id）一律跳过：宁可少算一件，也不让 NaN 混进属性
    const raw = entry && typeof entry === "object" ? (entry as { id?: unknown }).id : entry;
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!id) continue;
    const actualSlot = equipmentSlotOf(id);
    const kept = chosen.get(id);
    if (!kept) {
      chosen.set(id, { slot, actualSlot });
      continue;
    }
    // 已有同名件：当前这处部位对得上、而留存那处对不上 → 换成这一处
    if (!slotMatches(kept.actualSlot, kept.slot) && slotMatches(actualSlot, slot)) chosen.set(id, { slot, actualSlot });
  }

  // 第二遍：出属性包（查不到的 id 跳过，但记进 notes）
  const bundles: GeneratedBundle[] = [];
  for (const [id, { slot, actualSlot }] of chosen) {
    if (actualSlot !== null && !slotMatches(actualSlot, slot)) {
      notes.misfitEquipmentSlots.push({ slot, id, actualSlot });
      continue;
    }
    // 先查运营库覆盖层（管理端改过就是新值），没有再提出厂属性 —— 两端同一份数字
    const bundle = equipmentAttributesOf(id);
    if (!bundle) {
      notes.unknownEquipmentIds.push(id);
      continue;
    }
    bundles.push(bundle as unknown as GeneratedBundle);
  }
  return bundles;
}

/**
 * 槽位名是否对得上
 *
 * **大小写不敏感**：老存档 / 管理端历史入参里槽位是大写（`WEAPON`），库里的部位键是小写
 * （`weapon`）。`sanitizeEquipments` 会在下次存盘时把键改成小写，但「改存档之前」的这段时间
 * 属性也必须照常算 —— 否则一次升级会让老号的装备凭空失效。
 *
 * `actualSlot === null` = 认不出的 id（服务端快照里没有这件）：判断不了部位，一律放行，
 * 由 `equipmentAttributesOf` 查不到再跳过（与修档口径一致：认不出的不删）。
 */
function slotMatches(actualSlot: string | null, slot: string): boolean {
  if (actualSlot === null) return true;
  return actualSlot.toLowerCase() === String(slot).toLowerCase();
}

//#endregion
