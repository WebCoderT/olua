import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { SamsaraCostRow, SamsaraPathRow } from "../rows";
import { SAMSARA_PATH_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 六道列表查询条件 */
export interface SamsaraPathListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 六道轮回数据访问（#2148）
 *
 * 两张**配置表**：`samsara_paths` 一行一道、`samsara_costs` 一行一种晋升材料。
 * 全部 CRUD + 排序在事务里做完；玩家晋升（扣材料 / 改存档）本批不做，后续接同一份配置。
 */
@Injectable()
export class SamsaraRepository {
  constructor(private readonly db: DatabaseService) {}

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn);
  }

  findById(id: number): SamsaraPathRow | undefined {
    return this.db.get<SamsaraPathRow>("SELECT * FROM samsara_paths WHERE id = ?", [id]);
  }

  /** 快照 / 排序校验用：全量按晋升顺序 */
  listAll(): SamsaraPathRow[] {
    return this.db.all<SamsaraPathRow>("SELECT * FROM samsara_paths ORDER BY sort_order ASC, id ASC");
  }

  /** 新行的 id：max(id)+1，删后不复用 */
  maxId(): number {
    const row = this.db.get<{ value: number | null }>("SELECT MAX(id) AS value FROM samsara_paths");
    return Number(row?.value ?? 0) + 1;
  }

  /** 新行缺省排最后（空表从 0 起） */
  nextSortOrder(): number {
    const row = this.db.get<{ value: number | null }>("SELECT MAX(sort_order) AS value FROM samsara_paths");
    return Number(row?.value ?? -1) + 1;
  }

  list(options: SamsaraPathListOptions): SamsaraPathRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<SamsaraPathRow>(
      `SELECT * FROM samsara_paths ${clause}
       ORDER BY ${resolveSort(SAMSARA_PATH_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: SamsaraPathListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM samsara_paths ${clause}`, params);
  }

  insert(row: SamsaraPathRow): void {
    this.db.run(
      `INSERT INTO samsara_paths (id, label, sort_order, description, icon, bonuses, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.label, row.sort_order, row.description, row.icon, row.bonuses, row.updated_at],
    );
  }

  update(row: SamsaraPathRow): { changes: number } {
    return this.db.execute(
      `UPDATE samsara_paths SET label = ?, description = ?, icon = ?, bonuses = ?, updated_at = ? WHERE id = ?`,
      [row.label, row.description, row.icon, row.bonuses, row.updated_at, row.id],
    );
  }

  remove(id: number): { changes: number } {
    return this.db.execute("DELETE FROM samsara_paths WHERE id = ?", [id]);
  }

  // —— 晋升材料 ——

  listCosts(pathId: number): SamsaraCostRow[] {
    return this.db.all<SamsaraCostRow>(
      "SELECT * FROM samsara_costs WHERE path_id = ? ORDER BY sort_order ASC, good_id ASC",
      [pathId],
    );
  }

  listCostsByPaths(pathIds: number[]): Map<number, SamsaraCostRow[]> {
    const map = new Map<number, SamsaraCostRow[]>();
    if (pathIds.length === 0) return map;
    const marks = pathIds.map(() => "?").join(", ");
    const rows = this.db.all<SamsaraCostRow>(
      `SELECT * FROM samsara_costs WHERE path_id IN (${marks}) ORDER BY path_id ASC, sort_order ASC, good_id ASC`,
      pathIds,
    );
    for (const row of rows) {
      const list = map.get(row.path_id) ?? [];
      list.push(row);
      map.set(row.path_id, list);
    }
    return map;
  }

  countCosts(pathId: number): number {
    return this.db.count("SELECT COUNT(1) AS total FROM samsara_costs WHERE path_id = ?", [pathId]);
  }

  /**
   * 材料整份替换：一条 DELETE + 逐行 INSERT。
   * `sort_order` 取数组下标 —— 请求体顺序就是展示顺序，不给运营第二个排序字段。
   */
  replaceCosts(pathId: number, costs: ReadonlyArray<{ goodId: string; count: number }>): void {
    this.db.run("DELETE FROM samsara_costs WHERE path_id = ?", [pathId]);
    costs.forEach((cost, index) => {
      this.db.run(
        "INSERT INTO samsara_costs (path_id, good_id, count, sort_order) VALUES (?, ?, ?, ?)",
        [pathId, cost.goodId, cost.count, index],
      );
    });
  }

  /** 删除一道时连删它的材料行 */
  removeCostsOf(pathIds: number[]): number {
    if (pathIds.length === 0) return 0;
    const marks = pathIds.map(() => "?").join(", ");
    return this.db.execute(`DELETE FROM samsara_costs WHERE path_id IN (${marks})`, pathIds).changes;
  }

  /**
   * 整链重排（调用方保证 ids 与全量集合完全一致）。
   * 先统一改成负数临时值避开 `sort_order` 的唯一索引，再按下标落 0..n-1。
   */
  reorder(ids: number[]): void {
    this.transaction(() => {
      ids.forEach((id, index) => {
        this.db.run("UPDATE samsara_paths SET sort_order = ?, updated_at = ? WHERE id = ?", [-(index + 1), Date.now(), id]);
      });
      ids.forEach((id, index) => {
        this.db.run("UPDATE samsara_paths SET sort_order = ? WHERE id = ?", [index, id]);
      });
    });
  }

  private where(options: SamsaraPathListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(CAST(id AS TEXT) LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
