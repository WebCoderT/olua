import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { AnnouncementPlaybackRow } from "../rows";

/** 写入用的行（seq 由 SQLite AUTOINCREMENT 分配，调用方不填） */
export type AnnouncementPlaybackInput = Omit<AnnouncementPlaybackRow, "seq">;

/**
 * 跑马灯播放指令数据访问（#1955）
 *
 * append-only：只有插入与「按游标查」，没有更新 / 删除。一次播放 = 一行。
 *
 * - **幂等**：`dedupe_key` 上有唯一索引，定时用 `INSERT OR IGNORE` 写，重复触发只会命中一行。
 * - **手动连点**：每次点用不同 uuid 作 key，连点 N 次写 N 行 → 客户端滚 N 遍。
 * - **投递游标**：实时进程启动时取 `maxSeq()` 作基准（跳过历史，重连不补播），之后按
 *   `afterSeq(cursor)` 取增量。游标只在进程内存里 —— 多进程 / 分片各扫各的连接，互不干扰。
 */
@Injectable()
export class AnnouncementPlaybackRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * 写一条播放指令；`dedupe_key` 冲突时静默忽略（幂等）。
   *
   * 返回 `true` 表示真的写入了（调用方可据此记日志 / 计数）。
   */
  enqueue(row: AnnouncementPlaybackInput): boolean {
    const { changes } = this.db.execute(
      `INSERT OR IGNORE INTO announcement_playbacks
        (announcement_id, text, zone_id, source, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.announcement_id, row.text, row.zone_id, row.source, row.dedupe_key, row.created_at],
    );
    return changes > 0;
  }

  /** 当前最大序号（实时进程启动基准：跳过所有历史指令） */
  maxSeq(): number {
    const row = this.db.get<{ value: number | null }>("SELECT MAX(seq) AS value FROM announcement_playbacks");
    return Number(row?.value ?? 0);
  }

  /**
   * 取序号之后未投递的指令（升序，带上限防止一次扫太多）。
   *
   * 不在这里标「已投递」—— 投递状态是**每个实时进程各自的游标**（内存），
   * 分片 / 多进程各扫各的，落库会让先到的进程把别人的指令也吞掉。
   */
  afterSeq(seq: number, limit: number): AnnouncementPlaybackRow[] {
    const params: SqlParam[] = [seq, limit];
    return this.db.all<AnnouncementPlaybackRow>(
      `SELECT seq, announcement_id, text, zone_id, source, dedupe_key, created_at
       FROM announcement_playbacks WHERE seq > ? ORDER BY seq ASC LIMIT ?`,
      params,
    );
  }

  /** 总行数（e2e 断言连点 N 次写了 N 行、定时去重只写一行） */
  count(): number {
    return this.db.count("SELECT COUNT(1) AS total FROM announcement_playbacks");
  }

  /** 按幂等键查一行（e2e 断言定时只落一行 / 内容正确） */
  findByDedupe(key: string): AnnouncementPlaybackRow | undefined {
    return this.db.get<AnnouncementPlaybackRow>(
      `SELECT seq, announcement_id, text, zone_id, source, dedupe_key, created_at
       FROM announcement_playbacks WHERE dedupe_key = ?`,
      [key],
    );
  }
}
