/**
 * 装备外观（边框 + 详情背景）的 key 口径与取值范围（**唯一书写处**）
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
 * ## 这里没有出厂值（#1604 / #1605）
 *
 * 装备规则 / 外观映射全部以**库里的数据**为唯一权威：服务端启动不补任何行，
 * 代码里也不留「15 个组合默认用哪些 key」「前后缀默认几档」这类副本，
 * `border-30135…` / `bg-16000…` 那组出厂映射常量也一并删了。空表就是「这半边还没配」——
 * 管理端从 0 档起步，人自己填，导出一份配置快照即为下一套环境的出厂。
 * 以前那套回落是为了让新库开箱有光效，代价是运营把清单 / 棋盘清空后重启又
 * 冒出 15 条看不懂的编号 —— 与「配置只由人导入导出」的方向冲突。
 */

/**
 * 前后缀档位的硬上限（#697）
 *
 * equipment_meta 的文案 / 倍率数组长度下限 1、上限 10（DTO 同口径）——
 * 档数决定变体行数（基础件 × 组合），10 档封顶是防手滑把变体行再翻几倍的护栏。
 */
export const EQUIPMENT_TIER_MAX = 10;

/** 单档掉落权重硬上限（管理端表单 / DTO / 服务端同一把尺子） */
export const EQUIPMENT_DROP_WEIGHT_MAX = 1000;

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
