import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { ActivityEntryRow } from "../rows";
import { ACTIVITY_ENTRY_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 活动列表查询条件 */
export interface ActivityEntryListOptions {
  page: number;
  size: number;
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 客户端活动入口数据访问（配置表 `activity_entries`）
 *
 * 一行 = 一个固定 key 的客户端活动入口。管理端只配名称 + 固定 key + 启停，
 * 客户端读开启中的活动列表决定按钮显隐；具体奖池由 `lottery_pools.activity_key` 关联。
 */
@Injectable()
export class ActivityRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 事务（改 key 时活动行与奖池引用要同生同死） */
  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn);
  }

  findByKey(key: string): ActivityEntryRow | undefined {
    return this.db.get<ActivityEntryRow>("SELECT * FROM activity_entries WHERE key = ?", [key]);
  }

  findById(id: string): ActivityEntryRow | undefined {
    return this.db.get<ActivityEntryRow>("SELECT * FROM activity_entries WHERE id = ?", [id]);
  }

  /** 开启中的活动（客户端读取；按展示顺序 → id） */
  listEnabled(): ActivityEntryRow[] {
    return this.db.all<ActivityEntryRow>(
      "SELECT * FROM activity_entries WHERE enabled = 1 ORDER BY sort_order ASC, id ASC",
    );
  }

  listAll(): ActivityEntryRow[] {
    return this.db.all<ActivityEntryRow>("SELECT * FROM activity_entries ORDER BY sort_order ASC, id ASC");
  }

  list(options: ActivityEntryListOptions): ActivityEntryRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<ActivityEntryRow>(
      `SELECT * FROM activity_entries ${clause}
       ORDER BY ${resolveSort(ACTIVITY_ENTRY_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: ActivityEntryListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM activity_entries ${clause}`, params);
  }

  /** 某 key 被多少奖池引用（删除前检查，避免奖池悬空） */
  countPoolsByKey(key: string): number {
    return this.db.count("SELECT COUNT(1) AS total FROM lottery_pools WHERE activity_key = ?", [key]);
  }

  insert(row: ActivityEntryRow): void {
    this.db.run(
      `INSERT INTO activity_entries (id, name, key, enabled, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, row.name, row.key, row.enabled, row.sort_order, row.updated_at],
    );
  }

  update(row: ActivityEntryRow): { changes: number } {
    return this.db.execute(
      `UPDATE activity_entries SET name = ?, key = ?, enabled = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      [row.name, row.key, row.enabled, row.sort_order, row.updated_at, row.id],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM activity_entries WHERE id = ?", [id]);
  }

  private where(options: ActivityEntryListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(CAST(id AS TEXT) LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR key LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
