import { Injectable } from "@nestjs/common";
import { BizCode } from "../../common/constants/biz-code";
import { BizException } from "../../common/errors/biz.exception";
import { skillOf, itemExists } from "../../common/runtime-config-cache";
import { SkillBookRepository, SkillBookListOptions } from "../../database/repositories/skill-book.repository";
import { SkillBookRow } from "../../database/rows";
import { PageResult } from "../../common/interfaces/api-envelope.interface";
import { CreateSkillBookDto, SkillBookDto, SkillBookQueryDto, UpdateSkillBookDto } from "./dto/skill-book.dto";

/**
 * 技能书配置（#2164）
 *
 * 运营自建的运营内容表：一行 = 一本书（背包物品 id → 教会的技能 id）。
 * 不预置任何行 —— 新角色只认基础攻击，其他技能是否可学、用哪本书学，由运营自己配。
 */
@Injectable()
export class SkillBookConfigService {
  constructor(private readonly repo: SkillBookRepository) {}

  list(query: SkillBookQueryDto): PageResult<SkillBookDto> {
    const options: SkillBookListOptions = {
      page: query.page ?? 1,
      size: query.size ?? 20,
      keyword: query.keyword,
      occupation: query.occupation,
      sort: query.sort,
      order: query.order,
    };
    const rows = this.repo.list(options);
    return {
      list: rows.map((row) => SkillBookDto.from(row)),
      total: this.repo.count(options),
      page: options.page,
      size: options.size,
    };
  }

  /** 配置快照用（客户端背包与详情要认得这本书） */
  listRows(): SkillBookRow[] {
    return this.repo.listAll();
  }

  create(dto: CreateSkillBookDto): SkillBookDto {
    if (this.repo.findByKey(dto.id)) {
      throw BizException.conflict(BizCode.SKILL_BOOK_ALREADY_EXISTS, `技能书 id「${dto.id}」已存在`);
    }
    // 一本书同时是两个东西：背包物品 + 技能映射。物品 id 撞已配置表时认领顺序会漂，直接拒。
    if (itemExists(dto.id)) {
      throw BizException.conflict(BizCode.SKILL_BOOK_ALREADY_EXISTS, `物品 id「${dto.id}」已被其它配置表占用`);
    }
    this.assertSkill(dto.skillId);
    const row: SkillBookRow = {
      id: dto.id,
      label: dto.label,
      description: dto.description ?? "",
      icon: dto.icon ?? "",
      skill_id: dto.skillId,
      occupation: dto.occupation ?? "4",
      max_stack: dto.maxStack ?? 999,
      sell_price: dto.sellPrice ?? 0,
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      updated_at: Date.now(),
    };
    this.repo.insert(row);
    return SkillBookDto.from(row);
  }

  update(id: string, dto: UpdateSkillBookDto): SkillBookDto {
    const existing = this.require(id);
    this.assertSkill(dto.skillId);
    const row: SkillBookRow = {
      ...existing,
      label: dto.label,
      description: dto.description,
      icon: dto.icon,
      skill_id: dto.skillId,
      occupation: dto.occupation,
      max_stack: dto.maxStack,
      sell_price: dto.sellPrice,
      bind_on_drop: dto.bindOnDrop ? 1 : 0,
      updated_at: Date.now(),
    };
    this.repo.update(row);
    return SkillBookDto.from(row);
  }

  remove(id: string): { changes: number } {
    this.require(id);
    return this.repo.remove(id);
  }

  private require(id: string): SkillBookRow {
    const row = this.repo.findByKey(id);
    if (!row) throw BizException.notFound(BizCode.SKILL_BOOK_NOT_FOUND, `技能书「${id}」不存在`);
    return row;
  }

  /** 教一个不存在的技能，玩家用书后会得到永远学不会的死条目 */
  private assertSkill(skillId: string): void {
    const skill = skillOf(skillId);
    if (!skill) throw new BizException(BizCode.PARAM_INVALID, `技能「${skillId}」不存在`);
    if (skill.isBasicAttack === true) {
      throw new BizException(BizCode.PARAM_INVALID, "基础攻击默认就会，不需要技能书");
    }
  }
}
