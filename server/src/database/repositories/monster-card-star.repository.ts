import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { MonsterCardStarRow } from "../rows";

/**
 * 卡片星级合成规则数据访问（#2147）
 *
 * 一行 = 某张卡升到某一星的规则，(card_id, target_star) 联合主键。
 * 规则随卡片走：删卡时 service 层级联删本表全部行；改卡的 max_star 不自动补 / 删规则
 * （缺行 = 那一星不能合成，空表不回落出厂值，与项目口径一致）。
 */
@Injectable()
export class MonsterCardStarRepository {
  constructor(private readonly db: DatabaseService) {}

  find(cardId: string, targetStar: number): MonsterCardStarRow | undefined {
    return this.db.get<MonsterCardStarRow>(
      "SELECT * FROM monster_card_stars WHERE card_id = ? AND target_star = ?",
      [cardId, targetStar],
    );
  }

  /** 某张卡的全部规则（合成链 2 星往上；配置快照用） */
  listByCard(cardId: string): MonsterCardStarRow[] {
    return this.db.all<MonsterCardStarRow>(
      "SELECT * FROM monster_card_stars WHERE card_id = ? ORDER BY target_star ASC",
      [cardId],
    );
  }

  /** 全部行（配置快照用：card_id + target_star 升序） */
  listAll(): MonsterCardStarRow[] {
    return this.db.all<MonsterCardStarRow>(
      "SELECT * FROM monster_card_stars ORDER BY card_id ASC, target_star ASC",
    );
  }

  insert(row: MonsterCardStarRow): void {
    this.db.run(
      `INSERT INTO monster_card_stars (card_id, target_star, materials, attr_value, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [row.card_id, row.target_star, row.materials, row.attr_value, row.updated_at],
    );
  }

  update(row: MonsterCardStarRow): { changes: number } {
    return this.db.execute(
      `UPDATE monster_card_stars SET materials = ?, attr_value = ?, updated_at = ?
       WHERE card_id = ? AND target_star = ?`,
      [row.materials, row.attr_value, row.updated_at, row.card_id, row.target_star],
    );
  }

  remove(cardId: string, targetStar: number): { changes: number } {
    return this.db.execute(
      "DELETE FROM monster_card_stars WHERE card_id = ? AND target_star = ?",
      [cardId, targetStar],
    );
  }

  /** 级联删某张卡的全部星级规则（删卡时调用） */
  removeByCard(cardId: string): { changes: number } {
    return this.db.execute("DELETE FROM monster_card_stars WHERE card_id = ?", [cardId]);
  }
}
