import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { RoleCardRow } from "../rows";

/** 角色卡片持有数量：只存 count，星级由门槛表现算 */
@Injectable()
export class RoleCardRepository {
  constructor(private readonly db: DatabaseService) {}

  get(roleId: string, cardId: string): RoleCardRow | undefined {
    return this.db.get<RoleCardRow>(
      "SELECT * FROM role_cards WHERE role_id = ? AND card_id = ?",
      [roleId, cardId],
    );
  }

  listByRole(roleId: string): RoleCardRow[] {
    return this.db.all<RoleCardRow>(
      "SELECT * FROM role_cards WHERE role_id = ? ORDER BY card_id ASC",
      [roleId],
    );
  }

  /** 管理端直接设定持有数量（验收用；正常发放走 addCount） */
  setCount(roleId: string, cardId: string, count: number, now = Date.now()): void {
    this.db.run(
      `INSERT INTO role_cards (role_id, card_id, count, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(role_id, card_id) DO UPDATE SET
         count = excluded.count,
         updated_at = excluded.updated_at`,
      [roleId, cardId, count, now],
    );
  }

  /** 增量发放；count 不会小于 0（负数由调用方拒绝，不给静默截断留口子） */
  addCount(roleId: string, cardId: string, delta: number, now = Date.now()): void {
    this.db.run(
      `INSERT INTO role_cards (role_id, card_id, count, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(role_id, card_id) DO UPDATE SET
         count = MAX(0, role_cards.count + excluded.count),
         updated_at = excluded.updated_at`,
      [roleId, cardId, delta, now],
    );
  }
}
