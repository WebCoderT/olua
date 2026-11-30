import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { EquipmentAppearanceRow } from "../rows";

/**
 * 装备外观（#695）—— 单行表 `equipment_appearance`
 *
 * 与 `guide_settings` / `runtime_params` 同一取向：**一行、没有增删**。
 * 四组映射各一列 JSON，「换一个组合的边框」是改那一列里的一个元素，不是加行删行。
 *
 * **写是 upsert**（#1605）：启动不再补行，空库（或运营删了整行）时第一次保存
 * 必须能插进这一行。老实现是纯 `UPDATE ... WHERE id = 1`，影响 0 行也照样返回
 * 成功 —— 与 `equipment_meta`（#1600）同一个坑：接口 200、刷新回退。
 */
@Injectable()
export class EquipmentAppearanceRepository {
  constructor(private readonly db: DatabaseService) {}

  get(): EquipmentAppearanceRow | undefined {
    return this.db.get<EquipmentAppearanceRow>("SELECT * FROM equipment_appearance WHERE id = 1");
  }

  /** 写入整行（缺行则插入；`id` 恒为 1） */
  update(row: EquipmentAppearanceRow): { changes: number } {
    return this.db.execute(
      "INSERT INTO equipment_appearance (id, borders, backgrounds, custom_borders, custom_backgrounds, border_items, background_items, updated_at) " +
        "VALUES (1, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET borders = excluded.borders, backgrounds = excluded.backgrounds, " +
        "custom_borders = excluded.custom_borders, custom_backgrounds = excluded.custom_backgrounds, " +
        "border_items = excluded.border_items, background_items = excluded.background_items, updated_at = excluded.updated_at",
      [row.borders, row.backgrounds, row.custom_borders, row.custom_backgrounds, row.border_items, row.background_items, row.updated_at],
    );
  }
}
