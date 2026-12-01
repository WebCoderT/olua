import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { SkillEffectRow } from "../rows";
import { SKILL_EFFECT_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 技能特效列表查询条件 */
export interface SkillEffectListOptions {
  page: number;
  size: number;
  /** 类别筛选（status / attack / skill / target / area；不传 = 全部） */
  category?: string;
  /** 关键字：模糊匹配名称与资源路径 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 技能特效记录（#1656）
 *
 * 与技能 / 状态不同，这张表**允许增删**：一条记录只是「一套特效 + 怎么摆」，
 * 不被存档引用。唯一的保护是「仍被技能槽位引用时拒删」—— 删了会让技能指向一个
 * 不存在的 id，客户端表现为「这个技能的特效突然没了」，且没有任何报错。
 */
@Injectable()
export class SkillEffectRepository {
  constructor(private readonly db: DatabaseService) {}

  /** 全量（技能 DTO 展开槽位时一次读全表建 Map，避免 N+1） */
  listAll(): SkillEffectRow[] {
    return this.db.all<SkillEffectRow>("SELECT * FROM skill_effects ORDER BY id ASC");
  }

  /** 分页检索（默认最近更新的在前） */
  list(options: SkillEffectListOptions): SkillEffectRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<SkillEffectRow>(
      `SELECT * FROM skill_effects ${clause}
       ORDER BY ${resolveSort(SKILL_EFFECT_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: SkillEffectListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM skill_effects ${clause}`, params);
  }

  findById(id: number): SkillEffectRow | undefined {
    return this.db.get<SkillEffectRow>("SELECT * FROM skill_effects WHERE id = ?", [id]);
  }

  /** 新增，返回自增 id */
  insert(row: Omit<SkillEffectRow, "id">): number {
    return this.db.insertReturningId(
      `INSERT INTO skill_effects
         (name, resource, category, play_mode, duration, layer, offsets, scale, note, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.name,
        row.resource,
        row.category,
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

  update(row: SkillEffectRow): { changes: number } {
    return this.db.execute(
      `UPDATE skill_effects SET
         name = ?, resource = ?, category = ?, play_mode = ?, duration = ?,
         layer = ?, offsets = ?, scale = ?, note = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.name,
        row.resource,
        row.category,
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

  remove(id: number): { changes: number } {
    return this.db.execute("DELETE FROM skill_effects WHERE id = ?", [id]);
  }

  /** 被多少个技能槽位引用（删除前的守点，也是列表上的「引用数」） */
  countReferences(id: number): number {
    return this.db.count(
      `SELECT COUNT(1) AS total FROM skills
        WHERE effect_status_id = ? OR effect_attack_id = ? OR effect_skill_id = ?
           OR effect_target_id = ? OR effect_area_id = ?`,
      [id, id, id, id, id],
    );
  }

  /** 引用此特效的技能（拒删时列给运营看，免得他们去猜「谁在用它」） */
  referencingSkills(id: number): Array<{ id: string; label: string }> {
    return this.db.all<{ id: string; label: string }>(
      `SELECT id, label FROM skills
        WHERE effect_status_id = ? OR effect_attack_id = ? OR effect_skill_id = ?
           OR effect_target_id = ? OR effect_area_id = ?
        ORDER BY id ASC`,
      [id, id, id, id, id],
    );
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: SkillEffectListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.category) {
      where.push("category = ?");
      params.push(options.category);
    }
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(name LIKE ? ESCAPE '\\' OR resource LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
