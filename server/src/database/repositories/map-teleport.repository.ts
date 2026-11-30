import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { MapTeleportRow } from "../rows";

/**
 * 地图上的传送点（放置）数据访问（#1472）
 *
 * 一行 = 「某张图的一个落点 → 选中的模板 + 目标图与落点坐标」。**管理端是唯一写入方**
 * （地图详情页的画布点放 / 列表编辑），出厂值由 `config-sync.sql` 的 `map_teleports` 段灌。
 *
 * 与刷怪区 / NPC 点位同一条纪律：仓储只写 SQL，**判断留给 service**（图存在、模板存在、
 * 目标图存在、坐标在图内）。删除保护的两条口径（所在图 / 目标图）也在这里出数，
 * 由 `MapService.deleteMap` 决定提示文案。
 */
@Injectable()
export class MapTeleportRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 按行 id 取一条（改 / 删前确认存在，且必须属于路径里那张图） */
  findById(id: number): MapTeleportRow | null {
    return this.db.get<MapTeleportRow>("SELECT * FROM map_teleports WHERE id = ?", [id]) ?? null;
  }

  /** 插入一行，返回带 id 的完整行（接口要回显，别让客户端再猜一次 id） */
  insert(row: Omit<MapTeleportRow, "id">): MapTeleportRow {
    const id = this.db.insertReturningId(
      `INSERT INTO map_teleports (map_id, teleport_id, label, x, y, to_map_id, to_x, to_y, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.map_id, row.teleport_id, row.label, row.x, row.y, row.to_map_id, row.to_x, row.to_y, row.updated_at],
    );
    const created = this.findById(id);
    if (!created) throw new Error(`传送点放置刚插入却读不回来（id=${id}），库状态异常`);
    return created;
  }

  /** 整行覆盖（表单整份提交：换模板与挪位置是同一次动作） */
  update(row: MapTeleportRow): void {
    this.db.run(
      `UPDATE map_teleports SET
         teleport_id = ?, label = ?, x = ?, y = ?, to_map_id = ?, to_x = ?, to_y = ?, updated_at = ?
       WHERE id = ?`,
      [row.teleport_id, row.label, row.x, row.y, row.to_map_id, row.to_x, row.to_y, row.updated_at, row.id],
    );
  }

  /** 删一行，返回是否真的删掉了（0 = 本来就不存在） */
  remove(id: number): boolean {
    return this.db.execute("DELETE FROM map_teleports WHERE id = ?", [id]).changes > 0;
  }

  /** 一张图的全部放置（按 id 升序 = 放置顺序，画布与列表的顺序都可复现） */
  listByMap(mapId: string): MapTeleportRow[] {
    return this.db.all<MapTeleportRow>("SELECT * FROM map_teleports WHERE map_id = ? ORDER BY id ASC", [mapId]);
  }

  /**
   * 全表（配置快照用，#1502）
   *
   * 快照要一次性给**每张图**带上它自己的传送点，逐图 `listByMap` 会变成 N+1 次查询
   * （地图有几百张）—— 这里一次读全，service 按 `map_id` 分组即可。
   */
  listAll(): MapTeleportRow[] {
    return this.db.all<MapTeleportRow>("SELECT * FROM map_teleports ORDER BY map_id ASC, id ASC");
  }
}
