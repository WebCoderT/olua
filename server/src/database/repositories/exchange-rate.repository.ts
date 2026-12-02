import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { ExchangeRateRow } from "../rows";

/**
 * 兑换比例数据访问（#1798）
 *
 * 全服单行（id 恒 1），**空表是合法状态**：运营还没配时 `get()` 返回 undefined，
 * 红包使用接口据此明确报错，不静默按 1:1 兜底。
 *
 * 不进运行时缓存：兑换是「点一下就到账」的资金路径，必须现读库，
 * 运营改完比例的下一发红包就得按新值算。
 */
@Injectable()
export class ExchangeRateRepository {
  constructor(private readonly db: DatabaseService) {}

  get(): ExchangeRateRow | undefined {
    return this.db.get<ExchangeRateRow>("SELECT * FROM exchange_rates WHERE id = 1");
  }

  /** 写入（首次配置 = 建行，之后 = 覆盖；单行表没有删除语义） */
  upsert(bindGoldPerYuan: number, updatedAt: number): ExchangeRateRow {
    const row: ExchangeRateRow = { id: 1, bind_gold_per_yuan: bindGoldPerYuan, updated_at: updatedAt };
    this.db.run(
      `INSERT INTO exchange_rates (id, bind_gold_per_yuan, updated_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET bind_gold_per_yuan = excluded.bind_gold_per_yuan,
                                     updated_at = excluded.updated_at`,
      [row.bind_gold_per_yuan, row.updated_at],
    );
    return row;
  }
}
