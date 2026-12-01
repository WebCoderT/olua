/**
 * 状态「按等级的属性提高比例」（#1674）—— keys / 解析 / 叠加 / 应用，全在这一份里
 *
 * ===========================================================================
 * 为什么是一个「自包含」的常量文件
 * ===========================================================================
 * 这份要同时被三头用：服务端结算（`role-status` / `role-attributes`）、管理端 DTO
 * （`status.dto`）、以及 `tools/test-status-levels.ts` 的直跑单测。`tools/test-*.ts`
 * 用 `node --experimental-strip-types` 直跑，**不容忍无扩展名的相对 import** ——
 * 所以这个文件不 import 任何东西（连 `config-json` 都不引），需要 JS 的地方全在本文件内。
 *
 * ===========================================================================
 * 口径（用户 2026-12-01 拍板）
 * ===========================================================================
 * 状态技能按**技能等级**给面板属性加成：每级一行、每行 11 个比例（八项面板 + 暴击率 /
 * 暴击倍率 / 回血），档数 = 配置表行数。与 `statuses.combat` 那四项是两套语义：
 *
 * | | `statuses.combat` | `statuses.levels`（本文） |
 * |---|---|---|
 * | 语义 | 战斗结算里的乘法系数 | 面板百分比 |
 * | 何时算 | 出伤 / 受击那一下 | 面板与结算都用（同一份 `summarizeOnlineAttributes`）|
 * | 叠加 | 格挡取 max、系数取 min、倍率连乘 | **相加** |
 * | 分档 | 不分 | 按技能等级取档（超出取最后一档）|
 *
 * 「相加」的取舍：运营配「+10%」与「+5%」预期的是 +15%，连乘会给出 +15.5% 且条数越多偏得越远。
 */

/**
 * 面板属性的 11 个 key（顺序 = 写出顺序 = 管理端表格的列顺序）
 *
 * 「八项面板 + 暴击回血」：前八项与 `RoleAttributeSummary` 的八项一一对应
 * （物/魔/道三攻三防在原结构里是 `[min,max]` 区间，比例**同时作用在两端** ——
 * 只乘最大值会让区间反转变负），后三项是暴击率 / 暴击倍率 / 回血。
 */
export const STATUS_LEVEL_RATIO_KEYS = [
  "maxHp",
  "maxMp",
  "physicalAttack",
  "magicAttack",
  "taoistAttack",
  "physicalDefense",
  "magicDefense",
  "taoistDefense",
  "critRate",
  "critDamage",
  "hpRecover",
] as const;

export type StatusLevelRatioKey = (typeof STATUS_LEVEL_RATIO_KEYS)[number];

/**
 * 一个等级上的加成（全部可选，缺省 = 这一项不参与）
 *
 * 值是**提高比例**：`0.05` = +5%，最终 `属性 × (1 + Σ比例)`。负数表示降低。
 * 多个状态同时挂着时**相加**（不是连乘）—— 与 `combat` 那四个「乘法系数」是两套语义：
 * 那是战斗结算里的乘数，这里是面板百分比，运营的直觉是「+10% 和 +5% 就是 +15%」。
 */
export type StatusLevelRatio = Partial<Record<StatusLevelRatioKey, number>>;

/**
 * 单级比例的限界（±1000%）
 *
 * 不是「防手滑」而是防**语义被改写**：比例再大就不再是「提高」，而是把整个属性公式换成
 * 另一个东西（`1 + 10` = 11 倍血）。真需要叠那么高的效果，应该配多条状态而不是一条。
 */
export const STATUS_LEVEL_RATIO_LIMIT = 10;

/**
 * 把 `statuses.levels` 读成「按等级的比例表」（下标 = 技能等级 - 1）
 *
 * 三处兜底：
 * - 非数组 / 坏 JSON / 不是对象的一律按空（= 所有等级都没有加成，与 #1674 之前一致）；
 * - 非数值、非有限、0、超限的键**逐个丢掉**（保留同级其它键）—— 一格填错不该让整张表失效；
 * - 不裁长度也不补长度：档数由运营决定，读侧按 `min(等级, 档数) - 1` 取（见 `statusLevelRatioOf`）。
 */
export function parseStatusLevelsJson(raw: string): StatusLevelRatio[] {
  try {
    const parsed: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => {
      const entry = (item ?? {}) as Record<string, unknown>;
      const ratio: StatusLevelRatio = {};
      for (const key of STATUS_LEVEL_RATIO_KEYS) {
        const value = entry[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value === 0) continue;
        if (Math.abs(value) > STATUS_LEVEL_RATIO_LIMIT) continue;
        ratio[key] = value;
      }
      return ratio;
    });
  } catch {
    return [];
  }
}

/**
 * 取某一级的比例（等级超出档数时**取最后一档**）
 *
 * 「超出取最后一档」而不是「超出就当没配」：状态技能的等级上限正是由档数决定的
 * （`skillMaxLevelOf`），但升级请求与状态挂上是两条独立的时序 —— 客户端在服务器刚改完
 * 档数时可能还拿着旧等级发一次出手。按最后一档算，最坏是「多给了一点加成」，
 * 而按 0 算就是「盾突然薄了一层」，后者在战斗里是致命的。
 */
export function statusLevelRatioOf(levels: StatusLevelRatio[], level: number): StatusLevelRatio {
  if (levels.length === 0) return {};
  const index = Math.min(Math.max(1, Math.floor(level) || 1), levels.length) - 1;
  return levels[index] ?? {};
}

//#region 叠加与应用（服务端唯一一份）

/** 没有状态时的中性值（全 0 = 每项都不参与，行为与 #1674 之前逐值一致） */
export const NO_STATUS_RATIOS: Required<StatusLevelRatio> = {
  maxHp: 0,
  maxMp: 0,
  physicalAttack: 0,
  magicAttack: 0,
  taoistAttack: 0,
  physicalDefense: 0,
  magicDefense: 0,
  taoistDefense: 0,
  critRate: 0,
  critDamage: 0,
  hpRecover: 0,
};

/** 11 项比例（每项都是数字，0 = 不参与） */
export type StatusRatios = Required<StatusLevelRatio>;

/**
 * 把多个状态的单级比例**相加**成一份
 *
 * 相加而不是连乘：运营配「+10%」与「+5%」时预期的是 +15%。连乘在两条状态时是 +15.5%、
 * 十条时偏差会到肉眼可见的程度，而且「加了一条更弱的 buff 反而涨得更多」不合直觉。
 *
 * 格挡那几项（`status-combat`）是另一套规则（格挡取 max、系数取 min、倍率连乘）——
 * 两者别混：那是战斗结算里的乘数，这里是面板百分比。
 */
export function accumulateStatusRatios(list: Array<StatusLevelRatio | null | undefined>): StatusRatios {
  const total: StatusRatios = { ...NO_STATUS_RATIOS };
  for (const ratio of list) {
    if (!ratio) continue;
    for (const key of STATUS_LEVEL_RATIO_KEYS) {
      const value = ratio[key];
      if (typeof value === "number" && Number.isFinite(value)) total[key] += value;
    }
  }
  return total;
}

/** 一份比例是否完全没配（全 0）—— 调用方据此跳过整份乘法（零行为变化的快路径） */
export function isNeutralRatios(ratios: StatusRatios): boolean {
  return STATUS_LEVEL_RATIO_KEYS.every((key) => ratios[key] === 0);
}

/** 面板八项 + 暴击两项 + 回血的形状（与 `RoleAttributeSummary` 对齐，但不 import 它，保持本文件自包含） */
export interface RatioTarget {
  maxHp: number;
  hpRecover: number;
  maxMp: number;
  physicalAttack: [number, number];
  magicAttack: [number, number];
  taoistAttack: [number, number];
  physicalDefense: [number, number];
  magicDefense: [number, number];
  taoistDefense: [number, number];
  critRate: number;
  critDamage: number;
}

/** 区间两端同时乘（只乘最大值会让 `[min,max]` 反转成负区间） */
function scalePair(pair: [number, number], factor: number): [number, number] {
  return [Math.round(pair[0] * factor), Math.round(pair[1] * factor)];
}

/**
 * 把比例乘到面板属性上（纯函数，返回**新对象**）
 *
 * 夹取口径（每一条都对应一个「不夹就会出怪事」的场景）：
 * - `maxHp` / `maxMp` 至少 1：比例可能配成负的（低于 -100%），归零会让「血量上限 0」直接把
 *   角色判死；`hp` 的夹取在 `resolveResourceLimits`，这里只保证分母不是 0；
 * - `critRate` 夹到 `0~1`：超过 1 就是必爆，负数是「必不爆」，两者都不是配置的本意；
 * - `critDamage` 至少 1：倍率低于 1 = 暴击比如常还低，那是把「暴击」这个机制废掉了；
 * - `hpRecover` 至少 0：负回血等于持续掉血，那是周期效果（`statuses.tick_effect`）的职责，
 *   两处都能扣血会让「谁在扣我血」查不清。
 */
export function applyStatusRatios<T extends RatioTarget>(attributes: T, ratios: StatusRatios): T {
  const factor = (key: StatusLevelRatioKey): number => 1 + (ratios[key] ?? 0);
  return {
    ...attributes,
    maxHp: Math.max(1, Math.round(attributes.maxHp * factor("maxHp"))),
    maxMp: Math.max(1, Math.round(attributes.maxMp * factor("maxMp"))),
    physicalAttack: scalePair(attributes.physicalAttack, factor("physicalAttack")),
    magicAttack: scalePair(attributes.magicAttack, factor("magicAttack")),
    taoistAttack: scalePair(attributes.taoistAttack, factor("taoistAttack")),
    physicalDefense: scalePair(attributes.physicalDefense, factor("physicalDefense")),
    magicDefense: scalePair(attributes.magicDefense, factor("magicDefense")),
    taoistDefense: scalePair(attributes.taoistDefense, factor("taoistDefense")),
    critRate: Math.min(1, Math.max(0, attributes.critRate * factor("critRate"))),
    critDamage: Math.max(1, attributes.critDamage * factor("critDamage")),
    hpRecover: Math.max(0, Math.round(attributes.hpRecover * factor("hpRecover"))),
  };
}

//#endregion
