import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { SkillRow } from "../rows";
import { SKILL_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 技能列表查询条件 */
export interface SkillListOptions {
  page: number;
  size: number;
  /** 归属筛选：role | monster（不传 = 两边都要） */
  owner?: string;
  /** 关键字：模糊匹配 id / 名称 / 动作 / 描述 */
  keyword?: string;
  category?: string;
  occupation?: string;
  behavior?: string;
  targetType?: string;
  canAuto?: boolean;
  basicAttack?: boolean;
  hasStatus?: boolean;
  hasEffect?: boolean;
  minLevelReq?: number;
  maxLevelReq?: number;
  sort?: string;
  order?: string;
}

/**
 * 技能表的列 → 取值（**加字段只改这一张表**）
 *
 * 这个仓储有三条写语句（seed / insert / update），以前每加一列要同时改三处 SQL ——
 * #603 第十一域加 `occupation` 与 `push_distance` 时正好踩上这个坑的边界，
 * 索性收成一份声明：列名与取值同源，三条语句都由它拼出来，漏一处的可能性归零。
 */
const SKILL_COLUMNS: Array<[string, (row: SkillRow) => SqlParam]> = [
  ["id", (row) => row.id],
  ["owner", (row) => row.owner],
  ["label", (row) => row.label],
  ["icon", (row) => row.icon],
  ["category", (row) => row.category],
  ["target_type", (row) => row.target_type],
  ["action", (row) => row.action],
  ["distance", (row) => row.distance],
  // 伤害半径 / 命中上限（#2216）：漏登记 = 管理端保存成功但库里不变（PATCH 200 的静默漂移）
  ["aoe_radius", (row) => row.aoe_radius],
  ["max_targets", (row) => row.max_targets],
  ["level_req", (row) => row.level_req],
  ["description", (row) => row.description],
  ["damage_coefficients", (row) => row.damage_coefficients],
  ["status_id", (row) => row.status_id],
  ["require_target", (row) => row.require_target],
  ["can_auto", (row) => row.can_auto],
  // 自动释放边框 key（2026-12-26）：漏登记 = 管理端配了边框、快照里永远是空串
  ["auto_border_key", (row) => row.auto_border_key],
  ["occupation", (row) => row.occupation],
  ["push_distance", (row) => row.push_distance],
  // 撞飞概率（#826）：漏登记同样是「PATCH 200 但库没变」
  ["push_chance", (row) => row.push_chance],
  // 暴击 / 破防（#826）：漏登记这两行不会报错 —— `update()` 只写清单里的列，
  // 表现是「管理端 PATCH 成功返回，结算侧一分没变」
  ["crit_rate", (row) => row.crit_rate],
  ["crit_damage", (row) => row.crit_damage],
  ["def_ignore", (row) => row.def_ignore],
  // 两段连击 / 拉人（#826 第三批）：同样漏登记就是「PATCH 200 但库没变」
  ["second_hit_ratio", (row) => row.second_hit_ratio],
  ["pull_distance", (row) => row.pull_distance],
  // 释放行为（#1166）：attack / status / dash。漏登记同样「PATCH 200 但库没变」，
  // 而且客户端按它分发释放实现 —— 漏了就是快照里行为永远是老值
  ["behavior", (row) => row.behavior],
  // 动作伴随特效（#1742）：漏登记同样是「PATCH 200 但库没变」——
  // 技能页保存后，客户端读快照还是旧特效（状态特效在 statuses.effect_id，#1670）。
  // 这是技能特效的唯一口径（#1680 起旧版单特效五列已删，不再有回落）
  ["effect_id", (row) => row.effect_id],
  // 目标伴随特效（#1752）：与 effect_id 同一类登记 —— 漏了就是「管理端配好、游戏里不播」
  ["target_effect_id", (row) => row.target_effect_id],
  // 释放音效（#1767）：漏登记同样是「PATCH 200 但库没变」—— 管理端选好了文件，
  // 客户端快照里永远是空串，表现是「配了没声音」，且没有任何报错
  ["cast_audio", (row) => row.cast_audio],
  // 按等级冷却与蓝耗（#1674 / #1684）：漏登记就是「技能页保存了等级表，闸门还在用旧值」
  ["cooldowns", (row) => row.cooldowns],
  ["mp_costs", (row) => row.mp_costs],
  // 按等级动作速度（#2389）：漏登记就是「管理端配了速度、客户端快照里永远是空数组」
  ["action_speeds", (row) => row.action_speeds],
  // 按等级升级等级条件（2026-12-26）：漏登记 = 管理端配了门槛、升级接口始终读空数组
  ["upgrade_level_reqs", (row) => row.upgrade_level_reqs],
  // 基础攻击技能标记（#1743）：漏登记 = 勾了保存、库里还是 0，客户端照旧给升级按钮，
  // 而管理端看起来「已经勾上了」—— 最典型的那种静默漂移
  ["is_basic_attack", (row) => row.is_basic_attack],
  ["updated_at", (row) => row.updated_at],
];

const SKILL_COLUMN_NAMES = SKILL_COLUMNS.map(([name]) => name);
const SKILL_PLACEHOLDERS = SKILL_COLUMNS.map(() => "?").join(", ");
const skillValues = (row: SkillRow): SqlParam[] => SKILL_COLUMNS.map(([, pick]) => pick(row));
/** UPDATE 的列（除主键）+ 末尾的 WHERE 参数 */
const SKILL_UPDATE_SET = SKILL_COLUMN_NAMES.filter((name) => name !== "id")
  .map((name) => `${name} = ?`)
  .join(", ");

/**
 * 技能数据访问（#367）
 *
 * 与称号 / 装备 / 怪物同一取向：**没有 insert / remove 的对外语义** —— 行只能来自启动 seed
 * （`seedRow`，INSERT OR IGNORE 幂等），后台接口不提供创建与删除（角色技能 id 被技能栏 /
 * 快捷键 / 角色存档引用，清单固定）。怪物技能的增删由 #12 主体那一刀另加方法，
 * 不在这条通用路径上开洞。
 */
@Injectable()
export class SkillRepository {
  constructor(private readonly db: DatabaseService) {}

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: SkillRow): void {
    this.db.run(`INSERT OR IGNORE INTO skills (${SKILL_COLUMN_NAMES.join(", ")}) VALUES (${SKILL_PLACEHOLDERS})`, skillValues(row));
  }

  /** 新增一行（#372：只给怪物技能用；重复 id 由调用方先查重，这里不吞异常） */
  insert(row: SkillRow): void {
    this.db.run(`INSERT INTO skills (${SKILL_COLUMN_NAMES.join(", ")}) VALUES (${SKILL_PLACEHOLDERS})`, skillValues(row));
  }

  /** 删除一行（#372：只给怪物技能用；被挂载引用时由调用方拒绝） */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM skills WHERE id = ?", [id]);
  }

  update(row: SkillRow): { changes: number } {
    const values = SKILL_COLUMNS.filter(([name]) => name !== "id").map(([, pick]) => pick(row));
    return this.db.execute(`UPDATE skills SET ${SKILL_UPDATE_SET} WHERE id = ?`, [...values, row.id]);
  }

  findByKey(id: string): SkillRow | undefined {
    return this.db.get<SkillRow>("SELECT * FROM skills WHERE id = ?", [id]);
  }

  /**
   * 引用了某个状态的技能（#1696：删状态前的引用闸）
   *
   * 状态只被 `skills.status_id` 这一列引用（运行时的 `role_status` 不算配置引用）。
   * 返回整行是为了让 400 文案能点名「1008 十步一杀」—— 只说「被 2 个技能引用」，
   * 运营还得自己一页页找。
   */
  listByStatusId(statusId: string): SkillRow[] {
    return this.db.all<SkillRow>("SELECT * FROM skills WHERE status_id = ? ORDER BY rowid ASC", [statusId]);
  }

  /** 全量（服务端 AI 的缓存来源：#372 起怪物技能也从 `skills` 表读，表很小一次读全） */
  listAll(): SkillRow[] {
    return this.db.all<SkillRow>("SELECT * FROM skills ORDER BY rowid ASC");
  }

  /** 分页检索（默认按 id 数值序 —— 与后台的展示动线一致） */
  list(options: SkillListOptions): SkillRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<SkillRow>(
      `SELECT * FROM skills ${clause}
       ORDER BY ${resolveSort(SKILL_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: SkillListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM skills ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: SkillListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.owner) {
      where.push("owner = ?");
      params.push(options.owner);
    }
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')");
      params.push(like, like, like, like);
    }
    if (options.category) {
      where.push("category = ?");
      params.push(options.category);
    }
    if (options.occupation) {
      where.push("occupation = ?");
      params.push(options.occupation);
    }
    if (options.behavior) {
      where.push("behavior = ?");
      params.push(options.behavior);
    }
    if (options.targetType) {
      where.push("target_type = ?");
      params.push(options.targetType);
    }
    if (options.canAuto !== undefined) {
      where.push("can_auto = ?");
      params.push(options.canAuto ? 1 : 0);
    }
    if (options.basicAttack !== undefined) {
      where.push("is_basic_attack = ?");
      params.push(options.basicAttack ? 1 : 0);
    }
    if (options.hasStatus !== undefined) {
      where.push(options.hasStatus ? "(status_id IS NOT NULL AND status_id <> '')" : "(status_id IS NULL OR status_id = '')");
    }
    if (options.hasEffect !== undefined) {
      // 引用列现在是 UUID 文本：空串是「没配」，旧的数字 0 也当没配（存量库里的哨兵）
      const hasEffectSql = "(TRIM(COALESCE(CAST(effect_id AS TEXT), '')) NOT IN ('', '0') OR TRIM(COALESCE(CAST(target_effect_id AS TEXT), '')) NOT IN ('', '0'))";
      where.push(options.hasEffect ? hasEffectSql : `NOT ${hasEffectSql}`);
    }
    if (options.minLevelReq !== undefined) {
      where.push("level_req >= ?");
      params.push(options.minLevelReq);
    }
    if (options.maxLevelReq !== undefined) {
      where.push("level_req <= ?");
      params.push(options.maxLevelReq);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
