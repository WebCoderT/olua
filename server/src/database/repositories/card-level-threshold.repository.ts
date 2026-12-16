import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { CardLevelThresholdRow } from "../rows";

/** 卡片数量升级门槛：全服一套，读写都按 star 主键，不做角色维度 */
@Injectable()
export class CardLevelThresholdRepository {
  constructor(private readonly db: DatabaseService) {}

  listAll(): CardLevelThresholdRow[] {
    return this.db.all<CardLevelThresholdRow>(
      "SELECT * FROM card_level_thresholds ORDER BY star ASC",
    );
  }

  findByStar(star: number): CardLevelThresholdRow | undefined {
    return this.db.get<CardLevelThresholdRow>(
      "SELECT * FROM card_level_thresholds WHERE star = ?",
      [star],
    );
  }

  /** 整表替换（管理端统一配置一次提交 10 档） */
  upsertAll(rows: CardLevelThresholdRow[]): void {
    this.db.transaction(() => {
      for (const row of rows) {
        this.db.run(
          `INSERT INTO card_level_thresholds (star, required_count, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(star) DO UPDATE SET required_count = excluded.required_count, updated_at = excluded.updated_at`,
          [row.star, row.required_count, row.updated_at],
        );
      }
    });
  }
}
