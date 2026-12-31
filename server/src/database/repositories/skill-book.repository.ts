import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { SkillBookRow } from "../rows";
import { SKILL_BOOK_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 技能书列表查询条件 */
export interface SkillBookListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 / 教会技能 id */
  keyword?: string;
  /** 职业限制筛选项；`4` = 只看全职业 */
  occupation?: string;
  sort?: string;
  order?: string;
}

/**
 * 技能书数据访问（#2164）
 *
 * 一行 = 一本书。运营可增删改；删除只删配置，玩家背包里遗留的格子会变成「认不出的道具」，
 * 与货币道具 / 升级卷轴同一口径（不吞、不崩、使用被拒）。
 */
@Injectable()
export class SkillBookRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: string): SkillBookRow | undefined {
    return this.db.get<SkillBookRow>("SELECT * FROM skill_books WHERE id = ?", [id]);
  }

  /** 配置快照用，按 id 升序 */
  listAll(): SkillBookRow[] {
    return this.db.all<SkillBookRow>("SELECT * FROM skill_books ORDER BY rowid ASC");
  }

  list(options: SkillBookListOptions): SkillBookRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<SkillBookRow>(
      `SELECT * FROM skill_books ${clause}
       ORDER BY ${resolveSort(SKILL_BOOK_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
   );
  }

  count(options: SkillBookListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM skill_books ${clause}`, params);
  }

  insert(row: SkillBookRow): void {
    this.db.run(
      `INSERT INTO skill_books
         (id, label, description, icon, skill_id, occupation, max_stack, sell_price, bind_on_drop, broadcast_on_gain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.description,
        row.icon,
        row.skill_id,
        row.occupation,
        row.max_stack,
        row.sell_price,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
      ],
    );
  }

  update(row: SkillBookRow): { changes: number } {
    return this.db.execute(
      `UPDATE skill_books SET
         label = ?, description = ?, icon = ?, skill_id = ?, occupation = ?, max_stack = ?,
         sell_price = ?, bind_on_drop = ?, broadcast_on_gain = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.description,
        row.icon,
        row.skill_id,
        row.occupation,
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
    return this.db.execute("DELETE FROM skill_books WHERE id = ?", [id]);
  }

  private where(options: SkillBookListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push(
        "(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR skill_id LIKE ? ESCAPE '\\')",
      );
      params.push(like, like, like, like);
    }
    if (options.occupation) {
      where.push("occupation = ?");
      params.push(options.occupation);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
