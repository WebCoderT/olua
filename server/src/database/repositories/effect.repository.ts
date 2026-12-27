import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { EffectRow } from "../rows";
import { EFFECT_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 技能特效列表查询条件 */
export interface EffectListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配名称与资源路径 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 技能特效记录（#1656）
 *
 * 与技能 / 状态不同，这张表**允许增删**：一条记录只是「一套特效 + 怎么摆」，
 * 不被存档引用。唯一的保护是「仍被技能 / 状态的伴随特效引用时拒删」—— 删了会让技能指向一个
 * 不存在的 id，客户端表现为「这个技能的特效突然没了」，且没有任何报错。
 */
@Injectable()
export class EffectRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 全量（技能 DTO 展开伴随特效时一次读全表建 Map，避免 N+1） */
  listAll(): EffectRow[] {
    return this.db.all<EffectRow>("SELECT * FROM effects ORDER BY rowid ASC");
  }

  /** 分页检索（默认最近更新的在前） */
  list(options: EffectListOptions): EffectRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<EffectRow>(
      `SELECT * FROM effects ${clause}
       ORDER BY ${resolveSort(EFFECT_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: EffectListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM effects ${clause}`, params);
  }

  findById(id: string): EffectRow | undefined {
    return this.db.get<EffectRow>("SELECT * FROM effects WHERE id = ?", [id]);
  }

  /** 新增（行 id 由调用方生成并给出） */
  insert(row: EffectRow): void {
    this.db.run(
      `INSERT INTO effects
         (id, name, resource, action, play_mode, duration, layer, offsets, scale, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.name,
        row.resource,
        row.action,
        row.play_mode,
        row.duration,
        row.layer,
        row.offsets,
        row.scale,
        row.note,
        row.updated_at,
      ],
    );
  }

  update(row: EffectRow): { changes: number } {
    return this.db.execute(
      `UPDATE effects SET
         name = ?, resource = ?, action = ?, play_mode = ?, duration = ?,
         layer = ?, offsets = ?, scale = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.name,
        row.resource,
        row.action,
        row.play_mode,
        row.duration,
        row.layer,
        row.offsets,
        row.scale,
        row.note,
        row.updated_at,
        row.id,
      ],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM effects WHERE id = ?", [id]);
  }

  /**
   * 被多少个地方引用（删除前的守点，也是列表上的「引用数」）
   *
   * 两处宿主：#1742 起是技能行自己的「动作伴随特效」（`skills.effect_id`，四槽位合并成
   * 一列）；#1685 起状态行自己的身上特效（`statuses.effect_id`）也算引用 —— 漏掉这一路
   * 的表现是「状态的特效被删了」，而状态页上那行仍然指着旧 id。
   */
  countReferences(id: string): number {
    const skills = this.db.count(
      "SELECT COUNT(1) AS total FROM skills WHERE effect_id = ?",
      [id],
    );
    const statuses = this.db.count(
      "SELECT COUNT(1) AS total FROM statuses WHERE effect_id = ?",
      [id],
    );
    return skills + statuses;
  }

  /** 引用此特效的技能（拒删时列给运营看，免得他们去猜「谁在用它」） */
  /**
   * 引用此特效的技能（#1742 动作伴随 / #1752 目标伴随）
   *
   * 一列一行地返回：同一个技能两栏都引用同一条记录时会出现两行（`slot` 不同）——
   * 那不是重复，是该删两次引用。拒删文案要能指出是哪一栏，所以 `slot` 跟着回来，
   * 让调用方拼「（动作伴随）」这种后缀；只给 id 的话运营得自己猜。
   */
  referencingSkills(id: string): Array<{ id: string; label: string; slot: string }> {
    return this.db.all<{ id: string; label: string; slot: string }>(
      `SELECT id, label,
              CASE WHEN effect_id = ? THEN 'effect' ELSE 'target' END AS slot
         FROM skills
        WHERE effect_id = ? OR target_effect_id = ?
        ORDER BY rowid ASC`,
      [id, id, id],
    );
  }

  /** 引用此特效的状态（#1685：身上持续特效也是这里的一条记录） */
  referencingStatuses(id: string): Array<{ id: string; label: string }> {
    return this.db.all<{ id: string; label: string }>(
      "SELECT id, label FROM statuses WHERE effect_id = ? ORDER BY rowid ASC",
      [id],
    );
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: EffectListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(name LIKE ? ESCAPE '\\' OR resource LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
