/**
 * 转生配置的**运行时投影**（#1781 / #2073）
 *
 * 一行 = 一转，存在 `rebirths` 表里；这里放的是进程内那份只读拷贝，由
 * `RuntimeConfigService.refreshAll()` 在启动时和每次管理端写操作之后重装。
 *
 * ===========================================================================
 * 为什么单独一个文件（而不是塞在 `runtime-config-cache.ts` 里）
 * ===========================================================================
 * 这个模块**自包含**（不 import 任何东西），所以 `tools/test-rebirth.ts` 能拿
 * `node --experimental-strip-types` 直接导入并把下面两条规则逐条钉死 ——
 * 这两条都属于「不会报错、只会悄悄算错」的那一类，只看代码很难发现：
 *
 * 1. **空表 = 没配**：不回落任何出厂门槛（#655 口径）。回落会让「运营把行删光」
 *    变成「偷偷按 60 / 120 继续生效」，玩家照样能转，而管理端一片空白。
 * 2. **不跳号**：`nextRebirthOf` 只认 `reborn + 1`。`times` 由服务端 `max+1` 分配，
 *    所以正常路径永远连号；但库被手改过 / 删过中间那一转之后，跳号会让
 *    「第 1 转没配、第 2 转配了」的号永远转不了 —— 宁可返回 null（= 到头了）。
 *
 * ===========================================================================
 * #2073：门槛改成**累计等级**，倍率整条下线
 * ===========================================================================
 * 现在 `level_need` 是**累计等级门槛**（当前等级 + 历次门槛和），不是「当前等级」：
 * 第 1 转要累计 60 级、第 2 转要累计 120 级……转生后当前等级回到 1，属性按累计等级
 * 取曲线值，所以不需要「转生倍率」—— 倍率收益已经体现在累计等级里。
 * 旧的 `attr_rate` 列与 `rebirthRateOf` 一并删除（#2073），配置里只剩门槛与展示名。
 */

/** 转生配置行（`rebirths` 表；运行时只留参与判定的三列） */
export interface RebirthSource {
  /** 第几转（1 起） */
  times: number;
  /** 这一转要求的**累计等级**（`level + 历次门槛和 >=` 达标；转生后当前等级回到 1） */
  level_need: number;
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
 * 排序 + 过滤都在这里做一次：读者（`nextRebirthOf`）不再各自兜底。
 * `times <= 0` 的行直接丢掉 —— 第 0 转 / 负数转没有语义。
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
      label: String(row.label ?? ""),
    }))
    .filter((row) => row.times > 0)
    .sort((a, b) => a.times - b.times);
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
