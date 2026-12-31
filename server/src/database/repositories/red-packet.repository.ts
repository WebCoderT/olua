import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { RedPacketRow } from "../rows";
import { RED_PACKET_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 红包列表查询条件 */
export interface RedPacketListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 / 描述 */
  keyword?: string;
  sort?: string;
  order?: string;
}

/**
 * 红包数据访问（#1798）
 *
 * 与货币物品 / 回城石同一取向：**可以增删行**，服务端不补出厂行（数据由运营自己添加）。
 * 删除不碰玩家存档 —— 背包里还留着已删 id 的格子只是「认不出的道具」，安静跳过。
 *
 * 使用裁决**不在这里**：额度换算与充值额度累进在 `RolesService.useRedPacket` 里现读库，
 * 运营刚改的额度 / 比例，玩家下一次使用就得按新值算。
 */
@Injectable()
export class RedPacketRepository {
  constructor(private readonly db: DatabaseService) {}

  findByKey(id: string): RedPacketRow | undefined {
    return this.db.get<RedPacketRow>("SELECT * FROM red_packets WHERE id = ?", [id]);
  }

  /** 全部行（配置快照 / 运行时缓存用；顺序 = 额度 → id） */
  listAll(): RedPacketRow[] {
    return this.db.all<RedPacketRow>(
      "SELECT * FROM red_packets ORDER BY amount_yuan ASC, id ASC",
    );
  }

  list(options: RedPacketListOptions): RedPacketRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<RedPacketRow>(
      `SELECT * FROM red_packets ${clause}
       ORDER BY ${resolveSort(RED_PACKET_SORT, options.sort, options.order)}, id ASC
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  count(options: RedPacketListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM red_packets ${clause}`, params);
  }

  insert(row: RedPacketRow): void {
    this.db.run(
      `INSERT INTO red_packets
         (id, label, description, icon, amount_yuan, max_stack, sell_price, bind_on_drop, broadcast_on_gain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.description,
        row.icon,
        row.amount_yuan,
        row.max_stack,
        row.sell_price,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
      ],
    );
  }

  update(row: RedPacketRow): { changes: number } {
    return this.db.execute(
      `UPDATE red_packets SET
         label = ?, description = ?, icon = ?, amount_yuan = ?,
         max_stack = ?, sell_price = ?, bind_on_drop = ?, broadcast_on_gain = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.description,
        row.icon,
        row.amount_yuan,
        row.max_stack,
        row.sell_price,
        row.bind_on_drop,
        row.broadcast_on_gain,
        row.updated_at,
        row.id,
      ],
    );
  }

  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM red_packets WHERE id = ?", [id]);
  }

  private where(options: RedPacketListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
