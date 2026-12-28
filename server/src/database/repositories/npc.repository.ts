import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { NpcRow } from "../rows";
import { NPC_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** NPC 列（主键 `id` 就是 UUID，没有业务编号） */
const NPC_COLUMNS = "id, label, dialog, src, scale_x, scale_y, pos_x, pos_y, feature, dungeon_id, updated_at";

/** NPC 列表查询条件 */
export interface NpcListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * NPC 基础数据访问（#258 / #1379 起支持运营手动增删）
 *
 * 行可以来自启动 seed（`seedRow`，INSERT OR IGNORE 幂等），也可以来自管理端新建（`insert`）。
 * 删除由 service 做引用检查（地图点位 / 任务），这里只管删行本身。
 *
 * 主键是 `id`（UUID，调用方 / service 生成，接口层不用传）。
 */
@Injectable()
export class NpcRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: NpcRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO npcs (id, label, dialog, src, scale_x, scale_y, pos_x, pos_y, dungeon_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.label, row.dialog, row.src, row.scale_x, row.scale_y, row.pos_x, row.pos_y, row.dungeon_id, row.updated_at],
    );
  }

  /**
   * 存量库补外观（#603 第七域）：老库的 npcs 行是「只有 id / label / dialog」的形态，
   * `seedRow` 的 INSERT OR IGNORE 会整行跳过 → src 空着 = 客户端查不到素材、NPC 不显示。
   * 只在 **src 还是空串**（= 从没填过）时回填一次，运营清空 src 的极端情况按「重填」处理。
   * @returns 真的补了行数（日志用）
   */
  backfillAppearance(row: NpcRow): number {
    return this.db.execute(
      `UPDATE npcs SET src = ?, scale_x = ?, scale_y = ?, pos_x = ?, pos_y = ? WHERE id = ? AND src = ''`,
      [row.src, row.scale_x, row.scale_y, row.pos_x, row.pos_y, row.id],
    ).changes;
  }

  /** 运营新建一行（#1379；id 由 service 生成 UUID，不会有撞车） */
  insert(row: NpcRow): void {
    this.db.run(
      `INSERT INTO npcs (id, label, dialog, src, scale_x, scale_y, pos_x, pos_y, feature, dungeon_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.dialog,
        row.src,
        row.scale_x,
        row.scale_y,
        row.pos_x,
        row.pos_y,
        row.feature,
        row.dungeon_id,
        row.updated_at,
      ],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM npcs WHERE id = ?", [id]);
  }

  update(row: NpcRow): { changes: number } {
    return this.db.execute(
      `UPDATE npcs SET label = ?, dialog = ?, src = ?, scale_x = ?, scale_y = ?, pos_x = ?, pos_y = ?, feature = ?, dungeon_id = ?, updated_at = ? WHERE id = ?`,
      [row.label, row.dialog, row.src, row.scale_x, row.scale_y, row.pos_x, row.pos_y, row.feature, row.dungeon_id, row.updated_at, row.id],
    );
  }

  findByKey(id: string): NpcRow | undefined {
    return this.db.get<NpcRow>(`SELECT ${NPC_COLUMNS} FROM npcs WHERE id = ?`, [id]);
  }

  /** 分页检索（默认按 id 升序） */
  list(options: NpcListOptions): NpcRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<NpcRow>(
      `SELECT ${NPC_COLUMNS} FROM npcs ${clause}
       ORDER BY ${resolveSort(NPC_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: NpcListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM npcs ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: NpcListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
