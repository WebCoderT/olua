import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { SoulRow } from "../rows";
import { SOUL_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 战魂列表查询条件 */
export interface SoulListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配名称与描述 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 战魂配置数据访问
 *
 * 与 `TitleRepository` 同构，只少 `acquire_channel` 一列 —— 战魂逐阶购买，
 * 没有「获得渠道」语义；成长列表（#234）与称号同构但**全量行都在列表里**（没有渠道进出）。
 *
 * #1643 起运营可以在管理端手填阶数**新建**（`insert`）与**删除**（`remove`）；
 * 新行照样进成长列表，排序位取当前最大顺序号 +1（`maxUpgradeOrder`），
 * 之后要调整仍只能拖成长列表 —— 阶数大小不决定先后。
 */
@Injectable()
export class SoulRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: SoulRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO souls
        (level, label, description, animation, animation_frame_rate, bind_gold, upgrade_order,
         max_hp, hp_recover, physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.level,
        row.label,
        row.description,
        row.animation,
        row.animation_frame_rate,
        row.bind_gold,
        row.upgrade_order,
        row.max_hp,
        row.hp_recover,
        row.physical_attack_min,
        row.physical_attack_max,
        row.magic_attack_min,
        row.magic_attack_max,
        row.taoist_attack_min,
        row.taoist_attack_max,
        row.physical_defense_min,
        row.physical_defense_max,
        row.magic_defense_min,
        row.magic_defense_max,
        row.taoist_defense_min,
        row.taoist_defense_max,
        row.updated_at,
      ],
    );
  }

  /** 新建一行（#1643：阶数由运营手填，撞主键要报错而不是静默跳过 —— 见 title.repository 同名字段） */
  insert(row: SoulRow): void {
    this.db.run(
      `INSERT INTO souls
        (level, label, description, animation, animation_frame_rate, bind_gold, upgrade_order,
         max_hp, hp_recover, physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.level,
        row.label,
        row.description,
        row.animation,
        row.animation_frame_rate,
        row.bind_gold,
        row.upgrade_order,
        row.max_hp,
        row.hp_recover,
        row.physical_attack_min,
        row.physical_attack_max,
        row.magic_attack_min,
        row.magic_attack_max,
        row.taoist_attack_min,
        row.taoist_attack_max,
        row.physical_defense_min,
        row.physical_defense_max,
        row.magic_defense_min,
        row.magic_defense_max,
        row.taoist_defense_min,
        row.taoist_defense_max,
        row.updated_at,
      ],
    );
  }

  /** 删除一行（#1643）：只删配置行，不碰玩家存档 */
  remove(level: number): { changes: number } {
    return this.db.execute("DELETE FROM souls WHERE level = ?", [level]);
  }

  update(row: SoulRow): { changes: number } {
    return this.db.execute(
      `UPDATE souls SET
         label = ?, description = ?, animation = ?, animation_frame_rate = ?, bind_gold = ?, upgrade_order = ?,
         max_hp = ?, hp_recover = ?,
         physical_attack_min = ?, physical_attack_max = ?, magic_attack_min = ?, magic_attack_max = ?,
         taoist_attack_min = ?, taoist_attack_max = ?, physical_defense_min = ?, physical_defense_max = ?,
         magic_defense_min = ?, magic_defense_max = ?, taoist_defense_min = ?, taoist_defense_max = ?,
         updated_at = ?
       WHERE level = ?`,
      [
        row.label,
        row.description,
        row.animation,
        row.animation_frame_rate,
        row.bind_gold,
        row.upgrade_order,
        row.max_hp,
        row.hp_recover,
        row.physical_attack_min,
        row.physical_attack_max,
        row.magic_attack_min,
        row.magic_attack_max,
        row.taoist_attack_min,
        row.taoist_attack_max,
        row.physical_defense_min,
        row.physical_defense_max,
        row.magic_defense_min,
        row.magic_defense_max,
        row.taoist_defense_min,
        row.taoist_defense_max,
        row.updated_at,
        row.level,
      ],
    );
  }

  findByLevel(level: number): SoulRow | undefined {
    return this.db.get<SoulRow>("SELECT * FROM souls WHERE level = ?", [level]);
  }

  /** 战魂成长列表：全部行按顺序号升序（全量在列表里，无渠道过滤 —— 与称号不同） */
  listUpgrade(): SoulRow[] {
    return this.db.all<SoulRow>("SELECT * FROM souls ORDER BY upgrade_order ASC");
  }

  /** 当前列表里的最大顺序号（空列表返回 0，方便新建时直接 +1 追加到链尾） */
  maxUpgradeOrder(): number {
    return Number(
      this.db.get<{ value: number | null }>("SELECT MAX(upgrade_order) AS value FROM souls WHERE upgrade_order IS NOT NULL")
        ?.value ?? 0,
    );
  }

  /**
   * 重排成长列表（一个事务里落整串新序号）
   *
   * 先全部清空再按新序写回：否则交换两行的中间态会撞部分唯一索引（两个同号）。
   * 调用方（service）负责校验传入集合与全部阶数一致。
   */
  reassignUpgradeOrders(orders: { level: number; order: number }[]): void {
    this.db.transaction(() => {
      this.db.run("UPDATE souls SET upgrade_order = NULL");
      for (const { level, order } of orders) {
        this.db.run("UPDATE souls SET upgrade_order = ? WHERE level = ?", [order, level]);
      }
    });
  }

  /** 分页检索（默认按阶数升序） */
  list(options: SoulListOptions): SoulRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<SoulRow>(
      `SELECT * FROM souls ${clause}
       ORDER BY ${resolveSort(SOUL_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: SoulListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM souls ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: SoulListOptions): { clause: string; params: SqlParam[] } {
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
