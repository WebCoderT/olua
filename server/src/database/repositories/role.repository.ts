import { Injectable } from "@nestjs/common";
import { DatabaseService, SqlParam } from "../database.service";
import { ROLE_SORT } from "../sort-specs";
import { resolveSort } from "../sort.util";
import { RoleFilter, RoleLeaderboardRow, RoleRow, RoleWithAccountRow } from "../rows";

/** 角色筛选条件的定义住在 `database/rows.ts`（契约类型层）；这里按旧出口再导出一次，老引用不断 */
export type { RoleFilter };

/** 角色数据访问 */
@Injectable()
export class RoleRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * 按 id 取角色 —— **必须交区**（#957）
   *
   * 区落在签名上，漏过滤就编译不过，不靠 review 记得写 where。跨区取到别人的角色
   * 在 404 语义上等于「不存在」（见 docs/39 §2.4 规则 3）。
   */
  findById(zoneId: number, id: string): RoleRow | undefined {
    return this.db.get<RoleRow>("SELECT * FROM roles WHERE id = ? AND zone_id = ?", [id, zoneId]);
  }

  /**
   * 按 id 取角色，**不限区** —— 只给「还没有区上下文」的地方用（管理端 #960、迁移/合并工具）。
   *
   * 名字故意写全：`grep findByIdAnyZone` 就能数出还有谁在跨区取角色，别把它当 findById 用。
   */
  findByIdAnyZone(id: string): RoleRow | undefined {
    return this.db.get<RoleRow>("SELECT * FROM roles WHERE id = ?", [id]);
  }

  /**
   * 合并区：把 `from` 区的全部角色改挂 `to` 区（#957）
   *
   * 先处理**同账号同名**：唯一约束是 `(account_id, zone_id, name)`，两个区各有一个「张三」
   * 搬过去就撞了。口径（用户 2026-08-14 拍板「系统自动改名」）：改名的是**后进来的那个**
   * —— 也就是 from 区的角色，加后缀（调用方给，通常是源区名），超出长度就截断原名。
   *
   * 返回改名清单，交给合并报告与系统邮件（玩家得知道自己为什么改名了）。
   */
  moveZoneOfRoles(
    fromZoneId: number,
    toZoneId: number,
    suffix: string,
    nameMax: number,
    now: number,
  ): Array<{ id: string; name: string; renamed: string }> {
    const conflicts = this.db.all<{ id: string; name: string }>(
      `SELECT f.id AS id, f.name AS name
         FROM roles f
         JOIN roles t ON t.account_id = f.account_id AND t.name = f.name AND t.zone_id = ?
        WHERE f.zone_id = ?
        ORDER BY f.created_at ASC`,
      [toZoneId, fromZoneId],
    );
    const renamed: Array<{ id: string; name: string; renamed: string }> = [];
    for (const row of conflicts) {
      const base = row.name.slice(0, Math.max(1, nameMax - suffix.length));
      let next = `${base}${suffix}`;
      // 极少见：截断后仍撞（同名同后缀的历史数据）→ 追加角色 id 末 4 位兜底，保证一定落地
      const clash = this.db.get<{ id: string }>(
        "SELECT id FROM roles WHERE zone_id = ? AND name = ? AND id <> ?",
        [toZoneId, next, row.id],
      );
      if (clash) next = `${base.slice(0, Math.max(1, nameMax - suffix.length - 4))}${suffix}${row.id.slice(-4)}`;
      this.db.run("UPDATE roles SET name = ?, updated_at = ? WHERE id = ?", [next, now, row.id]);
      renamed.push({ id: row.id, name: row.name, renamed: next });
    }
    this.db.run("UPDATE roles SET zone_id = ?, updated_at = ? WHERE zone_id = ?", [toZoneId, now, fromZoneId]);
    return renamed;
  }

  /**
   * 某账号在**全部区**的角色，**不限区**（#957）
   *
   * 只给「账号级视图」用：管理端账号详情的「另在 N 个区有角色」（#960）与删号前的清理。
   * 玩家侧一律走 `findByAccountAndZone` —— 名字里的 `AnyZone` 就是给 `grep` 数调用点用的，
   * 别拿它当「列表」用（那等于把别区的角色端到玩家面前）。
   */
  findByAccountAnyZone(accountId: string): RoleRow[] {
    return this.db.all<RoleRow>("SELECT * FROM roles WHERE account_id = ? ORDER BY created_at ASC", [accountId]);
  }

  /** 某账号在**某个区**的角色（选角页只拉这一份） */
  findByAccountAndZone(zoneId: number, accountId: string): RoleRow[] {
    return this.db.all<RoleRow>(
      "SELECT * FROM roles WHERE account_id = ? AND zone_id = ? ORDER BY created_at ASC",
      [accountId, zoneId],
    );
  }

  /** 某账号在某区已有几个角色（每区 6 个的上限按这个数比） */
  countByAccountAndZone(zoneId: number, accountId: string): number {
    return this.db.count("SELECT COUNT(1) AS total FROM roles WHERE account_id = ? AND zone_id = ?", [
      accountId,
      zoneId,
    ]);
  }

  /**
   * 这个账号在**别的区**还有几个区有角色（#960 账号详情折叠成「另在 N 个区有角色」）
   *
   * 数的是**区数**不是角色数：界面上那句话要是「另在 2 个区有角色」，
   * 而「另一个区里放了 5 个角色」跟「另 5 个区各放 1 个」是两种完全不同的情况。
   */
  countOtherZonesOfAccount(zoneId: number, accountId: string): number {
    return this.db.count("SELECT COUNT(DISTINCT zone_id) AS total FROM roles WHERE account_id = ? AND zone_id <> ?", [
      accountId,
      zoneId,
    ]);
  }

  /**
   * 充值额度（元，#1798）：贵族判定只读这一列，不解整份存档
   *
   * 与 `data.rechargeTotal` 同源同写点（`replace()` 每次按回填后的文档重取），
   * 所以状态层跨进程读它不会与存档里的那份分叉。行不存在 / 坏值按 0。
   */
  rechargeTotalOf(roleId: string): number {
    const row = this.db.get<{ recharge_total: number | null }>(
      "SELECT recharge_total FROM roles WHERE id = ?",
      [roleId],
    );
    return Math.max(0, Math.floor(Number(row?.recharge_total) || 0));
  }

  /** 按 id 批量取（批量删除要先知道它们属于哪些账号，好清理在线标记） */
  findManyByIds(ids: string[]): RoleRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    return this.db.all<RoleRow>(`SELECT * FROM roles WHERE id IN (${placeholders})`, ids);
  }

  /**
   * 同一账号在**同一区**是否已有同名角色（excludeId 用于「改自己的名字不算重复」）
   *
   * 唯一约束是 `(account_id, zone_id, name)`：同名跨区**允许**（区是独立服），同区重名才拦。
   */
  findByAccountZoneAndName(zoneId: number, accountId: string, name: string, excludeId?: string): RoleRow | undefined {
    if (excludeId) {
      return this.db.get<RoleRow>(
        "SELECT * FROM roles WHERE account_id = ? AND zone_id = ? AND name = ? AND id <> ?",
        [accountId, zoneId, name, excludeId],
      );
    }
    return this.db.get<RoleRow>("SELECT * FROM roles WHERE account_id = ? AND zone_id = ? AND name = ?", [
      accountId,
      zoneId,
      name,
    ]);
  }

  /**
   * 按角色名在**本区**找（社交加好友 / 标敌人用，#389；#958 收成按区）
   *
   * 角色名只在**同一账号内**唯一，所以这里天然可能返回多条 —— 调用方必须处理
   * 「同名不止一个」（返回 50116 让玩家从「附近」或帮会成员里加，而不是替他随便挑一个）。
   *
   * 区必须进 SQL：跨区重名会把别区的人解析出来（对方从没听说过这个请求），
   * 而「本区没有」与「他在别区」对玩家是同一个答案 —— 不存在。
   */
  findIdsByName(zoneId: number, name: string): string[] {
    return this.db
      .all<{ id: string }>("SELECT id FROM roles WHERE zone_id = ? AND name = ? ORDER BY created_at ASC", [zoneId, name])
      .map((row) => row.id);
  }


  insert(row: RoleRow): void {
    // 充值额度（#1798）：建号一定是 0（初始文档由服务端构造，rechargeTotal 写死 0）。
    // reborn / reborn_offset 仍走建表默认值 0 —— 那两列由转生动作维护，这里不碰。
    this.db.run(
      `INSERT INTO roles (id, account_id, zone_id, name, occupation, sex, level, kills, data, revision, created_at, updated_at, recharge_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.account_id, row.zone_id, row.name, row.occupation, row.sex, row.level, row.kills, row.data, row.revision, row.created_at, row.updated_at, row.recharge_total],
    );
  }

  /**
   * 击杀数 +1（#400）
   *
   * 一条 UPDATE 走完，不读不写整份存档 —— **不推进 `revision`**：击杀数不是玩家进度，
   * 客户端那份存档里没有它（也没有它的基线），推进修订号只会让玩家的防抖存档白撞 20006。
   * `updated_at` 也不动：它表示「存档最后被写过」，而这一列的变化由排行榜自己按秒级节拍看。
   */
  incrementKills(id: string): boolean {
    return this.db.execute("UPDATE roles SET kills = kills + 1 WHERE id = ?", [id]).changes > 0;
  }

  /**
   * 排行榜候选（#400；#959 收成按区）
   *
   * 一次读一整区是有意的：物化每 `LEADERBOARD_REFRESH_MS` 才跑一次，而「按分页现排序」
   * 要把整表读 N 遍。倒过来做的代价是「角色数上万时一次重算占几十毫秒」—— 见服务注释。
   *
   * **区必须进 SQL**（#959）：榜是分区榜，全服混排下线了。查询走 `idx_roles_zone`
   * （区 + 主键的顺序读），跨区的行在存储层就被挡掉 —— 名次也不会被别区的人挤掉。
   */
  listForLeaderboard(zoneId: number): RoleLeaderboardRow[] {
    return this.db.all<RoleLeaderboardRow>(
      `SELECT r.id, r.name, r.occupation, r.level, r.reborn, r.reborn_offset, r.kills, r.data, r.zone_id AS zone_id
       FROM roles r
       WHERE r.zone_id = ?`,
      [zoneId],
    );
  }

  /**
   * 全量覆盖（玩家保存进度：data 与索引字段一起换，并推进修订号）
   *
   * 修订号用 `revision + 1` 而不是「读出来加一再写回」：并发下后者会丢计数。
   *
   * **`WHERE revision = ?` 是这条 SQL 的重点（B62 / #820）**：调用方在业务层已经比对过一次
   * 修订号，但「比对」与「写」之间隔着整段结算逻辑（技能 / 掉落 / 属性重算）。把期望修订号
   * 压进 WHERE，一致性问题就交给数据库用一条语句判掉 —— `changes === 0` 恰好等于「这一行
   * 在我读完之后被别人改过」，调用方据此返回 20006，而不是把别人的改动静默盖掉。
   *
   * 单进程 + 同步驱动下巴别塔其实不会倒（`roles.service.ts` 全是同步函数，事件循环跑不进来），
   * 这条守卫防的是**将来**：一旦有人在这条路径上加了 `await`、或者部署改成多实例共享库，
   * 少这一句就是「管理端刚改的数值被客户端存档静默覆盖」原样复发。
   */
  replace(row: RoleRow, expectedRevision: number): boolean {
    return (
      this.db.execute(
        `UPDATE roles SET name = ?, occupation = ?, sex = ?, level = ?, reborn = ?, reborn_offset = ?, recharge_total = ?, data = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?`,
        [
          row.name,
          row.occupation,
          row.sex,
          row.level,
          row.reborn,
          row.reborn_offset,
          row.recharge_total,
          row.data,
          row.updated_at,
          row.id,
          expectedRevision,
        ],
      ).changes > 0
    );
  }

  /**
   * 已经转到（或超过）第 N 转的角色数（#1781）
   *
   * 只给「删转生配置」用：删掉第 N 转之后，这些角色的 `data.rebirths` 里会留下一条
   * 查不到配置的历史 —— 倍率回落、累计等级照旧但下一转门槛消失，全都说不清。
   * 所以有一个人转过就拒删并点名（与「删特效前查状态引用」同一口径）。
   */
  countRebornAtLeast(times: number): number {
    return this.db.count("SELECT COUNT(1) AS total FROM roles WHERE reborn >= ?", [times]);
  }

  /**
   * 只写存档文档、**不推进修订号**（#323：怪物普攻的玩家受击落账走这里）
   *
   * 血量在实时模式下以服务端帧为准、客户端照搬 —— 若每次受击都 +1，战斗期间玩家的
   * 防抖存档会频繁撞乐观锁。修订号只由「进度型」写入（replace / updateById）推进。
   */
  updateDataKeepRevision(id: string, data: string, updatedAt: number): boolean {
    return this.db.execute(`UPDATE roles SET data = ?, updated_at = ? WHERE id = ?`, [data, updatedAt, id]).changes > 0;
  }

  /**
   * 标记 / 清除坏档（#819 / I6）
   *
   * 只动 `corrupted` 一列：既不碰 `data`（坏 JSON 原样留着，事后才能查「坏在哪」），
   * 也不推进 `revision`（这不是玩家的进度变化，客户端没有理由被迫重拉存档）。
   */
  markCorrupted(id: string, corrupted: boolean): void {
    this.db.run("UPDATE roles SET corrupted = ? WHERE id = ?", [corrupted ? 1 : 0, id]);
  }

  /** 局部更新（管理端只改某几个字段时用；同样推进修订号） */
  updateById(    id: string,
    patch: { name?: string; occupation?: string; sex?: string; level?: number; data?: string; updated_at?: number },
  ): boolean {
    const fields: string[] = [];
    const params: SqlParam[] = [];
    if (patch.name !== undefined) {
      fields.push("name = ?");
      params.push(patch.name);
    }
    if (patch.occupation !== undefined) {
      fields.push("occupation = ?");
      params.push(patch.occupation);
    }
    if (patch.sex !== undefined) {
      fields.push("sex = ?");
      params.push(patch.sex);
    }
    if (patch.level !== undefined) {
      fields.push("level = ?");
      params.push(patch.level);
    }
    if (patch.data !== undefined) {
      fields.push("data = ?");
      params.push(patch.data);
    }
    if (fields.length === 0) return this.findByIdAnyZone(id) !== undefined;
    fields.push("revision = revision + 1");
    fields.push("updated_at = ?");
    params.push(patch.updated_at ?? Date.now());
    params.push(id);
    return this.db.execute(`UPDATE roles SET ${fields.join(", ")} WHERE id = ?`, params).changes > 0;
  }

  deleteById(id: string): boolean {
    return this.db.execute("DELETE FROM roles WHERE id = ?", [id]).changes > 0;
  }

  /** 按 id 批量删除，返回真正删掉的条数（传进来的 id 可能已被别处删掉） */
  deleteByIds(ids: string[]): number {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => "?").join(", ");
    return this.db.execute(`DELETE FROM roles WHERE id IN (${placeholders})`, ids).changes;
  }

  /** 删除某账号的全部角色 */
  deleteByAccount(accountId: string): number {
    return this.db.execute("DELETE FROM roles WHERE account_id = ?", [accountId]).changes;
  }

  /** 管理端分页检索（条件见 RoleFilter；一次 join 拿全账号名与账号的在线角色，避免 N+1） */
  list(options: RoleFilter & { page: number; size: number; sort?: string; order?: string }): RoleWithAccountRow[] {
    const { clause, params } = this.buildWhere(options);
    return this.db.all<RoleWithAccountRow>(
      `SELECT r.*, a.username AS account_name, a.online_role_id AS account_online_role_id
       FROM roles r LEFT JOIN accounts a ON a.id = r.account_id
       ${clause}
       ORDER BY ${resolveSort(ROLE_SORT, options.sort, options.order)}
       LIMIT ? OFFSET ?`,
      [...params, options.size, (options.page - 1) * options.size],
    );
  }

  /** 条数（与 list 同一套条件，别各写一份） */
  count(options: RoleFilter): number {
    const { clause, params } = this.buildWhere(options);
    return this.db.count(
      `SELECT COUNT(1) AS total FROM roles r LEFT JOIN accounts a ON a.id = r.account_id ${clause}`,
      params,
    );
  }

  /** 本区角色数（概览用，#960） */
  countAll(zoneId: number): number {
    return this.db.count("SELECT COUNT(1) AS total FROM roles WHERE zone_id = ?", [zoneId]);
  }

  /**
   * 群发收件人的 id 列表（#438，**keyset 分页**）
   *
   * 为什么不用 `list()` + OFFSET：群发是边发边写 `role_mails`，而 OFFSET 分页在
   * 「分页期间有人建号 / 删号」时会漏人或重复；`id > 上一批最后一个` 只依赖一个稳定全序，
   * 前后两批永远不重叠（重复发一封补偿比漏发更难解释）。
   *
   * 也不 join accounts：群发不关心账号（`online` 这类筛选用不上），少一次 join 就少一分
   * 「几万行时慢在无关字段上」的概率。
   *
   * **区必填**（docs/39 §2.4）：单区一次；「全服」由上层按区循环，不在 SQL 里放开。
   */
  listIdsForBroadcast(
    zoneId: number,
    range: { minLevel?: number; maxLevel?: number },
    afterId: string | null,
    limit: number,
  ): string[] {
    const where: string[] = ["zone_id = ?"];
    const params: SqlParam[] = [zoneId];
    if (range.minLevel !== undefined) {
      where.push("level >= ?");
      params.push(range.minLevel);
    }
    if (range.maxLevel !== undefined) {
      where.push("level <= ?");
      params.push(range.maxLevel);
    }
    if (afterId) {
      where.push("id > ?");
      params.push(afterId);
    }
    return this.db
      .all<{ id: string }>(`SELECT id FROM roles WHERE ${where.join(" AND ")} ORDER BY id ASC LIMIT ?`, [
        ...params,
        limit,
      ])
      .map((row) => row.id);
  }

  /** 本区某时间点之后创建的角色数（概览「今日新增角色」用） */
  countCreatedAfter(zoneId: number, timestamp: number): number {
    return this.db.count("SELECT COUNT(1) AS total FROM roles WHERE zone_id = ? AND created_at >= ?", [zoneId, timestamp]);
  }

  //#region 概览看板的聚合查询

  /**
   * 按天统计本区新增角色
   *
   * 日期用 SQLite 的 `date(..., 'unixepoch', 'localtime')` 分组：直接对毫秒做整除得到的是
   * **UTC 天**，在东八区会把「早上 8 点前创建的角色」算进前一天，曲线整体左移。
   */
  countByDaySince(zoneId: number, since: number): { day: string; total: number }[] {
    return this.db.all<{ day: string; total: number }>(
      `SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS day, COUNT(1) AS total
       FROM roles WHERE zone_id = ? AND created_at >= ?
       GROUP BY day ORDER BY day ASC`,
      [zoneId, since],
    );
  }

  /** 本区等级分布（10 级一档，bucket 0 = 1~10 级；只返回有数据的档） */
  countByLevelBucket(zoneId: number): { bucket: number; total: number }[] {
    return this.db.all<{ bucket: number; total: number }>(
      `SELECT CAST((level - 1) / 10 AS INTEGER) AS bucket, COUNT(1) AS total
       FROM roles WHERE zone_id = ? GROUP BY bucket ORDER BY bucket ASC`,
      [zoneId],
    );
  }

  /** 本区按职业统计（不翻译职业名：字典权威在客户端 configs） */
  countByOccupation(zoneId: number): { key: string; total: number }[] {
    return this.db.all<{ key: string; total: number }>(
      "SELECT occupation AS key, COUNT(1) AS total FROM roles WHERE zone_id = ? GROUP BY key ORDER BY total DESC",
      [zoneId],
    );
  }

  /** 本区按性别统计 */
  countBySex(zoneId: number): { key: string; total: number }[] {
    return this.db.all<{ key: string; total: number }>(
      "SELECT sex AS key, COUNT(1) AS total FROM roles WHERE zone_id = ? GROUP BY key ORDER BY total DESC",
      [zoneId],
    );
  }

  /**
   * 本区按所在地图统计
   *
   * 地图只是角色快照里的一个字段（`onMap`），服务端没有独立列 —— 用 SQLite 内置的
   * `json_extract` 直接读；`json_valid` 兜底，坏数据不参与统计而不是让整条查询报错。
   * 老数据里没有该字段的角色会落在 key 为 null 的一组，界面显示「未知」。
   */
  countByMap(zoneId: number): { key: string | null; total: number }[] {
    return this.db.all<{ key: string | null; total: number }>(
      `SELECT json_extract(data, '$.onMap') AS key, COUNT(1) AS total
       FROM roles WHERE zone_id = ? AND json_valid(data) = 1
       GROUP BY key ORDER BY total DESC`,
      [zoneId],
    );
  }

  //#endregion

  /** 拼 where（list 与 count 共用；`online` 靠 join 出来的账号在线角色判定） */
  private buildWhere(options: RoleFilter): { clause: string; params: SqlParam[] } {
    const where: string[] = [];
    const params: SqlParam[] = [];
    // 区是第一条件（#960）：管理端的列表 / 计数 / 批量删都在一个区里干活
    where.push("r.zone_id = ?");
    params.push(options.zoneId);
    if (options.keyword) {
      where.push("(r.name LIKE ? OR r.id LIKE ?)");
      params.push(`%${options.keyword}%`, `%${options.keyword}%`);
    }
    if (options.accountId) {
      where.push("r.account_id = ?");
      params.push(options.accountId);
    }
    if (options.occupation) {
      where.push("r.occupation = ?");
      params.push(options.occupation);
    }
    if (options.sex) {
      where.push("r.sex = ?");
      params.push(options.sex);
    }
    if (options.minLevel !== undefined) {
      where.push("r.level >= ?");
      params.push(options.minLevel);
    }
    if (options.maxLevel !== undefined) {
      where.push("r.level <= ?");
      params.push(options.maxLevel);
    }
    if (options.online !== undefined) {
      where.push(options.online ? "a.online_role_id = r.id" : "(a.online_role_id IS NULL OR a.online_role_id <> r.id)");
    }
    return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
  }

}
