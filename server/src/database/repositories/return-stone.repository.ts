import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { ReturnStoneRow } from "../rows";
import { RETURN_STONE_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 回城石列表查询条件 */
export interface ReturnStoneListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 / 目标图 id */
  keyword?: string;
  /** 只看去某一张图的石头（管理端按目标图筛） */
  targetMapId?: string;
  sort?: string;
  order?: string;
}

/**
 * 回城石数据访问（#1780）
 *
 * 与升级卷轴同一取向：**有** create / update / remove —— 「开几颗石头、各回哪张城」
 * 是运营自己的事，石头也不被掉落表按 id 固定引用。删除**不碰玩家存档**：
 * 背包里还留着已删 id 的格子只是「认不出的道具」，客户端与结算都安静跳过。
 *
 * 目标图**不在这一层校验**（仓储只管 SQL）：它要读 `maps` 表判安全图，
 * 由 `GameConfigService` 在写路径上统一做 —— 一处判据，建和改走同一份。
 */
@Injectable()
export class ReturnStoneRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: string): ReturnStoneRow | undefined {
    return this.db.get<ReturnStoneRow>("SELECT * FROM return_stones WHERE id = ?", [id]);
  }

  /**
   * 全部行（配置快照用）
   *
   * 顺序按目标图 id、再按 id：客户端背包 / 图鉴陈列时同一座城的石头挨在一起，
   * 不同城之间按地图 id 排（与地图列表同一顺序）。
   */
  listAll(): ReturnStoneRow[] {
    return this.db.all<ReturnStoneRow>(
      "SELECT * FROM return_stones ORDER BY target_map_id ASC, id ASC",
    );
  }

  /** 某一页（管理端列表） */
  list(options: ReturnStoneListOptions): ReturnStoneRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<ReturnStoneRow>(
      `SELECT * FROM return_stones ${clause}
       ORDER BY ${resolveSort(RETURN_STONE_SORT, options.sort, options.order)}, target_map_id ASC, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 与 list 同一套条件的总数 */
  count(options: ReturnStoneListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM return_stones ${clause}`, params);
  }

  /** 引用某张图的石头数（删 / 改地图类型前的反查由地图模块用） */
  countByTargetMap(mapId: string): number {
    return this.db.count("SELECT COUNT(1) AS total FROM return_stones WHERE target_map_id = ?", [mapId]);
  }

  insert(row: ReturnStoneRow): void {
    this.db.run(
      `INSERT INTO return_stones
         (id, label, description, icon, target_map_id, max_stack, sell_price, bind_on_drop, broadcast_on_gain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.description,
        row.icon,
        row.target_map_id,
        row.max_stack,
        row.sell_price,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
      ],
    );
  }

  update(row: ReturnStoneRow): { changes: number } {
    return this.db.execute(
      `UPDATE return_stones SET
         label = ?, description = ?, icon = ?, target_map_id = ?,
         max_stack = ?, sell_price = ?, bind_on_drop = ?, broadcast_on_gain = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.description,
        row.icon,
        row.target_map_id,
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
    return this.db.execute("DELETE FROM return_stones WHERE id = ?", [id]);
  }

  /** 条件拼装（list / count 共用，避免两处写岔） */
  private where(options: ReturnStoneListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push(
        "(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR target_map_id LIKE ? ESCAPE '\\')",
      );
      params.push(like, like, like, like);
    }
    if (options.targetMapId) {
      where.push("target_map_id = ?");
      params.push(options.targetMapId);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
