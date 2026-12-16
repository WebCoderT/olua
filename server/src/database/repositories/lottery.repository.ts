import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { LotteryDailyRow, LotteryItemRow, LotteryPoolRow } from "../rows";
import { LOTTERY_POOL_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 奖池列表查询条件 */
export interface LotteryPoolListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 抽奖数据访问（#1818）
 *
 * 奖池与奖池物品是**运营内容**（可增删行、不 seed，#1798 同口径）；
 * 限抽计数是**运行时表**（不进配置快照，#846 mall_sales 同构）。
 *
 * 抽奖裁决（roll / 扣费 / 发放）**不在这里**：那在 `RolesService.drawLottery`，
 * 每次现读库 —— 运营刚改的消耗 / 权重 / 限抽，玩家下一抽就按新值算。
 */
@Injectable()
export class LotteryRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 事务（限抽占位与扣费落库要同生同死，见 RolesService.drawLottery） */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn);
  }

  findByKey(id: number): LotteryPoolRow | undefined {
    return this.db.get<LotteryPoolRow>("SELECT * FROM lottery_pools WHERE id = ?", [id]);
  }

  /** 全部池（配置快照 / 分类用；顺序 = sort_order → id） */
  listAll(): LotteryPoolRow[] {
    return this.db.all<LotteryPoolRow>("SELECT * FROM lottery_pools ORDER BY sort_order ASC, id ASC");
  }

  /** 当前启用池数（#2161：上限校验 + 管理端「已启用 X / 5」展示，实时读库） */
  countEnabled(): number {
    return this.db.count("SELECT COUNT(1) AS total FROM lottery_pools WHERE enabled = 1");
  }

  /** 新池子的 id：`max(id)+1`，删后不复用（#1727 称号同口径）；空表从 1 起 */
  maxId(): number {
    const row = this.db.get<{ value: number | null }>("SELECT MAX(id) AS value FROM lottery_pools");
    return Number(row?.value ?? 0) + 1;
  }

  list(options: LotteryPoolListOptions): LotteryPoolRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<LotteryPoolRow>(
      `SELECT * FROM lottery_pools ${clause}
       ORDER BY ${resolveSort(LOTTERY_POOL_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: LotteryPoolListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM lottery_pools ${clause}`, params);
  }

  insert(row: LotteryPoolRow): void {
    this.db.run(
      `INSERT INTO lottery_pools
         (id, name, cost_bind_gold, daily_limit, enabled, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.name, row.cost_bind_gold, row.daily_limit, row.enabled, row.sort_order, row.updated_at],
    );
  }

  update(row: LotteryPoolRow): { changes: number } {
    return this.db.execute(
      `UPDATE lottery_pools SET
         name = ?, cost_bind_gold = ?, daily_limit = ?, enabled = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`,
      [row.name, row.cost_bind_gold, row.daily_limit, row.enabled, row.sort_order, row.updated_at, row.id],
    );
  }

  remove(id: number): { changes: number } {
    return this.db.execute("DELETE FROM lottery_pools WHERE id = ?", [id]);
  }

  // —— 奖池物品 ——

  /**
   * 池内物品（管理端详情 / 玩家侧展示顺序都读它）
   *
   * 顺序 = 运营在管理端拖出来的 `sort_order`（#2051）；**存量行 `sort_order` 全是 0**，
   * 于是回落 `weight DESC, good_id` —— 与 #2051 之前的展示顺序逐行一致，
   * 不给老池子造成一次无意义的洗牌。运营保存过一次清单后序号互不相同，顺序完全由配置决定。
   */
  listItems(poolId: number): LotteryItemRow[] {
    return this.db.all<LotteryItemRow>(
      "SELECT * FROM lottery_items WHERE pool_id = ? ORDER BY sort_order ASC, weight DESC, good_id ASC",
      [poolId],
    );
  }

  /** 玩家侧：启用池的物品（顺序与 `listItems` 同一把尺子，客户端照数组顺序摆格子） */
  listItemsOfPools(poolIds: number[]): LotteryItemRow[] {
    if (poolIds.length === 0) return [];
    const marks = poolIds.map(() => "?").join(", ");
    return this.db.all<LotteryItemRow>(
      `SELECT * FROM lottery_items WHERE pool_id IN (${marks}) ORDER BY pool_id ASC, sort_order ASC, weight DESC, good_id ASC`,
      poolIds,
    );
  }

  /**
   * 奖池物品整份替换：一条 DELETE + 逐行 INSERT，调用方保证行已校验合法。
   * 清单允许为空（保存一个空池 = 暂时下架全部奖品，玩家侧不再下发这个池）。
   *
   * `sort_order` 取**数组下标**（#2051）：请求体的顺序就是展示顺序，不给运营一个「和行序无关」
   * 的排序字段 —— 两个来源迟早对不上。`isGrand` 缺省 0。
   */
  replaceItems(poolId: number, items: ReadonlyArray<{ goodId: string; weight: number; count: number; isGrand?: boolean }>): void {
    this.db.run("DELETE FROM lottery_items WHERE pool_id = ?", [poolId]);
    items.forEach((item, index) => {
      this.db.run(
        "INSERT INTO lottery_items (pool_id, good_id, weight, count, sort_order, is_grand) VALUES (?, ?, ?, ?, ?, ?)",
        [poolId, item.goodId, item.weight, item.count, index, item.isGrand ? 1 : 0],
      );
    });
  }

  countItems(poolId: number): number {
    return this.db.count("SELECT COUNT(1) AS total FROM lottery_items WHERE pool_id = ?", [poolId]);
  }

  countItemsByPool(poolIds: number[]): Map<number, number> {
    const map = new Map<number, number>();
    if (poolIds.length === 0) return map;
    const marks = poolIds.map(() => "?").join(", ");
    const rows = this.db.all<{ pool_id: number; total: number }>(
      `SELECT pool_id, COUNT(1) AS total FROM lottery_items WHERE pool_id IN (${marks}) GROUP BY pool_id`,
      poolIds,
    );
    for (const row of rows) map.set(row.pool_id, row.total);
    return map;
  }

  // —— 限抽计数（运行时） ——

  /** 某角色某池子今天已抽次数（没有行 = 0 次） */
  dailyCountOf(roleId: string, poolId: number, day: number): number {
    const row = this.db.get<LotteryDailyRow>(
      "SELECT * FROM lottery_daily WHERE role_id = ? AND pool_id = ? AND day = ?",
      [roleId, poolId, day],
    );
    return Math.max(0, Math.floor(Number(row?.count ?? 0)));
  }

  /**
   * 限抽占位：条件自增，**`changes > 0` 才算占到了**（并发下不会抽超）。
   *
   * `limit = 0` 表示不限抽 —— 直接 INSERT OR IGNORE + 自增，永远成功。
   * 新行（今天第一次抽）用 `INSERT … ON CONFLICT` 兜住并发首抽。
   */
  incrementDaily(roleId: string, poolId: number, day: number, count: number, limit: number): boolean {
    if (limit <= 0) {
      this.db.run(
        `INSERT INTO lottery_daily (role_id, pool_id, day, count, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (role_id, pool_id, day) DO UPDATE SET
           count = count + excluded.count, updated_at = excluded.updated_at`,
        [roleId, poolId, day, count, Date.now()],
      );
      return true;
    }
    // 今天第一次抽：先看有没有行，超限直接拒（**不落行** —— 失败的请求不能在计数表里留下痕迹）
    const existing = this.db.get<LotteryDailyRow>(
      "SELECT count FROM lottery_daily WHERE role_id = ? AND pool_id = ? AND day = ?",
      [roleId, poolId, day],
    );
    if (!existing) {
      if (count > limit) return false;
      // 并发首抽只有一条能插进去；输的那条落到下面的 UPDATE 路径按限值判
      const inserted = this.db.execute(
        `INSERT INTO lottery_daily (role_id, pool_id, day, count, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (role_id, pool_id, day) DO NOTHING`,
        [roleId, poolId, day, count, Date.now()],
      );
      if (inserted.changes > 0) return true;
    }
    // 已有行：条件自增（当前值 + count ≤ limit 才改得到）
    const updated = this.db.execute(
      `UPDATE lottery_daily SET count = count + ?, updated_at = ?
       WHERE role_id = ? AND pool_id = ? AND day = ? AND count + ? <= ?`,
      [count, Date.now(), roleId, poolId, day, count, limit],
    );
    return updated.changes > 0;
  }

  private where(options: LotteryPoolListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(CAST(id AS TEXT) LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
