/**
 * 转生（#1781）的**纯口径**：转了几次、累计门槛和、累计等级
 *
 * ===========================================================================
 * 为什么单独一个文件
 * ===========================================================================
 * 这套数有四个读者，口径必须一模一样：
 * - 属性汇总（`role-attributes`）：转 N 次 → 等级曲线那份 ×`attr_rate`；
 * - 结算（`combat-settlement`）：击杀经验的等级差按**累计等级**算；
 * - 门槛（进图 / 穿戴 / 商城 / 卷轴区间）：同样按累计等级；
 * - 启动迁移（`database.service`）：按存档回填 `roles.reborn` / `roles.reborn_offset` 两列。
 *
 * 四处各写一遍必然漂 —— 漂的表现是「面板显示转生了、经验按没转算」，没有任何报错。
 *
 * ## 存档形状
 * ```json
 * { "rebirths": [ { "times": 1, "levelNeed": 1000 }, { "times": 2, "levelNeed": 2000 } ] }
 * ```
 * **只增不改**：一条历史 = 当时真实扣掉的等级。运营后来把第 1 转门槛从 1000 改成 800，
 * 老玩家已经付掉的 1000 不会退回来 —— 累计等级按历史求和，不是按当前配置重算。
 * 倍率则相反，读**当前配置**（`rebirthRateOf`），因为它是一条「你现在享受几倍」的规则。
 *
 * ## 脏值口径
 * 与 `attrPointsOf` / `skillPointsOf` 同一取向：读不懂就当没有（0 次），不报错 ——
 * 报错会让这个角色彻底进不去游戏，而 0 次转生只是「回到没有转生的状态」，属性照常算得出来。
 */

/** 存档里的一条转生历史（`times` 只用于展示与核对，判定只认 `levelNeed`） */
export interface RebirthRecord {
  /** 第几转（1 起） */
  times: number;
  /** 这一转当时扣掉的等级（写进历史后不再变） */
  levelNeed: number;
}

/** 非负整数收口（NaN / 负数 / 字符串 / 小数一律折成 0 / 向下取整） */
function nonNegativeInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

/**
 * 存档 `rebirths` → 规整后的历史数组
 *
 * 只保留「门槛 > 0」的条目：0 级的转生等于白转，留在历史里只会让累计等级算错
 * （`times` 只做展示，缺了按序号补）。
 */
export function rebirthsOf(value: unknown): RebirthRecord[] {
  if (!Array.isArray(value)) return [];
  const out: RebirthRecord[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { times?: unknown; levelNeed?: unknown };
    const levelNeed = nonNegativeInt(row.levelNeed);
    if (levelNeed <= 0) continue;
    out.push({ times: nonNegativeInt(row.times) || out.length + 1, levelNeed });
  }
  return out;
}

/** 转生次数（= 历史条数；`roles.reborn` 列同值） */
export function rebornCountOf(value: unknown): number {
  return rebirthsOf(value).length;
}

/** 历次转生已付出的门槛之和（`roles.reborn_offset` 列同值） */
export function rebornLevelOffsetOf(value: unknown): number {
  return rebirthsOf(value).reduce((sum, row) => sum + row.levelNeed, 0);
}

/**
 * 累计等级 = 当前等级 + 历次门槛和
 *
 * 这是转生后所有「按等级判」的门槛的唯一输入：转生后当前等级掉到 10，但累计仍是 1010，
 * 所以原图进得去、原装备穿得上、原等级的怪照样给经验 —— 掉级只是数字表演。
 * 两侧都先收口成非负整数：列可能因旧库 / 手改是脏值。
 */
export function totalLevelOf(level: unknown, rebornOffset: unknown): number {
  return Math.max(1, nonNegativeInt(level) + nonNegativeInt(rebornOffset));
}
