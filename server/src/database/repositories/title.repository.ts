import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { TitleRow } from "../rows";
import { TITLE_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 称号列表查询条件 */
export interface TitleListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配名称与描述 */
  keyword?: string;
  /** 获得渠道筛选（upgrade / grant / unavailable） */
  acquireChannel?: string;
  sort?: string;
  order?: string;
}

/**
 * 称号配置数据访问
 *
 * 行有两个来源：#1643 之前只有启动 seed（`seedRow`，INSERT OR IGNORE 幂等），
 * 之后运营可以在管理端手填等级号**新建**（`insert`）与**删除**（`remove`）。
 *
 * 等级号不再是「客户端配置定死的序列」：它是主键，运营想加就加、想删就删；
 * **升级顺序仍只由 `upgrade_order` 决定**（成长列表拖拽），与等级号大小无关 ——
 * 新建一行进不进链、排第几，都走 `upgrade_order`，不看 level。
 */
@Injectable()
export class TitleRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: TitleRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO titles
        (level, label, description, animation, animation_frame_rate, bind_gold, acquire_channel, upgrade_order,
         max_hp, hp_recover, physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.level,
        row.label,
        row.description,
        row.animation,
        row.animation_frame_rate,
        row.bind_gold,
        row.acquire_channel,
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

  /**
   * 新建一行（#1643：等级号由运营手填）
   *
   * 走普通 `INSERT` 而不是 `INSERT OR IGNORE`：撞主键要**报错**，不能静默跳过 ——
   * 跳过等于「接口返回 200 但那一行没变成你填的值」。撞车由上层先查一次再给 409
   * （并发的极端情况落在这里抛 SQLite 约束错，也是失败，不会假成功）。
   */
  insert(row: TitleRow): void {
    this.db.run(
      `INSERT INTO titles
        (level, label, description, animation, animation_frame_rate, bind_gold, acquire_channel, upgrade_order,
         max_hp, hp_recover, physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.level,
        row.label,
        row.description,
        row.animation,
        row.animation_frame_rate,
        row.bind_gold,
        row.acquire_channel,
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

  /** 删除一行（#1643）：只删配置行，不碰玩家存档（与货币物品 / 地图同口径） */
  remove(level: number): { changes: number } {
    return this.db.execute("DELETE FROM titles WHERE level = ?", [level]);
  }

  update(row: TitleRow): { changes: number } {
    return this.db.execute(
      `UPDATE titles SET
         label = ?, description = ?, animation = ?, animation_frame_rate = ?, bind_gold = ?, acquire_channel = ?, upgrade_order = ?,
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
        row.acquire_channel,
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

  findByLevel(level: number): TitleRow | undefined {
    return this.db.get<TitleRow>("SELECT * FROM titles WHERE level = ?", [level]);
  }

  /** 称号成长列表：upgrade 渠道、按顺序号升序（序号与等级号解耦，见 upgrade_order 列注释） */
  listUpgrade(): TitleRow[] {
    return this.db.all<TitleRow>(
      "SELECT * FROM titles WHERE acquire_channel = 'upgrade' ORDER BY upgrade_order ASC",
    );
  }

  /** 当前列表里的最大顺序号（空列表返回 0，方便直接 +1 追加） */
  maxUpgradeOrder(): number {
    return Number(
      this.db.get<{ value: number | null }>("SELECT MAX(upgrade_order) AS value FROM titles WHERE upgrade_order IS NOT NULL")?.value ?? 0,
    );
  }

  /**
   * 重排成长列表（一个事务里落整串新序号）
   *
   * 先全部清空再按新序写回：否则交换两行的中间态会撞部分唯一索引（两个同号）。
   * 调用方（service）负责校验传入集合与 upgrade 渠道的行完全一致。
   */
  reassignUpgradeOrders(orders: { level: number; order: number }[]): void {
    this.db.transaction(() => {
      this.db.run("UPDATE titles SET upgrade_order = NULL WHERE upgrade_order IS NOT NULL");
      for (const { level, order } of orders) {
        this.db.run("UPDATE titles SET upgrade_order = ? WHERE level = ?", [order, level]);
      }
    });
  }

  /** 分页检索（默认按等级升序 —— 称号列表本来就是一张「升级价目表」） */
  list(options: TitleListOptions): TitleRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<TitleRow>(
      `SELECT * FROM titles ${clause}
       ORDER BY ${resolveSort(TITLE_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: TitleListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM titles ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: TitleListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义，否则名称里的 `_`（下划线是单字符通配）会被当成占位符
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    if (options.acquireChannel) {
      where.push("acquire_channel = ?");
      params.push(options.acquireChannel);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
