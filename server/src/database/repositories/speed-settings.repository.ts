import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { SpeedSettingsRow } from "../rows";

/**
 * 动作速度与移动速度（#2391）—— 单行表 `speed_settings`
 *
 * 与 `guide_settings` 同一取向：**一行、没有增删**，出厂行由管理端导入的配置快照带进来
 * （INSERT OR IGNORE 幂等，运营改过的值不会被覆盖回去）。启动不补行、不写默认值。
 */
@Injectable()
export class SpeedSettingsRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 单行（已存在则跳过） */
  seed(row: SpeedSettingsRow): void {
    this.db.run(
      "INSERT OR IGNORE INTO speed_settings (id, role_speed_rate, monster_speed_rate, walk_speed, run_speed, updated_at) VALUES (1, ?, ?, ?, ?, ?)",
      [row.role_speed_rate, row.monster_speed_rate, row.walk_speed, row.run_speed, row.updated_at],
    );
  }

  get(): SpeedSettingsRow | undefined {
    return this.db.get<SpeedSettingsRow>("SELECT * FROM speed_settings WHERE id = 1");
  }

  update(row: SpeedSettingsRow): { changes: number } {
    return this.db.execute(
      "UPDATE speed_settings SET role_speed_rate = ?, monster_speed_rate = ?, walk_speed = ?, run_speed = ?, updated_at = ? WHERE id = 1",
      [row.role_speed_rate, row.monster_speed_rate, row.walk_speed, row.run_speed, row.updated_at],
    );
  }
}
