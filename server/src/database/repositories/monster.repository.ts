import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { MonsterRow } from "../rows";
import { MONSTER_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";

/** 怪物列表查询条件 */
export interface MonsterListOptions {
  page: number;
  size: number;
  /** 关键字：模糊匹配 id / 名称 */
  keyword?: string;
  /** 定位筛选：normal / elite / boss */
  tier?: string;
  sort?: string;
  order?: string;
}

/**
 * 怪物基础数据访问（#258 / #1522）
 *
 * 行有两个来源：出厂 seed（`seedRow`，INSERT OR IGNORE 幂等）与运营在管理端新建
 * （`insert`，key 由 `nextNumericId` 续号）。删除见 `remove`，引用校验在 service ——
 * 仓储只做「删这一行」，不判断刷怪区 / 任务 / 世界实例还指不指着它。
 *
 * 除管理端读写外，**世界权威（播种）与战斗结算也直读本表** —— 改数值即时生效，
 * 不经任何内存缓存（两进程共享同一个 SQLite 文件，读到的总是最新已提交值）。
 */
@Injectable()
export class MonsterRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * 出厂对齐 tier（#588 发现的存量数据修复）
   *
   * tier 列晚于出厂值灌入：早期 MONSTERS 只有展开后的 maxHp（已按 boss 倍率算）没有 tier 字段，
   * 行落库时 tier 吃了 DEFAULT 'normal'；后来 seed 加了 tier，但 `INSERT OR IGNORE` 不回改既有行 ——
   * 于是 200~220 这批 boss 一直是「boss 的血量、normal 的定位」（战斗频道 BOSS 判定读 tier，全部判错）。
   *
   * 只修**与出厂展开值逐字段一致**的行（这里用 max_hp 作指纹：数值被管理端改过的行不匹配，
   * 一律不动）—— 出厂对齐不该覆盖任何人工修改。
   */
  alignTierToFactory(id: string, tier: string, factoryMaxHp: number): void {
    this.db.run(
      `UPDATE monsters SET tier = ? WHERE id = ? AND tier <> ? AND max_hp = ?`,
      [tier, id, tier, factoryMaxHp],
    );
  }

  /** seed 一行（已存在则跳过 —— 运营改过的值不会被配置更新覆盖回去） */
  seedRow(row: MonsterRow): void {
    this.db.run(
      `INSERT OR IGNORE INTO monsters
        (id, label, tier, level, max_hp,
         physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max,
         training_dummy, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.tier,
        row.level,
        row.max_hp,
        row.physical_attack_min,
        row.physical_attack_max,
        row.magic_attack_min,
        row.magic_attack_max,
        row.taoist_attack_min,
        row.taoist_attack_max,
        row.physical_defense_min,
        row.physical_defense_max,
        row.magic_defense_min,
        row.magic_defense_max,
        row.taoist_defense_min,
        row.taoist_defense_max,
        row.training_dummy,
        row.updated_at,
      ],
    );
  }

  /**
   * 管理端写口（部分更新在 service 里合并成整行，这里整行落库）
   *
   * `tier` 从 #751 起也可写：它不参与数值展开（血量 / 攻防才是结算依据），
   * 但决定「BOSS 判定」—— 击杀 BOSS 才会发的邮件读它。
   */
  update(row: MonsterRow): { changes: number } {
    return this.db.execute(
      `UPDATE monsters SET
         label = ?, tier = ?, level = ?, max_hp = ?,
         physical_attack_min = ?, physical_attack_max = ?, magic_attack_min = ?, magic_attack_max = ?,
         taoist_attack_min = ?, taoist_attack_max = ?, physical_defense_min = ?, physical_defense_max = ?,
         magic_defense_min = ?, magic_defense_max = ?, taoist_defense_min = ?, taoist_defense_max = ?,
         training_dummy = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.label,
        row.tier,
        row.level,
        row.max_hp,
        row.physical_attack_min,
        row.physical_attack_max,
        row.magic_attack_min,
        row.magic_attack_max,
        row.taoist_attack_min,
        row.taoist_attack_max,
        row.physical_defense_min,
        row.physical_defense_max,
        row.magic_defense_min,
        row.magic_defense_max,
        row.taoist_defense_min,
        row.taoist_defense_max,
        row.training_dummy,
        row.updated_at,
        row.id,
      ],
    );
  }

  findByKey(id: string): MonsterRow | undefined {
    return this.db.get<MonsterRow>("SELECT * FROM monsters WHERE id = ?", [id]);
  }

  /**
   * 下一个可用的数字 key（#1522：新建怪物自动续号）
   *
   * 只按**纯数字 id** 算最大值（`GLOB '[0-9]*'` 排除以后可能出现的语义化 key ——
   * CAST('boss' AS INTEGER) 是 0，混进来会把号段压回 1）。库为空时返回 1。
   *
   * 算号与插行必须在同一个事务里（service 负责）：SQLite 单写者，包住就不会撞主键。
   */
  nextNumericId(): string {
    const max = this.db.count(
      "SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0) AS maxId FROM monsters WHERE id GLOB '[0-9]*'",
    );
    return String(max + 1);
  }

  /** 新建一行（#1522）。主键冲突会直接抛 —— 调用方在同一事务里刚算过号，走到这里说明有并发写 */
  insert(row: MonsterRow): void {
    this.db.run(
      `INSERT INTO monsters
        (id, label, tier, level, max_hp,
         physical_attack_min, physical_attack_max, magic_attack_min, magic_attack_max,
         taoist_attack_min, taoist_attack_max, physical_defense_min, physical_defense_max,
         magic_defense_min, magic_defense_max, taoist_defense_min, taoist_defense_max,
         training_dummy, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.label,
        row.tier,
        row.level,
        row.max_hp,
        row.physical_attack_min,
        row.physical_attack_max,
        row.magic_attack_min,
        row.magic_attack_max,
        row.taoist_attack_min,
        row.taoist_attack_max,
        row.physical_defense_min,
        row.physical_defense_max,
        row.magic_defense_min,
        row.magic_defense_max,
        row.taoist_defense_min,
        row.taoist_defense_max,
        row.training_dummy,
        row.updated_at,
      ],
    );
  }

  /** 删一行（#1522）。返回影响行数 —— 0 表示 key 不存在 */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM monsters WHERE id = ?", [id]);
  }

  /**
   * 事务透传（#1522）：新建怪物要「算号 + 插 monsters + 插 monster_presentation」一次成功，
   * 删除怪物要「清三张附属表 + 删主行」一次成功。
   *
   * 放在仓储上而不是让 service 注入 `DatabaseService`：与商城扣款 / 帮会写库同一做法
   * （`MallRepository.transaction()`），业务 service 不直接摸数据库句柄。可重入。
   */
  transaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }

  /**
   * 一批怪物的显示名（`id → label`，管理端反查页给结果补名字用，#805）
   *
   * 只取两列：反查页要的是「这只怪叫什么」，把整行（含数值与表现配置）拉回来没有意义。
   * 空数组直接返回（`IN ()` 在 SQLite 里是语法错误）。
   */
  labelsByKeys(ids: string[]): Map<string, string> {
    if (ids.length === 0) return new Map();
    const placeholders = ids.map(() => "?").join(", ");
    const rows = this.db.all<{ id: string; label: string }>(
      `SELECT id, label FROM monsters WHERE id IN (${placeholders})`,
      ids,
    );
    return new Map(rows.map((row) => [row.id, row.label]));
  }

  /** 分页检索（默认按等级升序 —— 练级动线从低到高） */
  list(options: MonsterListOptions): MonsterRow[] {
    const { clause, params } = this.where(options);
    return this.db.all<MonsterRow>(
      `SELECT * FROM monsters ${clause}
       ORDER BY ${resolveSort(MONSTER_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 分页检索总数（与 list 用同一套条件） */
  count(options: MonsterListOptions): number {
    const { clause, params } = this.where(options);
    return this.db.count(`SELECT COUNT(1) AS total FROM monsters ${clause}`, params);
  }

  /** 条件拼装（list / count 共用，避免两处条件写岔） */
  private where(options: MonsterListOptions): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    if (options.keyword) {
      // LIKE 的通配符要转义（与其他配置表同一手法）
      const like = `%${options.keyword.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(id LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    if (options.tier) {
      where.push("tier = ?");
      params.push(options.tier);
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }
}
