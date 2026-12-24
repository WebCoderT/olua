import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { RebirthRow } from "../rows";
import { REBIRTH_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 转生配置列表查询条件（管理端分页） */
export interface RebirthListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 label（第几次由数字筛，不做模糊） */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 转生配置数据访问（#1781）
 *
 * 与升级卷轴同一取向：**完整的增删改** —— 「要几转」是运营自己的事。
 * 但删除多一道业务校验（`GameConfigService.removeRebirth`）：已经有玩家转到这个次数时
 * 拒删并点名。理由见 `rows.ts` 的 `RebirthRow`：删掉一行，那些号的倍率与累计等级
 * 都会失真，而这两样直接决定面板与伤害。
 *
 * `times` 是主键，不接受「跳号」：`nextOf(reborn)` 只认 `times = reborn + 1`，
 * 查不到就是「转不了了」，不会拿一行更大的次数顶上来。
 */
@Injectable()
export class RebirthRepository {
  constructor(private readonly db: DatabaseService) {}

  findByTimes(times: number): RebirthRow | undefined {
    return this.db.get<RebirthRow>("SELECT * FROM rebirths WHERE times = ?", [times]);
  }

  /**
   * 全部行（配置快照 / 运行时装载用；顺序 = 第几转升序）
   *
   * 客户端与管理端都按这个顺序陈列：转生天生有序（1 → 2 → 3），
   * 不能按 label 或 updated_at 排。
   */
  listAll(): RebirthRow[] {
    return this.db.all<RebirthRow>("SELECT * FROM rebirths ORDER BY times ASC");
  }

  /** 某一页（管理端列表） */
  list(options: RebirthListOptions): RebirthRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<RebirthRow>(
      `SELECT * FROM rebirths ${clause}
       ORDER BY ${resolveSort(REBIRTH_SORT, options.sort, options.order)}, times ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 与 list 同一套条件的总数 */
  count(options: RebirthListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM rebirths ${clause}`, params);
  }

  /**
   * 下一转（`times = reborn + 1`）
   *
   * 不跳号：`reborn = 0` 而只配了第 2 转时返回 null —— 「第 1 转都没配，怎么就转第 2 转」。
   */
  nextOf(reborn: number): RebirthRow | undefined {
    return this.findByTimes(reborn + 1);
  }

  insert(row: RebirthRow): void {
    this.db.run(
      `INSERT INTO rebirths (times, level_need, label, bind_gold_cost, costs, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.times, row.level_need, row.label, row.bind_gold_cost, row.costs, row.updated_at],
    );
  }

  update(row: RebirthRow): { changes: number } {
    return this.db.execute(
      `UPDATE rebirths SET level_need = ?, label = ?, bind_gold_cost = ?, costs = ?, updated_at = ? WHERE times = ?`,
      [row.level_need, row.label, row.bind_gold_cost, row.costs, row.updated_at, row.times],
    );
  }

  remove(times: number): { changes: number } {
    return this.db.execute("DELETE FROM rebirths WHERE times = ?", [times]);
  }

  /** 条件拼装（list / count 共用，避免两处写岔） */
  private where(options: RebirthListOptions): { clause: string; params: SqlParam[] } {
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
