import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { StatusRow } from "../rows";
import { STATUS_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 状态列表查询条件 */
export interface StatusListOptions {
  page: number;
  size: number;
  /** 归属筛选：role | monster（不传 = 两边都要） */
  owner?: string;
  /** 关键字：模糊匹配 id / 名称 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 状态数据访问（#367）
 *
 * 增删随 **#1696** 开放：运营可以造新状态、删掉废弃状态。两条边界：
 * - **删除前查引用**（`skills.status_id`）由服务层做 —— 仓储只负责「删这一行」，
 *   把引用检查放在这里会让「批量清理」这类调用点漏掉同一道闸；
 * - `seedRow` 仍然是「已存在就跳过」（导入配置不覆盖运营改过的值）。
 */
@Injectable()
export class StatusRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: StatusRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO statuses
         (id, owner, label, icon, duration, source, description, effect_id, combat,
          kind, max_stacks, tick_ms, tick_effect, control_flags, levels, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.owner,
        row.label,
        row.icon,
        row.duration,
        row.source,
        row.description,
        row.effect_id,
        row.combat,
        row.kind,
        row.max_stacks,
        row.tick_ms,
        row.tick_effect,
        row.control_flags,
        row.levels,
        row.updated_at,
      ],
    );
  }

  /**
   * 新建一行（#1696）
   *
   * 与 `seedRow` 的区别：这里是**运营在管理端点「新增」**，id 冲突要炸（服务层先查过重，
   * 这里用普通 INSERT 而不是 `INSERT OR IGNORE` —— 真的撞了就抛，别静默吞掉一次新建）。
   */
  insert(row: StatusRow): void {
    this.db.run(
      `INSERT INTO statuses
         (id, owner, label, icon, duration, source, description, effect_id, combat,
          kind, max_stacks, tick_ms, tick_effect, control_flags, levels, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.owner,
        row.label,
        row.icon,
        row.duration,
        row.source,
        row.description,
        row.effect_id,
        row.combat,
        row.kind,
        row.max_stacks,
        row.tick_ms,
        row.tick_effect,
        row.control_flags,
        row.levels,
        row.updated_at,
      ],
    );
  }

  /** 删一行（#1696；引用闸在服务层，这里只删） */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM statuses WHERE id = ?", [id]);
  }

  update(row: StatusRow): { changes: number } {
    return this.db.execute(
      `UPDATE statuses SET
         label = ?, icon = ?, duration = ?, source = ?, description = ?,
         effect_id = ?, combat = ?,
         kind = ?, max_stacks = ?, tick_ms = ?, tick_effect = ?, control_flags = ?, levels = ?,
         updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.icon,
        row.duration,
        row.source,
        row.description,
        row.effect_id,
        row.combat,
        row.kind,
        row.max_stacks,
        row.tick_ms,
        row.tick_effect,
        row.control_flags,
        row.levels,
        row.updated_at,
        row.id,
      ],
    );
  }

  findByKey(id: string): StatusRow | undefined {
    return this.db.get<StatusRow>("SELECT * FROM statuses WHERE id = ?", [id]);
  }

  /** 全量（服务端 AI 的状态缓存来源，#372：怪物释放状态技能后要按 combat 改伤害） */
  listAll(): StatusRow[] {
    return this.db.all<StatusRow>("SELECT * FROM statuses ORDER BY id ASC");
  }

  /** 分页检索（默认按 id 数值序） */
  list(options: StatusListOptions): StatusRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<StatusRow>(
      `SELECT * FROM statuses ${clause}
       ORDER BY ${resolveSort(STATUS_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: StatusListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM statuses ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: StatusListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.owner) {
      where.push("owner = ?");
      params.push(options.owner);
    }
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
