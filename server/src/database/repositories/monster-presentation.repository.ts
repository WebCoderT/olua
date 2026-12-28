import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database.service";
import { MonsterAppearanceRow, MonsterBehaviorRow, MonsterGeometry, MonsterPresentationRow, MonsterResourceRow } from "../rows";

/**
 * 怪物表现 / 资源（`monster_presentation` 表，#655）
 *
 * 一行 = 一只怪的图集路径 + 基准帧几何 + AI 视觉参数。原来的书写处是生成物
 * `monster-presentation.generated.ts`（`client/tools/gen-monster-config.cjs` 从图集
 * 实测 trim）。现在生成器**直接写库**，运行时只读这张表 —— 代码里不再有第三份副本。
 *
 * ⚠️ **三类列、三个写者**：
 * - **资源路径**（`icon` / `out`）= 运营选择（#1542）→ `updateResource` 写，
 *   管理端 PATCH /admin/monsters/:id 的 `presentation.resourceDir` / `.icon` 是唯一入口；
 * - **几何**（`out_offset_*` / `content_*`）= 素材事实 → **服务端量出来**（#1556）：
 *   提交素材目录时解析图集基准帧，与资源路径同一条 `updateResource` 写入；
 *   `gen-monster-config.cjs` 降级为批量重算 / 对账（它对这几列直接 `UPDATE`，不走仓储）；
 * - **行为**（`aggressive` / `detect_range` / `move_speed` / `speed_rate`）= 运营旋钮 →
 *   `updateBehavior` 写，管理端 PATCH /admin/monsters/:id 是唯一入口。
 *
 * 生成器一行都不能碰行为列 —— 它一跑就会把运营调过的值抹回去（`gen-monster-config.cjs`
 * 里对应的 `UPDATE` 已经摘掉了 `aggressive`，改回去前先想清楚这条）。
 *
 * 这里**没有整行 upsert**（#751 之前有一个，11 列全覆盖、零调用者）：那种写法
 * 「插一行 = 顺手把运营调的行为参数写回出厂」，是留给下一个人的坑。
 */
@Injectable()
export class MonsterPresentationRepository {
  constructor(private readonly db: DatabaseService) {}

  /**
   * 写行为参数（管理端的唯一写口）
   *
   * 只碰四列行为 + `updated_at`；几何列整句 SQL 都不出现，所以「管理端改速度顺手把
   * 图集偏移写坏」这种事故在结构上不可能发生。调用方负责把缺省字段补成库里的现值
   * （部分更新语义在 service，不在 SQL）。
   */
  updateBehavior(row: MonsterBehaviorRow): { changes: number } {
    return this.db.execute(
      `UPDATE monster_presentation
         SET aggressive = ?, detect_range = ?, move_speed = ?, speed_rate = ?, updated_at = ?
       WHERE id = ?`,
      [row.aggressive, row.detect_range, row.move_speed, row.speed_rate, row.updated_at, row.id],
    );
  }

  /**
   * 写一只怪的运营表现参数（#2400）：换素材目录时继承目标目录的对齐值。
   *
   * 只碰对齐列 + `updated_at`，几何列仍由 `updateResource` 独占。
   */
  updateAppearance(row: MonsterAppearanceRow): { changes: number } {
    return this.db.execute(
      `UPDATE monster_presentation
         SET select_width = ?, select_height = ?, select_sizes = ?, scale_x = ?, scale_y = ?, positions = ?, updated_at = ?
       WHERE id = ?`,
      [row.select_width, row.select_height, row.select_sizes, row.scale_x, row.scale_y, row.positions, row.updated_at, row.id],
    );
  }

  /**
   * 按**模型目录**写对齐参数（#2400）：`out` 相同的所有怪物行一起改。
   *
   * 对齐属性（可选中尺寸 / 缩放 / 8 向偏移）是素材事实，不同名称的怪物可以共用同一个
   * `monster/out/<目录>` 模型，所以它们必须共享同一份对齐值 —— 按 id 单改一只会让
   * 同模型的另一只在游戏里错位。这里用 `WHERE out = ?` 一次同步全组，空 out 不碰。
   */
  updateAppearanceByOut(out: string, values: Omit<MonsterAppearanceRow, "id" | "updated_at">, updatedAt: number): { changes: number } {
    if (!out) return { changes: 0 };
    return this.db.execute(
      `UPDATE monster_presentation
         SET select_width = ?, select_height = ?, select_sizes = ?, scale_x = ?, scale_y = ?, positions = ?, updated_at = ?
       WHERE out = ?`,
      [values.select_width, values.select_height, values.select_sizes, values.scale_x, values.scale_y, values.positions, updatedAt, out],
    );
  }

  /** 取某个模型目录的代表行（按入库序，用于新建 / 换目录时继承同目录已有对齐） */
  findByOut(out: string): MonsterPresentationRow | null {
    if (!out) return null;
    return this.db.get<MonsterPresentationRow>("SELECT * FROM monster_presentation WHERE out = ? ORDER BY rowid ASC LIMIT 1", [out]) ?? null;
  }

  /**
   * 换素材目录 / 图标（#1542，管理端的唯一写口）
   *
   * `geometry` 是**这次量到的值**（#1556，`measureMonsterGeometry` 从图集基准帧算出）：
   * - 非 null → 四列跟着 icon/out 一起写。提交了目录就来一份新值 —— 换目录是「量新素材」，
   *   目录没变而再次提交是「素材返工后点重算几何」，同一条路。
   * - **null → 只写 icon/out，几何一列不动**：只换图标时图标与图集无关（#1542）。
   *
   * 「量不出来」写的是全 0（调用方构造），不是保留旧值：旧值属于另一套素材，留着就是错的
   * 碰撞盒 / 飘走的血条。0 在消费侧本来就有「尺寸未知」的兜底语义。
   *
   * 参数做成 `MonsterGeometry | null` 而不是四个裸数字：`null` 与「全 0」是两件事
   * （不动 vs 清零），用类型把意图写在签名上，SQL 里也看得出走的是哪条。
   */
  updateResource(row: MonsterResourceRow, geometry: MonsterGeometry | null): { changes: number } {
    if (geometry) {
      return this.db.execute(
        `UPDATE monster_presentation
           SET icon = ?, out = ?,
               out_offset_x = ?, out_offset_y = ?, content_width = ?, content_height = ?,
               updated_at = ?
         WHERE id = ?`,
        [
          row.icon,
          row.out,
          geometry.offsetX,
          geometry.offsetY,
          geometry.width,
          geometry.height,
          row.updated_at,
          row.id,
        ],
      );
    }
    return this.db.execute(
      "UPDATE monster_presentation SET icon = ?, out = ?, updated_at = ? WHERE id = ?",
      [row.icon, row.out, row.updated_at, row.id],
    );
  }

  /**
   * 全部行，按 **id 数值**升序（与客户端图集命名一致）
   *
   * `id` 是 TEXT，`ORDER BY id` 会把 "10" 排在 "2" 前面 —— 快照里顺序一变，
   * 客户端 diff 就整份重下，所以排序在 SQL 里定一次。
   */
  listAll(): MonsterPresentationRow[] {
    return this.db.all<MonsterPresentationRow>(
      "SELECT * FROM monster_presentation ORDER BY rowid ASC",
    );
  }

  /**
   * 一次取一页怪物的表现行（管理端列表要按 key 批量补参数）
   *
   * 与 `MonsterDropRepository.listByKeys` 同一手法：一次 IN 查完再让调用方建 Map 对齐。
   * 空数组直接返回（`IN ()` 在 SQLite 里是语法错误）。
   */
  listByKeys(ids: string[]): MonsterPresentationRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(", ");
    return this.db.all<MonsterPresentationRow>(
      `SELECT * FROM monster_presentation WHERE id IN (${placeholders})`,
      ids,
    );
  }

  getById(id: string): MonsterPresentationRow | null {
    return this.db.get<MonsterPresentationRow>("SELECT * FROM monster_presentation WHERE id = ?", [id]) ?? null;
  }

  /**
   * 新建怪物时补一行表现（#1522 / #1542）
   *
   * 为什么这一处可以由代码写资源列：`gen-monster-config.cjs` 是**按表现行遍历量图集**的，
   * 行不存在就永远量不到这只怪；而几何的四个真值（偏移 / 身体尺寸）必须等生成器实测，
   * 所以这里只落 0 占位 + **运营选中的素材目录**（`monster/out/<目录>` / `monster/icon/<名>`，
   * 目录名不必等于 key）。生成器一跑就把四个几何列覆盖成实测值。
   *
   * **不要把它改成 upsert**：整行覆盖会把运营调过的行为参数写回出厂（见类注释的提醒）。
   * 这里只在「新建怪物」这一条路径上调用，插入前 service 已确认该 key 没有行。
   */
  insert(row: MonsterPresentationRow): void {
    this.db.run(
      `INSERT INTO monster_presentation
        (id, icon, out, out_offset_x, out_offset_y, content_width, content_height,
         select_width, select_height, select_sizes, scale_x, scale_y, positions,
         move_speed, aggressive, detect_range, speed_rate, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.icon,
        row.out,
        row.out_offset_x,
        row.out_offset_y,
        row.content_width,
        row.content_height,
        row.select_width,
        row.select_height,
        row.select_sizes,
        row.scale_x,
        row.scale_y,
        row.positions,
        row.move_speed,
        row.aggressive,
        row.detect_range,
        row.speed_rate,
        row.updated_at,
      ],
    );
  }

  /** 删除怪物时连带清掉表现行（#1522）：留着会变成「有资源没数值」的孤儿，生成器双向对账直接报错 */
  remove(id: string): { changes: number } {
    return this.db.execute("DELETE FROM monster_presentation WHERE id = ?", [id]);
  }

  count(): number {
    return this.db.count("SELECT COUNT(1) AS total FROM monster_presentation");
  }
}
