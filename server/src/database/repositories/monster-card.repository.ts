import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { MonsterCardRow } from "../rows";
import { MONSTER_CARD_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 卡片定义列表查询条件（管理端分页） */
export interface MonsterCardListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 来源怪物 id */
  keyword?: string;
  /** 只看某一品质的卡 */
  quality?: number;
  sort?: string;
  order?: string;
}

/**
 * 怪物卡片定义数据访问（#2147）
 *
 * 完整的增删改：「有哪些卡、每张卡什么品质」是运营自己的事。卡片 id 一旦发出去
 * 就会被玩家的持有数据引用，所以 **id 不可改**（改 id 等于换一张卡）。
 * 删除卡片时由 service 层级联删除它的星级规则 —— 仓储只管 SQL，业务在 service。
 */
@Injectable()
export class MonsterCardRepository {
  constructor(private readonly db: DatabaseService) {}

  findById(id: string): MonsterCardRow | undefined {
    return this.db.get<MonsterCardRow>("SELECT * FROM monster_cards WHERE id = ?", [id]);
  }

  /** 全部行（配置快照用；顺序 id 升序） */
  listAll(): MonsterCardRow[] {
    return this.db.all<MonsterCardRow>("SELECT * FROM monster_cards ORDER BY rowid ASC");
  }

  /** 某一页（管理端列表） */
  list(options: MonsterCardListOptions): MonsterCardRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<MonsterCardRow>(
      `SELECT * FROM monster_cards ${clause}
       ORDER BY ${resolveSort(MONSTER_CARD_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: MonsterCardListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM monster_cards ${clause}`, params);
  }

  private where(options: MonsterCardListOptions): { clause: string; params: SqlParam[] } {
    const parts: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      parts.push("(id LIKE ? OR label LIKE ? OR monster_id LIKE ?)");
      const kw = `%${options.keyword}%`;
      params.push(kw, kw, kw);
    }
    if (Number.isInteger(options.quality)) {
      parts.push("quality = ?");
      params.push(options.quality!);
    }
    return { clause: parts.length ? `WHERE ${parts.join(" AND ")}` : "", params };
  }

  insert(row: MonsterCardRow): void {
    this.db.run(
      `INSERT INTO monster_cards (id, monster_id, label, icon, quality, max_star, attr_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.monster_id, row.label, row.icon, row.quality, row.max_star, row.attr_key, row.updated_at],
    );
  }

  update(row: MonsterCardRow): { changes: number } {
    return this.db.execute(
      `UPDATE monster_cards SET
         monster_id = ?, label = ?, icon = ?, quality = ?, max_star = ?, attr_key = ?, updated_at = ?
       WHERE id = ?`,
      [row.monster_id, row.label, row.icon, row.quality, row.max_star, row.attr_key, row.updated_at, row.id],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM monster_cards WHERE id = ?", [id]);
  }
}
