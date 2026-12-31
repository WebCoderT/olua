import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { DrugRow } from "../rows";
import { DRUG_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 药品列表查询条件 */
export interface DrugListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 药品数据访问（#253 / #2359）
 *
 * 行来自配置快照导入（`seedRow`，INSERT OR IGNORE 幂等）；#2359 起管理端可**删除**行
 * （只删配置行，不碰玩家存档；启动不回落出厂数据，删掉的药重启后不会回来）。
 * 没有对外的 `insert`：药品 id 与效果字段形态特殊，不走物品新建口径。
 */
@Injectable()
export class DrugRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: DrugRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO drugs
        (id, label, description, icon, level, sell_price, max_stack, cooldown,
         effect_hp, effect_mp, effect_hp_percent, effect_mp_percent, bind_on_drop, broadcast_on_gain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.description,
        row.icon,
        row.level,
        row.sell_price,
        row.max_stack,
        row.cooldown,
        row.effect_hp,
        row.effect_mp,
        row.effect_hp_percent,
        row.effect_mp_percent,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
      ],
    );
  }

  /**
   * 老库补图标（#603 第十域）：只在 icon 还是空串时填，**不覆盖**运营改过的值
   *
   * 存量库的行是「没有 icon 列」的老形态，`seedRow` 的 INSERT OR IGNORE 会整行跳过,
   * 没有这一步老库里 11 种药会集体没图标（客户端已不再自带图标）。
   * @returns 实际回填的行数（只用于启动日志）
   */
  backfillIcon(row: DrugRow): number {
    return this.db.execute("UPDATE drugs SET icon = ? WHERE id = ? AND icon = ''", [row.icon, row.id]).changes;
  }

  update(row: DrugRow): { changes: number } {
    return this.db.execute(
      `UPDATE drugs SET
         label = ?, description = ?, icon = ?, level = ?, sell_price = ?, max_stack = ?, cooldown = ?,
         effect_hp = ?, effect_mp = ?, effect_hp_percent = ?, effect_mp_percent = ?,
         bind_on_drop = ?, broadcast_on_gain = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.description,
        row.icon,
        row.level,
        row.sell_price,
        row.max_stack,
        row.cooldown,
        row.effect_hp,
        row.effect_mp,
        row.effect_hp_percent,
        row.effect_mp_percent,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
        row.id,
      ],
    );
  }

  /** 删除药品配置行（#2359；只删配置，不碰玩家背包与掉落引用） */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM drugs WHERE id = ?", [id]);
  }

  findByKey(id: string): DrugRow | undefined {
    return this.db.get<DrugRow>("SELECT * FROM drugs WHERE id = ?", [id]);
  }

  /** 分页检索（默认按 id 升序 —— 8 行的小表，id 字典序即血药组在前蓝药组在后的分组习惯） */
  list(options: DrugListOptions): DrugRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<DrugRow>(
      `SELECT * FROM drugs ${clause}
       ORDER BY ${resolveSort(DRUG_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: DrugListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM drugs ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: DrugListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
