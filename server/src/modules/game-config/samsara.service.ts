import { Injectable } from "@nestjs/common";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import {
  normalizeSamsaraBonuses,
  parseSamsaraBonuses,
  SAMSARA_MATERIAL_TYPES,
  samsaraBonusProblem,
} from "../../common/constants/samsara";
import { newId } from "../../common/utils/id.util";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { ItemRepository } from "../../database/repositories/item.repository";
import { SamsaraRepository, SamsaraPathListOptions } from "../../database/repositories/samsara.repository";
import { SamsaraCostRow, SamsaraPathRow } from "../../database/rows";
import {
  CreateSamsaraPathDto,
  RemoveSamsaraPathResultDto,
  ReorderSamsaraDto,
  SamsaraBonusesDto,
  SamsaraCostDto,
  SamsaraCostInputDto,
  SamsaraPathDto,
  SamsaraPathQueryDto,
  UpdateSamsaraPathDto,
} from "./dto/samsara.dto";

const DEFAULT_PAGE_SIZE = 100;

/**
 * 六道轮回配置（#2148）
 *
 * 只做管理端配置：一道一行的固定加成 + 晋升下一道的材料，顺序由整链重排维护。
 * 玩家晋升（扣材料 → 改存档 → 重算属性）与破甲率接伤害公式都在后续批次，
 * 本批的快照段只是把同一份配置先下发（客户端暂不消费）。
 *
 * 加成只生效**当前道**这一行，不叠加低阶道（与贵族只最高档生效同口径）。
 */
@Injectable()
export class SamsaraConfigService {
  constructor(
    private readonly repo: SamsaraRepository,
    private readonly items: ItemRepository,
  ) {}

  list(query: SamsaraPathQueryDto): PageResult<SamsaraPathDto> {
    const options: SamsaraPathListOptions = {
      page: query.page ?? 1,
      size: query.size ?? DEFAULT_PAGE_SIZE,
      keyword: query.keyword,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.repo.list(options);
    const costs = this.repo.listCostsByPaths(rows.map((row) => row.id));
    return {
      list: rows.map((row) => this.dtoOf(row, (costs.get(row.id) ?? []).map((cost) => this.costRowDtoOf(cost)))),
      total: this.repo.count(options),
      page: options.page,
      size: options.size,
    };
  }

  /** 快照用：全量按晋升顺序（与管理端拖拽结果同序） */
  listForSnapshot(): SamsaraPathDto[] {
    const rows = this.repo.listAll();
    const costs = this.repo.listCostsByPaths(rows.map((row) => row.id));
    return rows.map((row) => this.dtoOf(row, (costs.get(row.id) ?? []).map((cost) => this.costRowDtoOf(cost))));
  }

  create(dto: CreateSamsaraPathDto): SamsaraPathDto {
    this.assertBonuses(dto.bonuses);
    this.assertCosts(dto.costs ?? []);
    const now = Date.now();
    const row: SamsaraPathRow = {
      id: newId(),
      label: dto.label,
      sort_order: this.repo.nextSortOrder(),
      description: dto.description ?? "",
      icon: dto.icon ?? "",
      bonuses: JSON.stringify(normalizeSamsaraBonuses(dto.bonuses)),
      updated_at: now,
    };
    return this.repo.transaction(() => {
      this.repo.insert(row);
      this.repo.replaceCosts(row.id, dto.costs ?? []);
      return this.dtoOf(row, (dto.costs ?? []).map((cost, index) => this.costDtoOf(cost, index)));
    });
  }

  update(id: string, dto: UpdateSamsaraPathDto): SamsaraPathDto {
    const row = this.requireRow(id);
    if (dto.bonuses !== undefined) this.assertBonuses(dto.bonuses);
    if (dto.costs !== undefined) this.assertCosts(dto.costs);
    const next: SamsaraPathRow = {
      ...row,
      label: dto.label ?? row.label,
      description: dto.description ?? row.description,
      icon: dto.icon ?? row.icon,
      bonuses:
        dto.bonuses === undefined ? row.bonuses : JSON.stringify(normalizeSamsaraBonuses(dto.bonuses)),
      updated_at: Date.now(),
    };
    return this.repo.transaction(() => {
      this.repo.update(next);
      if (dto.costs !== undefined) this.repo.replaceCosts(id, dto.costs);
      const costs = dto.costs
        ? dto.costs.map((cost, index) => this.costDtoOf(cost, index))
        : this.repo.listCosts(id).map((cost) => this.costRowDtoOf(cost));
      return this.dtoOf(next, costs);
    });
  }

  remove(id: string): RemoveSamsaraPathResultDto {
    this.requireRow(id);
    return this.repo.transaction(() => {
      const removedCosts = this.repo.countCosts(id);
      const removed = this.repo.remove(id).changes;
      return { id, removed, removedCosts };
    });
  }

  reorder(dto: ReorderSamsaraDto): SamsaraPathDto[] {
    const all = this.repo.listAll();
    const ids = dto.ids;
    const unique = new Set(ids);
    const sameSet =
      unique.size === ids.length &&
      ids.length === all.length &&
      all.every((row) => unique.has(row.id));
    if (!sameSet) {
      throw new BizException(
        BizCode.PARAM_INVALID,
        `ids 必须与当前全部六道行一一对应（当前 ${all.length} 行，收到 ${ids.length} 个 id）`,
      );
    }
    this.repo.reorder(ids);
    return this.listForSnapshot();
  }

  private requireRow(id: string): SamsaraPathRow {
    const row = this.repo.findById(id);
    if (!row) throw BizException.notFound(BizCode.NOT_FOUND, `六道配置 ${id} 不存在`);
    return row;
  }

  private assertBonuses(bonuses: SamsaraBonusesDto | undefined): void {
    const problem = samsaraBonusProblem(bonuses);
    if (problem) throw new BizException(BizCode.PARAM_INVALID, problem);
  }

  /** 材料必须是 items 表里的 MATERIAL / OTHER：候选清单由管理端 EntityPickButton 给，服务端再验一次 */
  private assertCosts(costs: ReadonlyArray<SamsaraCostInputDto>): void {
    const seen = new Set<string>();
    for (const cost of costs) {
      if (seen.has(cost.goodId)) {
        throw new BizException(BizCode.PARAM_INVALID, `同一种材料 ${cost.goodId} 不能重复配置，改数量即可`);
      }
      seen.add(cost.goodId);
      const item = this.items.findByKey(cost.goodId);
      const type = String(item?.type ?? "").toLowerCase();
      if (!item || !SAMSARA_MATERIAL_TYPES.some((allowed) => allowed === type)) {
        throw new BizException(BizCode.PARAM_INVALID, `材料 ${cost.goodId} 不是可配置的物品（只收 MATERIAL / OTHER）`);
      }
    }
  }

  private dtoOf(row: SamsaraPathRow, costs: ReadonlyArray<SamsaraCostDto>): SamsaraPathDto {
    return {
      id: row.id,
      label: row.label,
      sortOrder: row.sort_order,
      description: row.description,
      icon: row.icon,
      bonuses: parseSamsaraBonuses(row.bonuses) as SamsaraBonusesDto,
      costs: [...costs],
      updatedAt: row.updated_at,
    };
  }

  private costRowDtoOf(row: SamsaraCostRow): SamsaraCostDto {
    return { goodId: row.good_id, count: row.count, sortOrder: row.sort_order };
  }

  private costDtoOf(cost: SamsaraCostInputDto, index: number): SamsaraCostDto {
    return { goodId: cost.goodId, count: cost.count, sortOrder: index };
  }
}
