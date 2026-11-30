import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { MonsterDropRow } from "../rows";
import { MONSTER_DROP_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 每怪掉落列表查询条件 */
export interface MonsterDropListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配怪物 key */
  keyword?: string;
  /** 按来源筛：table / entries / none */
  source?: string;
  sort?: string;
  order?: string;
}

/**
 * 每怪掉落配置数据访问（#254 / #1522）
 *
 * 行与怪物一一对应（monster_key 主键）——只有 seed（INSERT OR IGNORE 幂等）、
 * upsert（PATCH 整份替换）与 `remove`（删怪物时连带清附属行）。
 * 「清单固定」在 #1522 之后不再成立：怪物本身可以新增 / 删除，掉落行跟着走。
 * 新建怪物时**不**自动建掉落行 —— 没有行 = 走兜底掉落，与出厂语义一致；
 * 所以第一次 PATCH 必须能从「没有行」插进去（`upsert`，#1551）。
 * 将来的服务端掉落结算直读本表（与 monsters 表同一读法，改表即时生效）。
 */
@Injectable()
export class MonsterDropRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: MonsterDropRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO monster_drops (monster_key, source, table_id, picks, entries, bind_drops, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [row.monster_key, row.source, row.table_id, row.picks, row.entries, row.bind_drops, row.updated_at],
    );
  }

  /**
   * 整份写入（有则改、无则插）
   *
   * 必须是 upsert 而不是 UPDATE：`monster_drops` 的设计语义是**缺行 = 走兜底**，
   * 新建怪物不建行（见类注释），所以第一次保存走的正是「从 0 行到 1 行」的插入路径。
   * 早先写成 UPDATE 时，新建的怪永远存不进去（`changes = 0` 后再被读接口判成 404，#1551）。
   */
  upsert(row: MonsterDropRow): void {
    this.db.execute(
      `INSERT INTO monster_drops (monster_key, source, table_id, picks, entries, bind_drops, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(monster_key) DO UPDATE SET
         source = excluded.source,
         table_id = excluded.table_id,
         picks = excluded.picks,
         entries = excluded.entries,
         bind_drops = excluded.bind_drops,
         updated_at = excluded.updated_at`,
      [row.monster_key, row.source, row.table_id, row.picks, row.entries, row.bind_drops, row.updated_at],
    );
  }

  findByKey(monsterKey: string): MonsterDropRow | undefined {
    return this.db.get<MonsterDropRow>("SELECT * FROM monster_drops WHERE monster_key = ?", [monsterKey]);
  }

  /** 删怪物时连带清掉落行（#1522）：附属数据，不删就是指向不存在怪物的孤儿行 */
  remove(monsterKey: string): { changes: number } {
    return this.db.execute("DELETE FROM monster_drops WHERE monster_key = ?", [monsterKey]);
  }

  /**
   * 一次取一页怪物的掉落行（管理端怪物列表要按 key 批量补摘要）
   *
   * 逐只 `findByKey` 会变成一页 20 次单查；这里一次 IN 查完，调用方自己建 Map 对齐。
   * 空数组直接返回（`IN ()` 在 SQLite 里是语法错误）。
   */
  listByKeys(monsterKeys: string[]): MonsterDropRow[] {
    if (monsterKeys.length === 0) return [];
    const placeholders = monsterKeys.map(() => "?").join(", ");
    return this.db.all<MonsterDropRow>(
      `SELECT * FROM monster_drops WHERE monster_key IN (${placeholders})`,
      monsterKeys,
    );
  }

  /**
   * 全部掉落配置行（管理端「怪物掉落反查」用，#805）
   *
   * 这张表与怪物一一对应（主键 `monster_key`，清单固定），行数就是怪物数量级 ——
   * 反查要按「物品」横向扫全部怪，分页取反而会把答案切碎，一次全读最直白。
   */
  listAll(): MonsterDropRow[] {
    return this.db.all<MonsterDropRow>("SELECT * FROM monster_drops ORDER BY monster_key ASC");
  }

  /** 分页检索（默认按 key 数值升序 —— 与怪物配置页同一动线） */
  list(options: MonsterDropListOptions): MonsterDropRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<MonsterDropRow>(
      `SELECT * FROM monster_drops ${clause}
       ORDER BY ${resolveSort(MONSTER_DROP_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: MonsterDropListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM monster_drops ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: MonsterDropListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("monster_key LIKE ? ESCAPE '\\'");
      params.push(like);
    }
    if (options.source) {
      where.push("source = ?");
      params.push(options.source);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
