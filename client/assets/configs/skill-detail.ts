/**
 * 技能详情弹窗的**只读展示数据**（#1711）
 *
 * 后台「技能配置」里的字段比玩法配置多：击退 / 撞飞 / 暴击 / 破防 / 连击 / 拉人这些
 * 都是服务端结算用的，#670 起客户端连 `pushDistance` 都不许留在玩法表里 —— 留着就等于
 * 给本地再开一条推动怪物的路（`audit-world-authority` 会拦）。
 *
 * 所以详情另开一张表：它与 `game-config.skillData` 同批重建、字段是快照原样翻译，
 * **只给 `SkillDetailDialog` 读**，任何玩法代码（SkillManager / 状态 / 战斗演算）都不许 import 本文件。
 * 这样「后台配了什么就显示什么」与「客户端零决策」不再互相打架：展示层能看到全量字段，
 * 但它们永远只是字符串，不参与任何本地判定。
 *
 * 字段口径唯一来源：服务端 `SkillDto`（server/src/modules/game-config/dto/skill.dto.ts）→
 * `GET /game-config` 快照 `skills` 段。本文件不写任何出厂值、不按 id 特判。
 */
import type { SkillEffectSlot, SkillId } from "../types/skill";

/** 快照里嵌在技能槽位上的特效记录（只取展示需要的字段；与 SkillEffectSeedLike 结构兼容） */
export interface SkillDetailEffectSeedLike {
  id?: number;
  name?: string;
  resource?: string;
  playMode?: string;
  duration?: number;
  layer?: string;
  offsets?: Array<{ x?: number; y?: number }>;
  scale?: number;
}

/**
 * 服务端技能行里详情会用得到的字段。
 *
 * 全部可选：老快照缺列（比如 #1166 之前没有 behavior、#670 之前没有 pushChance）
 * 只让那一行少显示一项，不该让整个详情弹窗打不开。
 */
export interface SkillDetailSeedLike {
  id: string;
  label?: string;
  icon?: string;
  description?: string;
  category?: string;
  targetType?: string;
  behavior?: string;
  /** 是否为基础攻击技能（#1743；旧快照缺这个键 → 按不是处理） */
  isBasicAttack?: boolean;
  action?: string;
  occupation?: string;
  levelReq?: number;
  distance?: number;
  cooldowns?: number[];
  mpCosts?: number[];
  damageCoefficients?: Array<{ baseType: string; baseTypeRate: number }>;
  statusId?: string;
  castLockMs?: number;
  requireTarget?: boolean;
  canAuto?: boolean;
  pushDistance?: number;
  pushChance?: number;
  critRate?: number;
  critDamage?: number;
  defIgnore?: number;
  secondHitRatio?: number;
  pullDistance?: number;
  effectAttack?: SkillDetailEffectSeedLike | null;
  effectSkill?: SkillDetailEffectSeedLike | null;
  effectTarget?: SkillDetailEffectSeedLike | null;
  effectArea?: SkillDetailEffectSeedLike | null;
}

/** 一条特效槽位的展示数据（slot = 归属槽，name / 形态等都来自服务端记录） */
export interface SkillDetailEffect {
  slot: SkillEffectSlot;
  name: string;
  resource: string;
  playMode: string;
  layer: string;
  duration: number;
  scale: number;
  /** 是否配了 8 方向偏移（具体偏移值是表现层的事，详情只显示「有 / 无」） */
  hasOffsets: boolean;
}

/**
 * 一条技能的详情（**全是快照原样值或它的字符串化**，没有本地推导出的战斗数值）
 */
export interface SkillDetailData {
  id: SkillId;
  label: string;
  icon: string;
  description: string;
  category: string;
  targetType: string;
  behavior: string;
  action: string;
  occupation: string;
  levelReq: number;
  distance: number;
  cooldowns: number[];
  mpCosts: number[];
  damageCoefficients: Array<{ baseType: string; baseTypeRate: number }>;
  statusId: string;
  castLockMs: number;
  /** 是否为基础攻击技能（#1743）：详情据此不出升级按钮 */
  isBasicAttack: boolean;
  requireTarget: boolean;
  canAuto: boolean;
  pushDistance: number;
  pushChance: number;
  critRate: number;
  critDamage: number;
  defIgnore: number;
  secondHitRatio: number;
  pullDistance: number;
  effects: SkillDetailEffect[];
}

/**
 * 详情展示表（内容全部来自服务端快照；加载期为空）
 *
 * 与 `skillData` 一样整表重建：后台删掉的技能不该在详情里残留。
 */
export const skillDetails = new Map<SkillId, SkillDetailData>();

/** 快照里四个特效槽位的字段名（顺序 = 展示顺序，与服务端 skill_effects 的类别一致） */
const DETAIL_EFFECT_SLOTS: Array<[SkillEffectSlot, keyof SkillDetailSeedLike]> = [
  ["attack", "effectAttack"],
  ["skill", "effectSkill"],
  ["target", "effectTarget"],
  ["area", "effectArea"],
];

/** 非有限数一律归零：后台脏数据不该让详情显示 NaN / Infinity */
const finite = (value: unknown, fallback = 0): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/** 快照行 → 一条详情；同 `applySkillData` 一起调用，别在别处写第二份转换 */
export function applySkillDetailRows(rows: SkillDetailSeedLike[]): void {
  skillDetails.clear();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id) continue;
    const effects: SkillDetailEffect[] = [];
    for (const [slot, field] of DETAIL_EFFECT_SLOTS) {
      const raw = row[field] as SkillDetailEffectSeedLike | null | undefined;
      if (!raw || !raw.resource) continue;
      effects.push({
        slot,
        name: String(raw.name ?? ""),
        resource: String(raw.resource),
        playMode: String(raw.playMode ?? "once"),
        layer: String(raw.layer ?? "over"),
        duration: finite(raw.duration),
        scale: finite(raw.scale, 1) || 1,
        hasOffsets: Array.isArray(raw.offsets) && raw.offsets.length > 0,
      });
    }
    skillDetails.set(row.id as SkillId, {
      id: row.id as SkillId,
      label: String(row.label ?? ""),
      icon: String(row.icon ?? ""),
      description: String(row.description ?? ""),
      category: String(row.category ?? ""),
      targetType: String(row.targetType ?? ""),
      behavior: String(row.behavior ?? "attack"),
      isBasicAttack: row.isBasicAttack === true,
      action: String(row.action ?? ""),
      occupation: String(row.occupation ?? ""),
      levelReq: finite(row.levelReq, 1) || 1,
      distance: finite(row.distance),
      cooldowns: Array.isArray(row.cooldowns) ? row.cooldowns.map((v) => finite(v)) : [],
      mpCosts: Array.isArray(row.mpCosts) ? row.mpCosts.map((v) => finite(v)) : [],
      damageCoefficients: Array.isArray(row.damageCoefficients)
        ? row.damageCoefficients.map((entry) => ({
            baseType: String(entry?.baseType ?? ""),
            baseTypeRate: finite(entry?.baseTypeRate),
          }))
        : [],
      statusId: String(row.statusId ?? ""),
      castLockMs: finite(row.castLockMs),
      requireTarget: row.requireTarget !== false,
      canAuto: row.canAuto === true,
      pushDistance: finite(row.pushDistance),
      pushChance: finite(row.pushChance),
      critRate: finite(row.critRate),
      critDamage: finite(row.critDamage),
      defIgnore: finite(row.defIgnore),
      secondHitRatio: finite(row.secondHitRatio),
      pullDistance: finite(row.pullDistance),
      effects,
    });
  }
}

/** 取一条详情；快照没到 / 后台没这条时返回 null，由弹窗显示空态而不本地造一份 */
export function skillDetailOf(id: SkillId): SkillDetailData | null {
  return skillDetails.get(id) ?? null;
}
