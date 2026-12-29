/**
 * 成长线双槽位（#1406）：佩戴（外显）与属性生效是两个独立槽位
 *
 * 设计稿 25 称号总览 / 26 战魂总览的核心语义：
>
> **佩戴（外显）与属性生效是两个独立槽位，可分别指向不同称号/灵体**；
> 佩戴切换不影响升级链进度；属性按生效档计算。
 *
 * ## 字段（存档 data 里的普通数字字段）
 *
 * | 字段 | 线 | 槽位 | 0 的语义 |
 * |---|---|---|---|
 * | `titleWorn` | 称号 | 佩戴（头顶名牌外显） | 0 = 不佩戴（隐藏名牌） |
 * | `titleEffective` | 称号 | 属性生效 | 不允许 0（生效档 ≥1） |
 * | `soulWorn` | 战魂 | 佩戴（灵体外显） | 0 = 不佩戴（隐藏灵体） |
 * | `soulEffective` | 战魂 | 属性生效 | 不允许 0（生效档 ≥1） |
 *
 * `title` / `soulOfWar` / `rank` 保持原语义不动：**升级链进度**（升级走到哪一阶）。
 * 升级校验（`resolveGrowthTarget`）与「已获得」判定都仍以进度为基点。
 *
 * ## 老档兼容（零迁移）
 *
 * 老档没有这 4 个键。读一律走 `growthWearValue` 的**缺省回落**：
 * - title 系：`titleWorn ?? title`、`titleEffective ?? title` —— 称号现状是「解锁后常显头顶、
 *   属性按当前阶」，回落即保持现状；
 * - soul 系：`soulWorn ?? (soulShow === true ? soulOfWar : 0)`（外显勾选框的语义平移）、
 *   `soulEffective ?? soulOfWar`。
 *
 * `materializeGrowthWear` 在服务端写档路径上把缺键**写实**（按同一套回落规则算出值再落键），
 * 落库一次之后档里就永远有这 4 个键，回落只发生在「老档第一次写档之前」的读取。
 *
 * ## 合法域（写入侧校验，读取侧夹取兜底）
 *
 * 目标档必须**在该线的成长链上**且**链序 ≤ 进度的链序**（称号运营拖过 upgrade_order 后，
 * 档位 id 大小不再等于先后 —— 按数值比较会放行「拖到后面的高阶」）。链由调用方传入
 * （`titles.listUpgrade()` / `souls.listAll()`），本模块保持纯函数、不碰仓储。
 */


/** 成长档位的键：称号是行 id（UUID 字符串），战魂是阶数（数字）；0 / 空串 = 没有 */
export type GrowthKey = number | string;

/** 有佩戴槽的线（军衔没有外显素材也没有总览弹窗，不参与双槽位） */
export type GrowthWearKind = "title" | "soul";

/** 佩戴（外显）/ 属性生效 */
export type GrowthWearSlot = "worn" | "effective";

/** kind + slot → 存档字段名（改字段名只改这里） */
export const GROWTH_WEAR_FIELD: Record<GrowthWearKind, Record<GrowthWearSlot, string>> = {
  title: { worn: "titleWorn", effective: "titleEffective" },
  soul: { worn: "soulWorn", effective: "soulEffective" },
};

/** 线 → 进度字段名（与 RolesService.GROWTH_FIELD 同一套，这里独立声明避免循环依赖） */
export const GROWTH_PROGRESS_FIELD: Record<GrowthWearKind, string> = {
  title: "title",
  soul: "soulOfWar",
};

/**
 * 一条成长链 = **按链序排好的档位键数组**
 *
 * 键是什么由各自决定：称号是行 `id`（#1727 起没有等级号了），战魂是阶数。
 * 本模块只做「查位置 / 比先后」，不关心这个数是什么，所以收成纯数字数组 ——
 * 拿行对象进来会让两张表的字段名绑在一起（称号一改名这里就全红）。
 */
export type GrowthChain = readonly GrowthKey[];

/** 升级这一阶额外需要的道具（称号 / 战魂 / 军衔均可配，与转生 `costs` 同形；空数组 = 无额外道具） */
export interface GrowthTargetCost {
  kind: "item";
  id: string;
  count: number;
}

/** 成长链上的一档（升级目标）：键 + 展示文案 + 价格（+ 军衔额外道具，缺省 = 无） */
export interface GrowthTarget {
  /** 该档的键（称号 = `titles.id`、战魂/军衔 = 阶数） */
  key: GrowthKey;
  label: string;
  bind_gold: number;
  /** 这一阶额外要交的物品道具清单（#2377 军衔 `ranks.costs`；#2379 称号 `titles.costs` / 战魂 `souls.costs`） */
  costs?: GrowthTargetCost[];
}

/** 档位键在链上的位置（0 起）；不在链上返回 -1 */
export function growthChainIndexOf(chain: GrowthChain, key: GrowthKey): number {
  return chain.indexOf(key);
}

/** 从存档读进度（缺键 / 非数按 0 —— 与 upgradeGrowth 的容错同一口径） */
export function growthProgressOf(data: Record<string, unknown>, kind: GrowthWearKind): GrowthKey {
  const raw = data[GROWTH_PROGRESS_FIELD[kind]];
  // 称号的进度是行 id（UUID 字符串）；战魂是阶数（数字）
  if (typeof raw === "string") return raw;
  return Math.max(0, Math.floor(Number(raw) || 0));
}

/** 空键（0 = 没进度 / 不佩戴；空串 = 没有） */
function isBlankGrowthKey(key: unknown): boolean {
  return key === 0 || key === "" || key === null || key === undefined;
}

/** 某条线的「空键」：称号是空串（行 id 是 UUID），战魂是 0 */
function blankKeyOf(kind: GrowthWearKind): GrowthKey {
  return kind === "title" ? "" : 0;
}

/** 把存档里读到的档位键规范成 GrowthKey（字符串原样；非负有限数取整；其余按空键） */
export function growthKeyOf(raw: unknown, empty: GrowthKey = 0): GrowthKey {
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
  return empty;
}

/**
 * 读取一个槽位的值：缺省回落 + 越界夹取
 *
 * - 缺键 / 非数：按回落规则取（见文件头「老档兼容」）；
 * - 在链上但链序越过进度：夹回进度（管理端把进度改小后的脏槽位，读时不炸但也不白拿）；
 * - 不在链上（配置把档位摘出链 / 脏值）：同样夹回进度。
 *
 * @param data 已解码的角色存档
 * @param kind 称号 / 战魂
 * @param slot 佩戴 / 生效
 * @param chain 该线的成长链键序列（链序合法域的依据）
 * @returns 槽位值（worn 可为 0 = 不佩戴；effective 恒 ≥1 —— 链首必然 ≥1）
 */
export function growthWearValue(
  data: Record<string, unknown>,
  kind: GrowthWearKind,
  slot: GrowthWearSlot,
  chain: GrowthChain,
  /** 链外但已获得的档（#1957：贵族自动获得的称号），同样允许写入两个槽位 */
  bonusKeys: GrowthChain = [],
): GrowthKey {
  const progress = growthProgressOf(data, kind);
  const raw = data[GROWTH_WEAR_FIELD[kind][slot]];
  const rawKey: GrowthKey = growthKeyOf(raw, blankKeyOf(kind));
  // 进度为空 = 这一阶都没获得 → 两个槽位都必须是 0（effective=0 只在「进度清零」时出现：
  // 属性侧 attributesOf(0) 查不到行被跳过，等于「没有加成」—— 这是唯一合法的 0 生效形态）
  // 例外（#1957）：贵族自动获得的档链外但已获得，显式写进槽位的值原样放行
  if (isBlankGrowthKey(progress)) {
    return !isBlankGrowthKey(rawKey) && bonusKeys.includes(rawKey) ? rawKey : blankKeyOf(kind);
  }
  let value: GrowthKey;
  if (isBlankGrowthKey(rawKey)) {
    // 老档缺键回落：title 系回落进度；soul 的佩戴槽看旧外显勾选框，其余回落进度
    value =
      kind === "soul" && slot === "worn"
        ? data.soulShow === true
          ? progress
          : 0
        : progress;
  } else {
    value = rawKey;
  }
  // worn 允许 0（不佩戴）；0 在链上不存在，直接放行
  if (isBlankGrowthKey(value)) return slot === "worn" ? blankKeyOf(kind) : progress;
  // 贵族自动获得的档（#1957）：链外但已获得 —— 不参与链序比较，原样放行
  if (bonusKeys.includes(value)) return value;
  const rawIndex = growthChainIndexOf(chain, value);
  const progressIndex = growthChainIndexOf(chain, progress);
  // 进度不在链上（运营把玩家的称号切走了渠道）时没有可比的先后 —— 放行原值，
  // 让它维持「读什么是什么」，链外档位的属性包查不到时属性侧本来就会跳过
  if (rawIndex < 0 || progressIndex < 0) return value;
  return rawIndex <= progressIndex ? value : progress;
}

/**
 * 把 4 个槽位键按回落规则**写实**进存档（幂等；写档路径统一调用）
 *
 * 之后档里永远有这 4 个键：enforceServerAuthority 的新字段回填不再命中，
 * 帧与属性读取也不必各自做一遍「缺键回落」。
 *
 * @param data 已解码的角色存档（就地改写）
 * @param titleChain 称号成长链的键序列（`titles.listUpgrade().map(r => r.id)`）
 * @param soulChain 战魂成长链的键序列（`souls.listAll().map(r => r.level)`，按阶升序）
 */
export function materializeGrowthWear(
  data: Record<string, unknown>,
  titleChain: GrowthChain,
  soulChain: GrowthChain,
  /** 称号线的链外已获得档（#1957：贵族自动获得）；可省略 = 没有贵族称号 */
  titleBonusKeys: GrowthChain = [],
  soulBonusKeys: GrowthChain = [],
): void {
  for (const kind of ["title", "soul"] as const) {
    const chain = kind === "title" ? titleChain : soulChain;
    const bonusKeys = kind === "title" ? titleBonusKeys : soulBonusKeys;
    for (const slot of ["worn", "effective"] as const) {
      data[GROWTH_WEAR_FIELD[kind][slot]] = growthWearValue(data, kind, slot, chain, bonusKeys);
    }
  }
}

/**
 * 校验一个佩戴请求的目标档（wearGrowth 的共用判据，纯函数便于单测）
 *
 * @returns null = 合法；字符串 = 拒绝原因（全中文，直接进 409/400 的消息）
 */
export function growthWearRejectReason(
  kind: GrowthWearKind,
  slot: GrowthWearSlot,
  level: GrowthKey,
  progress: GrowthKey,
  chain: GrowthChain,
  /** 链外但已获得的档（#1957：贵族自动获得的称号），两个槽位都合法 */
  bonusKeys: GrowthChain = [],
): string | null {
  if (slot === "effective" && (isBlankGrowthKey(level) || (typeof level === "number" && level < 0))) {
    return "属性生效档不能为空：请先选择一个已获得的档位";
  }
  if (slot === "worn" && typeof level === "number" && level < 0) {
    return "佩戴档位不合法";
  }
  if (level === 0 || level === "") return null; // worn 的「不佩戴」
  // 贵族自动获得的档（#1957）：链外但已获得 —— 只验存在性，不比链序
  if (bonusKeys.includes(level)) return null;
  const targetIndex = growthChainIndexOf(chain, level);
  if (targetIndex < 0) {
    return `该档位不在成长链上，无法${slot === "worn" ? "佩戴" : "生效"}`;
  }
  const progressIndex = growthChainIndexOf(chain, progress);
  if (progressIndex < 0) {
    return "当前进度不在成长链上，无法切换（请联系客服处理）";
  }
  if (targetIndex > progressIndex) {
    return `尚未获得该档位：当前进度在第 ${progressIndex + 1} 档`;
  }
  return null;
}

/**
 * 升级推进进度后，槽位是否**跟随**到新阶
 *
 * 语义：「从未手动切换过」的槽位跟着进度走（与现状体验一致 —— 升级称号头顶立刻变新的）；
 * 玩家手动切到别的档之后进度再涨，槽位留在手选值。判据是**数值相等**：
 * 槽位值 === 推进前的进度 → 跟随。materialize 先写实缺键，所以 undefined 不会走到这。
 */
export function growthWearFollowsUpgrade(wearValue: GrowthKey, previousProgress: GrowthKey): boolean {
  return wearValue === previousProgress;
}
