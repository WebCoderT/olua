import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { AnnouncementTemplateRow } from "../rows";

/**
 * 物品获取播报模板数据访问
 *
 * 八类途径固定由 `GAIN_BROADCAST_PATHS` 定义，库里没配的行由读取侧用默认模板兜底，
 * 因此**空表也是合法状态** —— 不写出厂行，运营改了哪条才落哪条。
 */
@Injectable()
export class AnnouncementTemplateRepository {
  constructor(private readonly db: DatabaseService) {}

  list(): AnnouncementTemplateRow[] {
    return this.db.all<AnnouncementTemplateRow>(
      "SELECT path, content, enabled, updated_at FROM announcement_templates ORDER BY path",
    );
  }

  findByPath(path: string): AnnouncementTemplateRow | undefined {
    return this.db.get<AnnouncementTemplateRow>(
      "SELECT path, content, enabled, updated_at FROM announcement_templates WHERE path = ?",
      [path],
    );
  }

  upsert(row: AnnouncementTemplateRow): void {
    this.db.run(
      `INSERT INTO announcement_templates (path, content, enabled, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         content = excluded.content,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      [row.path, row.content, row.enabled, row.updated_at],
    );
  }
}
