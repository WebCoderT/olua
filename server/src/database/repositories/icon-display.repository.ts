import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { IconDisplayRow } from "../rows";

/**
 * 通用图标展示配置（`icon_display` 表）
 *
 * 按「实体类型 + 行 id」定位一条展示口径（动态 / 48×48 偏移缩放 / 帧率 / 特效动作分组）。
 * 资源路径不在这里 —— 称号读 `titles.animation`，特效读 `effects.resource`，避免第二份真相。
 *
 * 写入走 UPSERT（整份覆盖的幂等操作，与 equip_aligns 同口径）；读取一次整表下发快照，
 * 数量级是「配了图标的称号 + 特效」，几十行，不分页。
 */
@Injectable()
export class IconDisplayRepository {
  constructor(private readonly db: DatabaseService) {}

  listAll(): IconDisplayRow[] {
    return this.db.all<IconDisplayRow>("SELECT * FROM icon_display ORDER BY kind ASC, ref_id ASC");
  }

  get(kind: string, refId: number): IconDisplayRow | undefined {
    return this.db.get<IconDisplayRow>("SELECT * FROM icon_display WHERE kind = ? AND ref_id = ?", [kind, refId]);
  }

  /** 整份 upsert（有则覆盖，无则插入） */
  upsert(row: IconDisplayRow): void {
    this.db.run(
      `INSERT INTO icon_display (kind, ref_id, animated, offset_x, offset_y, scale, frame_rate, action, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(kind, ref_id) DO UPDATE SET
         animated   = excluded.animated,
         offset_x   = excluded.offset_x,
         offset_y   = excluded.offset_y,
         scale      = excluded.scale,
         frame_rate = excluded.frame_rate,
         action     = excluded.action,
         updated_at = excluded.updated_at`,
      [row.kind, row.ref_id, row.animated, row.offset_x, row.offset_y, row.scale, row.frame_rate, row.action, row.updated_at],
    );
  }

  remove(kind: string, refId: number): void {
    this.db.run("DELETE FROM icon_display WHERE kind = ? AND ref_id = ?", [kind, refId]);
  }
}
