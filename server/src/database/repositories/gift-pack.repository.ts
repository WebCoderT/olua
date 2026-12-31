import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { GiftPackRow } from "../rows";
import { GIFT_PACK_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 礼包列表查询条件 */
export interface GiftPackListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 礼包数据访问（#2170）
 *
 * 一行 = 一个礼包，id 就是背包物品 id；`items` 列存「物品 id × 数量」JSON。
 * 可增删改（面值/内容由运营在「礼包管理」页自己配），删行不碰玩家存档 ——
 * 背包里还留着已删 id 的格子只是认不出的道具，用不了也不报错。
 */
@Injectable()
export class GiftPackRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: string): GiftPackRow | undefined {
    return this.db.get<GiftPackRow>("SELECT * FROM gift_packs WHERE id = ?", [id]);
  }

  /** 全部行（配置快照 / 客户端物品索引用） */
  listAll(): GiftPackRow[] {
    return this.db.all<GiftPackRow>("SELECT * FROM gift_packs ORDER BY rowid ASC");
  }

  list(options: GiftPackListOptions): GiftPackRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<GiftPackRow>(
      `SELECT * FROM gift_packs ${clause}
       ORDER BY ${resolveSort(GIFT_PACK_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: GiftPackListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM gift_packs ${clause}`, params);
  }

  insert(row: GiftPackRow): void {
    this.db.run(
      `INSERT INTO gift_packs
         (id, label, description, icon, items, mode, random_count, border_key, border_effect,
          max_stack, sell_price, bind_on_drop, broadcast_on_gain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.description,
        row.icon,
        row.items,
        row.mode,
        row.random_count,
        row.border_key,
        row.border_effect,
        row.max_stack,
        row.sell_price,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
      ],
    );
  }

  update(row: GiftPackRow): { changes: number } {
    return this.db.execute(
      `UPDATE gift_packs SET
         label = ?, description = ?, icon = ?, items = ?, mode = ?, random_count = ?,
         border_key = ?, border_effect = ?, max_stack = ?,
         sell_price = ?, bind_on_drop = ?, broadcast_on_gain = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.description,
        row.icon,
        row.items,
        row.mode,
        row.random_count,
        row.border_key,
        row.border_effect,
        row.max_stack,
        row.sell_price,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
        row.id,
      ],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM gift_packs WHERE id = ?", [id]);
  }

  private where(options: GiftPackListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
