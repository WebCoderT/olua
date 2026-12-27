import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { DungeonRow } from "../rows";

/** 副本配置列表查询条件（管理端） */
export interface DungeonListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 / 底图 id */
  keyword?: string;
  /** 只看单人 / 组队 */
  mode?: string;
  /** 只看上架 / 下架 */
  enabled?: boolean;
}

/**
 * 副本配置 + 每日次数（`dungeons` / `dungeon_daily`）
 *
 * - `dungeons` 是**配置表**：管理端增删改、配置快照导出导入、客户端快照下发；
 * - `dungeon_daily` 是**运行时表**：一个角色一个副本一天一行（`day` = daily-clock 05:00 切日），
 *   进本时由实时进程 +1、判定时读。
 */
@Injectable()
export class DungeonRepository {
  constructor(private readonly db: DatabaseService) {}

  findById(id: string): DungeonRow | undefined {
    return this.db.get<DungeonRow>("SELECT * FROM dungeons WHERE id = ?", [id]);
  }

  /** 全部行（配置快照用；排序值升序、同值按 id） */
  listAll(): DungeonRow[] {
    return this.db.all<DungeonRow>("SELECT * FROM dungeons ORDER BY sort ASC, id ASC");
  }

  list(options: DungeonListOptions): DungeonRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<DungeonRow>(
      `SELECT * FROM dungeons ${clause}
       ORDER BY sort ASC, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: DungeonListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM dungeons ${clause}`, params);
  }

  insert(row: DungeonRow): void {
    this.db.run(
      `INSERT INTO dungeons
         (id, label, description, sort, enabled, mode, map_id, entry_x, entry_y, origin_map_id,
          ttl_ms, min_level, daily_limit, min_players, max_players, clear_conditions, clear_rewards, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.description,
        row.sort,
        row.enabled,
        row.mode,
        row.map_id,
        row.entry_x,
        row.entry_y,
        row.origin_map_id,
        row.ttl_ms,
        row.min_level,
        row.daily_limit,
        row.min_players,
        row.max_players,
        row.clear_conditions,
        row.clear_rewards,
        row.updated_at,
      ],
    );
  }

  update(row: DungeonRow): { changes: number } {
    return this.db.execute(
      `UPDATE dungeons SET
         label = ?, description = ?, sort = ?, enabled = ?, mode = ?, map_id = ?,
         entry_x = ?, entry_y = ?, origin_map_id = ?, ttl_ms = ?, min_level = ?,
         daily_limit = ?, min_players = ?, max_players = ?, clear_conditions = ?,
         clear_rewards = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.description,
        row.sort,
        row.enabled,
        row.mode,
        row.map_id,
        row.entry_x,
        row.entry_y,
        row.origin_map_id,
        row.ttl_ms,
        row.min_level,
        row.daily_limit,
        row.min_players,
        row.max_players,
        row.clear_conditions,
        row.clear_rewards,
        row.updated_at,
        row.id,
      ],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM dungeons WHERE id = ?", [id]);
  }

  /** 某角色某副本在某一天已进入过几次（`day` 来自 daily-clock 的天号） */
  dailyCountOf(roleId: string, dungeonId: string, day: number): number {
    const row = this.db.get<{ count: number }>(
      "SELECT count FROM dungeon_daily WHERE role_id = ? AND dungeon_id = ? AND day = ?",
      [roleId, dungeonId, day],
    );
    return row?.count ?? 0;
  }

  /** 进入次数 +1（UPSERT；只由实时进程在进本那一刻调） */
  incrementDaily(roleId: string, dungeonId: string, day: number): void {
    this.db.execute(
      `INSERT INTO dungeon_daily (role_id, dungeon_id, day, count) VALUES (?, ?, ?, 1)
       ON CONFLICT(role_id, dungeon_id, day) DO UPDATE SET count = count + 1`,
      [roleId, dungeonId, day],
    );
  }

  private where(options: DungeonListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push(
        "(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR map_id LIKE ? ESCAPE '\\')",
      );
      params.push(like, like, like, like);
    }
    if (options.mode) {
      where.push("mode = ?");
      params.push(options.mode);
    }
    if (options.enabled !== undefined) {
      where.push("enabled = ?");
      params.push(options.enabled ? 1 : 0);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
