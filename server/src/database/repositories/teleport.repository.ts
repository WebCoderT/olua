import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { TeleportRow } from "../rows";
import { TELEPORT_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 传送点列表查询条件 */
export interface TeleportListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配名字 */
  keyword?: string;
  /** 只看某张图的传送点（所在图） */
  mapId?: string;
  sort?: string;
  order?: string;
}

/**
 * 传送点数据访问（#1434）
 *
 * **表演配置**：本表只负责「运营把传送点配出来」，触发换图的判定归地图模块
 * （后续接）—— 在那之前没有运行时消费方，也没有快照段。
 *
 * 归属校验（所在图 / 目标图必须是 `maps` 表里存在的行）也收在这里：直接对
 * `maps` 表做一次存在性查询，**不走 MapRepository** —— 那样会为了一条
 * `SELECT 1` 在边界审计里开一条 game-config → map 的跨域边，不值得。
 */
@Injectable()
export class TeleportRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: number): TeleportRow | undefined {
    return this.db.get<TeleportRow>("SELECT * FROM teleports WHERE id = ?", [id]);
  }

  /** 图是否存在（所在图 / 目标图共用这一条判定） */
  mapExists(mapId: string): boolean {
    return !!this.db.get("SELECT 1 AS ok FROM maps WHERE map_id = ?", [mapId]);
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

  /** 插入并返回自增主键（调用方拿它把新建的行读回来） */
  insert(row: TeleportRow): number {
    return this.db.insertReturningId(
      `INSERT INTO teleports (map_id, label, x, y, to_map_id, to_x, to_y, updated_at, effect)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.map_id, row.label, row.x, row.y, row.to_map_id, row.to_x, row.to_y, row.updated_at, row.effect],
    );
  }

  update(row: TeleportRow): { changes: number } {
    return this.db.execute(
      `UPDATE teleports SET
         map_id = ?, label = ?, x = ?, y = ?, to_map_id = ?, to_x = ?, to_y = ?, updated_at = ?, effect = ?
       WHERE id = ?`,
      [row.map_id, row.label, row.x, row.y, row.to_map_id, row.to_x, row.to_y, row.updated_at, row.effect, row.id],
    );
  }

  remove(id: number): { changes: number } {
    return this.db.execute("DELETE FROM teleports WHERE id = ?", [id]);
  }

  /** 条件拼装（list / count 共用，避免两处写岔） */
  private where(options: TeleportListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.mapId) {
      where.push("map_id = ?");
      params.push(options.mapId);
    }
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("label LIKE ? ESCAPE '\\'");
      params.push(like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
