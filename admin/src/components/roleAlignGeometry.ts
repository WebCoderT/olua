/**
 * 裸模（`role:1` 男 / `role:2` 女）的对齐几何：把「库里已保存的」与「客户端出厂值」合成一条
 *
 * ## 为什么单独一个纯函数文件
 *
 * `tools/test-*.ts` 用 `node --experimental-strip-types` 直跑，本文件必须**零 import**
 * （不碰 React / axios / JSON），与 `effectFrameGeometry.ts` 同一取舍。
 *
 * ## 语义（与客户端逐项对齐）
 *
 * - `positions[direction]` = **画布中心**相对角色脚底的偏移 —— 客户端 `RoleAppearance.applyOutTransform`
 *   把外观节点 `setPosition(offset.x, offset.y)`，而角色节点锚点是 (0.5, 0)（脚底），
 *   Sprite 锚点是画布中心；下标顺序同 `configs/animation.directions`；
 * - `outScale` 是整个外观节点的缩放（`node.setScale(scale, scale)`）；
 * - 库里**没有** `role:<性别>` 这行 = 没调过，用客户端出厂值（`role.ts` 的 `roleDefaultCloths`）。
 *
 * ## 为什么不能直接在管理端抄一份坐标
 *
 * 抄一份的后果不是「差一点」：#1656 的工作台抄了 `role.ts` 的出厂值，而库里 `role:1` 已被
 * 对齐工作台调成 x=16（出厂是 1 / -0.5 / -1.5…），横向差 15px 以上 —— 运营对着偏了的裸模
 * 把特效拖到位，进游戏整体错位，而且画面上看不出谁错了。参考物必须与游戏同源。
 */
export type RoleAlignPoint = readonly [number, number];

/** 方向数（与 `client/assets/configs/animation.directions`、服务端 `EQUIP_ALIGN_DIRECTIONS` 同） */
export const ROLE_ALIGN_DIRECTIONS = 8;

export interface RoleAlignGeometry {
  /** 8 个方向的画布中心偏移（游戏单位，y 向上为正） */
  positions: RoleAlignPoint[];
  /** 外观缩放 */
  outScale: number;
  /** true = 用的是库里保存的值；false = 出厂值（没调过 / 还没读到） */
  adjusted: boolean;
}

/** `equip_aligns` 一行里本模块要的字段（只取这两个，不把接口类型拖进来） */
export interface RoleAlignSource {
  outPositions?: readonly { x?: unknown; y?: unknown }[] | null;
  outScale?: unknown;
}

function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  // -0 归零：`Object.is(-0, 0)` 为 false，留着会让断言红在一个看不见的符号上（#1656 服务端同款）
  return rounded === 0 ? 0 : rounded;
}

function toPoint(value: unknown): RoleAlignPoint | null {
  if (!value || typeof value !== "object") return null;
  const point = value as { x?: unknown; y?: unknown };
  const x = Number(point.x);
  const y = Number(point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return [round2(x), round2(y)];
}

/**
 * 补齐成定长 8 项：缺项 / 坏点逐项回退出厂值
 *
 * 不整份丢弃的理由：手工改过库、或旧数据只有 4 个方向时，整份丢弃会让 8 个方向一起回到
 * 出厂值，看起来像「保存没生效」；逐项回退只坏一个方向，且能一眼看出是哪个方向。
 */
export function normalizeRoleAlignPositions(
  raw: readonly unknown[] | null | undefined,
  fallback: readonly RoleAlignPoint[],
): RoleAlignPoint[] {
  const positions: RoleAlignPoint[] = [];
  for (let index = 0; index < ROLE_ALIGN_DIRECTIONS; index += 1) {
    positions.push(toPoint(raw?.[index]) ?? fallback[index] ?? [0, 0]);
  }
  return positions;
}

/** 库里的一行 → 几何；没有这一行（= 没调过）就用出厂值 */
export function pickRoleAlign(
  source: RoleAlignSource | null | undefined,
  fallback: readonly RoleAlignPoint[],
): RoleAlignGeometry {
  if (!source) {
    return { positions: normalizeRoleAlignPositions(null, fallback), outScale: 1, adjusted: false };
  }
  const scale = Number(source.outScale);
  return {
    positions: normalizeRoleAlignPositions(source.outPositions, fallback),
    outScale: Number.isFinite(scale) && scale > 0 ? round2(scale) : 1,
    adjusted: true,
  };
}
