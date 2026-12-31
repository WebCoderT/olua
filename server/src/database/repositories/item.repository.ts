import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { ItemRow } from "../rows";
import { ITEM_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 物品列表查询条件 */
export interface ItemListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 */
  keyword?: string;
  /** 按物品大类筛（GOOD_TYPE 的枚举值，如 `material`） */
  type?: string;
  sort?: string;
  order?: string;
}

/**
 * 物品与材料数据访问（#255 / #2352）
 *
 * 启动 seed 仍用 `seedRow`（INSERT OR IGNORE 幂等，不覆盖运营改过的值）；
 * #2352 起管理端可新建 / 删除条目（与货币物品 / 礼包同一取向：只删配置行，不碰玩家存档）。
 */
@Injectable()
export class ItemRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 新建一行（调用方先查重；主键冲突由 SQLite 兜底） */
  insert(row: ItemRow): void {
    this.db.run(
      `INSERT INTO items
        (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, broadcast_on_gain, border_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.type, row.label, row.description, row.icon, row.level, row.sell_price, row.max_stack, row.bind_on_drop, row.broadcast_on_gain, row.border_key ?? "", row.updated_at],
    );
  }

  /** 删除一行（只删配置；背包 / 掉落里的旧 id 变认不出的道具，客户端安静跳过） */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM items WHERE id = ?", [id]);
  }

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: ItemRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO items
        (id, type, label, description, icon, level, sell_price, max_stack, bind_on_drop, broadcast_on_gain, border_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.type, row.label, row.description, row.icon, row.level, row.sell_price, row.max_stack, row.bind_on_drop, row.broadcast_on_gain, row.border_key ?? "", row.updated_at],
    );
  }

  /**
   * 老库补图标（#603 第十域）：只在 icon 还是空串时填，**不覆盖**运营改过的值
   * @returns 实际回填的行数（只用于启动日志）
   */
  backfillIcon(row: ItemRow): number {
    return this.db.execute("UPDATE items SET icon = ? WHERE id = ? AND icon = ''", [row.icon, row.id]).changes;
  }

  update(row: ItemRow): { changes: number } {
    return this.db.execute(
      `UPDATE items SET
         label = ?, description = ?, icon = ?, sell_price = ?, max_stack = ?, bind_on_drop = ?, broadcast_on_gain = ?, border_key = ?, updated_at = ?
       WHERE id = ?`,
      [row.label, row.description, row.icon, row.sell_price, row.max_stack, row.bind_on_drop, row.broadcast_on_gain, row.border_key ?? "", row.updated_at, row.id],
    );
  }

  findByKey(id: string): ItemRow | undefined {
    return this.db.get<ItemRow>("SELECT * FROM items WHERE id = ?", [id]);
  }

  /** 分页检索（默认按 id 升序 —— 物品 id 的字典序即分组习惯） */
  list(options: ItemListOptions): ItemRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<ItemRow>(
      `SELECT * FROM items ${clause}
       ORDER BY ${resolveSort(ITEM_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: ItemListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM items ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: ItemListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    if (options.type) {
      where.push("type = ?");
      params.push(options.type);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
