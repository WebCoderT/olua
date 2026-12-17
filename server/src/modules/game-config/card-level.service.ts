import { BadRequestException, Injectable } from "@nestjs/common";
import { CARD_LEVEL_MAX } from "../../common/constants/card-levels";
import { CardLevelThresholdRepository } from "../../database/repositories/card-level-threshold.repository";
import { RoleCardRepository } from "../../database/repositories/role-card.repository";
import { RoleRepository } from "../../database/repositories/role.repository";
import { MonsterCardRepository } from "../../database/repositories/monster-card.repository";
import { MonsterCardStarRepository } from "../../database/repositories/monster-card-star.repository";
import { decodeStoredRoleData } from "../roles/role-data.util";
import { computeCardAttributes } from "../../common/utils/card-attributes.util";
import { summarizeRoleAttributes, applyAttributeSummary, roleAttributeSourceOf } from "../combat/role-attributes";
import { CardLevelThresholdDto, RoleCardViewDto } from "./dto/card-level.dto";

/**
 * 卡片数量升级（#2152）
 *
 * 门槛全服一套、存在 `card_level_thresholds`；玩家只存 `role_cards.count`。
 * 星级与下一级需求每次现算，不在玩家表里存冗余 star —— 运营改门槛后立刻生效。
 */
@Injectable()
export class CardLevelService {
  constructor(
    private readonly thresholds: CardLevelThresholdRepository,
    private readonly roleCards: RoleCardRepository,
    private readonly roles: RoleRepository,
    private readonly monsterCards: MonsterCardRepository,
    private readonly monsterCardStars: MonsterCardStarRepository,
  ) {}

  listThresholds(): CardLevelThresholdDto[] {
    return this.thresholds.listAll().map((row) => ({
      star: row.star,
      requiredCount: row.required_count,
    }));
  }

  /** 管理端整表提交：星级必须从 1 连续到 10，数量严格递增且为正 */
  updateThresholds(rows: CardLevelThresholdDto[]): CardLevelThresholdDto[] {
    const sorted = [...rows].sort((a, b) => a.star - b.star);
    if (sorted.length !== CARD_LEVEL_MAX) {
      throw new BadRequestException(`卡片等级门槛必须提交 ${CARD_LEVEL_MAX} 档`);
    }
    sorted.forEach((row, i) => {
      const star = i + 1;
      if (row.star !== star) throw new BadRequestException(`星级必须从 1 连续到 ${CARD_LEVEL_MAX}`);
      if (!Number.isInteger(row.requiredCount) || row.requiredCount < 1) {
        throw new BadRequestException(`第 ${star} 星需求张数必须是正整数`);
      }
      if (i > 0 && row.requiredCount <= sorted[i - 1].requiredCount) {
        throw new BadRequestException(`第 ${star} 星需求张数必须大于上一档`);
      }
    });
    const now = Date.now();
    this.thresholds.upsertAll(sorted.map((row) => ({
      star: row.star,
      required_count: row.requiredCount,
      updated_at: now,
    })));
    return this.listThresholds();
  }

  /** 数量 → 星级：0 张 = 0 星，1 张 = 1 星（门槛表的第一行） */
  levelOf(count: number): number {
    const rows = this.thresholds.listAll();
    let star = 0;
    for (const row of rows) {
      if (count < row.required_count) break;
      star = row.star;
    }
    return star;
  }

  /** 玩家全部卡片的当前星级 / 下一级进度；仓库只存数量，这里现算 */
  listRoleCards(roleId: string): RoleCardViewDto[] {
    const rows = this.thresholds.listAll();
    return this.roleCards.listByRole(roleId).map((row) => {
      let star = 0;
      let nextStar = 0;
      let nextRequired = 0;
      for (const level of rows) {
        if (row.count >= level.required_count) { star = level.star; continue; }
        nextStar = level.star;
        nextRequired = level.required_count;
        break;
      }
      return { cardId: row.card_id, count: row.count, star, nextStar, nextRequired };
    });
  }

  /** 管理端直接设定持有数量（验收 / 补发用），星级无需落库，下次读自动按新数量算 */
  setCount(roleId: string, cardId: string, count: number): void {
    if (!Number.isInteger(count) || count < 0) {
      throw new BadRequestException("持有数量必须是非负整数");
    }
    this.roleCards.setCount(roleId, cardId, count);
    this.refreshRoleCardAttributes(roleId);
  }

  /** 设定数量 / 发放后把卡片累积属性重算进角色存档（#2189） */
  private refreshRoleCardAttributes(roleId: string): void {
    const row = this.roles.findByIdAnyZone(roleId);
    if (!row) return;
    const data = decodeStoredRoleData(row.data);
    const held = this.roleCards.listByRole(roleId).map((r) => ({ cardId: r.card_id, count: r.count }));
    const configs = this.monsterCards.listAll().map((r) => ({ id: r.id, attrKey: r.attr_key }));
    const rules = this.monsterCardStars.listAll().map((r) => ({ cardId: r.card_id, targetStar: r.target_star, attrValue: r.attr_value }));
    data.cardAttributes = computeCardAttributes(held, configs, rules, this.listThresholds());
    const summary = summarizeRoleAttributes(roleAttributeSourceOf(row.level, data));
    if (summary) applyAttributeSummary(data, summary);
    this.roles.updateDataKeepRevision(row.id, JSON.stringify(data), Date.now());
  }

  /** 发放 / 扣减卡片数量：负数由调用方负责判业务，仓储保证 count 不小于 0 */
  grant(roleId: string, cardId: string, delta: number): void {
    if (!Number.isInteger(delta) || delta === 0) {
      throw new BadRequestException("卡片数量变动必须是非 0 整数");
    }
    this.roleCards.addCount(roleId, cardId, delta);
  }
}
