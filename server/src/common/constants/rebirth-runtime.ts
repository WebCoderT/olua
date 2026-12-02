/**
 * 转生配置的**运行时投影**（#1781）
 *
 * 一行 = 一转，存在 `rebirths` 表里；这里放的是进程内那份只读拷贝，由
 * `RuntimeConfigService.refreshAll()` 在启动时和每次管理端写操作之后重装。
 *
 * ===========================================================================
 * 为什么单独一个文件（而不是塞在 `runtime-config-cache.ts` 里）
 * ===========================================================================
 * 这个模块**自包含**（不 import 任何东西），所以 `tools/test-rebirth.ts` 能拿
 * `node --experimental-strip-types` 直接导入并把下面三条规则逐条钉死 ——
 * 这三条都属于「不会报错、只会悄悄算错」的那一类，只看代码很难发现：
 *
 * 1. **空表 = 没配**：不回落任何出厂门槛（#655 口径）。回落会让「运营把行删光」
 *    变成「偷偷按 1000 / 2000 继续生效」，玩家照样能转，而管理端一片空白。
 * 2. **倍率回落到更早一档**，不是回到 1：查 `times <= N` 的最后一条。某档配置被删掉
 *    （或玩家转生次数超出了当前配置）时，倍率凭空消失会让战力瞬间掉一半，
 *    比「停在上一档」难解释得多。
 * 3. **不跳号**：`nextRebirthOf` 只认 `reborn + 1`。`times` 由服务端 `max+1` 分配，
 *    所以正常路径永远连号；但库被手改过 / 删过中间那一转之后，跳号会让
 *    「第 1 转没配、第 2 转配了」的号永远转不了 —— 宁可返回 null（= 到头了）。
 */

/** 转生配置行（`rebirths` 表；运行时只留参与判定的四列） */
export interface RebirthSource {
  /** 第几转（1 起） */
  times: number;
  /** 这一转要求的最低等级（`>=` 达标；转生后等级扣掉这么多） */
  level_need: number;
  /** 转生次数达到这一行之后的属性倍率（只乘等级曲线那一份） */
  attr_rate: number;
  /** 展示名（客户端弹窗标题） */
  label: string;
}

/** 按第几转升序的配置；null = 空表（没配 → 不能转生） */
let rebirthRows: RebirthSource[] | null = null;

/** 脏列读数：非数值一律按 0（`Number(null)` / `Number("")` 都是 0，正是想要的「没配」） */
function numberOf(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * 装进转生配置
 *
 * 排序 + 过滤都在这里做一次：读者（`rebirthRateOf` / `nextRebirthOf`）不再各自兜底。
 * `times <= 0` 的行直接丢掉 —— 第 0 转 / 负数转没有语义，留着只会让倍率查表错位。
 */
export function applyRebirthOverrides(rows: RebirthSource[]): void {
  if (!rows.length) {
    rebirthRows = null;
    return;
  }
  rebirthRows = rows
    .map((row) => ({
      times: Math.floor(numberOf(row.times)),
      level_need: Math.floor(numberOf(row.level_need)),
      attr_rate: numberOf(row.attr_rate),
      label: String(row.label ?? ""),
    }))
    .filter((row) => row.times > 0)
    .sort((a, b) => a.times - b.times);
}

/**
 * 转生 N 次后的属性倍率
 *
 * - `N = 0`（没转过）→ 1，不读配置；
 * - 查 `times <= N` 的最后一条；`attr_rate <= 0` 的行跳过（0 倍 = 属性清零，不是「没配」）。
 */
export function rebirthRateOf(reborn: number | undefined): number {
  const times = Math.floor(numberOf(reborn));
  if (!rebirthRows || times <= 0) return 1;
  let rate = 1;
  for (const row of rebirthRows) {
    if (row.times > times) break;
    if (row.attr_rate > 0) rate = row.attr_rate;
  }
  return rate;
}

/**
 * 下一转的配置（`times = reborn + 1`）
 *
 * 返回 null 就是「到头了 / 没配」（门槛不够由调用方另行判定，不走这里）。
 */
export function nextRebirthOf(reborn: number | undefined): RebirthSource | null {
  const next = Math.floor(numberOf(reborn)) + 1;
  return rebirthRows?.find((row) => row.times === next) ?? null;
}

/** 配了几转（装载日志 / 空表 warn 用） */
export function rebirthCount(): number {
  return rebirthRows?.length ?? 0;
}
