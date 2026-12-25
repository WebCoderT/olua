import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { RoleCreateMailRow } from "../rows";

/**
 * 建号欢迎邮件配置（单行 id=1）
 *
 * 配置表，与 `role_mails`（玩家收件箱）分开：这张表只有运营在管理端改的那一份模板，
 * 新建角色时按它投递一封新信；历史角色不回溯，也不因为改模板而改已发出的信。
 */
@Injectable()
export class RoleCreateMailRepository {
  constructor(private readonly db: DatabaseService) {}

  findOne(): RoleCreateMailRow | undefined {
    return this.db.get<RoleCreateMailRow>("SELECT * FROM role_create_mails WHERE id = 1");
  }

  /** 整行 upsert（单行配置没有「先查再决定 INSERT / UPDATE」的竞态） */
  upsert(row: RoleCreateMailRow): void {
    this.db.run(
      `INSERT INTO role_create_mails
         (id, enabled, title, body, bind_gold, exp, items, ttl_days, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         enabled = excluded.enabled,
         title = excluded.title,
         body = excluded.body,
         bind_gold = excluded.bind_gold,
         exp = excluded.exp,
         items = excluded.items,
         ttl_days = excluded.ttl_days,
         updated_at = excluded.updated_at`,
      [row.enabled, row.title, row.body, row.bind_gold, row.exp, row.items, row.ttl_days, row.updated_at],
    );
  }
}
