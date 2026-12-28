import { Injectable } from "@nestjs/common";
import { newId } from "../../common/utils/id.util";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { DropTableRepository } from "../../database/repositories/drop-table.repository";
import { MonsterDropRepository, MonsterDropListOptions } from "../../database/repositories/monster-drop.repository";
import { MonsterRepository } from "../../database/repositories/monster.repository";
import { MonsterCardRepository } from "../../database/repositories/monster-card.repository";
import { DropTableRow, MonsterDropRow } from "../../database/rows";
import { itemExists } from "../../common/runtime-config-cache";
import {
  AdminDropTableDto,
  CreateDropTableDto,
  DropTableDto,
  DropTableListDto,
  DropTableQueryDto,
  MonsterDropDto,
  MonsterDropQueryDto,
  UpdateDropTableDto,
  UpdateMonsterDropDto,
} from "./dto/drop.dto";

/** 默认页大小：怪表一页装得下全部具名表；每怪列表沿用 20/50/100 的分页习惯 */
const DEFAULT_PAGE_SIZE = 20;

/**
 * 掉落配置（#254）业务
 *
 * 两张表两种纪律：
 * - `drop_tables` **允许动态增删**（运营自建新表给多怪复用，同 mall_prices 定位）；
 * - `monster_drops` 与怪物一一对应，只许 PATCH 整份替换。
 *
 * **缺行 = 走兜底**（#1551）：新建怪物不建掉落行，所以读接口对「有怪物、没有掉落行」
 * 返回 `source = 'none'` 的默认态而不是 404 —— 那是合法状态，不是错误；
 * 写接口缺行时插入（`upsert`），「一一对应」由第一次保存建立，存量库不用迁移。
 * 只有**怪物本身不存在**才是 404（`MONSTER_NOT_FOUND`）。
 *
 * 出厂行由管理端导入的配置快照带进来（#655 / #1520），这里不再有 seed：
 * 代码里没有「第三份掉落表」，库里就是全部。JSON 列（picks / entries）的结构校验收在这里
 * （goodId 要查物品总表、picks 是联合类型），DTO 只负责 whitelist 认键。
 * 服务端掉落结算直读这两张表（与 monsters 表同一读法，改表即时生效）。
 */
@Injectable()
export class DropConfigService {
  constructor(
    private readonly dropTablesRepo: DropTableRepository,
    private readonly monsterDropsRepo: MonsterDropRepository,
    private readonly monstersRepo: MonsterRepository,
    private readonly monsterCardsRepo: MonsterCardRepository,
  ) {}

  // —— 具名掉落表（CRUD）——

  listTables(): DropTableListDto {
    const rows = this.dropTablesRepo.list();
    return { list: rows.map(DropTableDto.from), total: rows.length };
  }

  /**
   * 管理端「掉落配置」页的分页检索（#2181）
   *
   * `listTables` 保持全量给客户端快照直读，这里单独做管理端分页 —— 两处口径不能混：
   * 快照要全部表，列表要分页 + 筛选 + 展示派生统计。具名表量小（几十张），先全量取再内存
   * 筛选/切片即可；引用数用 repo 现成的 countMonsterReferences（删表校验同一口径）。
   */
  listAdminTables(query: DropTableQueryDto): PageResult<AdminDropTableDto> {
    const page = query.page ?? 1;
    const size = query.size ?? DEFAULT_PAGE_SIZE;
    const keyword = query.keyword?.trim().toLowerCase();

    let rows = this.dropTablesRepo.list().map((row) => {
      const table = DropTableDto.from(row);
      return AdminDropTableDto.fromTable(table, this.dropTablesRepo.countMonsterReferences(table.id));
    });

    if (keyword) {
      rows = rows.filter(
        (table) =>
          table.id.toLowerCase().includes(keyword) ||
          table.note.toLowerCase().includes(keyword) ||
          table.entries.some((entry) => entry.goodId.toLowerCase().includes(keyword)),
      );
    }
    if (query.goodId) {
      rows = rows.filter((table) => table.entries.some((entry) => entry.goodId === query.goodId));
    }
    if (query.referenced === "referenced") rows = rows.filter((table) => table.refCount > 0);
    if (query.referenced === "unreferenced") rows = rows.filter((table) => table.refCount === 0);
    if (query.kind) rows = rows.filter((table) => table.entries.some((entry) => (entry.kind ?? "item") === query.kind));

    const total = rows.length;
    const start = (page - 1) * size;
    return { list: rows.slice(start, start + size), total, page, size };
  }

  createTable(dto: CreateDropTableDto): DropTableDto {
    const entries = this.assertEntries(dto.entries);
    const picks = this.assertPicks(dto.picks, "抽取次数");
    const id = newId();
    const row: DropTableRow = { id, note: dto.note.trim(), picks: JSON.stringify(picks), entries: JSON.stringify(entries), updated_at: Date.now() };
    this.dropTablesRepo.insert(row);
    return DropTableDto.from(this.requireTable(id));
  }

  updateTable(id: string, dto: UpdateDropTableDto): DropTableDto {
    const existing = this.requireTable(id);
    const note = dto.note === undefined ? existing.note : dto.note.trim();
    const picks = dto.picks === undefined ? JSON.parse(existing.picks) : this.assertPicks(dto.picks, "抽取次数");
    const entries = dto.entries === undefined ? JSON.parse(existing.entries) : this.assertEntries(dto.entries);
    const next: DropTableRow = { id: existing.id, note, picks: JSON.stringify(picks), entries: JSON.stringify(entries), updated_at: Date.now() };
    this.dropTablesRepo.update(next);
    return DropTableDto.from(this.requireTable(id));
  }

  removeTable(id: string): void {
    this.requireTable(id);
    const references = this.dropTablesRepo.countMonsterReferences(id);
    if (references > 0) {
      throw new BizException(BizCode.PARAM_INVALID, `掉落表 ${id} 仍被 ${references} 只怪物引用，先解除引用再删除`);
    }
    this.dropTablesRepo.remove(id);
  }

  // —— 每怪掉落配置（list + PATCH 整份替换）——

  listMonsterDrops(query: MonsterDropQueryDto): PageResult<MonsterDropDto> {
    const options: MonsterDropListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      source: query.source,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.monsterDropsRepo.list(options);
    const total = this.monsterDropsRepo.count(options);
    return { list: rows.map(MonsterDropDto.from), total, page: options.page, size: options.size };
  }

  /**
   * 单只怪的掉落配置（管理端怪物列表的弹窗回填用）
   *
   * 与列表同一个 `MonsterDropDto`，只是单条 —— 写入仍然只有 `updateMonsterDrop` 一条路。
   *
   * **缺行不是错误**（#1551）：`monster_drops` 的语义是「没有行 = 走兜底」，
   * 而新建怪物不建行，所以管理端新加的怪一打开弹窗就会命中「没有行」。
   * 这里返回 `source = 'none'` 的默认态；只有**怪物本身不存在**才 404。
   */
  getMonsterDrop(monsterKey: string): MonsterDropDto {
    return MonsterDropDto.from(this.monsterDropOf(monsterKey));
  }

  /**
   * 整份替换一只怪的掉落引用：只认 `tableId`。
   *
   * 旧配置里的怪物级 picks / entries / bind_drops 都不再是有效覆盖：保存一次就清掉，
   * 读取与结算也一律忽略它们 —— 「怎么掉」只在掉落表里配。
   */
  updateMonsterDrop(monsterKey: string, dto: UpdateMonsterDropDto): MonsterDropDto {
    const existing = this.monsterDropOf(monsterKey);
    const tableId = dto.tableId ?? null;
    if (tableId) {
      if (!this.dropTablesRepo.findByKey(tableId)) {
        throw BizException.notFound(BizCode.DROP_TABLE_NOT_FOUND, `掉落表 ${tableId} 不存在`);
      }
    }
    const next: MonsterDropRow = {
      monster_key: existing.monster_key,
      source: tableId ? "table" : "none",
      table_id: tableId,
      picks: null,
      entries: null,
      bind_drops: 0,
      updated_at: Date.now(),
    };
    this.monsterDropsRepo.upsert(next);
    return MonsterDropDto.from(this.monsterDropOf(monsterKey));
  }

  // —— 内部 ——

  private requireTable(id: string): DropTableRow {
    const row = this.dropTablesRepo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.DROP_TABLE_NOT_FOUND, `掉落表 ${id} 不存在`);
    return row;
  }

  /**
   * 取一只怪的掉落行；**没有行时给出「走兜底」的默认行**（#1551）
   *
   * 默认行的 `updated_at` 用 0：语义是「从未配置过」，不是「刚改过」。
   * 只有怪物本身不在 `monsters` 里才 404（与 `game-config.service.ts` 同一口径）。
   */
  private monsterDropOf(monsterKey: string): MonsterDropRow {
    const row = this.monsterDropsRepo.findByKey(monsterKey);
    if (row) return row;
    if (!this.monstersRepo.findByKey(monsterKey)) {
      throw BizException.notFound(BizCode.MONSTER_NOT_FOUND, `怪物 ${monsterKey} 不存在`);
    }
    return {
      monster_key: monsterKey,
      source: "none",
      table_id: null,
      picks: null,
      entries: null,
      bind_drops: 0,
      updated_at: 0,
    };
  }

  /**
   * 抽取次数校验：数字（≥1 整数）或 [min, max]（1 ≤ min ≤ max 整数）
   * DTO 里是 unknown（联合类型声明式校验很拧巴），在这里统一判。
   */
  private assertPicks(picks: unknown, label: string): [number, number] {
    if (typeof picks === "number") {
      if (!Number.isInteger(picks) || picks < 1) {
        throw new BizException(BizCode.PARAM_INVALID, `${label}必须是 ≥1 的整数（或 [最小, 最大] 区间）`);
      }
      return [picks, picks];
    }
    if (Array.isArray(picks) && picks.length === 2) {
      const [min, max] = picks;
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || min > max) {
        throw new BizException(BizCode.PARAM_INVALID, `${label}区间必须是 1 ≤ 最小 ≤ 最大 的整数`);
      }
      return [min, max];
    }
    throw new BizException(BizCode.PARAM_INVALID, `${label}必须是数字或 [最小, 最大] 区间`);
  }

  /**
   * 条目池校验：goodId 必须是真实存在的物品（装备变体 / 药品 / 物品 / 货币道具 / 升级卷轴
   * 五张表之一，`itemExists` 统一认），count 区间 0 ≤ min ≤ max。weight / chance 的单字段
   * 范围已由 DTO 挡过。
   */
  private assertEntries(entries: Array<{ kind?: "item" | "card"; goodId: string; weight?: number }>): Array<{ kind: "item" | "card"; goodId: string; weight: number }> {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new BizException(BizCode.PARAM_INVALID, "条目池不能为空（掉不出东西的表不如不建）");
    }
    return entries.map((entry, index) => {
      const where = `条目[${index}]`;
      const kind = entry.kind ?? "item";
      if (kind === "card") {
        if (!this.monsterCardsRepo.findById(entry.goodId)) {
          throw new BizException(BizCode.PARAM_INVALID, `${where} 的卡片 ${entry.goodId} 不存在`);
        }
      } else if (!itemExists(entry.goodId)) {
        throw new BizException(BizCode.PARAM_INVALID, `${where} 的物品 ${entry.goodId} 不在物品总表里`);
      }
      const weight = entry.weight ?? 1;
      if (!Number.isFinite(weight) || weight < 0) {
        throw new BizException(BizCode.PARAM_INVALID, `${where} 的权重必须是非负数字`);
      }
      return { kind, goodId: entry.goodId, weight };
    });
  }

}
