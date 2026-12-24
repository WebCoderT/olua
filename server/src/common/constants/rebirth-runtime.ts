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
 *
 * ===========================================================================
 * 转生费用与所需道具（后台可视化配置）
 * ===========================================================================
 * - `bind_gold_cost`：这一转独立收取的**绑定元宝**费用（角色账本，不占背包格），
 *   0 = 不收。绑定元宝不再出现在道具清单里。
 * - `costs`：转生所需道具清单 `RebirthCost[]`，只收后台「物品配置」（`items` 表）
 *   里真实存在的 `item` 道具；货币道具与客户端全量字典里的其他物品都不参与。
 *
 * 空数组 + 费用 0 = 这一转不额外消耗任何东西（兼容存量配置），等级门槛照旧生效。
 * `parseRebirthCosts` / `parseBindGoldCost` 只做脏值收口（不 import 任何东西，保持本模块自包含）：
 * 写库时的存在性 / 重复 / 数量上限校验在 `GameConfigService.assertRebirthCosts` 里。
 */

/** 一条转生所需道具（类别已收敛为后台物品配置里的物品道具） */
export interface RebirthCost {
  /** 消耗类别：固定为 item（绑定元宝走 `bind_gold_cost`，货币道具不参与转生） */
  kind: "item";
  /** 道具 id（`items` 表里的一行） */
  id: string;
  /** 所需数量（正整数） */
  count: number;
}

/** 转生配置行（`rebirths` 表；运行时只留参与判定的列） */
export interface RebirthSource {
  /** 第几转（1 起） */
  times: number;
  /** 这一转要求的**累计等级**（`level + 历次门槛和 >=` 达标；转生后当前等级回到 1） */
  level_need: number;
  /** 展示名（客户端弹窗标题） */
  label: string;
  /** 这一转独立收取的绑定元宝费用（角色账本；0 = 不收） */
  bind_gold_cost: number;
  /** 这一转要消耗的道具清单（已解析收口） */
  costs: RebirthCost[];
}

/** 装载入参：`costs` 允许是库里的 JSON 文本或脏值，`bind_gold_cost` 允许脏值 */
export type RebirthSourceInput = Omit<RebirthSource, "costs" | "bind_gold_cost"> & {
  costs?: unknown;
  bind_gold_cost?: unknown;
};

/** 按第几转升序的配置；null = 空表（没配 → 不能转生） */
let rebirthRows: RebirthSource[] | null = null;

/** 脏列读数：非数值一律按 0（`Number(null)` / `Number("")` 都是 0，正是想要的「没配」） */
function numberOf(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * 把 `rebirths.costs` 收口成干净的消耗清单
 *
 * 只保留 `kind === "item"`、非空 id、正整数数量；同 id 只留第一条（配置写入时已禁重复，
 * 这里去重是防库被手改后翻倍扣费）。历史 `bindGold` / `money` 项已在迁移阶段处理，
 * 运行时不认。空串 / 坏 JSON / 非法值一律当「没配」，不抛异常 ——
 * 配置坏一行不该让整个转生系统起不来。
 */
export function parseRebirthCosts(raw: unknown): RebirthCost[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: RebirthCost[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as { kind?: unknown; id?: unknown; count?: unknown };
    if (row.kind !== "item") continue;
    const id = String(row.id ?? "").trim();
    if (!id || id.length > 64) continue;
    const count = Math.floor(numberOf(row.count));
    if (count < 1) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ kind: "item", id, count });
  }
  return out;
}

/** 绑定元宝费用收口：非数值 / 负数一律按 0（= 不收） */
export function parseBindGoldCost(raw: unknown): number {
  const value = Math.floor(numberOf(raw));
  return value > 0 ? value : 0;
}

/**
 * 装进转生配置
 *
 * 排序 + 过滤都在这里做一次：读者（`nextRebirthOf`）不再各自兜底。
 * `times <= 0` 的行直接丢掉 —— 第 0 转 / 负数转没有语义。
 */
export function applyRebirthOverrides(rows: RebirthSourceInput[]): void {
  if (!rows.length) {
    rebirthRows = null;
    return;
  }
  rebirthRows = rows
    .map((row) => ({
      times: Math.floor(numberOf(row.times)),
      level_need: Math.floor(numberOf(row.level_need)),
      label: String(row.label ?? ""),
      bind_gold_cost: parseBindGoldCost(row.bind_gold_cost),
      costs: parseRebirthCosts(row.costs),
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
