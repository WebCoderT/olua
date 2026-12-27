import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { WorldMapEdgeRow, WorldMapNodeRow } from "../rows";

/**
 * 世界地图数据访问（#1470）
 *
 * 两张小表：节点（图 → 画布坐标）与连线（图对 → 线型）。总量 ≤ 地图数，
 * 全量读写、不分页。连线**无向**：写入前由 service 归一化两端（from < to），
 * 唯一索引防同一对图重复连线；查重复也走归一化后的同一把 key。
 *
 * 归属校验（图 / 节点存在性）收在这里直接对表做存在性查询，**不走 MapRepository**
 * —— 与 TeleportRepository 同一理由：不为一条 `SELECT 1` 在边界审计里开跨域边。
 */
@Injectable()
export class WorldMapRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 画布上的全部节点（按 map_id 排序，客户端与管理端同一份顺序） */
  listNodes(): WorldMapNodeRow[] {
    return this.db.all<WorldMapNodeRow>("SELECT * FROM world_map_nodes ORDER BY map_id ASC");
  }

  /** 画布上的全部连线（按 id 排序） */
  listEdges(): WorldMapEdgeRow[] {
    return this.db.all<WorldMapEdgeRow>("SELECT * FROM world_map_edges ORDER BY rowid ASC");
  }

  nodeByKey(mapId: string): WorldMapNodeRow | undefined {
    return this.db.get<WorldMapNodeRow>("SELECT * FROM world_map_nodes WHERE map_id = ?", [mapId]);
  }

  edgeByKey(id: string): WorldMapEdgeRow | undefined {
    return this.db.get<WorldMapEdgeRow>("SELECT * FROM world_map_edges WHERE id = ?", [id]);
  }

  /** 图是否存在（maps 表；摆节点时校验） */
  mapExists(mapId: string): boolean {
    return !!this.db.get("SELECT 1 AS ok FROM maps WHERE map_id = ?", [mapId]);
  }

  /** upsert 节点（主键是 map_id，位置改了就整行覆盖） */
  upsertNode(row: WorldMapNodeRow): { changes: number } {
    return this.db.execute(
      `INSERT INTO world_map_nodes (map_id, x, y, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (map_id) DO UPDATE SET x = excluded.x, y = excluded.y, updated_at = excluded.updated_at`,
      [row.map_id, row.x, row.y, row.updated_at],
    );
  }

  /** 删节点 + 级联删它的全部连线（悬空边比没有边更坑，宁可少一条线） */
  removeNode(mapId: string): { changes: number } {
    this.db.execute(
      "DELETE FROM world_map_edges WHERE from_map_id = ? OR to_map_id = ?",
      [mapId, mapId],
    );
    return this.db.execute("DELETE FROM world_map_nodes WHERE map_id = ?", [mapId]);
  }

  insertEdge(row: WorldMapEdgeRow): string {
    this.db.run(
      "INSERT INTO world_map_edges (id, from_map_id, to_map_id, style, updated_at, curve) VALUES (?, ?, ?, ?, ?, ?)",
      [row.id, row.from_map_id, row.to_map_id, row.style, row.updated_at, row.curve],
    );
    return row.id;
  }

  /**
   * 部分更新连线（#1495：线型与弧度各自独立改，没给的字段保持原值）
   *
   * 不能写成 `SET style = ?, curve = ?` 再把缺的填当前值 —— curve = 0 是合法值
   * （直线），用「没给就查一次当前值」多一次往返、还多一个并发窗口。
   */
  updateEdge(id: string, patch: { style?: string; curve?: number }, updatedAt: number): { changes: number } {
    const sets: string[] = [];
    const params: (string | number)[] = [];
    if (patch.style !== undefined) {
      sets.push("style = ?");
      params.push(patch.style);
    }
    if (patch.curve !== undefined) {
      sets.push("curve = ?");
      params.push(patch.curve);
    }
    if (sets.length === 0) return { changes: 0 };
    sets.push("updated_at = ?");
    params.push(updatedAt, id);
    return this.db.execute(`UPDATE world_map_edges SET ${sets.join(", ")} WHERE id = ?`, params);
  }

  removeEdge(id: string): { changes: number } {
    return this.db.execute("DELETE FROM world_map_edges WHERE id = ?", [id]);
  }
}
