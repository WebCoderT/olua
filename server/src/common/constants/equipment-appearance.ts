/**
 * 装备外观（边框 + 详情背景）的 key 口径、出厂值与取值范围（**唯一书写处**）
 *
 * ## 管的是什么
 *
 * 「**哪个前后缀组合用哪个边框 / 详情背景**」+「**哪件特殊装备单独用哪个**」。
 * 边框与背景的**素材本体**在客户端资源包里（`resources/effect/border/` 的图集、
 * `resources/effect/background/` 的图集），**资源清单**（哪些编号存在）是两端
 * 资源约定，留在客户端 `configs/border` / `configs/background`（那里有与磁盘文件
 * 一一对应的守卫）。服务端只存 key 字符串 —— 与音效「路径入库」同一取向：
 * 运营换个组合不用重打客户端包，只要新 key 指向的素材在资源包里。
 *
 * ## 出厂值为什么是常量（而不是配置快照里手写）
 *
 * 与音效 `AUDIO_DEFAULTS` 同一取向：15 组合的映射跟着客户端的能力走
 * （前缀 5 档 × 后缀 3 档），启动 seed 按 `INSERT OR IGNORE` 补行（幂等，
 * 运营改过的整份配置不会被重启盖回来）。配置快照里的那份是新库
 * 快照导出的同一份数据（管理端从库里导出）—— 两处同源，改默认值
 * **改这里**，再在管理端导出一次配置快照。
 */

/** 装备前缀档数（0~4：普通的 → 超神的；数值即 `EQUIPMENT_PREFIX` 枚举值，枚举在客户端）。**出厂值** —— 运营可在管理端增删档位（#697），运行时档数以 equipment_meta 文案长度为准 */
export const EQUIPMENT_PREFIX_MAX = 4;

/** 装备后缀档数（0~2：人级 / 天级 / 神级；数值即 `EQUIPMENT_SUFFIX` 枚举值）。**出厂值**，同上 */
export const EQUIPMENT_SUFFIX_MAX = 2;


/**
 * 前后缀档位的硬上限（#697）
 *
 * equipment_meta 的文案 / 倍率数组长度下限 1、上限 10（DTO 同口径）——
 * 档数决定变体行数（基础件 × 组合），10 档封顶是防手滑把变体行再翻几倍的护栏。
 */
export const EQUIPMENT_TIER_MAX = 10;

/**
 * 变体掉落权重（#1286）出厂值：前缀 5 档、后缀 3 档，逐档递减
 *
 * 组合权重 = 前缀权重 × 后缀权重（`rollVariantOfBase` 分别按两组权重独立抽档，
 * 联合概率与组合权重归一化后完全等价）。p0s0 = 100 × 100 = 10000，
 * p4s2 = 6 × 12 = 72（约 0.25%），与「越好的越难掉」的既有口径一致。
 *
 * 存量库补列时填的就是这两组值；运行时若库里解析为空 / 长度与档数不符，
 * 也回落到这里 —— 手滑清空权重不该让全服只掉光板。
 */
export const DEFAULT_PREFIX_DROP_WEIGHTS: number[] = [100, 50, 25, 12, 6];
export const DEFAULT_SUFFIX_DROP_WEIGHTS: number[] = [100, 40, 12];
/** 单档权重硬上限（管理端表单 / DTO / 服务端同一把尺子） */
export const EQUIPMENT_DROP_WEIGHT_MAX = 1000;

/**
 * 装备规则（`equipment_meta` 单行表）的出厂行（#1600）
 *
 * 与配置快照里那份同源。`DatabaseService.seedEquipmentMeta()` 在**缺 `id = 1`** 时按它
 * 补一行（`INSERT OR IGNORE`，运营改过的值不会被重启盖回来）。
 *
 * 为什么这组常量是必需的：这张表空了**不会报错**，只会表现为
 * 「读回 1 档空文案 + 保存静默无效」——
 * - 管理端「前后缀管理」页的保存按钮一直是灰的（空文案过不了 `tierProblem`）；
 * - 就算绕过页面校验，纯 `UPDATE ... WHERE id = 1` 影响 0 行，接口照样回 200；
 * - 档数还决定变体展开行数（基础件 × 前缀 × 后缀），空表等于全服只剩「普通·人级」。
 */
export const EQUIPMENT_META_DEFAULTS = {
  prefixRates: [1, 1.1, 1.2, 1.3, 1.4],
  suffixRates: [1, 2, 3],
  prefixLabels: ["普通的", "强化的", "精良的", "极品的", "超神的"],
  suffixLabels: ["人级", "天级", "神级"],
  prefixColors: ["#DDDDDD", "#6EE86E", "#4DA6FF", "#C77DFF", "#FFA640"],
  suffixColors: ["#B0B0B0", "#4DE3FF", "#FFD700"],
  prefixDropWeights: DEFAULT_PREFIX_DROP_WEIGHTS,
  suffixDropWeights: DEFAULT_SUFFIX_DROP_WEIGHTS,
};

/** 装备外观配置的取值范围（DTO 校验、服务端兜底、管理端表单提示共用） */
export const EQUIPMENT_APPEARANCE_LIMITS = {
  /** 边框 key 格式（= resources/effect/border 下的图集文件名，如 border-30123） */
  borderKeySource: "^border-\\d+$",
  /** 详情背景 key 格式（= resources/effect/background 下的图集文件名，如 bg-16000） */
  backgroundKeySource: "^bg-\\d+$",
  /** key 最大长度（border-30123 这种撑死了十几字符，200 是防手滑贴一整段文本） */
  keyMaxLength: 32,
  /** 特殊装备标识最大长度（物品 id 如 weapon_20_p4s2，或基础件 key 如 weapon_20） */
  equipmentIdMaxLength: 64,
  /** 特殊装备标识格式（物品 id 的字符集：字母数字下划线短横线） */
  equipmentIdSource: "^[A-Za-z0-9_\\-]+$",
  /** 自定义表的最大条数（特殊装备是少数，200 条远够用；防手滑贴一整份表） */
  customMax: 200,
  /** 边框 / 背景清单（#714 实体注册表）的最大条数（素材是有限的，100 远够用） */
  itemMax: 100,
  /** 清单条目别名（#718）的最大长度：编号记不住，别名给人看，32 字够起名了 */
  nameMaxLength: 32,
  /** 清单条目分组名（#718）的最大长度：按素材系列 / 品质系列归组过滤用 */
  groupMaxLength: 32,
} as const;

/** 一条「前缀 × 后缀 → 边框 / 背景 key」的出厂映射 */
export interface AppearanceAssignmentSeed {
  /** 装备前缀（0~4） */
  prefix: number;
  /** 装备后缀（0~2） */
  suffix: number;
  /** 边框 / 背景 key */
  key: string;
}

/** 一条「特殊装备 → 边框 / 背景 key」的出厂映射 */
export interface CustomAppearanceSeed {
  /** 物品 id（变体 id 或基础件 key） */
  equipment: string;
  /** 边框 / 背景 key */
  key: string;
}


/** 装备外观的整份出厂值 */
export interface EquipmentAppearanceSeed {
  /** 前后缀组合 → 边框（15 条，恰好全覆盖） */
  borders: AppearanceAssignmentSeed[];
  /** 前后缀组合 → 详情背景（15 条，恰好全覆盖） */
  backgrounds: AppearanceAssignmentSeed[];
  /** 特殊装备 → 边框（出厂为空，留给运营） */
  customBorders: CustomAppearanceSeed[];
  /** 特殊装备 → 详情背景（出厂为空，留给运营） */
  customBackgrounds: CustomAppearanceSeed[];
}

/**
 * 出厂映射（按档数展开，#697 起参数化）
 *
 * 沿用客户端 2026-11 之前的口径：**先按后缀分档、档内按前缀递增**，依次取边框
 * （border-30135 起，#1322：起始家族 91×104 厚框 30123~30134 已整体下线）与背景
 * （bg-16000 起）—— 后缀越强整体越靠后，档内前缀越强越靠后。
 *
 * 档数扩到出厂值之外时公式照样外推（编号顺延）——新编号多半在资源包里没有图集
 * （客户端按 key 拼路径、不会因为「不认识」而丢弃条目，只是加载失败不显示），
 * 运营在「装备外观」页把真实素材 key 填上即可。
 */
export function buildAppearanceDefaults(prefixCount: number, suffixCount: number): EquipmentAppearanceSeed {
  const borders: AppearanceAssignmentSeed[] = [];
  const backgrounds: AppearanceAssignmentSeed[] = [];
  for (let suffix = 0; suffix < suffixCount; suffix++) {
    for (let prefix = 0; prefix < prefixCount; prefix++) {
      const slot = suffix * prefixCount + prefix;
      borders.push({ prefix, suffix, key: `border-${30135 + slot}` });
      backgrounds.push({ prefix, suffix, key: `bg-${16000 + slot}` });
    }
  }
  return { borders, backgrounds, customBorders: [], customBackgrounds: [] };
}

/** 出厂值（模块加载时算一次；档数可在管理端扩，扩出来的组合按上面的公式回落） */
export const EQUIPMENT_APPEARANCE_DEFAULTS: EquipmentAppearanceSeed = buildAppearanceDefaults(
  EQUIPMENT_PREFIX_MAX + 1,
  EQUIPMENT_SUFFIX_MAX + 1,
);

/** 校验并归一化一个边框 / 背景 key，返回**人话**错误（null = 合法） */
export function appearanceKeyProblem(rawKey: string, kind: "border" | "background"): string | null {
  const key = rawKey.trim();
  const source = kind === "border" ? EQUIPMENT_APPEARANCE_LIMITS.borderKeySource : EQUIPMENT_APPEARANCE_LIMITS.backgroundKeySource;
  if (!new RegExp(source).test(key)) {
    return kind === "border"
      ? `边框 key 要形如 border-30123（resources/effect/border 下的图集文件名），拿到「${rawKey}」`
      : `背景 key 要形如 bg-16000（resources/effect/background 下的图集文件名），拿到「${rawKey}」`;
  }
  return null;
}

/**
 * 归一化一个清单条目的文字属性（#718 的别名 / 分组，同一口径）
 *
 * trim 后空串 = 没填 = undefined（落库不存空串，读出来字段干净）；超长返回 null（调用方报 400）。
 */
export function normalizeAppearanceLabel(value: unknown, maxLength: number): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLength ? null : trimmed;
}

/**
 * 单条数据显示效果（#700）：以素材**第一帧**为基准的微调
 *
 * - 边框基准 = contain 缩进 56×56 外框、中心对齐物品图标中心；`x` / `y` 是相对图标中心的
 *   偏移（y 向上，与引擎同口径）、`scale` 乘在适配后的尺寸上；
 * - 背景基准 = 详情弹窗面板（铺满面板）；`x` / `y` 相对面板中心、`scale` 乘面板尺寸。
 *
 * 缺省 `{ x: 0, y: 0, scale: 1 }` 与「没有 effect 字段」完全等价 —— 旧数据不用迁移。
 */
export interface AppearanceEffect {
  /** 水平偏移（像素，右为正） */
  x: number;
  /** 垂直偏移（像素，上为正） */
  y: number;
  /** 尺寸倍率（1 = 客户端默认适配结果） */
  scale: number;
}


/** 显示效果的取值范围（防手滑：偏移拖出两千像素没有意义，缩放 10 倍早就糊满屏了） */
export const APPEARANCE_EFFECT_LIMITS = {
  /** 偏移绝对值上限（像素） */
  offsetMax: 2000,
  /** 缩放下限 */
  scaleMin: 0.1,
  /** 缩放上限 */
  scaleMax: 10,
} as const;

/** 校验并归一化一个显示效果，返回「归一化结果 + 人话错误」（null = 合法） */
export function appearanceEffectProblem(effect: unknown): string | null {
  if (!effect || typeof effect !== "object") return "显示效果要是一个对象（{ x, y, scale }）";
  const source = effect as Record<string, unknown>;
  const x = Number(source.x);
  const y = Number(source.y);
  const scale = Number(source.scale);
  const bound = APPEARANCE_EFFECT_LIMITS.offsetMax;
  if (!Number.isFinite(x) || Math.abs(x) > bound) return `水平偏移 x 要是 −${bound} ~ ${bound} 的数字，拿到「${String(source.x)}」`;
  if (!Number.isFinite(y) || Math.abs(y) > bound) return `垂直偏移 y 要是 −${bound} ~ ${bound} 的数字，拿到「${String(source.y)}」`;
  if (!Number.isFinite(scale) || scale < APPEARANCE_EFFECT_LIMITS.scaleMin || scale > APPEARANCE_EFFECT_LIMITS.scaleMax) {
    return `尺寸倍率 scale 要是 ${APPEARANCE_EFFECT_LIMITS.scaleMin} ~ ${APPEARANCE_EFFECT_LIMITS.scaleMax} 的数字，拿到「${String(source.scale)}」`;
  }
  return null;
}

/** 归一化一个显示效果（已校验合法的前提下调用；数值保留两位小数防浮点尾巴） */
export function normalizeAppearanceEffect(effect: unknown): AppearanceEffect {
  const source = effect as Record<string, unknown>;
  const round2 = (value: number): number => Math.round(value * 100) / 100;
  return { x: round2(Number(source.x)), y: round2(Number(source.y)), scale: round2(Number(source.scale)) };
}

/** 读取一条数据里的 effect：字段缺失 / 形状不对返回 null（调用方回落缺省值），合法则归一化 */
export function effectiveAppearanceEffect(raw: unknown): AppearanceEffect | null {
  if (raw === undefined || raw === null) return null;
  return appearanceEffectProblem(raw) === null ? normalizeAppearanceEffect(raw) : null;
}
