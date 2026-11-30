/**
 * 特效挂点（#1652）：技能「施法瞬间特效」与状态「身上持续特效」的偏移 / 缩放
 *
 * 客户端的两套特效原本只有**全局写死的挂点**（`configs/game-config.ts` 的
 * `skillEffect.selfOffset/targetOffset` 与 `statusEffect.offset`，全是 0 偏移、1 倍），
 * 于是「这个盾要罩在胸口还是脚下」「这个大特效要缩到几成」只能改代码。
 *
 * 现在这两层各有一份行配置（`skills` / `statuses` 的 `effect_offset_x/y` + `effect_scale`），
 * 管理端用「特效挂点工作台」拖拽 + 缩放调，客户端在**全局基准偏移之上叠加**行配置 ——
 * 存量行默认 0 / 1，行为与改动前逐像素一致，不需要迁移。
 *
 * 本文件自包含（不 import 任何东西）：`admin` 直引这里的限界做前端拦截，
 * `tools/test-*.ts` 也用 node 直跑引用它。
 */

/** 特效挂点：相对特效宿主（施法者 / 目标 / 角色脚底锚点）的偏移与等比缩放 */
export interface EffectPlacement {
  /** 水平偏移（像素，右为正） */
  x: number;
  /** 垂直偏移（像素，上为正，与引擎世界坐标同口径） */
  y: number;
  /** 等比缩放（1 = 客户端默认适配结果） */
  scale: number;
}

/**
 * 取值范围（防手滑：偏移拖出两千像素没有意义，缩放 10 倍早就糊满屏了）
 *
 * 与 `equipment-appearance` 的 `APPEARANCE_EFFECT_LIMITS` 同一档口径 —— 两个都是
 * 「管理端拖拽调特效」的场景，限界写岔会出现「外观能拖到 2000、技能只能拖到 1000」这种怪事。
 */
export const EFFECT_PLACEMENT_LIMITS = {
  /** 偏移绝对值上限（像素） */
  offsetMax: 2000,
  /** 缩放下限 */
  scaleMin: 0.1,
  /** 缩放上限 */
  scaleMax: 10,
} as const;

/** 归一化一个数值到两位小数（防浮点尾巴进库） */
export function roundEffectPlacement(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 校验一份特效挂点，返回人话错误（null = 合法）
 *
 * 三个字段都必须是有限数字且在范围内 —— 缺字段不是「用默认值」：调用方要么整份给，
 * 要么按「没改」处理（DTO 的部分更新语义），静默补 0 会把运营刚拖好的位置抹掉。
 */
export function effectPlacementProblem(source: unknown): string | null {
  if (!source || typeof source !== "object") return "特效挂点要是一个对象（{ x, y, scale }）";
  const raw = source as Record<string, unknown>;
  const bound = EFFECT_PLACEMENT_LIMITS.offsetMax;
  const x = Number(raw.x);
  const y = Number(raw.y);
  const scale = Number(raw.scale);
  if (!Number.isFinite(x) || Math.abs(x) > bound) {
    return `水平偏移 x 要是 −${bound} ~ ${bound} 的数字，拿到「${String(raw.x)}」`;
  }
  if (!Number.isFinite(y) || Math.abs(y) > bound) {
    return `垂直偏移 y 要是 −${bound} ~ ${bound} 的数字，拿到「${String(raw.y)}」`;
  }
  if (!Number.isFinite(scale) || scale < EFFECT_PLACEMENT_LIMITS.scaleMin || scale > EFFECT_PLACEMENT_LIMITS.scaleMax) {
    return `缩放 scale 要是 ${EFFECT_PLACEMENT_LIMITS.scaleMin} ~ ${EFFECT_PLACEMENT_LIMITS.scaleMax} 的数字，拿到「${String(raw.scale)}」`;
  }
  return null;
}

/** 归一化一份已校验合法的特效挂点（保留两位小数） */
export function normalizeEffectPlacement(source: unknown): EffectPlacement {
  const raw = source as Record<string, unknown>;
  return {
    x: roundEffectPlacement(Number(raw.x)),
    y: roundEffectPlacement(Number(raw.y)),
    scale: roundEffectPlacement(Number(raw.scale)),
  };
}
