import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { TeleportRow } from "../rows";
import { TELEPORT_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 传送点模板列表查询条件 */
export interface TeleportListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配名字 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 传送点模板数据访问（#1472）
 *
 * 模板 = 可复用的外观（名字 + 素材 + 光效 + 缩放/偏移）。**不再带所在图与目标图** ——
 * 那些是「地图上的放置」（`map_teleports`，见 `MapTeleportRepository`）。
 *
 * 删除保护也收在这里：`countPlacements` 给 service 判断「模板还有没有人用」——
 * 直接对 `map_teleports` 做一次计数，不引地图模块（避免无意义的跨域依赖）。
 */
@Injectable()
export class TeleportRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: string): TeleportRow | undefined {
    return this.db.get<TeleportRow>("SELECT * FROM teleports WHERE id = ?", [id]);
  }

  /**
   * 全表（配置快照用，#1502）
   *
   * 快照里每一条「地图放置」都要摊平模板的外观（素材 / 光效 / 缩放偏移），
   * 逐条 `findByKey` 是 N+1 —— 一次读全，service 按 id 索引。
   */
  listAll(): TeleportRow[] {
    return this.db.all<TeleportRow>("SELECT * FROM teleports ORDER BY rowid ASC");
  }

  /** 某一页（管理端列表） */
  list(options: TeleportListOptions): TeleportRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<TeleportRow>(
      `SELECT * FROM teleports ${clause}
       ORDER BY ${resolveSort(TELEPORT_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 与 list 同一套条件的总数 */
  count(options: TeleportListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM teleports ${clause}`, params);
  }

  /** 插入并返回新行 id（UUID） */
  insert(row: TeleportRow): string {
    this.db.run(
      `INSERT INTO teleports (id, label, src, effect, scale_x, scale_y, pos_x, pos_y, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.label, row.src, row.effect, row.scale_x, row.scale_y, row.pos_x, row.pos_y, row.updated_at],
    );
    return row.id;
  }

  update(row: TeleportRow): { changes: number } {
    return this.db.execute(
      `UPDATE teleports SET
         label = ?, src = ?, effect = ?, scale_x = ?, scale_y = ?, pos_x = ?, pos_y = ?, updated_at = ?
       WHERE id = ?`,
      [row.label, row.src, row.effect, row.scale_x, row.scale_y, row.pos_x, row.pos_y, row.updated_at, row.id],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM teleports WHERE id = ?", [id]);
  }

  /** 这个模板被多少个「地图放置」引用（删除前挡一下） */
  countPlacements(id: string): number {
    return this.db.count("SELECT COUNT(1) AS total FROM map_teleports WHERE teleport_id = ?", [id]);
  }

  /** 一次 GROUP BY 出全部模板的引用数（列表页别逐行查） */
  countPlacementsByTemplate(): Array<{ teleport_id: string; total: number }> {
    return this.db.all<{ teleport_id: string; total: number }>(
      "SELECT teleport_id, COUNT(1) AS total FROM map_teleports GROUP BY teleport_id",
    );
  }

  /** 条件拼装（list / count 共用，避免两处写岔） */
  private where(options: TeleportListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("label LIKE ? ESCAPE '\\'");
      params.push(like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
