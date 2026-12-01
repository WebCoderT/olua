/**
 * 状态「按等级的属性调整比例」（#1674 / #1713）—— keys / 解析 / 叠加 / 应用，全在这一份里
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
 * 状态技能按**技能等级**给面板属性调整：每级一行、每行 11 个倍率（八项面板 + 暴击率 /
 * 暴击倍率 / 回血），档数 = 配置表行数。
 *
 * #1713 起这是状态唯一的数值维度：格挡 / 攻防倍率（`statuses.combat`）与叠层 / 周期
 * （`max_stacks` / `tick_ms` / `tick_effect`）整块下线，只保留面板倍率与控制标记。
 * 值本身就是倍率：`1.1` = ×1.1，`0.9` = ×0.9；多条状态**相乘**，不写百分比。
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
 * 一个等级上的调整（全部可选，缺省 = 这一项不参与）
 *
 * 值是**直接乘到面板上的倍率**（用户 2026-12-02 拍板）：`1.1` = 血量 ×1.1（100 → 110），
 * `0.9` = ×0.9（降低），`1` = 不变。多条状态**相乘**，管理端与库里同一个数，
 * 全程没有百分比口径（填 1.1 就是 ×1.1，不再除以 100、也不再额外 +1）。
 */
export type StatusLevelRatio = Partial<Record<StatusLevelRatioKey, number>>;

/**
 * 单级倍率的限界（0 ~ 10，库里就是界面上填的那个数）
 *
 * 不是「防手滑」而是防**语义被改写**：10 倍已经不是「调整」而是把整个属性公式换成
 * 另一个东西。真需要叠那么高，应该配多条状态（相乘）而不是一条。
 * 0 = 不参与（与缺省同义）；负数没有意义，解析与 DTO 都拒掉。
 */
export const STATUS_LEVEL_RATIO_LIMIT = 10;

/**
 * 把 `statuses.levels` 读成「按等级的比例表」（下标 = 技能等级 - 1）
 *
 * 三处兜底：
 * - 非数组 / 坏 JSON / 不是对象的一律按空（= 所有等级都不调整，与 #1674 之前一致）；
 * - 非数值、非有限、≤ 0、> 上限的键**逐个丢掉**（保留同级其它键）—— 一格填错不该让整张表失效；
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
        if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
        if (value > STATUS_LEVEL_RATIO_LIMIT) continue;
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
 * 档数时可能还拿着旧等级发一次出手。按最后一档算，最坏是「多给了一点调整」，
 * 而按 0 算就是「盾突然薄了一层」，后者在战斗里是致命的。
 */
export function statusLevelRatioOf(levels: StatusLevelRatio[], level: number): StatusLevelRatio {
  if (levels.length === 0) return {};
  const index = Math.min(Math.max(1, Math.floor(level) || 1), levels.length) - 1;
  return levels[index] ?? {};
}

//#region 叠加与应用（服务端唯一一份）

/** 没有状态时的中性值（全 1 = 每项都不参与：填 1.1 才是 ×1.1，#1713） */
export const NO_STATUS_RATIOS: Required<StatusLevelRatio> = {
  maxHp: 1,
  maxMp: 1,
  physicalAttack: 1,
  magicAttack: 1,
  taoistAttack: 1,
  physicalDefense: 1,
  magicDefense: 1,
  taoistDefense: 1,
  critRate: 1,
  critDamage: 1,
  hpRecover: 1,
};

/** 11 项倍率（每项都是数字，1 = 原值；小于 1 = 降低，大于 1 = 提高） */
export type StatusRatios = Required<StatusLevelRatio>;

/**
 * 把多个状态的单级倍率**相乘**成一份
 *
 * 每个值本身就是直接乘到面板上的倍率（1.1 = 血量 ×1.1，100 → 110）。
 * 所以两条状态 1.1 与 1.05 合成 1.155，不能相加成 2.15。
 *
 * 0 / 缺省都按「不参与」（乘 1）处理 —— 与库里 `0` 不写键的口径一致。
 */
export function accumulateStatusRatios(list: Array<StatusLevelRatio | null | undefined>): StatusRatios {
  const total: StatusRatios = { ...NO_STATUS_RATIOS };
  for (const ratio of list) {
    if (!ratio) continue;
    for (const key of STATUS_LEVEL_RATIO_KEYS) {
      const value = ratio[key];
      if (typeof value === "number" && Number.isFinite(value) && value > 0 && value !== 1) total[key] *= value;
    }
  }
  return total;
}

/** 一份倍率是否完全没配（全 1）—— 调用方据此跳过整份乘法（零行为变化的快路径） */
export function isNeutralRatios(ratios: StatusRatios): boolean {
  return STATUS_LEVEL_RATIO_KEYS.every((key) => ratios[key] === 1);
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
 * - `maxHp` / `maxMp` 至少 1：再小的倍率也不能把上限压成 0（那会把角色直接判死）；
 *   `hp` 的夹取在 `resolveResourceLimits`，这里只保证分母不是 0；
 * - `critRate` 夹到 `0~1`：超过 1 就是必爆，低于 0 没有意义；
 * - `critDamage` 至少 1：倍率低于 1 = 暴击比如常还低，那是把「暴击」这个机制废掉了；
 * - `hpRecover` 至少 0：负回血等于持续掉血，而周期效果已随 #1713 下线，
 *   两处都能扣血会让「谁在扣我血」查不清。
 */
export function applyStatusRatios<T extends RatioTarget>(attributes: T, ratios: StatusRatios): T {
  // 值本身就是倍率：1.1 = ×1.1（100 血 → 110），0.9 = ×0.9（降低）
  const factor = (key: StatusLevelRatioKey): number => ratios[key] ?? 1;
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
