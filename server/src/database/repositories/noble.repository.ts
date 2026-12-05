import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { NobleRow } from "../rows";
import { NOBLE_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 贵族等级列表查询条件 */
export interface NobleListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配名称 / 描述 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 贵族等级数据访问（#1798）
 *
 * **读时现算**是这套贵族的地基：没有「激活记录表」，谁现在是什么贵族完全由
 * 「角色充值额度 + 本表的阈值」推出来。`highestAtOrBelow()` 是唯一判据，
 * `RoleStatusService` 拿它挑出最高档的状态 id 列表；删档 / 改阈值 / 改额度
 * 都会在**下一次读**生效，不需要任何回写或事件广播。
 *
 * 行可增删，服务端不补出厂行（数据由运营自己添加）。
 */
@Injectable()
export class NobleRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: number): NobleRow | undefined {
    return this.db.get<NobleRow>("SELECT * FROM nobles WHERE id = ?", [id]);
  }

  /** 全部行（配置快照 / 贵族判定用；顺序 = 阈值 → id） */
  listAll(): NobleRow[] {
    return this.db.all<NobleRow>("SELECT * FROM nobles ORDER BY threshold ASC, id ASC");
  }

  list(options: NobleListOptions): NobleRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<NobleRow>(
      `SELECT * FROM nobles ${clause}
       ORDER BY ${resolveSort(NOBLE_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: NobleListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM nobles ${clause}`, params);
  }

  /** 新建时分配 id（与称号 #1727 同一口径：max+1，不复用已删的号） */
  nextId(): number {
    const row = this.db.get<{ max_id: number | null }>("SELECT MAX(id) AS max_id FROM nobles");
    return (row?.max_id ?? 0) + 1;
  }

  /**
   * 角色此刻能激活的**最高一档**（`threshold <= rechargeTotal` 里 threshold 最大的那行）
   *
   * 同阈值并列时取 id 更大的一行 —— 有个稳定判据，界面与状态层不会各挑一个。
   * 没有满足条件的行返回 undefined：那就是「还不是贵族」，没有任何状态生效。
   */
  highestAtOrBelow(rechargeTotal: number): NobleRow | undefined {
    return this.db.get<NobleRow>(
      "SELECT * FROM nobles WHERE threshold <= ? ORDER BY threshold DESC, id DESC LIMIT 1",
      [Math.max(0, Math.floor(Number(rechargeTotal) || 0))],
    );
  }

  /** 哪些贵族档引用了某个称号（删称号前拒删并点名用；#1957） */
  findByTitleId(titleId: number): NobleRow[] {
    return this.db.all<NobleRow>("SELECT * FROM nobles WHERE title_id = ? ORDER BY id ASC", [titleId]);
  }

  /** 哪些贵族档引用了某条特效（删特效前拒删并点名用；#1957） */
  findByEffectId(effectId: number): NobleRow[] {
    return this.db.all<NobleRow>("SELECT * FROM nobles WHERE effect_id = ? ORDER BY id ASC", [effectId]);
  }

  /** 哪些贵族档引用了某个状态 id（删状态前拒删并点名用；`json_each` 是 SQLite 内置的） */
  findByStatusId(statusId: string): NobleRow[] {
    return this.db.all<NobleRow>(
      "SELECT * FROM nobles WHERE EXISTS (SELECT 1 FROM json_each(status_ids) WHERE value = ?) ORDER BY id ASC",
      [statusId],
    );
  }

  insert(row: NobleRow): void {
    this.db.run(
      `INSERT INTO nobles (id, label, description, icon, threshold, status_ids, discount, title_id, effect_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.label, row.description, row.icon, row.threshold, row.status_ids,
        row.discount, row.title_id, row.effect_id, row.updated_at,
      ],
    );
  }

  update(row: NobleRow): { changes: number } {
    return this.db.execute(
      `UPDATE nobles SET label = ?, description = ?, icon = ?, threshold = ?, status_ids = ?,
        discount = ?, title_id = ?, effect_id = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label, row.description, row.icon, row.threshold, row.status_ids,
        row.discount, row.title_id, row.effect_id, row.updated_at, row.id,
      ],
    );
  }

  remove(id: number): { changes: number } {
    return this.db.execute("DELETE FROM nobles WHERE id = ?", [id]);
  }

  private where(options: NobleListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
